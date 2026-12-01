//go:build darwin

package main

import "os/exec"

// notifyCapture mostra a notificação nativa do macOS via osascript (sem
// dependência nova). Falhar aqui nunca derruba a captura.
func notifyCapture(body string) {
	script := `display notification "` + appleScriptString(body) + `" with title "` + appleScriptString("Storm Canva") + `"`
	if err := exec.Command("osascript", "-e", script).Run(); err != nil {
		logStart("captura: aviso não exibido: %v", err)
	}
}
