package main

// Preview de link: busca título/descrição/imagem/favicon de uma página e guarda
// o resultado no disco. É a única funcionalidade que sai para a rede, e só
// quando o usuário pede ("buscar preview" no menu de contexto). Depois da
// primeira busca, o cartão funciona offline: o JSON do cache e os arquivos em
// media/ bastam.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/net/html"
)

const (
	previewHTMLBytes  = 512 << 10 // 512 KB de HTML bastam para o <head>
	previewImageBytes = 2 << 20   // 2 MB por imagem/favicon
	previewTimeout    = 6 * time.Second
	previewUserAgent  = "StormCanva/0.3 (preview de link local)"
)

// LinkPreview é o que o frontend guarda em content.preview. Image e Favicon
// são caminhos relativos ("media/<arquivo>") para a UI resolver pelo mediaBase
// desta execução — a porta do servidor local muda a cada abertura.
type LinkPreview struct {
	URL         string `json:"url"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Image       string `json:"image"`
	Favicon     string `json:"favicon"`
	FetchedAt   string `json:"fetchedAt"`
}

// previewHTTPClient é único para toda a operação: o timeout do client e o
// deadline do contexto somam no máximo ~6 s, mesmo quando há imagem + favicon.
var previewHTTPClient = &http.Client{Timeout: previewTimeout}

// FetchLinkPreview busca (ou lê do cache) o preview de rawURL.
// Só http/https; falha de rede vira erro e o cartão continua sem preview.
func (a *App) FetchLinkPreview(rawURL string) (LinkPreview, error) {
	u, err := parsePreviewURL(rawURL)
	if err != nil {
		return LinkPreview{}, err
	}
	if a.dataDir == "" {
		return LinkPreview{}, errors.New("armazenamento indisponível")
	}

	cachePath := a.previewCachePath(u.String())
	if cached, err := readPreviewCache(cachePath); err == nil {
		return cached, nil // offline: nem toca na rede
	}

	ctx, cancel := context.WithTimeout(context.Background(), previewTimeout)
	defer cancel()

	pageURL, doc, err := a.fetchPreviewHTML(ctx, u)
	if err != nil {
		return LinkPreview{}, err
	}

	meta := extractPreviewMeta(doc)
	if meta.title == "" && meta.description == "" && meta.image == "" {
		return LinkPreview{}, errors.New("não encontrei título nem imagem nesta página")
	}

	preview := LinkPreview{
		URL:         pageURL.String(),
		Title:       meta.title,
		Description: meta.description,
		FetchedAt:   time.Now().UTC().Format(time.RFC3339),
	}

	// Imagem e favicon são opcionais: se a busca falhar, o preview ainda serve.
	if image := resolvePreviewURL(pageURL, meta.image); image != "" {
		if rel, err := a.stashRemoteImage(ctx, image); err == nil {
			preview.Image = rel
		}
	}

	favicon := resolvePreviewURL(pageURL, meta.favicon)
	if favicon == "" {
		favicon = pageURL.ResolveReference(&url.URL{Path: "/favicon.ico"}).String()
	}
	if rel, err := a.stashRemoteImage(ctx, favicon); err == nil {
		preview.Favicon = rel
	}

	// Falha ao gravar o cache não invalida o preview já obtido.
	_ = writePreviewCache(cachePath, preview)
	return preview, nil
}

// parsePreviewURL normaliza e valida o endereço. A recusa é feita antes de
// qualquer acesso à rede (file://, javascript:, data:, ftp://…).
func parsePreviewURL(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return nil, errors.New("endereço inválido")
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
	default:
		return nil, fmt.Errorf("só links http(s) têm preview (recebi %q)", u.Scheme)
	}
	if u.Host == "" {
		return nil, errors.New("endereço inválido: falta o domínio")
	}
	return u, nil
}

func (a *App) previewCachePath(key string) string {
	sum := sha256.Sum256([]byte(key))
	return filepath.Join(a.dataDir, "previews", hex.EncodeToString(sum[:])+".json")
}

func readPreviewCache(path string) (LinkPreview, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return LinkPreview{}, err
	}
	var p LinkPreview
	if err := json.Unmarshal(raw, &p); err != nil {
		return LinkPreview{}, err
	}
	if p.URL == "" {
		return LinkPreview{}, errors.New("cache inválido")
	}
	return p, nil
}

func writePreviewCache(path string, p LinkPreview) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	raw, err := json.MarshalIndent(p, "", "  ")
	if err != nil {
		return err
	}
	// nome temporário único: duas buscas simultâneas da mesma URL não podem
	// compartilhar o mesmo .tmp
	tmp := path + "." + randomName() + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path) // no Windows substitui o destino
}

// fetchPreviewHTML baixa a página (truncada em 512 KB) e devolve o documento
// já parseado, junto com a URL final depois de redirecionamentos.
func (a *App) fetchPreviewHTML(ctx context.Context, u *url.URL) (*url.URL, *html.Node, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, nil, errors.New("endereço inválido")
	}
	req.Header.Set("User-Agent", previewUserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "pt-BR,pt;q=0.9,en;q=0.8")

	resp, err := previewHTTPClient.Do(req)
	if err != nil {
		return nil, nil, fmt.Errorf("não consegui acessar o link: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, nil, fmt.Errorf("o site respondeu %s", resp.Status)
	}

	doc, err := html.Parse(io.LimitReader(resp.Body, previewHTMLBytes))
	if err != nil {
		return nil, nil, fmt.Errorf("não consegui ler a página: %w", err)
	}

	final := resp.Request.URL
	if final == nil {
		final = u
	}
	return final, doc, nil
}

// stashRemoteImage baixa imagem/favicon (até 2 MB) e grava em media/,
// devolvendo o caminho relativo que o frontend resolve pelo mediaBase.
func (a *App) stashRemoteImage(ctx context.Context, rawURL string) (string, error) {
	u, err := parsePreviewURL(rawURL)
	if err != nil {
		return "", err
	}
	if a.mediaBase == "" {
		return "", errors.New("servidor de mídia indisponível")
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", previewUserAgent)

	resp, err := previewHTTPClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("imagem respondeu %s", resp.Status)
	}

	data, err := io.ReadAll(io.LimitReader(resp.Body, previewImageBytes+1))
	if err != nil {
		return "", err
	}
	if len(data) == 0 {
		return "", errors.New("imagem vazia")
	}
	if len(data) > previewImageBytes {
		return "", errors.New("imagem grande demais")
	}

	ext := previewImageExt(resp.Header.Get("Content-Type"), u.Path)
	return a.saveMedia("preview"+ext, data)
}

func previewImageExt(contentType, path string) string {
	switch strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0])) {
	case "image/png":
		return ".png"
	case "image/jpeg":
		return ".jpg"
	case "image/gif":
		return ".gif"
	case "image/webp":
		return ".webp"
	case "image/avif":
		return ".avif"
	case "image/svg+xml":
		return ".svg"
	case "image/x-icon", "image/vnd.microsoft.icon":
		return ".ico"
	}
	if ext := strings.ToLower(filepath.Ext(path)); len(ext) <= 10 {
		switch ext {
		case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".svg", ".ico", ".bmp":
			return ext
		}
	}
	return "" // saveMedia cai em .bin
}

// ---------- parsing do HTML ----------

type previewMeta struct {
	title       string
	description string
	image       string
	favicon     string
}

// extractPreviewMeta percorre o documento e aplica a ordem de preferência:
// og:title → twitter:title → <title>; og:description → meta description;
// og:image → twitter:image; <link rel="icon"> para o favicon.
func extractPreviewMeta(doc *html.Node) previewMeta {
	var ogTitle, twitterTitle, titleTag string
	var ogDesc, metaDesc string
	var ogImage, twitterImage string
	var icon string

	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.ElementNode {
			switch strings.ToLower(n.Data) {
			case "meta":
				content := cleanText(attrValue(n, "content"))
				if content != "" {
					switch metaKey(n) {
					case "og:title":
						if ogTitle == "" {
							ogTitle = content
						}
					case "twitter:title":
						if twitterTitle == "" {
							twitterTitle = content
						}
					case "og:description":
						if ogDesc == "" {
							ogDesc = content
						}
					case "description":
						if metaDesc == "" {
							metaDesc = content
						}
					case "og:image":
						if ogImage == "" {
							ogImage = content
						}
					case "twitter:image", "twitter:image:src":
						if twitterImage == "" {
							twitterImage = content
						}
					}
				}
			case "title":
				if titleTag == "" {
					titleTag = cleanText(nodeText(n))
				}
			case "link":
				if icon == "" && isIconRel(attrValue(n, "rel")) {
					if href := cleanText(attrValue(n, "href")); href != "" {
						icon = href
					}
				}
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(doc)

	return previewMeta{
		title:       firstNonEmpty(ogTitle, twitterTitle, titleTag),
		description: firstNonEmpty(ogDesc, metaDesc),
		image:       firstNonEmpty(ogImage, twitterImage),
		favicon:     icon,
	}
}

// metaKey prefere property (Open Graph); twitter usa name, então aceitamos os dois.
func metaKey(n *html.Node) string {
	if p := cleanText(attrValue(n, "property")); p != "" {
		return strings.ToLower(p)
	}
	return strings.ToLower(cleanText(attrValue(n, "name")))
}

func isIconRel(rel string) bool {
	for _, token := range strings.Fields(strings.ToLower(rel)) {
		if token == "icon" || strings.HasSuffix(token, "-icon") {
			return true
		}
	}
	return false
}

func attrValue(n *html.Node, key string) string {
	for _, a := range n.Attr {
		if strings.EqualFold(a.Key, key) {
			return a.Val
		}
	}
	return ""
}

func nodeText(n *html.Node) string {
	var b strings.Builder
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if n.Type == html.TextNode {
			b.WriteString(n.Data)
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
		}
	}
	walk(n)
	return b.String()
}

func cleanText(s string) string { return strings.Join(strings.Fields(s), " ") }

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if v != "" {
			return v
		}
	}
	return ""
}

// resolvePreviewURL resolve referências relativas contra a URL final da página.
func resolvePreviewURL(base *url.URL, raw string) string {
	if raw == "" {
		return ""
	}
	ref, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	return base.ResolveReference(ref).String()
}
