// Testes das funções puras do desenho (sem navegador):
//   node --test frontend/src/draw.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  absolutePoints,
  appendSample,
  boundsOfPoints,
  hasDrawableStroke,
  localPoints,
  pathLength,
  pointsForShape,
  readDrawContent,
  scalePoints,
  translatePoints,
  twoPointBox,
} from './draw.ts';

test('bbox de uma polilinha: arredonda para fora e nunca fica com aresta zero', () => {
  assert.deepEqual(boundsOfPoints([2, 3, 10, 7]), { x: 2, y: 3, w: 8, h: 4 });
  assert.deepEqual(boundsOfPoints([-3, -2, 4, 5]), { x: -3, y: -2, w: 7, h: 7 });
  assert.deepEqual(boundsOfPoints([2.5, 3.5, 10.5, 7.5]), { x: 2, y: 3, w: 9, h: 5 });
  // linha reta horizontal: altura vira 1
  assert.deepEqual(boundsOfPoints([0, 4, 10, 4]), { x: 0, y: 4, w: 10, h: 1 });
  // ponto único: caixa de 1 unidade no próprio ponto
  assert.deepEqual(boundsOfPoints([5, 5]), { x: 5, y: 5, w: 1, h: 1 });
});

test('normaliza e desnormaliza pontos pela bounding box', () => {
  const box = { x: 2, y: 3, w: 8, h: 4 };
  const local = localPoints([2, 3, 10, 7], box);
  assert.deepEqual(local, [0, 0, 80, 40]); // 1 unidade = 10 px
  assert.deepEqual(absolutePoints(local, box), [2, 3, 10, 7]);
});

test('resize escala os pontos proporcionais à nova caixa', () => {
  assert.deepEqual(scalePoints([0, 0, 10, 10], { x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 20, h: 5 }), [
    0, 0, 20, 5,
  ]);
  // caixa deslocada + fator diferente em cada eixo
  assert.deepEqual(scalePoints([2, 3, 10, 7], { x: 2, y: 3, w: 8, h: 4 }, { x: 0, y: 0, w: 4, h: 2 }), [
    0, 0, 4, 2,
  ]);
});

test('translada pontos absolutos junto com o envelope', () => {
  assert.deepEqual(translatePoints([2, 3, 10, 7], 3, -1), [5, 2, 13, 6]);
});

test('dois pontos viram caixa normalizada mesmo no arrasto invertido', () => {
  const normal = twoPointBox({ x: 2, y: 3 }, { x: 10, y: 7 });
  const invertido = twoPointBox({ x: 10, y: 7 }, { x: 2, y: 3 });
  assert.deepEqual(normal, { x: 2, y: 3, w: 8, h: 4 });
  assert.deepEqual(invertido, normal);

  // retângulo/elipse não dependem da direção do arrasto
  assert.deepEqual(pointsForShape('rect', { x: 10, y: 7 }, { x: 2, y: 3 }), [2, 3, 10, 7]);
  assert.deepEqual(pointsForShape('ellipse', { x: 10, y: 7 }, { x: 2, y: 3 }), [2, 3, 10, 7]);

  // seta preserva início → fim (a direção importa)
  assert.deepEqual(pointsForShape('arrow', { x: 10, y: 7 }, { x: 2, y: 3 }), [10, 7, 2, 3]);
});

test('amostragem do traço livre arredonda para 0,5 e ignora micro-movimento', () => {
  assert.deepEqual(appendSample([], 1.26, 7.74), [1.5, 7.5]);
  assert.deepEqual(appendSample([0, 0], 0.2, 0.1), [0, 0]); // arredonda para o mesmo ponto
  assert.deepEqual(appendSample([0, 0], 1, 1), [0, 0, 1, 1]);
  // limite de pontos: devolve a mesma referência sem crescer
  const cheio = [0, 0];
  assert.equal(appendSample(cheio, 5, 5, 0.5, 1), cheio);
});

test('clique sem arrasto não cria desenho', () => {
  assert.equal(hasDrawableStroke([0, 0, 0, 0]), false);
  assert.equal(hasDrawableStroke([0, 0, 0.5, 0]), false);
  assert.equal(hasDrawableStroke([0, 0, 10, 0]), true);
  assert.equal(hasDrawableStroke([0, 0, 0.75, 0, 1.5, 0]), true);
});

test('comprimento da polilinha soma os segmentos', () => {
  assert.equal(pathLength([0, 0, 3, 4]), 5);
  assert.equal(pathLength([0, 0, 3, 4, 3, 7]), 8);
});

test('readDrawContent é defensivo com content antigo/parcial', () => {
  assert.deepEqual(readDrawContent(undefined), {
    shape: 'free',
    points: [],
    stroke: '#1f2430',
    fill: 'none',
    strokeWidth: 2,
  });

  const c = readDrawContent({
    shape: 'oval',
    points: [0, 0, 'x', 10, 10, Number.NaN],
    stroke: '#f4511c',
    fill: '#fff',
    strokeWidth: 99,
  });
  assert.equal(c.shape, 'free'); // shape inválido cai no livre
  assert.deepEqual(c.points, [0, 0, 10, 10]); // descarta lixo e o ímpar final
  assert.equal(c.strokeWidth, 6); // limita a 1..6
});
