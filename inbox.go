// Captura rápida para o quadro "Inbox": texto do clipboard + print da tela.
// É o que o atalho global chama (ver hotkey.go).
package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	"image/png"
	"math"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
	"unsafe"

	"git.sr.ht/~jackmordaunt/go-toast/v2"
	"github.com/kbinani/screenshot"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.design/x/clipboard"
	"golang.org/x/sys/windows"

	"stormcanva/internal/store"
)

const (
	// inboxTitle é o nome procurado sem diferenciar maiúsculas.
	inboxTitle = "Inbox"
	// inboxColumnX é o x fixo da pilha do Inbox, em unidades de grade.
	inboxColumnX = 10
	// inboxGap é a folga entre um cartão e o próximo.
	inboxGap = 2
	// clipMaxRunes é o teto do texto que vem do clipboard.
	clipMaxRunes = 4000
	// cardWidth é a largura do cartão de texto, igual ao padrão do frontend.
	cardWidth = 26
	// linkHeight é a altura fixa de um cartão de link (site + título).
	linkHeight = 12
	// cardMaxHeight limita o cartão de texto estimado: texto maior fica
	// cortado pelo overflow do próprio cartão.
	cardMaxHeight = 80
)

// Rect é a caixa de um elemento em unidades de grade — o mínimo para empilhar.
type Rect struct{ X, Y, W, H int }

// inboxPosition devolve onde a próxima captura começa: coluna fixa à esquerda e
// logo abaixo do elemento mais baixo que já está no Inbox. O primeiro cartão de
// um Inbox vazio cai em y=gap.
func inboxPosition(existing []Rect) (x, y int) {
	maxBottom := 0
	for _, r := range existing {
		if bottom := r.Y + r.H; bottom > maxBottom {
			maxBottom = bottom
		}
	}
	return inboxColumnX, maxBottom + inboxGap
}

// inboxTitleMatch acha o quadro "Inbox" sem diferenciar maiúsculas e devolve o
// título como está gravado (o chamador usa isso para localizar o id).
func inboxTitleMatch(titles []string) (string, bool) {
	for _, t := range titles {
		if strings.EqualFold(strings.TrimSpace(t), inboxTitle) {
			return t, true
		}
	}
	return "", false
}

// clipboardElement traduz o texto do clipboard no elemento que vai para o
// Inbox: URL http(s) vira link; o resto vira cartão de texto. Texto vazio (ou
// só espaços) não vira elemento nenhum — o print ainda pode ser salvo.
func clipboardElement(text string) (kind string, content map[string]any) {
	text = strings.TrimSpace(text)
	if text == "" {
		return "", nil
	}
	text = truncateRunes(text, clipMaxRunes)
	if u, err := url.Parse(text); err == nil && u.Host != "" {
		switch strings.ToLower(u.Scheme) {
		case "http", "https":
			title := u.Host
			if u.Path != "" && u.Path != "/" {
				title = u.Host + u.Path
			}
			return "link", map[string]any{"url": text, "title": title, "site": u.Host}
		}
	}
	return "card", map[string]any{"text": text}
}

func truncateRunes(s string, max int) string {
	if utf8.RuneCountInString(s) <= max {
		return s
	}
	return string([]rune(s)[:max])
}

// cardHeight estima a altura do cartão em unidades de grade para que a pilha do
// Inbox saiba onde o próximo começa. Com 26 unidades de largura cabem ~32
// caracteres por linha; o teto evita um cartão gigante quando o clipboard traz
// um texto enorme (o excedente fica cortado, como em qualquer cartão com altura
// fixa).
func cardHeight(text string) int {
	const charsPerLine = 32
	lines := 0
	for _, line := range strings.Split(text, "\n") {
		n := utf8.RuneCountInString(line)
		lines += max(1, (n+charsPerLine-1)/charsPerLine)
	}
	h := 3 + int(math.Ceil(float64(lines)*2.175))
	return min(max(h, 10), cardMaxHeight)
}

// inboxElement é o subconjunto do elemento do frontend que o Go escreve. Os
// nomes batem com MnElement em frontend/src/protocol.ts.
type inboxElement struct {
	ID       string         `json:"id"`
	BoardID  string         `json:"boardId"`
	ParentID *string        `json:"parentId"`
	Type     string         `json:"type"`
	Section  string         `json:"section"`
	X        int            `json:"x"`
	Y        int            `json:"y"`
	W        int            `json:"w"`
	H        int            `json:"h"`
	Rank     string         `json:"rank"`
	Content  map[string]any `json:"content"`
	Version  int            `json:"version"`
}

