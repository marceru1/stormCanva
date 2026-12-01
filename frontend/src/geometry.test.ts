// Teste da geometria de colisão. Roda com o test runner do Node (type stripping):
//   node --test frontend/src/geometry.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pushOut,
  overlaps,
  marqueeHits,
  imageBox,
  snapRects,
  alignRects,
  distributeRects,
  layoutGrid,
  layoutColumn,
} from './geometry.ts';

const rect = (x: number, y: number, w = 10, h = 10) => ({ x, y, w, h });

test('empurra apenas a penetração, no eixo mais raso', () => {
  const out = pushOut(rect(0, 0), [{ id: 'a', rect: rect(5, 0) }]);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
  assert.equal(out[0].x, 11); // 10 + folga
  assert.equal(out[0].y, 0);
});

test('não arremessa um elemento grande (quadro embaixo de cartão)', () => {
  const out = pushOut(rect(10, 10), [{ id: 'big', rect: rect(0, 0, 100, 100) }]);
  assert.equal(out.length, 1);
  assert.ok(Math.abs(out[0].x) <= 12, `x moveu demais: ${out[0].x}`);
  assert.ok(Math.abs(out[0].y) <= 12, `y moveu demais: ${out[0].y}`);
});

test('não mexe em quem não encosta', () => {
  const out = pushOut(rect(0, 0), [
    { id: 'a', rect: rect(50, 50) },
    { id: 'b', rect: rect(80, 80) },
  ]);
  assert.deepEqual(out, []);
});

test('uma linha de cards: só o vizinho encostado se move (sem dominó)', () => {
  const others = [
    { id: 'a', rect: rect(6, 0) },
    { id: 'b', rect: rect(12, 0) },
    { id: 'c', rect: rect(18, 0) },
  ];
  const out = pushOut(rect(0, 0), others);
  assert.equal(out.length, 1, 'só o card encostado deveria sair');
  assert.equal(out[0].id, 'a');
  assert.ok(Math.abs(out[0].x) < 30, `deslocamento grande: ${out[0].x}`);
});

test('empurrar para cima quando o solto está abaixo', () => {
  const out = pushOut(rect(0, 8), [{ id: 'a', rect: rect(0, 0) }]);
  assert.equal(out.length, 1);
  assert.ok(out[0].y <= 0, `deveria subir, veio y=${out[0].y}`);
});

test('overlaps é exclusivo nas bordas', () => {
  assert.equal(overlaps(rect(0, 0), rect(10, 0)), false);
  assert.equal(overlaps(rect(0, 0), rect(9.9, 0)), true);
});

// ---------- guias magnéticas ----------

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

test('encaixa a borda dentro do limiar e devolve a guia', () => {
  const res = snapRects(rect(10.3, 0), [{ id: 'a', rect: rect(10, 20) }], 0.6);
  assert.ok(near(res.dx, -0.3), `dx=${res.dx}`);
  assert.equal(res.guides.length, 1);
  assert.equal(res.guides[0].axis, 'x');
  assert.equal(res.guides[0].pos, 10);
  // cobre o que se move (y 0..10) e o vizinho (y 20..30)
  assert.equal(res.guides[0].from, 0);
  assert.equal(res.guides[0].to, 30);
});

test('não encaixa fora do limiar e cai na grade', () => {
  const res = snapRects(rect(10.9, 0), [{ id: 'a', rect: rect(10, 30) }], 0.5);
  assert.equal(res.guides.length, 0);
  assert.ok(near(res.dx, 0.1), `dx deveria ser a correção de grade, veio ${res.dx}`);
  assert.equal(res.dy, 0);
});

test('centro alinha ao centro; borda alinha à borda', () => {
  // centros em 15; o do que se move em 15.4
  const center = snapRects(rect(10.4, 0, 10, 10), [{ id: 'a', rect: rect(8, 20, 14, 10) }], 0.6);
  assert.ok(near(center.dx, -0.4), `dx=${center.dx}`);
  assert.equal(center.guides[0].pos, 15);

  const edge = snapRects(rect(10.2, 0, 10, 10), [{ id: 'a', rect: rect(10, 20, 14, 10) }], 0.6);
  assert.ok(near(edge.dx, -0.2), `dx=${edge.dx}`);
  assert.equal(edge.guides[0].pos, 10);
});

