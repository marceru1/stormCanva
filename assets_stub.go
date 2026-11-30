//go:build !production

package main

import (
	"errors"
	"io/fs"
)

// Sem a tag "production" (go build/vet/test e wails dev) não há assets
// embutidos. O erro só aparece em runtime, com instrução clara, em vez de
// quebrar a compilação de go vet/go test num clone limpo.
const assetsEmbedded = false

func assetFS() (fs.FS, error) {
	return nil, errors.New("interface ausente: rode npm run build")
}
