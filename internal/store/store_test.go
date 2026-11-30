package store

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// tempDir evita o cleanup estrito do t.TempDir no Windows (antivírus segura
// handles por alguns ms e o RemoveAll falha).
func tempDir(t *testing.T) string {
	t.Helper()
	dir, err := os.MkdirTemp("", "mesa-store-*")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(dir) })
	return dir
}

func TestCreateSaveLoadListDelete(t *testing.T) {
	dir := tempDir(t)
	s, err := New(dir)
	if err != nil {
		t.Fatalf("New: %v", err)
	}

	doc, err := s.Create("  Meu quadro  ")
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if doc.Title != "Meu quadro" {
		t.Fatalf("título deveria ser aparado, veio %q", doc.Title)
	}
	if doc.ID == "" || len(doc.ID) != 36 {
		t.Fatalf("id inesperado: %q", doc.ID)
	}
	if doc.Elements == nil {
		t.Fatal("elements deveria ser [] e não nil")
	}

	loaded, err := s.Load(doc.ID)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if loaded.Title != doc.Title || loaded.ID != doc.ID {
		t.Fatal("Load não devolveu o documento criado")
	}

	doc.Elements = []any{
		map[string]any{"id": "e1", "type": "card", "x": 12, "y": 8, "content": map[string]any{"text": "olá"}},
	}
	doc.Title = "Depois"
	meta, err := s.Save(doc)
	if err != nil {
		t.Fatalf("Save: %v", err)
	}
	if meta.Elements != 1 {
		t.Fatalf("meta.Elements = %d, queria 1", meta.Elements)
	}

	again, err := s.Load(doc.ID)
	if err != nil {
		t.Fatalf("Load 2: %v", err)
	}
	if len(again.Elements) != 1 {
		t.Fatalf("elementos = %d, queria 1", len(again.Elements))
	}
	if again.UpdatedAt == "" || again.CreatedAt == "" {
		t.Fatal("timestamps deveriam ser preenchidos")
	}
	if _, err := os.Stat(filepath.Join(dir, "boards", doc.ID+".json")); err != nil {
		t.Fatalf("arquivo do quadro não existe: %v", err)
	}

	list, err := s.List()
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(list) != 1 || list[0].ID != doc.ID {
		t.Fatalf("List devolveu %d itens", len(list))
	}

	if err := s.Delete(doc.ID); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if _, err := s.Load(doc.ID); err == nil {
		t.Fatal("Load deveria falhar depois do Delete")
	}
}

func TestInvalidIDIsRejected(t *testing.T) {
	s, err := New(tempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"", "..", "../../etc/passwd", "abc", "12345678-1234-1234-1234-12345678901"} {
		if _, err := s.Load(id); err == nil {
			t.Fatalf("id %q deveria ser rejeitado", id)
		}
	}
}

func TestImportExport(t *testing.T) {
	dir := tempDir(t)
	s, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}

	doc, err := s.Create("Original")
	if err != nil {
		t.Fatal(err)
	}
	doc.Elements = []any{map[string]any{"id": "a", "type": "card"}}
	if _, err := s.Save(doc); err != nil {
		t.Fatal(err)
	}

	exported := filepath.Join(dir, "export.json")
	if err := s.ExportTo(doc.ID, exported); err != nil {
		t.Fatalf("ExportTo: %v", err)
	}

	meta, err := s.ImportFrom(exported)
	if err != nil {
		t.Fatalf("ImportFrom: %v", err)
	}
	if meta.ID == doc.ID {
		t.Fatal("a importação deve criar um id novo")
	}
	imported, err := s.Load(meta.ID)
	if err != nil {
		t.Fatalf("Load importado: %v", err)
	}
	if len(imported.Elements) != 1 || imported.Title != "Original" {
		t.Fatalf("importado veio errado: %+v", imported)
	}

	// arquivo que não é quadro
	bad := filepath.Join(dir, "bad.json")
	if err := os.WriteFile(bad, []byte(`{"hello":true}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ImportFrom(bad); err == nil {
		t.Fatal("importar JSON sem elementos deveria falhar")
	}
}

func TestPruneMediaKeepsReferencedAndFresh(t *testing.T) {
	dir := tempDir(t)
	s, err := New(dir)
	if err != nil {
		t.Fatal(err)
	}
	media := filepath.Join(dir, "media")
	if err := os.MkdirAll(media, 0o755); err != nil {
		t.Fatal(err)
	}

	doc, err := s.Create("com imagem")
	if err != nil {
		t.Fatal(err)
	}
	const referenced = "aaaaaaaaaaaaaaaaaaaaaaaa.png"
	doc.Elements = []any{
		map[string]any{"id": "img", "type": "image", "content": map[string]any{"url": "media/" + referenced}},
	}
	if _, err := s.Save(doc); err != nil {
		t.Fatal(err)
	}

	now := time.Now()
	old := now.Add(-48 * time.Hour)
	files := map[string]time.Time{
		referenced:                     old, // referenciada: fica
		"bbbbbbbbbbbbbbbbbbbbbbbb.png": old, // órfã antiga: sai
		"cccccccccccccccccccccccc.png": now, // órfã recente: fica
		"nao-e-nosso.txt":              old, // nome estranho: intocável
	}
	for name, mt := range files {
		p := filepath.Join(media, name)
		if err := os.WriteFile(p, []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(p, mt, mt); err != nil {
			t.Fatal(err)
		}
	}

	removed, err := s.PruneMedia(media, 24*time.Hour, now)
	if err != nil {
		t.Fatalf("PruneMedia: %v", err)
	}
	if removed != 1 {
		t.Fatalf("removeu %d arquivo(s), queria 1", removed)
	}
	for _, keep := range []string{referenced, "cccccccccccccccccccccccc.png", "nao-e-nosso.txt"} {
		if _, err := os.Stat(filepath.Join(media, keep)); err != nil {
			t.Fatalf("%s não deveria ter sido apagado: %v", keep, err)
		}
	}
	orphan := filepath.Join(media, "bbbbbbbbbbbbbbbbbbbbbbbb.png")
	if _, err := os.Stat(orphan); !os.IsNotExist(err) {
		t.Fatal("órfã antiga deveria ter sido apagada")
	}
}

func TestPruneMediaMissingDirIsNoop(t *testing.T) {
	s, err := New(tempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	removed, err := s.PruneMedia(filepath.Join(s.DataDir(), "sem-media"), time.Hour, time.Now())
	if err != nil || removed != 0 {
		t.Fatalf("removed=%d err=%v, queria 0 e nil", removed, err)
	}
}

func TestSaveKeepsElementsOpaque(t *testing.T) {
	s, err := New(tempDir(t))
	if err != nil {
		t.Fatal(err)
	}
	doc, _ := s.Create("x")
	doc.Elements = []any{
		map[string]any{"id": "1", "type": "image", "content": map[string]any{"url": "http://127.0.0.1:1/a.png", "w": 3}},
	}
	if _, err := s.Save(doc); err != nil {
		t.Fatal(err)
	}
	back, err := s.Load(doc.ID)
	if err != nil {
		t.Fatal(err)
	}
	el, ok := back.Elements[0].(map[string]any)
	if !ok {
		t.Fatal("elemento deveria voltar como objeto")
	}
	content, ok := el["content"].(map[string]any)
	if !ok || content["url"] != "http://127.0.0.1:1/a.png" {
		t.Fatalf("conteúdo alterado no roundtrip: %+v", el["content"])
	}
}