test('dois elementos no mesmo X geram uma única guia cobrindo os dois', () => {
  const others = [
    { id: 'a', rect: rect(10, 0, 10, 10) },
    { id: 'b', rect: rect(10, 40, 10, 10) },
  ];
  const res = snapRects(rect(10.2, 20, 10, 10), others, 0.6);
  const gx = res.guides.filter((g) => g.axis === 'x');
  assert.equal(gx.length, 1);
  assert.equal(gx[0].pos, 10);
  assert.equal(gx[0].from, 0);
  assert.equal(gx[0].to, 50);
});

test('sem vizinho, o encaixe é só a grade (sem guia)', () => {
  const res = snapRects(rect(10.4, 3.6), [], 0.6);
  assert.ok(near(res.dx, -0.4));
  assert.ok(near(res.dy, 0.4));
  assert.deepEqual(res.guides, []);
});

// ---------- alinhar / distribuir ----------

test('alignRects esquerda/centro/direita usam a bounding box', () => {
  const rs = [rect(0, 0, 4, 4), rect(5, 10, 8, 4), rect(12, 20, 4, 4)];
  assert.deepEqual(alignRects(rs, 'left').map((p) => p.x), [0, 0, 0]);
  assert.deepEqual(alignRects(rs, 'right').map((p) => p.x), [12, 8, 12]);
  // caixa 0..16 → centro 8
  assert.deepEqual(alignRects(rs, 'centerX').map((p) => p.x), [6, 4, 6]);
  // o outro eixo não se mexe
  assert.deepEqual(alignRects(rs, 'left').map((p) => p.y), [0, 10, 20]);
});

test('alignRects topo/centro/base usam a bounding box', () => {
  const rs = [rect(0, 0, 4, 4), rect(10, 6, 4, 8), rect(20, 20, 4, 2)];
  assert.deepEqual(alignRects(rs, 'top').map((p) => p.y), [0, 0, 0]);
  assert.deepEqual(alignRects(rs, 'bottom').map((p) => p.y), [18, 14, 20]);
  // caixa 0..22 → centro 11
  assert.deepEqual(alignRects(rs, 'centerY').map((p) => p.y), [9, 7, 10]);
});

test('distributeRects mantém as pontas e iguala os vãos', () => {
  const rs = [rect(0, 0, 4, 4), rect(5, 10, 4, 4), rect(20, 20, 4, 4)];
  assert.deepEqual(distributeRects(rs, 'x').map((p) => p.x), [0, 10, 20]);
});

test('distributeRects com larguras diferentes e 4 itens', () => {
  const rs = [rect(0, 0, 4, 4), rect(6, 0, 6, 4), rect(15, 0, 2, 4), rect(30, 0, 4, 4)];
  const out = distributeRects(rs, 'x');
  assert.deepEqual(out.map((p) => p.x), [0, 10, 22, 30]);
  // vãos entre bordas: 6, 6, 6
  const gaps = out.slice(1).map((p, i) => p.x - (out[i].x + rs[i].w));
  assert.deepEqual(gaps, [6, 6, 6]);
});

test('distributeRects com menos de 3 não muda nada', () => {
  const rs = [rect(0, 0), rect(5, 0)];
  assert.deepEqual(distributeRects(rs, 'x').map((p) => p.x), [0, 5]);
});

test('distributeRects devolve na ordem de entrada', () => {
  const rs = [rect(20, 0, 4, 4), rect(0, 0, 4, 4), rect(6, 0, 4, 4)];
  // ordem visual: índices 1 (0), 2 (6), 0 (20) → o do meio vai para 10
  assert.deepEqual(distributeRects(rs, 'x').map((p) => p.x), [20, 0, 10]);
});

test('distributeRects no eixo Y', () => {
  const rs = [rect(0, 0, 4, 4), rect(10, 3, 4, 6), rect(20, 20, 4, 2)];
  assert.deepEqual(distributeRects(rs, 'y').map((p) => p.y), [0, 9, 20]);
});

// ---------- auto-layout ----------

