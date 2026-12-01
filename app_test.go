package main

import (
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
)

func tempDir(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("", "mesa-app-*")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}

func newTestApp(t *testing.T) *App {
	t.Helper()
	a := NewApp()
	if err := a.initAt(tempDir(t)); err != nil {
		t.Fatalf("initAt: %v", err)
	}
	return a
}

func TestBeforeCloseReleasesWindowWithoutContext(t *testing.T) {
	a := newTestApp(t) // initAt não define a.ctx (não há janela)
	if !a.beforeClose(context.Background()) {
		t.Fatal("beforeClose deveria liberar o fechamento")
	}
}

func TestAddMediaWritesAndServes(t *testing.T) {
	a := newTestApp(t)
	payload := []byte("\x89PNG\r\n\x1a\nconteudo-falso")
	b64 := base64.StdEncoding.EncodeToString(payload)

	url, err := a.AddMedia("foto.png", b64)
	if err != nil {
		t.Fatalf("AddMedia: %v", err)
	}
	if !strings.HasPrefix(url, "media/") {
		t.Fatalf("caminho inesperado: %s", url)
	}

	res, err := http.Get(a.mediaBase + strings.TrimPrefix(url, "media/"))
	if err != nil {
		t.Fatalf("GET %s: %v", url, err)
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatalf("status %d", res.StatusCode)
	}
	body, _ := io.ReadAll(res.Body)
	if string(body) != string(payload) {
		t.Fatalf("bytes divergentes: %q", body)
	}
}

func TestAddMediaRejectsBadBase64(t *testing.T) {
	a := newTestApp(t)
	if _, err := a.AddMedia("x.png", "não é base64!!!"); err == nil {
		t.Fatal("base64 inválido deveria falhar")
	}
}

func TestAddMediaAcceptsDataURI(t *testing.T) {
	a := newTestApp(t)
	raw := base64.StdEncoding.EncodeToString([]byte("abc"))
	url, err := a.AddMedia("x.txt", "data:text/plain;base64,"+raw)
	if err != nil {
		t.Fatalf("data URI: %v", err)
	}
	res, err := http.Get(a.mediaBase + strings.TrimPrefix(url, "media/"))
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if string(body) != "abc" {
		t.Fatalf("corpo = %q", body)
	}
}

func TestMediaServerAllowsCorsForExport(t *testing.T) {
	a := newTestApp(t)
	url, err := a.AddMedia("foto.png", base64.StdEncoding.EncodeToString([]byte("png")))
	if err != nil {
		t.Fatalf("AddMedia: %v", err)
	}
	res, err := http.Get(a.mediaBase + strings.TrimPrefix(url, "media/"))
	if err != nil {
		t.Fatalf("GET %s: %v", url, err)
	}
	defer res.Body.Close()
	// o rasterizador do export lê as imagens via fetch e embute como data URL
	if got := res.Header.Get("Access-Control-Allow-Origin"); got != "*" {
		t.Fatalf("Access-Control-Allow-Origin = %q, esperava *", got)
	}
}

func TestMediaServerDoesNotEscapeDir(t *testing.T) {
	a := newTestApp(t)
	base := strings.TrimSuffix(a.mediaBase, "/media/")
	res, err := http.Get(base + "/media/../../etc/passwd")
	if err != nil {
		return // recusa na conexão também serve
	}
	defer res.Body.Close()
	if res.StatusCode == 200 {
		t.Fatal("servidor de mídia serviu caminho fora da pasta")
	}
}

func TestAddMediaAcceptsPngAndJpeg(t *testing.T) {
	a := newTestApp(t)

	for _, name := range []string{"Foto.JPG", "print.png", "imagem.jpeg"} {
		url, err := a.AddMedia(name, base64.StdEncoding.EncodeToString([]byte("bytes-de-"+name)))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		res, err := http.Get(a.mediaBase + strings.TrimPrefix(url, "media/"))
		if err != nil {
			t.Fatalf("%s: GET %v", name, err)
		}
		body, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if res.StatusCode != 200 || len(body) == 0 {
			t.Fatalf("%s: status %d, %d bytes", name, res.StatusCode, len(body))
		}
		if ct := res.Header.Get("Content-Type"); !strings.HasPrefix(ct, "image/") {
			t.Fatalf("%s: content-type inesperado %q", name, ct)
		}
	}
}
