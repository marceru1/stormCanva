// Testes da bounding box do export:
//   node --test frontend/src/export-bounds.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportBounds, type ExportRect } from './export-bounds.ts';

const rect = (id: string, x: number, y: number, w: number, h: number): ExportRect => ({ id, x, y, w, h });

test('sem seleção, usa todos os elementos com padding padrão de 40', () => {
  const all = [rect('a', 100, 100, 260, 140), rect('b', 400, 300, 100, 50)];
  assert.deepEqual(exportBounds(all), { x: 60, y: 60, w: 480, h: 330 });
});

test('selection só considera os ids selecionados', () => {
  const all = [rect('a', 100, 100, 260, 140), rect('b', 400, 300, 100, 50)];
  assert.deepEqual(exportBounds(all, ['b'], { selection: true }), { x: 360, y: 260, w: 180, h: 130 });
});

test('selection vazia cai no quadro inteiro', () => {
  const all = [rect('a', 0, 0, 100, 100)];
  assert.deepEqual(exportBounds(all, [], { selection: true }), { x: -40, y: -40, w: 180, h: 180 });
});

test('padding customizado e zero', () => {
  const all = [rect('a', 10.4, 20.7, 30.2, 40.1)];
  assert.deepEqual(exportBounds(all, [], { padding: 0 }), { x: 10, y: 20, w: 31, h: 41 });
  assert.deepEqual(exportBounds(all, [], { padding: 8 }), { x: 2, y: 12, w: 47, h: 57 });
});

test('padding negativo vira zero', () => {
  const all = [rect('a', 0, 0, 10, 10)];
  assert.deepEqual(exportBounds(all, [], { padding: -5 }), { x: 0, y: 0, w: 10, h: 10 });
});

test('quadro vazio devolve null', () => {
  assert.equal(exportBounds([]), null);
  assert.equal(exportBounds([], ['a'], { selection: true }), null);
});

test('seleção com id inexistente cai no quadro inteiro', () => {
  const all = [rect('a', 100, 100, 50, 50)];
  assert.deepEqual(exportBounds(all, ['z'], { selection: true }), { x: 60, y: 60, w: 130, h: 130 });
});

test('arredonda para fora sem cortar o conteúdo', () => {
  const all = [rect('a', 10.9, 10.1, 20.2, 20.8)];
  const b = exportBounds(all, [], { padding: 0 })!;
  assert.equal(b.x, 10);
  assert.equal(b.y, 10);
  assert.ok(b.x + b.w >= 10.9 + 20.2);
  assert.ok(b.y + b.h >= 10.1 + 20.8);
});