test('layoutGrid usa N colunas e nada se sobrepõe', () => {
  const rs = [rect(100, 100, 10, 5), rect(0, 0, 10, 5), rect(50, 50, 10, 5), rect(20, 20, 10, 5)];
  const out = layoutGrid(rs, { columns: 2, gap: 2 });
  // ordem visual: índices 1, 3, 2, 0
  assert.deepEqual(out[1], { x: 0, y: 0 });
  assert.deepEqual(out[3], { x: 12, y: 0 });
  assert.deepEqual(out[2], { x: 0, y: 7 });
  assert.deepEqual(out[0], { x: 12, y: 7 });

  for (let i = 0; i < out.length; i++) {
    for (let j = i + 1; j < out.length; j++) {
      assert.equal(
        overlaps({ ...rs[i], ...out[i] }, { ...rs[j], ...out[j] }),
        false,
        `sobreposição entre ${i} e ${j}`,
      );
    }
  }
});

test('layoutGrid lida com tamanhos mistos sem sobrepor', () => {
  const rs = [rect(0, 0, 10, 5), rect(50, 0, 20, 8), rect(100, 0, 5, 3)];
  const out = layoutGrid(rs, { columns: 2, gap: 2 });
  // célula 20×8: (0,0), (22,0), (0,10)
  assert.deepEqual(out, [
    { x: 0, y: 0 },
    { x: 22, y: 0 },
    { x: 0, y: 10 },
  ]);
});

test('layoutColumn empilha na ordem visual com vão fixo', () => {
  const rs = [rect(100, 50, 10, 5), rect(0, 0, 10, 5), rect(50, 25, 10, 5)];
  const out = layoutColumn(rs, { gap: 1, originX: 0, originY: 0 });
  assert.deepEqual(out[1], { x: 0, y: 0 });
  assert.deepEqual(out[2], { x: 0, y: 6 });
  assert.deepEqual(out[0], { x: 0, y: 12 });
});

// ---------- retângulo elástico de seleção ----------

const items = [
  { id: 'a', rect: rect(0, 0, 10, 10) },
  { id: 'b', rect: rect(40, 0, 10, 10) },
  { id: 'c', rect: rect(0, 40, 10, 10) },
];

test('marquee: pega quem está inteiro dentro', () => {
  assert.deepEqual(marqueeHits(items, rect(-1, -1, 12, 12)), ['a']);
});

test('marquee: pega quem só encosta na borda', () => {
  assert.deepEqual(marqueeHits(items, rect(10, 5, 2, 2)), ['a']);
});

test('marquee: pega vários de uma vez, inclusive cruzando no meio', () => {
  assert.deepEqual(marqueeHits(items, rect(5, 5, 40, 5)), ['a', 'b']);
});

test('marquee: área fora de todos não pega ninguém', () => {
  assert.deepEqual(marqueeHits(items, rect(100, 100, 10, 10)), []);
});

test('marquee: clique sem arrasto (área 0x0) não seleciona', () => {
  assert.deepEqual(marqueeHits(items, rect(5, 5, 0, 0)), []);
});

test('marquee: área de altura 0 mas com largura ainda pega (arrasto na horizontal)', () => {
  assert.deepEqual(marqueeHits(items, rect(-1, 4, 60, 0)), ['a', 'b']);
});

// ---------- tamanho inicial do cartão de imagem ----------

test('imageBox: usa o tamanho natural em unidades de grade', () => {
  assert.deepEqual(imageBox({ w: 1200, h: 800 }, { w: 1600, h: 900 }), { w: 120, h: 80 });
});

test('imageBox: encolhe proporcional quando não cabe na tela', () => {
  // 4000x3000 numa área de 1600x900 → escala 0.3 (limite é a altura)
  assert.deepEqual(imageBox({ w: 4000, h: 3000 }, { w: 1600, h: 900 }), { w: 120, h: 90 });
});

test('imageBox: nunca amplia imagem pequena', () => {
  assert.deepEqual(imageBox({ w: 300, h: 200 }, { w: 1600, h: 900 }), { w: 30, h: 20 });
});

test('imageBox: respeita o mínimo utilizável', () => {
  const box = imageBox({ w: 8, h: 8 }, { w: 1600, h: 900 });
  assert.deepEqual(box, { w: 6, h: 4 });
});
