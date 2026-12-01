//go:build darwin

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

// aviso mostra um alerta nativo via osascript — o app é GUI sem console.
func aviso(titulo, texto string) {
	script := `display alert "` + appleScriptString(texto) + `" with title "` + appleScriptString(titulo) + `" as critical`
	_ = exec.Command("osascript", "-e", script).Run()
}

// appleScriptString escapa o texto para caber num literal de string do AppleScript.
func appleScriptString(s string) string {
	s = strings.ReplaceAll(s, `\`, `\\`)
	s = strings.ReplaceAll(s, `"`, `\"`)
	s = strings.ReplaceAll(s, "\r\n", `\n`)
	s = strings.ReplaceAll(s, "\n", `\n`)
	s = strings.ReplaceAll(s, "\r", `\n`)
	return s
}

// lockFile fica aberto pela vida do processo: quando ele morre, o lock cai.
var lockFile *os.File

// ensureSingleInstance usa flock num arquivo do diretório de dados — o
// equivalente ao mutex nomeado do Windows, e também some quando o processo morre.
func ensureSingleInstance() bool {
	base, err := os.UserConfigDir()
	if err != nil {
		return true
	}
	dir := filepath.Join(base, "mesa")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return true
	}
	f, err := os.OpenFile(filepath.Join(dir, "mesa.lock"), os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return true
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		_ = f.Close()
		return false
	}
	lockFile = f
	return true
}

// revealDir abre a pasta de dados no Finder.
func revealDir(path string) {
	_ = exec.Command("open", path).Start()
}

// logHint é o caminho do log nas mensagens de erro (muda por sistema).
func logHint() string {
	base, err := os.UserConfigDir()
	if err != nil {
		return "mesa.log"
	}
	return filepath.Join(base, "mesa", "mesa.log")
}
