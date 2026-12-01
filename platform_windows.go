//go:build windows

package main

import (
	"os/exec"
	"unsafe"

	"golang.org/x/sys/windows"
)

// aviso mostra uma caixa nativa — usado quando o app não consegue abrir.
// O binário é GUI (sem console), então a falha precisa de uma janela.
func aviso(titulo, texto string) {
	t, err1 := windows.UTF16PtrFromString(texto)
	c, err2 := windows.UTF16PtrFromString(titulo)
	if err1 != nil || err2 != nil {
		return
	}
	_, _, _ = procMessageBox.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x10) // MB_ICONERROR|MB_OK
}

var procMessageBox = windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW")

// ensureSingleInstance evita duas janelas escrevendo no mesmo arquivo de quadro
// (mutex nomeado do Windows; some quando o processo morre).
func ensureSingleInstance() bool {
	name, err := windows.UTF16PtrFromString(`Local\mesa-single-instance`)
	if err != nil {
		return true
	}
	_, err = windows.CreateMutex(nil, false, name)
	return err != windows.ERROR_ALREADY_EXISTS
}

// revealDir abre a pasta de dados no Explorer.
func revealDir(path string) {
	_ = exec.Command("explorer.exe", path).Start()
}

// logHint é o caminho do log nas mensagens de erro (muda por sistema).
func logHint() string {
	return `%APPDATA%\mesa\mesa.log`
}
