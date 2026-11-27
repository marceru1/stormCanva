// Teste da geometria de colisão. Roda com o test runner do Node (type stripping):
//   node --test frontend/src/geometry.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pushOut, overlaps } from './geometry.ts';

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
