// Cria um quadro de demonstração direto na pasta de dados do app desktop.
// Uso: npm run seed:desktop   (com o mesa fechado)
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const appData =
  process.env.APPDATA ?? join(homedir(), process.platform === 'darwin' ? 'Library/Application Support' : '.config');
const boardsDir = join(appData, 'mesa', 'boards');
mkdirSync(boardsDir, { recursive: true });

const id = crypto.randomUUID();
const now = new Date().toISOString();

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="380"><rect width="520" height="380" fill="#1f2430"/><circle cx="430" cy="76" r="96" fill="#f4511c" opacity="0.92"/><rect x="40" y="188" width="44" height="3" fill="#f4511c"/><text x="40" y="262" font-family="Georgia" font-size="72" fill="#f7f4ef">Inzen</text><text x="42" y="300" font-family="monospace" font-size="13" fill="#b9b2a7">marca / identidade / 2026</text></svg>`;
const url = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;

const el = (partial) => ({
  id: crypto.randomUUID(),
  boardId: id,
  parentId: null,
  section: 'canvas',
  h: null,
  rank: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
  version: 1,
  ...partial,
});

const elements = [
  el({ type: 'card', x: 12, y: 8, w: 28, content: { text: 'Sobre\nInzen é uma marca de moda moderna, conhecida pela estética minimalista, artesanato de alta qualidade e peças versáteis.' } }),
  el({ type: 'image', x: 44, y: 8, w: 28, h: 20, content: { url } }),
  el({ type: 'card', x: 76, y: 8, w: 26, content: { text: 'Inspiração\n1 cartão, 1 arquivo' } }),
  el({ type: 'board', x: 12, y: 30, w: 28, h: 14, content: { title: 'Identidade visual', icon: '🎨' } }),
  el({ type: 'link', x: 44, y: 32, w: 26, content: { url: 'https://example.com/brand-guidelines', title: 'brand-guidelines.pdf', site: 'example.com' } }),
  el({ type: 'card', x: 76, y: 30, w: 26, content: { text: 'Tarefas\n· escolher tipografia\n· fechar paleta\n· testar no site' } }),
];

const doc = {
  id,
  title: 'Ideias de projeto',
  seq: elements.length,
  elements,
  createdAt: now,
  updatedAt: now,
};

const file = join(boardsDir, `${id}.json`);
writeFileSync(file, JSON.stringify(doc, null, 2), 'utf8');
console.log(JSON.stringify({ file, id, elements: elements.length }));
