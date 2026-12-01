//go:build !windows && !darwin

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

// aviso cai no stderr (Linux e outros: normalmente sobra console).
func aviso(titulo, texto string) {
	fmt.Fprintf(os.Stderr, "%s: %s\n", titulo, texto)
}

// ensureSingleInstance não tenta travar: fora de Windows/macOS o app roda solto.
func ensureSingleInstance() bool { return true }

// revealDir usa xdg-open quando existir.
func revealDir(path string) {
	_ = exec.Command("xdg-open", path).Start()
}

// logHint é o caminho do log nas mensagens de erro.
func logHint() string {
	base, err := os.UserConfigDir()
	if err != nil {
		return "mesa.log"
	}
	return filepath.Join(base, "mesa", "mesa.log")
}
