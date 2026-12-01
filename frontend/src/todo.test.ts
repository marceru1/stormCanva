// Testes das operações puras do cartão de tarefas. Roda com o test runner do Node:
//   node --test frontend/src/todo.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TodoItem } from './todo.ts';
import {
  addItem,
  parseTodo,
  progressOf,
  removeItem,
  setItemText,
  toggleItem,
} from './todo.ts';

const item = (id: string, done = false, extra: Partial<TodoItem> = {}): TodoItem => ({
  id,
  text: id,
  done,
  ...extra,
});

test('progresso vazio: 0/0 e nenhuma conclusão', () => {
  const p = progressOf([]);
  assert.deepEqual(p, { total: 0, done: 0, ratio: 0, complete: false });
});

test('progresso parcial: 3/7', () => {
  const items = Array.from({ length: 7 }, (_, i) => item(`i${i}`, i < 3));
  const p = progressOf(items);
  assert.equal(p.total, 7);
  assert.equal(p.done, 3);
  assert.equal(p.ratio, 3 / 7);
  assert.equal(p.complete, false);
});

test('progresso total: 100% e concluído', () => {
  const p = progressOf([item('a', true), item('b', true)]);
  assert.equal(p.ratio, 1);
  assert.equal(p.complete, true);
});

test('cria item no fim sem mutar a lista original', () => {
  const base = [item('a')];
  const next = addItem(base, 'comprar pão', 'b');
  assert.equal(next.length, 2);
  assert.deepEqual(next[1], { id: 'b', text: 'comprar pão', done: false });
  assert.equal(base.length, 1);
});

test('remove item pelo id mantendo a ordem', () => {
  const items = [item('a'), item('b'), item('c')];
  assert.deepEqual(
    removeItem(items, 'b').map((i) => i.id),
    ['a', 'c'],
  );
  assert.equal(items.length, 3, 'não pode mutar a lista recebida');
});

test('alternar done preserva o campo due (reservado para lembretes)', () => {
  const due = '2026-12-01T09:00:00.000Z';
  const items = [item('a', false, { due })];
  const toggled = toggleItem(items, 'a');
  assert.equal(toggled[0].done, true);
  assert.equal(toggled[0].due, due);
  assert.equal(items[0].done, false, 'toggle é imutável');
  assert.equal(toggleItem(toggled, 'a')[0].done, false);
});

test('editar o texto preserva done e due', () => {
  const due = '2026-12-01T09:00:00.000Z';
  const items = [item('a', true, { due })];
  const [edited] = setItemText(items, 'a', 'pagar a luz');
  assert.equal(edited.text, 'pagar a luz');
  assert.equal(edited.done, true);
  assert.equal(edited.due, due);
});

test('parseTodo normaliza o content e não descarta due', () => {
  const due = '2026-12-01T09:00:00.000Z';
  const { title, items } = parseTodo({
    title: 'Casa',
    items: [
      { id: 'x', text: 'mercado', done: 1, due },
      null,
      { text: 'sem id' },
    ],
  });
  assert.equal(title, 'Casa');
  assert.equal(items.length, 2);
  assert.equal(items[0].id, 'x');
  assert.equal(items[0].done, false, 'done só é true quando é true');
  assert.equal(items[0].due, due);
  assert.equal(items[1].text, 'sem id');
  assert.equal(items[1].id, 'item-2');
});

test('parseTodo tolera content sem items ou com lixo', () => {
  assert.deepEqual(parseTodo({}), { title: '', items: [] });
  assert.deepEqual(parseTodo({ title: 42, items: 'nada' }), { title: '', items: [] });
});
