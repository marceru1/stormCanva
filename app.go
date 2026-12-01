package main

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"

	"stormcanva/internal/store"
)

// mediaMaxAge é a idade mínima para a limpeza de mídia órfã no startup.
const mediaMaxAge = 24 * time.Hour

// App é o que o frontend vê: cada método exportado vira uma função em window.go.main.App.
type App struct {
	ctx       context.Context
	dataDir   string
	mediaDir  string
	mediaBase string
	board     *store.Store

	// boardMu serializa a leitura/gravação do quadro aberto com a recarga do
	// Inbox feita pela captura (ver captureToInbox em inbox.go).
	boardMu     sync.Mutex
	openBoardID string

	// captureMu garante uma captura por vez (clipboard + print).
	captureMu sync.Mutex

	// hotkeyMu protege o ponteiro do atalho global entre startup e beforeClose.
	hotkeyMu sync.Mutex
	hotkey   *hotkeyManager
}

func NewApp() *App { return &App{} }

// startup: chamado pelo Wails quando a janela abre.
func (a *App) startup(ctx context.Context) {
	a.ctx = ctx

	base, err := os.UserConfigDir()
	if err != nil || base == "" {
		base, _ = os.UserHomeDir()
	}
	if err := a.initAt(filepath.Join(base, "mesa")); err != nil {
		fmt.Println("[mesa] falha ao iniciar:", err)
		return
	}
	if removed, err := a.board.PruneMedia(a.mediaDir, mediaMaxAge, time.Now()); err != nil {
		fmt.Println("[mesa] limpeza de mídia ignorada:", err)
	} else if removed > 0 {
		fmt.Printf("[mesa] %d arquivo(s) de mídia órfão(s) removido(s)\n", removed)
	}
	fmt.Printf("[mesa] dados em %s\n", a.dataDir)
	a.startHotkey()
}

// flushGrace é o tempo máximo que o fechamento espera pelo flush do renderer.
const flushGrace = 150 * time.Millisecond

// beforeClose dá ao renderer a chance de gravar a última edição antes de a
// janela sumir: o transporte do frontend grava com debounce (~250ms), então
// fechar logo após editar pode perder a gravação. WindowExecJS apenas enfileira
// a chamada (não devolve resultado), por isso esperamos um tempo fixo e curto —
// limite duro que nunca trava o fechamento se o JS não responder.
func (a *App) beforeClose(_ context.Context) bool {
	// larga o atalho global antes de a janela sumir
	a.stopHotkey()
	if a.ctx != nil {
		runtime.WindowExecJS(a.ctx, "window.__mesaFlush && window.__mesaFlush()")
		time.Sleep(flushGrace)
	}
	return true
}

// initAt separa a inicialização do ciclo de vida do Wails: dá para testar
// armazenamento e servidor de mídia sem abrir janela.
func (a *App) initAt(dir string) error {
	a.dataDir = dir
	a.mediaDir = filepath.Join(dir, "media")

	if err := os.MkdirAll(a.mediaDir, 0o755); err != nil {
		return err
	}
	st, err := store.New(dir)
	if err != nil {
		return err
	}
	a.board = st
	a.startMediaServer()
	return nil
}

// startMediaServer serve os arquivos importados (arrastar/colar) por HTTP local.
// Fica em 127.0.0.1 com porta aleatória; não expõe nada na rede.
func (a *App) startMediaServer() {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		fmt.Println("[mesa] servidor de mídia desativado:", err)
		return
	}
	mux := http.NewServeMux()
	files := http.FileServer(http.Dir(a.mediaDir))
	// CORS liberado: é localhost e o export precisa ler as imagens via fetch
	// para embutir como data URL (senão o canvas fica contaminado).
	mux.Handle("/media/", http.StripPrefix("/media/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		files.ServeHTTP(w, r)
	})))
	a.mediaBase = "http://" + ln.Addr().String() + "/media/"
	go func() {
		if err := http.Serve(ln, mux); err != nil {
			fmt.Println("[mesa] servidor de mídia encerrado:", err)
		}
	}()
}

// ---------- quadros ----------

func (a *App) ListBoards() ([]store.BoardMeta, error) {
	if a.board == nil {
		return nil, errors.New("armazenamento indisponível")
	}
	return a.board.List()
}

func (a *App) CreateBoard(title string) (store.BoardDoc, error) {
	if a.board == nil {
		return store.BoardDoc{}, errors.New("armazenamento indisponível")
	}
	return a.board.Create(title)
}

func (a *App) LoadBoard(id string) (store.BoardDoc, error) {
	if a.board == nil {
		return store.BoardDoc{}, errors.New("armazenamento indisponível")
	}
	// A captura do Inbox usa o mesmo mutex: ou ela termina antes (e o quadro
	// aberto já vem com os elementos novos), ou o Inbox é dado como aberto e a
	// captura é ignorada — nunca uma gravação por cima da outra.
	a.boardMu.Lock()
	defer a.boardMu.Unlock()
	doc, err := a.board.Load(id)
	if err != nil {
		return store.BoardDoc{}, err
	}
	a.openBoardID = id
	return doc, nil
}

