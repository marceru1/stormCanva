// Testes da exportação do quadro em Markdown. Roda com o test runner do Node:
//   node --test frontend/src/export-md.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardToMarkdown, safeFileName, stamp } from './export-md.ts';
import type { ElementType, MnElement } from './protocol.ts';

// data fixa no fuso local: 1º de dezembro de 2026, 14:32
const NOW = new Date(2026, 11, 1, 14, 32);

const el = (
  id: string,
  type: ElementType,
  x: number | null,
  y: number | null,
  content: Record<string, unknown> = {},
  extra: Partial<MnElement> = {},
): MnElement => ({
  id,
  boardId: 'board',
  parentId: null,
  type,
  section: 'canvas',
  x,
  y,
  w: 26,
  h: null,
  rank: id,
  content,
  version: 1,
  ...extra,
});

const lines = (...rows: string[]) => rows.join('\n');

// ---------------------------------------------------------------- cabeçalho

test('stamp: data e hora locais no formato do cabeçalho', () => {
  assert.equal(stamp(NOW), '2026-12-01 14:32');
});

test('cabeçalho: título, linha de exportação e régua', () => {
  const md = boardToMarkdown({ title: 'Meu quadro', elements: [], now: NOW });
  assert.equal(
    md,
    lines(
      '# Meu quadro',
      '',
      '_exportado do Storm Canva em 2026-12-01 14:32_',
      '',
      '---',
      '',
    ),
  );
});

test('cabeçalho: título vazio vira "Sem título"', () => {
  const md = boardToMarkdown({ title: '   ', elements: [], now: NOW });
  assert.ok(md.startsWith('# Sem título\n'));
});

// ---------------------------------------------------------------- os 7 tipos

test('quadro com os 7 tipos, na ordem visual', () => {
  const elements = [
    el('b', 'board', 0, 0, { title: 'Seção A' }),
    el('c', 'card', 0, 10, { text: '## Olá\n\n**forte**' }),
    el('t', 'todo', 0, 20, {
      title: 'Tarefas',
      items: [
        { id: 'a', text: 'feito', done: true },
        { id: 'b', text: 'aberto', done: false },
      ],
    }),
    el('k', 'code', 0, 30, { language: 'ts', code: 'const x = 1;' }),
    el('l', 'link', 0, 40, {
      url: 'https://example.com',
      title: 'Exemplo',
      preview: { title: 'Exemplo Site', description: '', image: '', favicon: '', fetchedAt: '' },
    }),
    el('i', 'image', 0, 50, { url: 'media/foto.png', title: 'Foto' }),
    el('d', 'draw', 0, 60),
  ];

  const md = boardToMarkdown({ title: 'Meu quadro', elements, now: NOW });

  assert.equal(
    md,
    lines(
      '# Meu quadro',
      '',
      '_exportado do Storm Canva em 2026-12-01 14:32_',
      '',
      '---',
      '',
      '## Seção A',
      '',
      '### Olá',
      '',
      '**forte**',
      '',
      '**Tarefas**',
      '',
      '- [x] feito',
      '- [ ] aberto',
      '',
      '```ts',
      'const x = 1;',
      '```',
      '',
      '[Exemplo Site](https://example.com)',
      '',
      '![Foto](media/foto.png)',
      '',
      '> _1 anotação desenhada não entra no markdown._',
      '',
    ),
  );
  // blocos separados por UMA linha em branco, nunca duas ou mais
  assert.ok(!/\n{3,}/.test(md));
});

// ---------------------------------------------------------------- ordem

test('ordem: de cima para baixo e, na mesma linha, esquerda para direita', () => {
  const elements = [
    el('baixo', 'card', 0, 20, { text: 'BAIXO' }),
    el('direita', 'card', 50, 10, { text: 'DIREITA' }),
    el('esquerda', 'card', 0, 10, { text: 'ESQUERDA' }),
  ];
  const md = boardToMarkdown({ title: 'T', elements, now: NOW });
  assert.ok(md.indexOf('ESQUERDA') < md.indexOf('DIREITA'));
  assert.ok(md.indexOf('DIREITA') < md.indexOf('BAIXO'));
});

test('ordem: elemento sem x/y vai para o fim, na ordem de entrada', () => {
  const elements = [
    el('auto1', 'card', null, null, { text: 'AUTO1' }),
    el('pos', 'card', 5, 5, { text: 'POS' }),
    el('auto2', 'card', null, 9, { text: 'AUTO2' }),
  ];
  const md = boardToMarkdown({ title: 'T', elements, now: NOW });
  assert.ok(md.indexOf('POS') < md.indexOf('AUTO1'));
  assert.ok(md.indexOf('AUTO1') < md.indexOf('AUTO2'));
});

// ---------------------------------------------------------------- cada tipo

test('cartão: markdown entra como está, sem escape', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [el('c', 'card', 0, 0, { text: '# Título\n\n- item\n\n```go\nfunc main() {}\n```' })],
    now: NOW,
  });
  assert.ok(md.includes('# Título\n\n- item\n\n```go\nfunc main() {}\n```'));
});

