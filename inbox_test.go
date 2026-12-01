package main

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestInboxPosition(t *testing.T) {
	cases := []struct {
		name     string
		existing []Rect
		wantX    int
		wantY    int
	}{
		{"vazio", nil, 10, 2},
		{"um cartão", []Rect{{X: 10, Y: 0, W: 26, H: 10}}, 10, 12},
		{
			"o mais baixo manda",
			[]Rect{{X: 10, Y: 0, W: 26, H: 10}, {X: 40, Y: 4, W: 26, H: 20}},
			10,
			26,
		},
		{
			"ignora a coluna, só a base conta",
			[]Rect{{X: 200, Y: 30, W: 6, H: 4}},
			10,
			36,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			x, y := inboxPosition(tc.existing)
			if x != tc.wantX || y != tc.wantY {
				t.Fatalf("inboxPosition = (%d,%d), quer (%d,%d)", x, y, tc.wantX, tc.wantY)
			}
		})
	}
}

func TestClipboardElementText(t *testing.T) {
	kind, content := clipboardElement("  lembrete de reunião  ")
	if kind != "card" {
		t.Fatalf("kind = %q, quer card", kind)
	}
	if got := content["text"]; got != "lembrete de reunião" {
		t.Fatalf("text = %v", got)
	}
}

func TestClipboardElementURL(t *testing.T) {
	kind, content := clipboardElement("https://exemplo.com/docs?x=1")
	if kind != "link" {
		t.Fatalf("kind = %q, quer link", kind)
	}
	if content["url"] != "https://exemplo.com/docs?x=1" {
		t.Fatalf("url = %v", content["url"])
	}
	if content["title"] != "exemplo.com/docs" {
		t.Fatalf("title = %v", content["title"])
	}
	if content["site"] != "exemplo.com" {
		t.Fatalf("site = %v", content["site"])
	}
}

func TestClipboardElementRootURLTitleIsHost(t *testing.T) {
	_, content := clipboardElement("https://exemplo.com/")
	if content["title"] != "exemplo.com" {
		t.Fatalf("title = %v", content["title"])
	}
}

func TestClipboardElementEmpty(t *testing.T) {
	for _, s := range []string{"", "   \n\t  "} {
		kind, content := clipboardElement(s)
		if kind != "" || content != nil {
			t.Fatalf("%q virou (%q, %v), quer nada", s, kind, content)
		}
	}
}

func TestClipboardElementNonHTTPIsCard(t *testing.T) {
	for _, s := range []string{"ftp://exemplo.com/arquivo", "file:///C:/x.txt", "exemplo.com/pagina"} {
		if kind, _ := clipboardElement(s); kind != "card" {
			t.Fatalf("%q virou %q, quer card", s, kind)
		}
	}
}

func TestClipboardElementTruncates(t *testing.T) {
	long := strings.Repeat("á", clipMaxRunes+500)
	kind, content := clipboardElement(long)
	if kind != "card" {
		t.Fatalf("kind = %q, quer card", kind)
	}
	text, _ := content["text"].(string)
	if n := utf8.RuneCountInString(text); n != clipMaxRunes {
		t.Fatalf("texto com %d runas, quer %d", n, clipMaxRunes)
	}
	if !strings.HasPrefix(text, "ááá") {
		t.Fatal("truncou o começo em vez do fim")
	}
}

func TestInboxTitleMatch(t *testing.T) {
	cases := []struct {
		titles []string
		want   string
		ok     bool
	}{
		{[]string{"Inbox"}, "Inbox", true},
		{[]string{"inbox"}, "inbox", true},
		{[]string{"INBOX"}, "INBOX", true},
		{[]string{"Trabalho", "Inbox", "Ideias"}, "Inbox", true},
		{[]string{"Trabalho", "Ideias"}, "", false},
		{nil, "", false},
	}
	for _, tc := range cases {
		got, ok := inboxTitleMatch(tc.titles)
		if got != tc.want || ok != tc.ok {
			t.Fatalf("inboxTitleMatch(%v) = (%q,%v), quer (%q,%v)", tc.titles, got, ok, tc.want, tc.ok)
		}
	}
}
