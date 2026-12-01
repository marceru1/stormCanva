//go:build windows

package main

import "git.sr.ht/~jackmordaunt/go-toast/v2"

// notifyCapture mostra o aviso nativo do Windows. Falhar aqui nunca derruba a
// captura: o conteúdo já está gravado antes desta chamada.
func notifyCapture(body string) {
	n := toast.Notification{AppID: "Storm Canva", Title: "Storm Canva", Body: body}
	if err := n.Push(); err != nil {
		logStart("captura: aviso não exibido: %v", err)
	}
}
