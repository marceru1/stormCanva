//go:build production

package main

import (
	"embed"
	"io/fs"
)

// Só o `wails build` compila com a tag "production"; `wails dev` usa o servidor
// do Vite, e `go build/vet/test` não passam tag nenhuma. Assim o frontend
// embutido só é exigido no build de release, e a suíte do backend compila num
// clone limpo, sem frontend/dist.

//go:embed all:frontend/dist
var embedded embed.FS

// assetsEmbedded diz se este binário carrega a interface dentro de si.
const assetsEmbedded = true

func assetFS() (fs.FS, error) {
	return fs.Sub(embedded, "frontend/dist")
}
