// Persistência local: um arquivo JSON por quadro, escrita atômica e backup.
// O payload dos elementos é tratado como opaco ([]any) — o Go não precisa
// conhecer o modelo do frontend, só o envelope.
package store

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

var idPattern = regexp.MustCompile(`^[0-9a-fA-F-]{36}$`)

// mediaNamePattern reconhece só os nomes que o app gera (12 bytes em hex + ext).
var mediaNamePattern = regexp.MustCompile(`^[0-9a-f]{24}\.[a-z0-9]{1,10}$`)

type BoardMeta struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Seq       int64  `json:"seq"`
	UpdatedAt string `json:"updatedAt"`
	Elements  int    `json:"elements,omitempty"`
}

type BoardDoc struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Seq       int64  `json:"seq"`
	Elements  []any  `json:"elements"`
	CreatedAt string `json:"createdAt,omitempty"`
	UpdatedAt string `json:"updatedAt,omitempty"`
}

type Store struct {
	dir string // <userData>/mesa
}

func New(dataDir string) (*Store, error) {
	s := &Store{dir: dataDir}
	if err := os.MkdirAll(s.boardsDir(), 0o755); err != nil {
		return nil, err
	}
	return s, nil
}

func (s *Store) DataDir() string   { return s.dir }
func (s *Store) boardsDir() string { return filepath.Join(s.dir, "boards") }

func (s *Store) path(id string) (string, error) {
	if !idPattern.MatchString(id) {
		return "", errors.New("id inválido")
	}
	return filepath.Join(s.boardsDir(), strings.ToLower(id)+".json"), nil
}

func newID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		// fallback improvável: ainda precisa ser único
		return fmt.Sprintf("%d-0000-4000-8000-000000000000", time.Now().UnixNano())
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	h := hex.EncodeToString(b)
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
}

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func writeAtomic(file string, data []byte) error {
	tmp := file + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if old, err := os.ReadFile(file); err == nil {
		_ = os.WriteFile(file+".bak", old, 0o644)
	}
	return os.Rename(tmp, file)
}

func (s *Store) List() ([]BoardMeta, error) {
	entries, err := os.ReadDir(s.boardsDir())
	if err != nil {
		return nil, err
	}
	out := make([]BoardMeta, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(s.boardsDir(), e.Name()))
		if err != nil {
			continue
		}
		var doc BoardDoc
		if err := json.Unmarshal(raw, &doc); err != nil {
			continue
		}
		out = append(out, BoardMeta{
			ID:        doc.ID,
			Title:     doc.Title,
			Seq:       doc.Seq,
			UpdatedAt: doc.UpdatedAt,
			Elements:  len(doc.Elements),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt > out[j].UpdatedAt })
	return out, nil
}

func (s *Store) Create(title string) (BoardDoc, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		title = "Novo quadro"
	}
	if len([]rune(title)) > 120 {
		title = string([]rune(title)[:120])
	}
	ts := now()
	doc := BoardDoc{
		ID:        newID(),
		Title:     title,
		Seq:       0,
		Elements:  []any{},
		CreatedAt: ts,
		UpdatedAt: ts,
	}
	file, _ := s.path(doc.ID)
	data, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return BoardDoc{}, err
	}
	if err := writeAtomic(file, data); err != nil {
		return BoardDoc{}, err
	}
	return doc, nil
}

func (s *Store) Load(id string) (BoardDoc, error) {
	file, err := s.path(id)
	if err != nil {
		return BoardDoc{}, err
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		return BoardDoc{}, fmt.Errorf("quadro não encontrado: %w", err)
	}
	var doc BoardDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		return BoardDoc{}, err
	}
	if doc.Elements == nil {
		doc.Elements = []any{}
	}
	return doc, nil
}

