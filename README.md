# Storm Canva

**Um quadro visual local-first para notas, imagens e links — um `.exe` de ~12,4 MB que funciona sem internet.**

Sem conta, sem servidor, sem assinatura. Seus quadros ficam em arquivos na sua máquina.

![Storm Canva](docs/preview-wails.png)

---

## O que tem dentro

- Quadro infinito com pan/zoom, minimapa navegável e seleção.
- Cartões de texto, **imagens (PNG/JPEG/WebP/GIF)**, links e **quadros aninhados**.
- Arrastar e soltar arquivos ou colar imagens direto no quadro.
- **Botão direito em uma imagem** → adicionar/editar/remover título (a legenda fica sobre a imagem), duplicar, remover.
- Colisão por empurrão: soltar um cartão sobre outro afasta o vizinho pela penetração real, sem arremessar nada.
- Undo/redo (`Ctrl+Z` / `Ctrl+Shift+Z`), atalhos de teclado.
- A câmera (pan/zoom) volta onde estava ao reabrir cada quadro.
- Importar/exportar quadro em `.json`.

---

## Rodar o executável (Windows)

1. Baixe `stormCanva.exe` (~12,4 MB, não precisa instalar).
2. Duplo clique. Se o Windows avisar **"O Windows protegeu o computador"**: **Mais informações → Executar assim mesmo** (o binário não tem assinatura paga).
3. Precisa de **Windows 10/11 64 bits** e do **WebView2 Runtime**:
   - Windows 11 já vem com ele;
   - Windows 10 quase sempre tem (vem com o Edge). Se o app não abrir, instale o [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

Os quadros ficam em `%APPDATA%\mesa\` (`boards\` em JSON + `media\` com as imagens copiadas). A pasta se chama `mesa` mesmo com o produto chamado **Storm Canva** — é intencional: manter o caminho histórico evita quebrar quadros já existentes.

Para levar os quadros para outro PC: feche o app e copie `%APPDATA%\mesa\boards` (e `media`) para o mesmo caminho lá.

---

## Rodar no macOS

O código é portátil (Go + Wails), mas **o binário do macOS precisa ser gerado num Mac**:
o Wails usa cgo para falar com o WebKit/Cocoa, e não existe cross-compile de Windows para macOS.

Pré-requisitos no Mac: **Xcode Command Line Tools** (`xcode-select --install`),
**Go 1.26+**, **Node 24+** e **Wails v2** (`go install github.com/wailsapp/wails/v2/cmd/wails@latest`).

```bash
npm install
wails build -platform darwin/universal   # .app Intel + Apple Silicon em build/bin/
open build/bin/Storm\ Canva.app
```

O que muda por sistema (tudo isolado por arquivo com build tag):

| Peça | Windows | macOS |
|---|---|---|
| instância única | `CreateMutex` nomeado (`platform_windows.go`) | `flock` no `~/Library/Application Support/mesa/mesa.lock` (`platform_darwin.go`) |
| atalho de captura | `Ctrl+Alt+C` (`hotkey_windows.go`) | `Ctrl+Option+C` (`hotkey_darwin.go`) |
| aviso de erro | `MessageBoxW` | `osascript display alert` |
| notificação da captura | toast do Windows | `osascript display notification` |
| revelar dados | `explorer.exe` | `open` |

Os quadros ficam em `~/Library/Application Support/mesa/` (mesma pasta `boards/` + `media/`).
Limite conhecido: o app do Mac **não é assinado nem notarizado** — no primeiro uso o Gatekeeper
pede para liberar em *Ajustes do Sistema → Privacidade e Segurança → Abrir assim mesmo*.

---

## Rodar do código

Pré-requisitos: **Go 1.26+** (é o que o `go.mod` declara), **Node 24+** e **Wails v2**.

```bash
npm install
npm run wails:build     # builda o frontend e gera build/bin/stormCanva.exe (~12,4 MB)
npm run wails:run       # executa
npm run wails:dev       # desenvolvimento com hot reload
```

**A ordem importa:** o `main.go` embute `frontend/dist/` com `//go:embed`, e esse diretório é gitignored. Num clone limpo, `go test ./...` só compila depois de `npm run build`:

```bash
npm run build           # gera frontend/dist/
go test ./...           # sem o dist, o pacote main não compila
npm run wails:build     # roda o build do frontend antes de compilar o Go
```

O `wails.json` aponta `frontend:build` para `npm run build`, então `npm run wails:build` já builda o front antes do Go. Com o `dist` pronto, `wails build -s` pula a etapa do frontend e reaproveita o que existe.

Verificação:

```bash
npm run build           # frontend (Vite)
npm run typecheck       # tsc --noEmit em frontend/tsconfig.json
npm run test:go         # backend (armazenamento, mídia, PNG/JPEG)
npm run test:web        # geometria de colisão
npm test                # test:go + test:web
```

Para criar um quadro de demonstração direto na pasta de dados do desktop (com o app fechado):

```bash
npm run seed:desktop
```

---

## Estrutura

```
main.go, app.go              janela, bindings e mídia (Wails)
internal/store/              um JSON por quadro, escrita atômica + backup
frontend/                    React + Vite + TypeScript (canvas em DOM)
  src/Canvas.tsx             pan/zoom, arrastar, minimapa, menu de contexto
  src/ElementView.tsx        cartão / quadro / imagem / link
  src/geometry.ts            grid units + colisão (com testes)
  src/store.ts               estado, undo/redo, câmera por quadro
  src/protocol.ts            modelo de dados (elementos e ações)
  src/transport.ts           salvamento local com debounce
scripts/                     seed-desktop (quadro demo)
build/windows/               assets do build Wails
```

### Decisões de design

- **Canvas é DOM**, não `<canvas>`: texto, foco, seleção e imagens funcionam nativamente.
- Posições em **unidades de grade** (10 px), não pixels.
- Mídia guardada como **caminho relativo** (`media/arquivo.png`) e resolvida pelo servidor local em `127.0.0.1:<porta>` — sobrevive a reinícios.
- Escrita **atômica** (`tmp` → `rename`) com `.bak`.
- Instância única (mutex do Windows).

---

## Status e limites

- Sem autenticação e sem criptografia — é um app pessoal, offline.
- Texto é "último a vencer".
- Quadros aninhados aparecem como bloco (abrir/entrar ainda não).
- Sem instalador nem auto-update: é um `.exe` portátil.
- Sem exportação para PNG/PDF ainda.

### Roadmap

1. abrir quadros aninhados (navegação com breadcrumb)
2. colunas/inbox e tarefas
3. upload com variantes de imagem e busca
4. export PNG/PDF/Markdown

---

## Licença

A definir pelo autor.
