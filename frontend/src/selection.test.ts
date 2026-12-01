// Testes puros de agrupamento/trava. Roda com o test runner do Node:
//   node --test src/selection.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MnElement } from './protocol.ts';
import {
  expandSelection,
  groupIdOf,
  groupMemberCount,
  isLocked,
  lockedIds,
  unlockedIds,
} from './selection.ts';

const el = (id: string, content: Record<string, unknown> = {}): MnElement => ({
  id,
  boardId: 'board',
  parentId: null,
  type: 'card',
  section: 'canvas',
  x: 0,
  y: 0,
  w: 26,
  h: 8,
  rank: id,
  content,
  version: 1,
});

const mapOf = (...els: MnElement[]) =>
  Object.fromEntries(els.map((e) => [e.id, e]));

const sorted = (ids: string[]) => [...ids].sort();

test('selecionar um membro seleciona o grupo inteiro', () => {
  const map = mapOf(
    el('a', { groupId: 'g1' }),
    el('b', { groupId: 'g1' }),
    el('c', { groupId: 'g1' }),
    el('d'),
  );
  assert.deepEqual(sorted(expandSelection(map, ['b'])), ['a', 'b', 'c']);
});

test('shift-click: a seleção anterior + o grupo do novo membro', () => {
  const map = mapOf(
    el('a', { groupId: 'g1' }),
    el('b', { groupId: 'g1' }),
    el('d'),
  );
  assert.deepEqual(sorted(expandSelection(map, ['a', 'd'])), ['a', 'b', 'd']);
});

test('dois grupos diferentes são unidos sem duplicar ids', () => {
  const map = mapOf(
    el('a', { groupId: 'g1' }),
    el('b', { groupId: 'g1' }),
    el('c', { groupId: 'g2' }),
    el('d', { groupId: 'g2' }),
  );
  const out = expandSelection(map, ['a', 'c', 'a']);
  assert.deepEqual(sorted(out), ['a', 'b', 'c', 'd']);
});

test('elemento sem grupo fica sozinho', () => {
  const map = mapOf(el('a'), el('b'));
  assert.deepEqual(expandSelection(map, ['a']), ['a']);
});

test('elemento travado é incluído (para poder destravar)', () => {
  const map = mapOf(
    el('a', { groupId: 'g1', locked: true }),
    el('b', { groupId: 'g1' }),
  );
  assert.deepEqual(sorted(expandSelection(map, ['b'])), ['a', 'b']);
});

test('ids desconhecidos são ignorados', () => {
  const map = mapOf(el('a'));
  assert.deepEqual(expandSelection(map, ['a', 'sumiu']), ['a']);
});

test('groupIdOf ignora valor vazio ou de tipo errado', () => {
  assert.equal(groupIdOf(el('a', { groupId: 'g1' })), 'g1');
  assert.equal(groupIdOf(el('a', { groupId: '' })), null);
  assert.equal(groupIdOf(el('a', { groupId: 42 })), null);
  assert.equal(groupIdOf(el('a')), null);
});

test('isLocked só aceita o booleano true', () => {
  assert.equal(isLocked(el('a', { locked: true })), true);
  assert.equal(isLocked(el('a', { locked: false })), false);
  assert.equal(isLocked(el('a', { locked: 'true' })), false);
  assert.equal(isLocked(el('a')), false);
});

test('lockedIds/unlockedIds separam quem pode ser mutado', () => {
  const map = mapOf(
    el('a', { locked: true }),
    el('b'),
    el('c', { locked: true }),
  );
  assert.deepEqual(lockedIds(map, ['a', 'b', 'c', 'x']), ['a', 'c']);
  assert.deepEqual(unlockedIds(map, ['a', 'b', 'c', 'x']), ['b']);
});

test('groupMemberCount conta os membros', () => {
  const map = mapOf(
    el('a', { groupId: 'g1' }),
    el('b', { groupId: 'g1' }),
    el('c', { groupId: 'g2' }),
  );
  assert.equal(groupMemberCount(map, 'g1'), 2);
  assert.equal(groupMemberCount(map, 'g2'), 1);
  assert.equal(groupMemberCount(map, 'nada'), 0);
});