func (a *App) SaveBoard(doc store.BoardDoc) (store.BoardMeta, error) {
	if a.board == nil {
		return store.BoardMeta{}, errors.New("armazenamento indisponível")
	}
	return a.board.Save(doc)
}

func (a *App) DeleteBoard(id string) error {
	if a.board == nil {
		return errors.New("armazenamento indisponível")
	}
	return a.board.Delete(id)
}

func (a *App) ExportBoard(id string) (string, error) {
	if a.board == nil {
		return "", errors.New("armazenamento indisponível")
	}
	doc, err := a.board.Load(id)
	if err != nil {
		return "", err
	}
	suggested := sanitizeFileName(doc.Title) + ".mesa.json"
	path, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "Exportar quadro",
		DefaultFilename: suggested,
		Filters:         []runtime.FileFilter{{DisplayName: "Quadro mesa", Pattern: "*.json"}},
	})
	if err != nil || path == "" {
		return "", nil // cancelado
	}
	if err := a.board.ExportTo(id, path); err != nil {
		return "", err
	}
	return path, nil
}

// SaveFileBytes abre o diálogo de salvar e grava os bytes (export de PNG/PDF/MD).
func (a *App) SaveFileBytes(defaultName string, data []byte) (string, error) {
	path, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "Exportar",
		DefaultFilename: defaultName,
	})
	if err != nil || path == "" {
		return "", nil // cancelado
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return "", err
	}
	return path, nil
}

func (a *App) ImportBoard() (*store.BoardMeta, error) {
	if a.board == nil {
		return nil, errors.New("armazenamento indisponível")
	}
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title:   "Importar quadro",
		Filters: []runtime.FileFilter{{DisplayName: "Quadro mesa", Pattern: "*.json"}},
	})
	if err != nil || path == "" {
		return nil, nil // cancelado
	}
	meta, err := a.board.ImportFrom(path)
	if err != nil {
		return nil, err
	}
	return &meta, nil
}

// ---------- mídia ----------

// saveMedia grava bytes em <dados>/media e devolve a URL local.
func (a *App) saveMedia(name string, raw []byte) (string, error) {
	if a.mediaBase == "" {
		return "", errors.New("servidor de mídia indisponível")
	}
	ext := strings.ToLower(filepath.Ext(name))
	if len(ext) > 10 {
		ext = ""
	}
	if ext == "" {
		ext = ".bin"
	}
	file := randomName() + ext
	if err := os.WriteFile(filepath.Join(a.mediaDir, file), raw, 0o644); err != nil {
		return "", err
	}
	// caminho relativo: a porta do servidor muda a cada execução
	return "media/" + file, nil
}

// MediaBase devolve a URL do servidor de mídia desta execução.
// O frontend junta com o caminho relativo guardado no elemento.
func (a *App) MediaBase() string { return a.mediaBase }

// AddMedia recebe o arquivo em base64 (string) — usado por arrastar/colar.
func (a *App) AddMedia(name string, dataBase64 string) (string, error) {
	if i := strings.Index(dataBase64, ","); strings.HasPrefix(dataBase64, "data:") && i > 0 {
		dataBase64 = dataBase64[i+1:]
	}
	raw, err := base64.StdEncoding.DecodeString(dataBase64)
	if err != nil {
		return "", fmt.Errorf("base64 inválido: %w", err)
	}
	return a.saveMedia(name, raw)
}

// PickImage abre o seletor de arquivos e importa PNG/JPEG/WebP/GIF do disco.
func (a *App) PickImage() (string, error) {
	if a.ctx == nil {
		return "", errors.New("app não iniciado")
	}
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "Importar imagem",
		Filters: []runtime.FileFilter{
			{DisplayName: "Imagens (PNG, JPEG, WebP, GIF)", Pattern: "*.png;*.jpg;*.jpeg;*.webp;*.gif"},
		},
	})
	if err != nil || path == "" {
		return "", nil // cancelado
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}
	return a.saveMedia(filepath.Base(path), raw)
}

// ---------- app ----------

func (a *App) DataDir() string { return a.dataDir }

func (a *App) RevealDataDir() {
	if a.dataDir == "" {
		return
	}
	_ = exec.Command("explorer.exe", a.dataDir).Start()
}

func (a *App) OpenExternal(url string) error {
	lower := strings.ToLower(url)
	if !strings.HasPrefix(lower, "http://") && !strings.HasPrefix(lower, "https://") {
		return errors.New("só http(s)")
	}
	runtime.BrowserOpenURL(a.ctx, url)
	return nil
}

func (a *App) Quit() {
	runtime.Quit(a.ctx)
}

// ---------- util ----------

func sanitizeFileName(title string) string {
	if strings.TrimSpace(title) == "" {
		return "quadro"
	}
	var b strings.Builder
	for _, r := range title {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_', r == ' ':
			b.WriteRune(r)
		default:
			if r > 127 {
				b.WriteRune(r) // acentos valem em nome de arquivo no Windows
			} else {
				b.WriteRune('_')
			}
		}
	}
	return strings.TrimSpace(b.String())
}
