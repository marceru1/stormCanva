// Captura rápida para o quadro "Inbox": a pessoa cola um texto/link/imagem
// num modal (atalho global abre o modal — ver hotkey.go). Nada é lido da tela.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"git.sr.ht/~jackmordaunt/go-toast/v2"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.design/x/clipboard"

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

// openCaptureWindow é o que o atalho global chama: traz a janela para frente e
// pede ao frontend para abrir o modal de captura, já com o clipboard preenchido.
// Nada é capturado da tela — o conteúdo é o que a pessoa colar.
func (a *App) openCaptureWindow() {
	if a.ctx == nil {
		return
	}
	runtime.WindowShow(a.ctx)
	runtime.WindowUnminimise(a.ctx)
	runtime.EventsEmit(a.ctx, "capture:open", readClipboardText())
}

// CaptureResult é o que o modal recebe de volta: qual quadro recebeu e o que era.
type CaptureResult struct {
	BoardID string `json:"boardId"`
	Kind    string `json:"kind"` // card | link | image
	Message string `json:"message"`
}

// CaptureSubmit recebe o texto colado no modal, decide o que é e empilha no fim
// do quadro "Inbox": URL de imagem vira imagem, outra URL vira link, o resto
// vira cartão de texto.
//
// Concorrência: a UI grava o quadro aberto pelo mesmo store. Aqui sempre lemos
// do disco antes de escrever; se o Inbox estiver aberto na tela, o frontend
// recarrega o quadro depois de receber o resultado (App.tsx).
func (a *App) CaptureSubmit(text string, targetBoard string) (CaptureResult, error) {
	a.captureMu.Lock()
	defer a.captureMu.Unlock()

	if a.board == nil {
		return CaptureResult{}, errors.New("armazenamento indisponível")
	}

	kind, content := clipboardElement(text)
	imgW, imgH := 0, 0

	// URL de imagem: em vez de um cartão de link, baixa e põe a imagem no quadro.
	if kind == "link" {
		if raw, ext, w, h, err := downloadImage(text); err == nil {
			if rel, saveErr := a.saveMedia("captura"+ext, raw); saveErr == nil {
				imgW, imgH = imageBoxFor(w, h, inboxImageMaxW, inboxImageMaxH)
				kind, content = "image", map[string]any{"url": rel, "name": "captura" + ext}
			} else {
				logStart("captura: falha ao salvar imagem: %v", saveErr)
			}
		}
	}
	if kind == "" {
		return CaptureResult{}, errors.New("cole um texto ou um link")
	}

	a.boardMu.Lock()
	defer a.boardMu.Unlock()

	doc, err := a.loadOrCreateBoard(targetBoard)
	if err != nil {
		return CaptureResult{}, err
	}

	existing := make([]Rect, 0, len(doc.Elements))
	for _, el := range doc.Elements {
		if r, ok := rectOfElement(el); ok {
			existing = append(existing, r)
		}
	}
	x, y := inboxPosition(existing)

	w, h := cardWidth, cardHeight(text)
	switch kind {
	case "link":
		h = linkHeight
	case "image":
		w, h = imgW, imgH
	}
	doc.Elements = append(doc.Elements, newInboxElement(doc.ID, kind, content, x, y, w, h))

	// seq é o contador de alterações do quadro, igual ao que o frontend mantém.
	doc.Seq++
	if _, err := a.board.Save(doc); err != nil {
		return CaptureResult{}, err
	}

	label := "texto"
	switch kind {
	case "image":
		label = "imagem"
	case "link":
		label = "link"
	}
	msg := toastMessage(doc.Title, label)
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "inbox:captured", doc.ID)
	}
	notifyCapture(msg)
	return CaptureResult{BoardID: doc.ID, Kind: kind, Message: msg}, nil
}

// loadOrCreateBoard devolve o quadro escolhido no modal. Sem escolha (ou com id
// que não existe mais), cai no "Inbox", criando-o se for a primeira captura.
func (a *App) loadOrCreateBoard(targetID string) (store.BoardDoc, error) {
	if targetID != "" {
		if doc, err := a.board.Load(targetID); err == nil {
			return doc, nil
		}
		logStart("captura: quadro %s não encontrado, usando o Inbox", targetID)
	}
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

func toastMessage(boardTitle, label string) string {
	if boardTitle == "" {
		boardTitle = inboxTitle
	}
	if label == "" {
		return boardTitle + ": nada salvo"
	}
	return boardTitle + ": " + label + " salvo"
}

// notifyCapture mostra o aviso nativo. Falhar aqui nunca derruba a captura.
func notifyCapture(body string) {
	n := toast.Notification{AppID: "Storm Canva", Title: "Storm Canva", Body: body}
	if err := n.Push(); err != nil {
		logStart("captura: aviso não exibido: %v", err)
	}
}

// readClipboardText devolve vazio quando não há texto; serve para pré-preencher
// o modal de captura, não é erro.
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
