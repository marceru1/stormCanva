package main

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

func parseHTMLString(src string) (*html.Node, error) {
	return html.Parse(strings.NewReader(src))
}

// pngFake e icoFake não são imagens válidas: o preview só transporta bytes e
// o servidor de mídia serve o que estiver no disco.
var (
	pngFake = []byte("\x89PNG\r\n\x1a\nconteudo-de-teste")
	icoFake = []byte("\x00\x00\x01\x00icone-de-teste")
)

func TestFetchLinkPreviewExtractsRelativeMediaAndServesFromCache(t *testing.T) {
	a := newTestApp(t)

	var pageHits, imageHits, iconHits int
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/dir/page.html":
			pageHits++
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, `<!doctype html>
<html><head>
  <title>Título do documento</title>
  <meta property="og:title" content="Título OG &amp; mais">
  <meta property="og:description" content="Descrição   OG">
  <meta property="og:image" content="../img/cover.png">
  <link rel="icon" href="fav.ico">
</head><body>corpo</body></html>`)
		case "/img/cover.png":
			imageHits++
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngFake)
		case "/dir/fav.ico":
			iconHits++
			w.Header().Set("Content-Type", "image/x-icon")
			_, _ = w.Write(icoFake)
		default:
			http.NotFound(w, r)
		}
	}))

	page := ts.URL + "/dir/page.html"
	p, err := a.FetchLinkPreview(page)
	if err != nil {
		ts.Close()
		t.Fatalf("FetchLinkPreview: %v", err)
	}

	if p.URL != page {
		t.Fatalf("URL = %q, queria %q", p.URL, page)
	}
	if p.Title != "Título OG & mais" {
		t.Fatalf("Title = %q", p.Title)
	}
	if p.Description != "Descrição OG" {
		t.Fatalf("Description = %q", p.Description)
	}
	if !strings.HasPrefix(p.Image, "media/") {
		t.Fatalf("Image devia ser caminho relativo em media/, veio %q", p.Image)
	}
	if !strings.HasPrefix(p.Favicon, "media/") {
		t.Fatalf("Favicon devia ser caminho relativo em media/, veio %q", p.Favicon)
	}
	if p.FetchedAt == "" {
		t.Fatal("FetchedAt vazio")
	}
	if imageHits != 1 || iconHits != 1 {
		t.Fatalf("buscas de mídia: imagem=%d favicon=%d", imageHits, iconHits)
	}

	// A imagem foi para media/ e é servida pelo servidor local.
	res, err := http.Get(a.mediaBase + strings.TrimPrefix(p.Image, "media/"))
	if err != nil {
		t.Fatalf("GET imagem: %v", err)
	}
	body, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 200 || !bytes.Equal(body, pngFake) {
		t.Fatalf("imagem servida: status %d, %d bytes", res.StatusCode, len(body))
	}

	if _, err := os.Stat(a.previewCachePath(page)); err != nil {
		t.Fatalf("cache não gravado: %v", err)
	}

	// Fecha a rede: a segunda chamada tem que sair do cache e a imagem continua
	// disponível pelo servidor de mídia (é o modo offline).
	hitsBefore := pageHits
	ts.Close()

	p2, err := a.FetchLinkPreview(page)
	if err != nil {
		t.Fatalf("segunda chamada (cache): %v", err)
	}
	if p2 != p {
		t.Fatalf("cache divergente:\n  antes: %+v\n  depois: %+v", p, p2)
	}
	if pageHits != hitsBefore {
		t.Fatal("segunda chamada foi à rede com o cache presente")
	}

	res, err = http.Get(a.mediaBase + strings.TrimPrefix(p2.Image, "media/"))
	if err != nil {
		t.Fatalf("GET imagem offline: %v", err)
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("imagem offline: status %d", res.StatusCode)
	}
}

