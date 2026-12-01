// Testes do upgrade "link de imagem → imagem no Inbox".
package main

import (
	"bytes"
	"image"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestImageBoxForKeepsNaturalSizeAndCaps(t *testing.T) {
	cases := []struct {
		pxW, pxH, maxW, maxH int
		wantW, wantH         int
	}{
		{1200, 800, 110, 80, 110, 73},  // 1 unidade = 10 px; cabe na largura? não: encolhe pela largura
		{300, 200, 110, 80, 30, 20},    // pequena não amplia
		{8000, 6000, 110, 80, 107, 80}, // enorme encolhe pela altura (proporção 1.33)
		{8, 8, 110, 80, 6, 4},          // respeita o piso
	}
	for _, c := range cases {
		w, h := imageBoxFor(c.pxW, c.pxH, c.maxW, c.maxH)
		if w != c.wantW || h != c.wantH {
			t.Errorf("imageBoxFor(%d,%d) = %dx%d, queria %dx%d", c.pxW, c.pxH, w, h, c.wantW, c.wantH)
		}
	}
}

func TestImageURLGuess(t *testing.T) {
	sim := []string{
		"https://x.com/a.png",
		"https://x.com/a.JPG?w=200",
		"http://x.com/foto.jpeg",
		"https://x.com/b.webp",
	}
	for _, u := range sim {
		if !imageURLGuess(u) {
			t.Errorf("%s devia parecer imagem", u)
		}
	}
	nao := []string{"https://x.com/", "https://x.com/doc.pdf", "https://x.com/pagina?id=1", "nao é url"}
	for _, u := range nao {
		if imageURLGuess(u) {
			t.Errorf("%s NÃO devia parecer imagem", u)
		}
	}
}

// pngDeTeste gera um PNG pequeno para servir no httptest.
func pngDeTeste(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for x := 0; x < w; x++ {
		img.Set(x, 0, color.RGBA{R: 244, G: 81, B: 28, A: 255})
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("png: %v", err)
	}
	return buf.Bytes()
}

func TestDownloadImageAceitaPNG(t *testing.T) {
	raw := pngDeTeste(t, 40, 20)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "image/png")
		_, _ = w.Write(raw)
	}))
	defer srv.Close()

	got, ext, w, h, err := downloadImage(srv.URL + "/foto")
	if err != nil {
		t.Fatalf("erro inesperado: %v", err)
	}
	if !bytes.Equal(got, raw) {
		t.Error("bytes baixados diferente do servido")
	}
	if ext != ".png" || w != 40 || h != 20 {
		t.Errorf("ext=%q w=%d h=%d, queria .png 40 20", ext, w, h)
	}
}

func TestDownloadImageRecusaPaginaHTML(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<html>não é imagem</html>"))
	}))
	defer srv.Close()

	if _, _, _, _, err := downloadImage(srv.URL + "/pagina"); err == nil {
		t.Fatal("devia recusar conteúdo que não é imagem")
	}
}

func TestDownloadImageRecusaEsquemaEstranho(t *testing.T) {
	if _, _, _, _, err := downloadImage("file:///C:/segredo.png"); err == nil {
		t.Fatal("devia recusar esquema que não é http(s)")
	}
}

func TestToastMessage(t *testing.T) {
	if got := toastMessage("texto", true); got != "Inbox: print + texto salvos" {
		t.Errorf("texto+print: %q", got)
	}
	if got := toastMessage("imagem", false); got != "Inbox: imagem salvo" {
		t.Errorf("imagem: %q", got)
	}
	if got := toastMessage("", true); got != "Inbox: print salvo" {
		t.Errorf("só print: %q", got)
	}
	if got := toastMessage("", false); got != "Inbox: nada salvo" {
		t.Errorf("nada: %q", got)
	}
}
