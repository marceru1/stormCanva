//go:build windows

package main

import "golang.design/x/hotkey"

// captureHotkeyLabel é o que aparece no log e nas dicas da interface.
const captureHotkeyLabel = "Ctrl+Alt+C"

// newCaptureHotkey monta o atalho de captura no Windows.
func newCaptureHotkey() *hotkey.Hotkey {
	return hotkey.New([]hotkey.Modifier{hotkey.ModCtrl, hotkey.ModAlt}, hotkey.KeyC)
}
