// Testes do nome de arquivo do export:
//   node --test frontend/src/export-name.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportFileName, safeFileName } from './export-name.ts';

test('safeFileName baixa a caixa e troca espaços por hífen', () => {
  assert.equal(safeFileName('Meu Quadro de Ideias'), 'meu-quadro-de-ideias');
});

test('safeFileName remove acentos', () => {
  assert.equal(safeFileName('Ação & Reação!'), 'acao-reacao');
  assert.equal(safeFileName('Café — 2026'), 'cafe-2026');
});

test('safeFileName colapsa símbolos e apara as pontas', () => {
  assert.equal(safeFileName('  --Plano   B--  '), 'plano-b');
  assert.equal(safeFileName('***'), 'quadro');
  assert.equal(safeFileName(''), 'quadro');
});

test('exportFileName junta título, data ISO e extensão', () => {
  const date = new Date('2026-12-01T15:30:00Z');
  assert.equal(exportFileName('Plano Ação', 'png', date), 'plano-acao - 2026-12-01.png');
  assert.equal(exportFileName('Sem título', '.pdf', date), 'sem-titulo - 2026-12-01.pdf');
  assert.equal(exportFileName('', 'png', date), 'quadro - 2026-12-01.png');
});
