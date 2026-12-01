//go:build darwin

package main

import "golang.design/x/hotkey"

// captureHotkeyLabel é o que aparece no log e nas dicas da interface.
// No macOS o "Alt" do teclado é a tecla Option.
const captureHotkeyLabel = "Ctrl+Option+C"

// newCaptureHotkey monta o atalho de captura no macOS. As constantes do darwin
// são outras (ModCtrl=0x1000, ModOption=0x800, KeyC=8), por isso o arquivo é
// separado: compilar o mesmo trecho nos dois sistemas não é possível.
func newCaptureHotkey() *hotkey.Hotkey {
	return hotkey.New([]hotkey.Modifier{hotkey.ModCtrl, hotkey.ModOption}, hotkey.KeyC)
}