// Save recebe o documento inteiro vindo do renderer (fonte da verdade visual)
// e o normaliza: título truncado, timestamps, elementos sempre array.
func (s *Store) Save(doc BoardDoc) (BoardMeta, error) {
	file, err := s.path(doc.ID)
	if err != nil {
		return BoardMeta{}, err
	}
	title := strings.TrimSpace(doc.Title)
	if title == "" {
		title = "Sem título"
	}
	if len([]rune(title)) > 120 {
		title = string([]rune(title)[:120])
	}
	doc.Title = title
	doc.UpdatedAt = now()
	if doc.CreatedAt == "" {
		doc.CreatedAt = doc.UpdatedAt
	}
	if doc.Elements == nil {
		doc.Elements = []any{}
	}
	data, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return BoardMeta{}, err
	}
	if err := writeAtomic(file, data); err != nil {
		return BoardMeta{}, err
	}
	return BoardMeta{ID: doc.ID, Title: doc.Title, Seq: doc.Seq, UpdatedAt: doc.UpdatedAt, Elements: len(doc.Elements)}, nil
}

func (s *Store) Delete(id string) error {
	file, err := s.path(id)
	if err != nil {
		return err
	}
	return os.Remove(file)
}

// ImportFrom lê um arquivo exportado, valida o formato e cria um quadro novo
// com id próprio (nunca sobrescreve o original).
func (s *Store) ImportFrom(path string) (BoardMeta, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return BoardMeta{}, err
	}
	var incoming BoardDoc
	if err := json.Unmarshal(raw, &incoming); err != nil {
		return BoardMeta{}, errors.New("arquivo não é um JSON válido")
	}
	if incoming.Elements == nil {
		return BoardMeta{}, errors.New("arquivo não é um quadro do mesa")
	}

	ts := now()
	doc := BoardDoc{
		ID:        newID(),
		Title:     incoming.Title,
		Seq:       incoming.Seq,
		Elements:  incoming.Elements,
		CreatedAt: ts,
		UpdatedAt: ts,
	}
	file, _ := s.path(doc.ID)
	data, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return BoardMeta{}, err
	}
	if err := writeAtomic(file, data); err != nil {
		return BoardMeta{}, err
	}
	return BoardMeta{ID: doc.ID, Title: doc.Title, Seq: doc.Seq, UpdatedAt: doc.UpdatedAt, Elements: len(doc.Elements)}, nil
}

// PruneMedia apaga de mediaDir arquivos antigos que nenhum quadro referencia.
// Conservador de propósito: só toca em nomes com a cara dos arquivos que o app
// grava, exige idade maior que maxAge e, se não conseguir ler qualquer arquivo
// de boards/ (inclusive .bak/.tmp), aborta sem apagar nada.
func (s *Store) PruneMedia(mediaDir string, maxAge time.Duration, now time.Time) (int, error) {
	entries, err := os.ReadDir(mediaDir)
	if err != nil {
		if os.IsNotExist(err) {
			return 0, nil
		}
		return 0, err
	}

	boardEntries, err := os.ReadDir(s.boardsDir())
	if err != nil {
		return 0, err
	}
	var refs strings.Builder
	for _, b := range boardEntries {
		if b.IsDir() {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(s.boardsDir(), b.Name()))
		if err != nil {
			return 0, err
		}
		refs.Write(raw)
	}
	content := refs.String()

	cutoff := now.Add(-maxAge)
	removed := 0
	for _, e := range entries {
		if e.IsDir() || !mediaNamePattern.MatchString(e.Name()) {
			continue
		}
		info, err := e.Info()
		if err != nil || !info.Mode().IsRegular() || !info.ModTime().Before(cutoff) {
			continue
		}
		if strings.Contains(content, e.Name()) {
			continue // em uso: nunca apaga
		}
		if err := os.Remove(filepath.Join(mediaDir, e.Name())); err != nil {
			continue
		}
		removed++
	}
	return removed, nil
}

func (s *Store) ExportTo(id, path string) error {
	file, err := s.path(id)
	if err != nil {
		return err
	}
	raw, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	return os.WriteFile(path, raw, 0o644)
}
