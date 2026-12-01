// Testes de ponta a ponta da captura: o que o modal manda vira elemento no Inbox.
package main

import (
	"strings"
	"testing"
)

func elMap(t *testing.T, v any) map[string]any {
	t.Helper()
	m, ok := v.(map[string]any)
	if !ok {
		t.Fatalf("elemento não é mapa: %T", v)
	}
	return m
}

func TestCaptureSubmitCriaCartaoNoInbox(t *testing.T) {
	a := newTestApp(t)

	res, err := a.CaptureSubmit("minha ideia solta", "")
	if err != nil {
		t.Fatalf("CaptureSubmit: %v", err)
	}
	if res.Kind != "card" || res.Message == "" || res.BoardID == "" {
		t.Fatalf("resultado inesperado: %+v", res)
	}

	doc, err := a.board.Load(res.BoardID)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if doc.Title != inboxTitle {
		t.Errorf("quadro %q, queria %q", doc.Title, inboxTitle)
	}
	if len(doc.Elements) != 1 {
		t.Fatalf("elementos: %d, queria 1", len(doc.Elements))
	}
	el := elMap(t, doc.Elements[0])
	if el["type"] != "card" {
		t.Errorf("type %v", el["type"])
	}
	content, _ := el["content"].(map[string]any)
	if content["text"] != "minha ideia solta" {
		t.Errorf("texto: %#v", content["text"])
	}
	if doc.Seq != 1 {
		t.Errorf("seq %d, queria 1", doc.Seq)
	}
}

func TestCaptureSubmitEmpilhaSemSobrepor(t *testing.T) {
	a := newTestApp(t)

	primeiro, err := a.CaptureSubmit("primeiro", "")
	if err != nil {
		t.Fatalf("1: %v", err)
	}
	if _, err := a.CaptureSubmit("segundo", ""); err != nil {
		t.Fatalf("2: %v", err)
	}

	doc, err := a.board.Load(primeiro.BoardID)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if len(doc.Elements) != 2 {
		t.Fatalf("elementos: %d, queria 2", len(doc.Elements))
	}
	y1, _ := elMap(t, doc.Elements[0])["y"].(float64)
	y2, _ := elMap(t, doc.Elements[1])["y"].(float64)
	if y2 <= y1 {
		t.Errorf("segundo em y=%v não ficou abaixo do primeiro (y=%v)", y2, y1)
	}
}

func TestCaptureSubmitLinkViraLink(t *testing.T) {
	a := newTestApp(t)
	// domínio que não resolve: o download falha e sobra o cartão de link
	res, err := a.CaptureSubmit("https://exemplo.invalid/pagina", "")
	if err != nil {
		t.Fatalf("CaptureSubmit: %v", err)
	}
	if res.Kind != "link" {
		t.Fatalf("kind %q, queria link", res.Kind)
	}
}

func TestCaptureSubmitRecusaTextoVazio(t *testing.T) {
	a := newTestApp(t)
	if _, err := a.CaptureSubmit("   \n\t ", ""); err == nil {
		t.Fatal("texto vazio devia dar erro")
	}
	// e não pode ter criado quadro nenhum no processo
	metas, err := a.ListBoards()
	if err != nil {
		t.Fatalf("ListBoards: %v", err)
	}
	for _, m := range metas {
		if m.Title == inboxTitle {
			t.Fatal("não era para criar o Inbox com entrada vazia")
		}
	}
}

func TestCaptureSubmitReaproveitaInbox(t *testing.T) {
	a := newTestApp(t)
	r1, err := a.CaptureSubmit("a", "")
	if err != nil {
		t.Fatalf("1: %v", err)
	}
	r2, err := a.CaptureSubmit("b", "")
	if err != nil {
		t.Fatalf("2: %v", err)
	}
	if r1.BoardID != r2.BoardID {
		t.Errorf("criou dois Inbox: %s e %s", r1.BoardID, r2.BoardID)
	}
}

func TestCaptureSubmitVaiParaOQuadroEscolhido(t *testing.T) {
	a := newTestApp(t)
	outro, err := a.CreateBoard("Trabalho")
	if err != nil {
		t.Fatalf("CreateBoard: %v", err)
	}

	res, err := a.CaptureSubmit("vai pra trabalho", outro.ID)
	if err != nil {
		t.Fatalf("CaptureSubmit: %v", err)
	}
	if res.BoardID != outro.ID {
		t.Fatalf("salvou em %s, queria %s", res.BoardID, outro.ID)
	}
	if !strings.Contains(res.Message, "Trabalho") {
		t.Errorf("aviso sem o nome do quadro: %q", res.Message)
	}

	doc, err := a.board.Load(outro.ID)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if len(doc.Elements) != 1 {
		t.Fatalf("elementos no quadro escolhido: %d", len(doc.Elements))
	}
	// e o Inbox não deve ter sido criado
	metas, _ := a.ListBoards()
	for _, m := range metas {
		if m.Title == inboxTitle {
			t.Error("criou Inbox sem precisar")
		}
	}
}

func TestCaptureSubmitDestinoInexistenteCaiNoInbox(t *testing.T) {
	a := newTestApp(t)
	res, err := a.CaptureSubmit("sem destino", "id-que-nao-existe")
	if err != nil {
		t.Fatalf("CaptureSubmit: %v", err)
	}
	doc, err := a.board.Load(res.BoardID)
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if doc.Title != inboxTitle {
		t.Errorf("caiu em %q, queria %q", doc.Title, inboxTitle)
	}
}
