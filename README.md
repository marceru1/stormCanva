# Storm Canva

**Um quadro visual local-first para notas, imagens e links — um `.exe` de ~12 MB que funciona sem internet.**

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

### Dois modos no mesmo código

| Modo | Como roda | Para quê |
|---|---|---|
| **Desktop** | Go + Wails (WebView2), binário único | Uso pessoal, 100% offline |
| **Servidor (LAN)** | Node + SQLite + WebSocket | Vários dispositivos/pessoas no mesmo quadro |

---

## Rodar o executável (Windows)

1. Baixe `stormCanva.exe` (12 MB, não precisa instalar).
2. Duplo clique. Se o Windows avisar **"O Windows protegeu o computador"**: **Mais informações → Executar assim mesmo** (o binário não tem assinatura paga).
3. Precisa de **Windows 10/11 64 bits** e do **WebView2 Runtime**:
   - Windows 11 já vem com ele;
   - Windows 10 quase sempre tem (vem com o Edge). Se o app não abrir, instale o [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).

Os quadros ficam em `%APPDATA%\mesa\` (`boards\` em JSON + `media\` com as imagens copiadas). O nome interno da pasta continua `mesa`.

Para levar os quadros para outro PC: feche o app e copie `%APPDATA%\mesa\boards` (e `media`) para o mesmo caminho lá.

---

## Rodar do código

Pré-requisitos: **Go 1.23+**, **Node 20+**, **Wails v2**.

```bash
npm install
npm run wails:build     # gera build/bin/stormCanva.exe
npm run wails:run       # executa
npm run wails:dev       # desenvolvimento com hot reload
```

Testes:

```bash
go test ./...           # backend (armazenamento, mídia, PNG/JPEG)
npm run test:web        # geometria de colisão
```

### Modo servidor (LAN, colaboração)

```bash
npm install
npm run dev             # Vite em :5173 + API em :4000
# ou
npm run build && npm start
```

- Dados em `data/mesa.db` (SQLite).
- Sincronização por **ações** com `seq` por quadro, ack e reconexão.
- `npm run smoke` roda o teste de protocolo; `npm run seed` cria um quadro demo.
- **Sem autenticação**: use só em rede local confiável.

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
shared/protocol.ts           contrato de tipos entre os modos
server/                      modo servidor (Node + SQLite + WebSocket)
scripts/                     dev, seed, smoke, testes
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

- Sem autenticação e sem criptografia — é um app pessoal.
- Sem colaboração no modo desktop (a versão servidor tem).
- Texto é "último a vencer"; CRDT (Yjs) está no roadmap.
- Quadros aninhados aparecem como bloco (abrir/entrar ainda não).
- Sem instalador nem auto-update: é um `.exe` portátil.
- Sem exportação para PNG/PDF ainda.

### Roadmap

1. abrir quadros aninhados (navegação com breadcrumb)
2. edição de texto colaborativa (Yjs)
3. colunas/inbox e tarefas
4. upload com variantes de imagem e busca
5. export PNG/PDF/Markdown

---

## Licença

A definir pelo autor.