test('tarefa: título em negrito e itens feitos/abertos', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [
      el('t', 'todo', 0, 0, {
        title: 'Checklist',
        items: [
          { id: '1', text: 'comprar pão', done: true },
          { id: '2', text: 'lavar roupa', done: false },
        ],
      }),
    ],
    now: NOW,
  });
  assert.ok(md.includes('**Checklist**\n\n- [x] comprar pão\n- [ ] lavar roupa'));
});

test('tarefa: sem título exporta só os itens', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [el('t', 'todo', 0, 0, { items: [{ id: '1', text: 'um', done: false }] })],
    now: NOW,
  });
  assert.ok(md.includes('\n\n- [ ] um\n'));
  assert.ok(!md.includes('****'));
});

test('código: cerca com a linguagem gravada', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [el('k', 'code', 0, 0, { language: 'python', code: 'print(1)' })],
    now: NOW,
  });
  assert.ok(md.includes('```python\nprint(1)\n```'));
});

test('código: cerca cresce quando o próprio código tem crases', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [el('k', 'code', 0, 0, { language: 'md', code: 'a\n```\nb' })],
    now: NOW,
  });
  assert.ok(md.includes('````md\na\n```\nb\n````'));
});

test('link: usa o título do preview quando existe', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [
      el('l', 'link', 0, 0, {
        url: 'https://example.com',
        title: 'example.com',
        preview: { title: 'Site maneiro', description: '', image: '', favicon: '', fetchedAt: '' },
      }),
    ],
    now: NOW,
  });
  assert.ok(md.includes('[Site maneiro](https://example.com)'));
});

test('link: sem preview cai no título do cartão e depois na URL', () => {
  const withTitle = boardToMarkdown({
    title: 'T',
    elements: [el('l', 'link', 0, 0, { url: 'https://a.dev', title: 'A' })],
    now: NOW,
  });
  assert.ok(withTitle.includes('[A](https://a.dev)'));

  const noTitle = boardToMarkdown({
    title: 'T',
    elements: [el('l', 'link', 0, 0, { url: 'https://b.dev' })],
    now: NOW,
  });
  assert.ok(noTitle.includes('[https://b.dev](https://b.dev)'));
});

test('imagem: media/ fica relativo e o nome serve de alternativo', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [el('i', 'image', 0, 0, { url: 'media/abc.png' })],
    now: NOW,
  });
  assert.ok(md.includes('![abc.png](media/abc.png)'));
});

test('imagem: URL da porta local vira caminho relativo', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [el('i', 'image', 0, 0, { url: 'http://127.0.0.1:54321/media/foto.jpg', title: 'Foto' })],
    now: NOW,
  });
  assert.ok(md.includes('![Foto](media/foto.jpg)'));
});

test('desenho: fica fora do corpo e é contado no rodapé', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [el('d1', 'draw', 0, 0), el('d2', 'draw', 0, 10)],
    now: NOW,
  });
  assert.ok(!md.includes('anotação desenhada)'), md);
  assert.ok(md.includes('> _2 anotações desenhadas não entram no markdown._'), md);
});

test('moldura com o mesmo nome do quadro não repete o título', () => {
  const md = boardToMarkdown({
    title: 'Sprint 12',
    elements: [el('b', 'board', 0, 0, { title: 'Sprint 12' }), el('c', 'card', 2, 2, { text: 'texto' })],
    now: NOW,
  });
  assert.equal(md.match(/^#\s+Sprint 12$/gm)?.length, 1, md);
  assert.ok(!md.includes('## Sprint 12'), md);
});

test('cartão dentro da moldura herda um título a menos e acompanha a seção', () => {
  const moldura = { ...el('b', 'board', 0, 0, { title: 'Seção' }), w: 60, h: 60 };
  const dentro = el('c', 'card', 4, 4, { text: '# Título do cartão\n\ncorpo' });
  const fora = el('d', 'card', 200, 200, { text: '# Outro' });
  const md = boardToMarkdown({ title: 'Doc', elements: [moldura, dentro, fora], now: NOW });

  assert.ok(md.includes('## Seção'), md);
  assert.ok(md.includes('### Título do cartão'), md);
  // o cartão de fora continua em nível 2 (só um rebaixamento)
  assert.ok(md.includes('## Outro'), md);
  // e o de dentro sai antes do de fora
  assert.ok(md.indexOf('Título do cartão') < md.indexOf('## Outro'), md);
});

test('imagem: usa o name guardado quando não tem título', () => {
  const md = boardToMarkdown({
    title: 'T',
    elements: [el('i', 'image', 0, 0, { url: 'media/abc123.png', name: 'print da tela.png' })],
    now: NOW,
  });
  assert.ok(md.includes('![print da tela.png](media/abc123.png)'), md);
});

// ---------------------------------------------------------------- nome de arquivo

test('safeFileName: minúsculas, sem acento e com hífen', () => {
  assert.equal(safeFileName('Meu Quadro de Ação'), 'meu-quadro-de-acao');
  assert.equal(safeFileName('  Café & Pão!  '), 'cafe-pao');
  assert.equal(safeFileName('já-tem-hifen'), 'ja-tem-hifen');
  assert.equal(safeFileName(''), 'quadro');
  assert.equal(safeFileName('!!!'), 'quadro');
});