func newInboxElement(boardID, kind string, content map[string]any, x, y, w, h int) inboxElement {
	return inboxElement{
		ID:      newElementID(),
		BoardID: boardID,
		Type:    kind,
		Section: "canvas",
		X:       x,
		Y:       y,
		W:       w,
		H:       h,
		Rank:    newRank(),
		Content: content,
		Version: 1,
	}
}

func newElementID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		// fallback improvável: ainda precisa ser único
		now := time.Now().UnixNano()
		return fmt.Sprintf("%d-0000-4000-8000-%012d", now, now%1e12)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	h := hex.EncodeToString(b)
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:32]
}

// newRank segue o formato do frontend (base36 do relógio + sufixo aleatório).
func newRank() string {
	var b [2]byte
	_, _ = rand.Read(b[:])
	return strconv.FormatInt(time.Now().UnixMilli(), 36) + hex.EncodeToString(b[:])
}

// rectOfElement lê x/y/w/h de um elemento já decodificado do JSON. Elementos
// sem posição (x/y nulos) ficam fora da pilha. Altura desconhecida assume o
// mínimo do cartão (10 unidades, o min-height do CSS).
func rectOfElement(v any) (Rect, bool) {
	m, ok := v.(map[string]any)
	if !ok {
		return Rect{}, false
	}
	x, okX := jsonInt(m["x"])
	y, okY := jsonInt(m["y"])
	if !okX || !okY {
		return Rect{}, false
	}
	w, okW := jsonInt(m["w"])
	if !okW {
		w = cardWidth
	}
	h, okH := jsonInt(m["h"])
	if !okH {
		h = 10
	}
	return Rect{X: x, Y: y, W: w, H: h}, true
}

func jsonInt(v any) (int, bool) {
	switch n := v.(type) {
	case float64:
		return int(n), true
	case int:
		return n, true
	case int64:
		return int(n), true
	}
	return 0, false
}

// captureToInbox é o que o atalho global chama: pega o texto do clipboard e um
// print da tela e empilha os dois no fim do quadro "Inbox".
//
// Concorrência: a UI grava o quadro aberto pelo mesmo store. Se o Inbox for o
// quadro aberto, a captura é ignorada (o frontend tem a cópia em memória e a
// gravaria por cima da nossa); é a opção (a) combinada, sem corrida silenciosa.
// boardMu serializa a recarga e a gravação do Inbox com LoadBoard, então nunca
// lemos um arquivo pela metade nem gravamos enquanto a UI o está abrindo.
func (a *App) captureToInbox() error {
	a.captureMu.Lock()
	defer a.captureMu.Unlock()

	if a.board == nil {
		return errors.New("armazenamento indisponível")
	}

	// As partes lentas (clipboard, print, PNG em disco) ficam fora de boardMu
	// para não travar a troca de quadro da UI.
	text := readClipboardText()
	kind, content := clipboardElement(text)

	// URL de imagem: em vez de um cartão de link, baixa e põe a imagem no quadro.
	imgW, imgH := 0, 0
	if kind == "link" {
		if raw, ext, w, h, err := downloadImage(text); err == nil {
			if rel, saveErr := a.saveMedia("captura"+ext, raw); saveErr == nil {
				imgW, imgH = imageBoxFor(w, h, inboxImageMaxW, inboxImageMaxH)
				kind = "image"
				content = map[string]any{"url": rel, "name": "captura" + ext}
				text = ""
			} else {
				logStart("captura: falha ao salvar imagem: %v", saveErr)
			}
		} else {
			logStart("captura: link não virou imagem: %v", err)
		}
	}

	var shot *screenShot
	if s, err := a.captureScreen(); err != nil {
		logStart("captura: print ignorado: %v", err)
	} else {
		shot = s
	}

	if kind == "" && shot == nil {
		return errors.New("nada para capturar: clipboard vazio e print indisponível")
	}

	a.boardMu.Lock()
	defer a.boardMu.Unlock()

	doc, err := a.loadOrCreateInbox()
	if err != nil {
		return err
	}
	if a.openBoardID == doc.ID {
		// Gravar com o Inbox aberto na tela brigaria com o estado da UI (que
		// regrava o quadro inteiro). Em vez de sumir em silêncio, avisa.
		logStart("captura ignorada: o Inbox está aberto na janela")
		notifyCapture("Inbox está aberto — capture com outro quadro na frente")
		return nil
	}

	existing := make([]Rect, 0, len(doc.Elements))
	for _, el := range doc.Elements {
		if r, ok := rectOfElement(el); ok {
			existing = append(existing, r)
		}
	}
	x, y := inboxPosition(existing)

	savedText := kind != ""
	if shot != nil {
		el := newInboxElement(doc.ID, "image", shot.content, x, y, shot.w, shot.h)
		doc.Elements = append(doc.Elements, el)
		y += shot.h + inboxGap
	}
	if savedText {
		h := cardHeight(text)
		w := cardWidth
		switch kind {
		case "link":
			h = linkHeight
		case "image":
			w, h = imgW, imgH
		}
		doc.Elements = append(doc.Elements, newInboxElement(doc.ID, kind, content, x, y, w, h))
	}

	// seq é o contador de alterações do quadro, igual ao que o frontend mantém.
	doc.Seq++
	if _, err := a.board.Save(doc); err != nil {
		return err
	}

	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "inbox:captured", doc.ID)
	}
	label := ""
	if savedText {
		label = "texto"
		if kind == "image" {
			label = "imagem"
		}
	}
	notifyCapture(toastMessage(label, shot != nil))
	return nil
}

