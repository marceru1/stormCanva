//go:build !windows && !darwin

package main

import "golang.design/x/hotkey"

// captureHotkeyLabel é o que aparece no log e nas dicas da interface.
const captureHotkeyLabel = "Ctrl+Alt+C"

// newCaptureHotkey monta o atalho de captura (X11 usa a mesma nomenclatura).
func newCaptureHotkey() *hotkey.Hotkey {
	return hotkey.New([]hotkey.Modifier{hotkey.ModCtrl, hotkey.ModAlt}, hotkey.KeyC)
}
