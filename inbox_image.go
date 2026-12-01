// Upgrade de captura: quando o clipboard é a URL de uma IMAGEM, baixa e coloca
// a imagem no Inbox (em vez de um cartão de link). Roda no atalho global.
package main

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	// formatos que sabemos medir (efeito colateral do registro)
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
)

const (
	// imageFetchTimeout é curto de propósito: o atalho não pode ficar pendurado.
	imageFetchTimeout = 12 * time.Second
	// imageFetchMax é o teto do download (imagem de print/meme cabe folgado).
	imageFetchMax = 25 << 20 // 25 MiB
	// caixa máxima do cartão de imagem no Inbox, em unidades de grade
	inboxImageMaxW = 110
	inboxImageMaxH = 80
)

// imageBoxFor replica no Go a regra do frontend (frontend/src/geometry.ts):
// tamanho natural em unidades de grade (1 unidade = 10 px), encolhido só quando
// passa da caixa, com piso de 6x4.
func imageBoxFor(pxW, pxH, maxW, maxH int) (w, h int) {
	if pxW < 1 {
		pxW = 1
	}
	if pxH < 1 {
		pxH = 1
	}
	scale := 1.0
	if f := float64(maxW*10) / float64(pxW); f < scale {
		scale = f
	}
	if f := float64(maxH*10) / float64(pxH); f < scale {
		scale = f
	}
	w = int(0.5 + float64(pxW)*scale/10)
	h = int(0.5 + float64(pxH)*scale/10)
	if w < 6 {
		w = 6
	}
	if h < 4 {
		h = 4
	}
	return w, h
}

// imageURLGuess diz se a URL "parece" imagem só pelo caminho. Serve para não
// baixar qualquer link por engano em caso de Content-Type duvidoso.
func imageURLGuess(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	switch strings.ToLower(path.Ext(u.Path)) {
	case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".avif":
		return true
	}
	return false
}

// downloadImage busca a URL e devolve os bytes + o tamanho em pixels. Só aceita
// http(s) e só quando o conteúdo é mesmo uma imagem que sabemos medir.
func downloadImage(rawURL string) (raw []byte, ext string, w, h int, err error) {
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, "", 0, 0, errors.New("url de imagem inválida")
	}

	client := &http.Client{Timeout: imageFetchTimeout}
	req, err := http.NewRequest(http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, "", 0, 0, err
	}
	// alguns servidores só entregam imagem com cara de navegador
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) StormCanva/1.0")
	req.Header.Set("Accept", "image/*,*/*;q=0.8")

	resp, err := client.Do(req)
	if err != nil {
		return nil, "", 0, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", 0, 0, fmt.Errorf("servidor respondeu %s", resp.Status)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, imageFetchMax))
	if err != nil {
		return nil, "", 0, 0, err
	}
	if len(body) == 0 {
		return nil, "", 0, 0, errors.New("imagem vazia")
	}

	ct := strings.ToLower(resp.Header.Get("Content-Type"))
	looksImage := strings.HasPrefix(ct, "image/") || imageURLGuess(u.String())

	cfg, format, decErr := image.DecodeConfig(bytes.NewReader(body))
	if decErr != nil {
		if looksImage {
			return nil, "", 0, 0, fmt.Errorf("não consegui ler a imagem: %w", decErr)
		}
		return nil, "", 0, 0, errors.New("o link não é uma imagem")
	}

	switch format {
	case "png":
		ext = ".png"
	case "jpeg":
		ext = ".jpg"
	case "gif":
		ext = ".gif"
	default:
		ext = "." + format
	}
	return body, ext, cfg.Width, cfg.Height, nil
}