// loadOrCreateInbox relê o Inbox do disco na hora — nunca usa cache: a UI pode
// ter gravado o arquivo desde a última captura.
func (a *App) loadOrCreateInbox() (store.BoardDoc, error) {
	metas, err := a.board.List()
	if err != nil {
		return store.BoardDoc{}, err
	}
	titles := make([]string, len(metas))
	for i, m := range metas {
		titles[i] = m.Title
	}
	if title, ok := inboxTitleMatch(titles); ok {
		for _, m := range metas {
			if strings.EqualFold(strings.TrimSpace(m.Title), strings.TrimSpace(title)) {
				return a.board.Load(m.ID)
			}
		}
	}
	return a.board.Create(inboxTitle)
}

func toastMessage(label string, print bool) string {
	switch {
	case label != "" && print:
		return "Inbox: print + " + label + " salvos"
	case print:
		return "Inbox: print salvo"
	case label != "":
		return "Inbox: " + label + " salvo"
	default:
		return "Inbox: nada salvo"
	}
}

// notifyCapture mostra o aviso nativo. Falhar aqui nunca derruba a captura.
func notifyCapture(body string) {
	n := toast.Notification{AppID: "Storm Canva", Title: "Storm Canva", Body: body}
	if err := n.Push(); err != nil {
		logStart("captura: aviso não exibido: %v", err)
	}
}

// readClipboardText devolve vazio quando não há texto — clipboard vazio é o
// caso normal de "só o print", não um erro.
func readClipboardText() string {
	if err := clipboard.Init(); err != nil {
		logStart("captura: clipboard indisponível: %v", err)
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	raw, err := clipboard.Read(ctx, clipboard.FmtText)
	if err != nil {
		if !errors.Is(err, clipboard.ErrNoData) {
			logStart("captura: leitura do clipboard falhou: %v", err)
		}
		return ""
	}
	return string(raw)
}

// screenShot é o print já no disco, no tamanho em unidades de grade.
type screenShot struct {
	content map[string]any
	w, h    int
}

func (a *App) captureScreen() (*screenShot, error) {
	img, err := screenshot.CaptureDisplay(captureDisplayIndex())
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		return nil, err
	}
	// mesma gravação de mídia do resto do app: nome aleatório + "media/<arquivo>"
	url, err := a.saveMedia("print.png", buf.Bytes())
	if err != nil {
		return nil, err
	}
	b := img.Bounds()
	w, h := gridBox(b.Dx(), b.Dy())
	return &screenShot{
		content: map[string]any{
			"url":  url,
			"name": "print " + time.Now().Format("2006-01-02 15:04"),
		},
		w: w,
		h: h,
	}, nil
}

// gridBox converte o print em unidades de grade no tamanho natural (1 unidade =
// 10 px), com o mínimo que o cartão de imagem aceita.
func gridBox(pxW, pxH int) (w, h int) {
	w = max(6, (pxW+5)/10)
	h = max(4, (pxH+5)/10)
	return w, h
}

var procGetCursorPos = windows.NewLazySystemDLL("user32.dll").NewProc("GetCursorPos")

type winPoint struct{ X, Y int32 }

// captureDisplayIndex devolve o monitor onde está o cursor; sem cursor (ou se
// ele não cai em nenhum monitor conhecido), o primário (índice 0).
func captureDisplayIndex() int {
	var p winPoint
	if r, _, _ := procGetCursorPos.Call(uintptr(unsafe.Pointer(&p))); r == 0 {
		return 0
	}
	at := image.Pt(int(p.X), int(p.Y))
	for i, n := 0, screenshot.NumActiveDisplays(); i < n; i++ {
		if at.In(screenshot.GetDisplayBounds(i)) {
			return i
		}
	}
	return 0
}
