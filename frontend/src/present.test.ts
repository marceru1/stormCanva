// Testes da matemática da apresentação. Roda com o test runner do Node:
//   node --test frontend/src/present.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ZOOM_LIMIT, bboxOf, fitView, presentFrames } from './present.ts';
import { GU } from './geometry.ts';
import type { MnElement } from './protocol.ts';

const close = (a: number, b: number, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) <= eps, `esperava ${b}, veio ${a}`);

const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

const el = (
  id: string,
  type: MnElement['type'],
  x: number | null,
  y: number | null,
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
  content: {},
  version: 1,
  ...extra,
});

// ---------------------------------------------------------------- bboxOf

test('bbox: sem caixas devolve null', () => {
  assert.equal(bboxOf([]), null);
  assert.equal(bboxOf([null, undefined]), null);
});

test('bbox: uma caixa é ela mesma', () => {
  assert.deepEqual(bboxOf([rect(10, 20, 30, 40)]), rect(10, 20, 30, 40));
});

test('bbox: une várias caixas, inclusive à esquerda/acima da primeira', () => {
  const b = bboxOf([rect(100, 100, 20, 20), rect(0, 50, 10, 10), rect(120, 30, 10, 90)]);
  assert.deepEqual(b, rect(0, 30, 130, 90));
});

test('bbox: ignora elementos sem x/y (posição automática)', () => {
  const b = bboxOf([
    { x: null, y: null, w: 26, h: 10 },
    { x: 10, y: 10, w: 5, h: 5 },
    { x: undefined, y: 3, w: 5, h: 5 },
  ]);
  assert.deepEqual(b, rect(10, 10, 5, 5));
});

test('bbox: w/h ausentes contam como zero', () => {
  assert.deepEqual(bboxOf([{ x: 5, y: 7 }]), rect(5, 7, 0, 0));
});

// ---------------------------------------------------------------- fitView

test('fitView: frame minúsculo amplia até o teto de 3', () => {
  const v = fitView(rect(0, 0, 10, 10), { w: 1000, h: 800 });
  assert.equal(v.zoom, ZOOM_LIMIT.max);
  // centro do frame (5,5) cai no centro da viewport
  close(5 * v.zoom - v.x, 500);
  close(5 * v.zoom - v.y, 400);
});

test('fitView: frame gigante respeita o zoom mínimo', () => {
  const v = fitView(rect(0, 0, 1_000_000, 1_000_000), { w: 1000, h: 800 });
  assert.equal(v.zoom, 0.15);
  close(500_000 * v.zoom - v.x, 500);
  close(500_000 * v.zoom - v.y, 400);
});

test('fitView: aspect ratio largo é limitado pela largura e respeita 12%', () => {
  const vp = { w: 1000, h: 600 };
  const v = fitView(rect(100, 200, 2000, 500), vp, 0.12);
  // 1000 * (1 - 0.24) / 2000
  close(v.zoom, 0.38);
  close(2000 * v.zoom, vp.w * 0.76);
  // centro do frame centralizado
  close((100 + 1000) * v.zoom - v.x, vp.w / 2);
  close((200 + 250) * v.zoom - v.y, vp.h / 2);
});

test('fitView: aspect ratio alto é limitado pela altura e respeita 12%', () => {
  const vp = { w: 1000, h: 600 };
  const v = fitView(rect(100, 200, 500, 2000), vp, 0.12);
  // 600 * (1 - 0.24) / 2000
  close(v.zoom, 0.228);
  close(2000 * v.zoom, vp.h * 0.76);
  close((100 + 250) * v.zoom - v.x, vp.w / 2);
  close((200 + 1000) * v.zoom - v.y, vp.h / 2);
});

test('fitView: bbox degenerada (w/h 0) não gera Infinity', () => {
  const v = fitView(rect(40, 40, 0, 0), { w: 800, h: 600 });
  assert.ok(Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.zoom));
  assert.equal(v.zoom, ZOOM_LIMIT.max);
});

// ---------------------------------------------------------------- presentFrames

test('frames: quadros ordenados por rank quando não há present.order', () => {
  const els = [
    el('b', 'board', 0, 0, { rank: 'b' }),
    el('a', 'board', 100, 0, { rank: 'a' }),
    el('c', 'board', 50, 0, { rank: 'c' }),
  ];
  assert.deepEqual(
    presentFrames(els).map((f) => f.id),
    ['a', 'b', 'c'],
  );
});

test('frames: present.order sobrepõe o rank', () => {
  const els = [
    el('a', 'board', 0, 0, { rank: 'a', content: { present: { order: 3 } } }),
    el('b', 'board', 0, 0, { rank: 'b', content: { present: { order: 1 } } }),
    el('c', 'board', 0, 0, { rank: 'c' }),
  ];
  assert.deepEqual(
    presentFrames(els).map((f) => f.id),
    ['b', 'a', 'c'],
  );
});

test('frames: board vence a seleção e os cartões', () => {
  const els = [el('card', 'card', 0, 0), el('frame', 'board', 100, 100)];
  assert.deepEqual(
    presentFrames(els, ['card']).map((f) => f.id),
    ['frame'],
  );
});

test('frames: sem quadros, usa a seleção ordenada por y e depois x', () => {
  const els = [
    el('baixo', 'card', 0, 200),
    el('direita', 'card', 200, 100),
    el('esquerda', 'card', 0, 100),
    el('fora', 'card', 0, 0),
  ];
  assert.deepEqual(
    presentFrames(els, ['baixo', 'direita', 'esquerda']).map((f) => f.id),
    ['esquerda', 'direita', 'baixo'],
  );
});

test('frames: sem quadros e sem seleção, apresenta todos os cartões em y/x', () => {
  const els = [el('c', 'card', 0, 20), el('a', 'card', 0, 10), el('b', 'card', 10, 10), el('img', 'image', 0, 0)];
  assert.deepEqual(
    presentFrames(els).map((f) => f.id),
    ['a', 'b', 'c'],
  );
});

test('frames: usa GU para converter grid em px e ignora posição automática', () => {
  const els = [el('a', 'board', 2, 3, { w: 26, h: 14 }), el('auto', 'board', null, null)];
  const frames = presentFrames(els);
  assert.equal(frames.length, 1);
  assert.deepEqual(frames[0].rect, { x: 2 * GU, y: 3 * GU, w: 26 * GU, h: 14 * GU });
});

test('frames: nada apresentável devolve vazio', () => {
  assert.deepEqual(presentFrames([]), []);
  assert.deepEqual(presentFrames([el('auto', 'card', null, null)]), []);
});
