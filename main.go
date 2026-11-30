// mesa — quadro visual local. Backend mínimo em Go (Wails), frontend React.
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"sync/atomic"
	"time"
	"unsafe"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"golang.org/x/sys/windows"
)

// logStart grava a inicialização em %APPDATA%\mesa\mesa.log.
// O binário GUI não tem console: sem isso, uma falha de boot é invisível.
func logStart(format string, args ...any) {
	base, err := os.UserConfigDir()
	if err != nil {
		return
	}
	dir := filepath.Join(base, "mesa")
	_ = os.MkdirAll(dir, 0o755)
	f, err := os.OpenFile(filepath.Join(dir, "mesa.log"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	fmt.Fprintf(f, "%s %s\n", time.Now().Format("2006-01-02 15:04:05"), fmt.Sprintf(format, args...))
}

// aviso mostra uma caixa nativa — usado quando o app não consegue abrir.
func aviso(titulo, texto string) {
	t, err1 := windows.UTF16PtrFromString(texto)
	c, err2 := windows.UTF16PtrFromString(titulo)
	if err1 != nil || err2 != nil {
		return
	}
	_, _, _ = procMessageBox.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), 0x10) // MB_ICONERROR|MB_OK
}

var procMessageBox = windows.NewLazySystemDLL("user32.dll").NewProc("MessageBoxW")

// ensureSingleInstance evita duas janelas escrevendo no mesmo arquivo de quadro.
// (mutex nomeado do Windows; some quando o processo morre)
func ensureSingleInstance() bool {
	name, err := windows.UTF16PtrFromString(`Local\mesa-single-instance`)
	if err != nil {
		return true
	}
	_, err = windows.CreateMutex(nil, false, name)
	return err != windows.ERROR_ALREADY_EXISTS
}

func randomName() string {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return "media"
	}
	return hex.EncodeToString(b)
}

func main() {
	logStart("--- abrindo mesa ---")
	if !ensureSingleInstance() {
		logStart("já existe uma instância aberta")
		aviso("mesa", `O mesa já está aberto.

Se você não vê a janela, procure na barra de tarefas.`)
		return
	}
	logStart("instância única ok")

	dist, err := assetFS()
	if err != nil {
		if assetsEmbedded {
			logStart("assets ausentes: %v", err)
			aviso("Storm Canva", `A interface não foi encontrada no executável.

`+err.Error()+`

Rode: npm run build && wails build`)
			return
		}
		// wails dev: quem serve a interface é o Vite (frontend:dev:serverUrl).
		// O FS abaixo só evita um AssetServer nulo; se o dist não existir, o
		// Vite continua entregando tudo.
		logStart("sem assets embutidos (modo dev): %v", err)
		dist = os.DirFS(filepath.Join("frontend", "dist"))
	}

	app := NewApp()
	var domReady atomic.Bool
	logStart("chamando wails.Run")
	err = wails.Run(&options.App{
		Title:            "Storm Canva",
		Width:            1440,
		Height:           900,
		MinWidth:         900,
		MinHeight:        600,
		BackgroundColour: &options.RGBA{R: 247, G: 244, B: 239, A: 1},
		AssetServer:      &assetserver.Options{Assets: dist},
		OnStartup:        app.startup,
		OnDomReady:       func(ctx context.Context) { domReady.Store(true); logStart("janela pronta") },
		OnBeforeClose:    app.beforeClose,
		OnShutdown:       func(ctx context.Context) { logStart("encerrado") },
		Bind:             []interface{}{app},
	})
	logStart("wails.Run retornou: %v", err)
	if err != nil {
		aviso("mesa", `Não consegui abrir a janela.

Detalhe: `+err.Error()+`

Log: %APPDATA%\mesa\mesa.log`)
		return
	}
	if !domReady.Load() {
		logStart("saiu sem abrir janela (build sem tags do Wails?)")
		aviso("mesa", `A janela não chegou a abrir.

Se este binário veio de "go build", ele não funciona:
use "npm run wails:build".

Log: %APPDATA%\mesa\mesa.log`)
		return
	}
	logStart("saiu sem erro")
}
