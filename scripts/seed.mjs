// Semeia um quadro de demonstração (offline-friendly: imagem em SVG data URI).
// Uso: node scripts/seed.mjs   (servidor precisa estar rodando)
import WebSocket from 'ws';

const BASE = process.env.MESA_URL ?? 'http://127.0.0.1:4000';
const WS_URL = BASE.replace(/^http/, 'ws') + '/ws';

const board = await fetch(`${BASE}/api/boards`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ title: 'Ideias de projeto' }),
}).then((r) => r.json()).then((d) => d.board);

const ws = new WebSocket(WS_URL);
await new Promise((res, rej) => {
  ws.once('open', res);
  ws.once('error', rej);
});

ws.send(
  JSON.stringify({
    k: 'join',
    boardId: board.id,
    lastSeq: 0,
    userId: 'seed-user',
    name: 'semente',
  }),
);

await new Promise((r) => setTimeout(r, 150));

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="380"><rect width="520" height="380" fill="#1f2430"/><circle cx="430" cy="76" r="96" fill="#f4511c" opacity="0.92"/><rect x="40" y="188" width="44" height="3" fill="#f4511c"/><text x="40" y="262" font-family="Georgia" font-size="72" fill="#f7f4ef">Inzen</text><text x="42" y="300" font-family="monospace" font-size="13" fill="#b9b2a7">marca / identidade / 2026</text></svg>`;
const dataUri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

const el = (partial) => ({
  id: crypto.randomUUID(),
  boardId: board.id,
  parentId: null,
  section: 'canvas',
  h: null,
  version: 1,
  rank: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
  ...partial,
});

const elements = [
  el({ type: 'card', x: 12, y: 8, w: 28, content: { text: 'Sobre\nInzen é uma marca de moda moderna, conhecida pela estética minimalista, artesanato de alta qualidade e peças versáteis.' } }),
  el({ type: 'image', x: 44, y: 8, w: 28, h: 20, content: { url: dataUri } }),
  el({ type: 'card', x: 76, y: 8, w: 26, content: { text: 'Inspiração\n1 cartão, 1 arquivo' } }),
  el({ type: 'board', x: 12, y: 30, w: 28, h: 14, content: { title: 'Identidade visual', icon: '🎨' } }),
  el({ type: 'link', x: 44, y: 32, w: 26, content: { url: 'https://example.com/brand-guidelines', title: 'brand-guidelines.pdf', site: 'example.com' } }),
  el({ type: 'card', x: 76, y: 30, w: 26, content: { text: 'Tarefas\n· escolher tipografia\n· fechar paleta\n· testar no site' } }),
];

let seq = 0;
for (const element of elements) {
  await new Promise((resolve) => {
    const id = crypto.randomUUID();
    const onMessage = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.k === 'ack' && msg.id === id) {
        seq = msg.seq;
        ws.off('message', onMessage);
        resolve();
      }
    };
    ws.on('message', onMessage);
    ws.send(JSON.stringify({ k: 'act', action: { id, boardId: board.id, type: 'element.create', payload: { element } } }));
  });
}

console.log(JSON.stringify({ boardId: board.id, url: `http://127.0.0.1:4000/#/b/${board.id}`, elements: elements.length, seq }));
ws.close();