func TestFetchLinkPreviewTwitterAndTitleFallbacks(t *testing.T) {
	a := newTestApp(t)

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/post":
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, `<html><head>
  <title>Só o title</title>
  <meta name="twitter:title" content="Título do Twitter">
  <meta name="description" content="Descrição comum">
  <meta name="twitter:image" content="capa.png">
</head></html>`)
		case "/capa.png":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write(pngFake)
		case "/favicon.ico":
			w.Header().Set("Content-Type", "image/x-icon")
			_, _ = w.Write(icoFake)
		default:
			http.NotFound(w, r)
		}
	}))
	defer ts.Close()

	p, err := a.FetchLinkPreview(ts.URL + "/post")
	if err != nil {
		t.Fatalf("FetchLinkPreview: %v", err)
	}
	if p.Title != "Título do Twitter" {
		t.Fatalf("Title = %q (twitter:title devia vencer <title>)", p.Title)
	}
	if p.Description != "Descrição comum" {
		t.Fatalf("Description = %q", p.Description)
	}
	if p.Image == "" {
		t.Fatal("twitter:image relativo devia ter sido baixado")
	}
	if p.Favicon == "" {
		t.Fatal("sem <link rel=icon>, devia cair em /favicon.ico")
	}
}

func TestExtractPreviewMetaPrefersOgThenTwitterThenTitle(t *testing.T) {
	src := `<html><head>
  <title>Documento</title>
  <meta name="twitter:title" content="Twitter">
  <meta property="og:title" content="OG">
  <meta name="twitter:image" content="tw.png">
  <meta property="og:image" content="og.png">
  <meta name="description" content="meta desc">
  <meta property="og:description" content="og desc">
</head></html>`

	doc, err := parseHTMLString(src)
	if err != nil {
		t.Fatal(err)
	}
	m := extractPreviewMeta(doc)
	if m.title != "OG" || m.description != "og desc" || m.image != "og.png" {
		t.Fatalf("ordem de preferência errada: %+v", m)
	}

	src = `<html><head><title>  Várias
   linhas  </title></head></html>`
	doc, err = parseHTMLString(src)
	if err != nil {
		t.Fatal(err)
	}
	if got := extractPreviewMeta(doc).title; got != "Várias linhas" {
		t.Fatalf("title normalizado = %q", got)
	}
}

func TestFetchLinkPreviewRejectsNonHTTPSchemes(t *testing.T) {
	a := newTestApp(t)
	for _, bad := range []string{
		"file:///etc/passwd",
		"javascript:alert(1)",
		"data:text/html,<h1>oi</h1>",
		"ftp://example.com/x",
		"https://",
	} {
		if _, err := a.FetchLinkPreview(bad); err == nil {
			t.Fatalf("%q deveria ser recusado", bad)
		}
	}
}

func TestFetchLinkPreviewTruncatesHugeBody(t *testing.T) {
	a := newTestApp(t)

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/favicon.ico" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, `<html><head><title>Página gigante</title></head><body>`)
		_, _ = w.Write(bytes.Repeat([]byte("x"), 900<<10)) // 900 KB > limite de 512 KB
		fmt.Fprint(w, `</body></html>`)
	}))
	defer ts.Close()

	p, err := a.FetchLinkPreview(ts.URL + "/gigante")
	if err != nil {
		t.Fatalf("corpo grande não deveria falhar: %v", err)
	}
	if p.Title != "Página gigante" {
		t.Fatalf("Title = %q", p.Title)
	}
	if p.Favicon != "" {
		t.Fatalf("favicon 404 deveria ficar vazio, veio %q", p.Favicon)
	}
}

func TestFetchLinkPreviewNetworkFailureReturnsError(t *testing.T) {
	a := newTestApp(t)

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	page := ts.URL
	ts.Close() // servidor fora do ar

	if _, err := a.FetchLinkPreview(page); err == nil {
		t.Fatal("falha de rede deveria devolver erro")
	}
}

func TestFetchLinkPreviewPageWithoutMetadataFails(t *testing.T) {
	a := newTestApp(t)

	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/favicon.ico" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, `<html><body>sem título, descrição nem imagem</body></html>`)
	}))
	defer ts.Close()

	if _, err := a.FetchLinkPreview(ts.URL); err == nil {
		t.Fatal("página sem metadados deveria devolver erro amigável")
	}
}
