// Atalho global de captura para o Inbox.
//
// O Wails v2 não tem atalho global; usamos golang.design/x/hotkey, que no
// Windows chama RegisterHotKey e no macOS registra um hotkey do Carbon (a
// combinação em si vive em hotkey_windows.go / hotkey_darwin.go, porque as
// constantes de modificador e tecla mudam por sistema). O atalho vale enquanto
// o app está aberto — inclusive atrás de outras janelas e sem trazê-lo para
// frente. Com o app fechado não há atalho: ainda não existe bandeja/tray.
package main

import (
	"runtime"
	"sync"
	"time"
)

type hotkeyManager struct {
	stop chan struct{}
	done chan struct{}
	once sync.Once
}

// startHotkey registra Ctrl+Alt+C em segundo plano. Falha de registro (atalho
// já em uso por outro app) só vai para o log — nunca derruba o app.
func (a *App) startHotkey() {
	a.hotkeyMu.Lock()
	defer a.hotkeyMu.Unlock()
	if a.hotkey != nil {
		return
	}
	m := &hotkeyManager{stop: make(chan struct{}), done: make(chan struct{})}
	a.hotkey = m
	go m.run(a)
}

func (m *hotkeyManager) run(a *App) {
	defer close(m.done)

	// A lib já prende o próprio thread para o laço de mensagens; prendemos
	// este também para manter criação, registro e eventos na mesma thread.
	runtime.LockOSThread()
	defer runtime.UnlockOSThread()

	hk := newCaptureHotkey()
	if err := hk.Register(); err != nil {
		logStart("atalho global %s indisponível: %v", captureHotkeyLabel, err)
		return
	}
	logStart("atalho global %s registrado", captureHotkeyLabel)

	for {
		select {
		case <-hk.Keydown():
			// captura fora do laço para não segurar a fila do atalho
			go a.openCaptureWindow()
		case <-m.stop:
			if err := hk.Unregister(); err != nil {
				logStart("atalho global: falha ao desregistrar: %v", err)
			}
			return
		}
	}
}

// stopHotkey desfaz o registro e espera o laço terminar, com teto para nunca
// travar o fechamento da janela.
func (a *App) stopHotkey() {
	a.hotkeyMu.Lock()
	m := a.hotkey
	a.hotkeyMu.Unlock()
	if m == nil {
		return
	}
	m.once.Do(func() { close(m.stop) })
	select {
	case <-m.done:
	case <-time.After(2 * time.Second):
		logStart("atalho global: tempo esgotado ao desregistrar")
	}
}
