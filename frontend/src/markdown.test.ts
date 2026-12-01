// Parser do markdown do cartão. Roda com o test runner do Node (type stripping):
//   node --test frontend/src/markdown.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInline, parseMarkdown } from './markdown.ts';

test('inline: negrito, itálico, riscado e código', () => {
  assert.deepEqual(parseInline('a **b** c *d* ~~e~~ `f`'), [
    { kind: 'text', text: 'a ' },
    { kind: 'strong', text: 'b' },
    { kind: 'text', text: ' c ' },
    { kind: 'em', text: 'd' },
    { kind: 'text', text: ' ' },
    { kind: 'del', text: 'e' },
    { kind: 'text', text: ' ' },
    { kind: 'code', text: 'f' },
  ]);
});

test('inline: link só aceita http(s) e mostra o texto', () => {
  assert.deepEqual(parseInline('veja [o site](https://exemplo.com/x)'), [
    { kind: 'text', text: 'veja ' },
    { kind: 'link', text: 'o site', href: 'https://exemplo.com/x' },
  ]);
  // javascript: e afins ficam como texto puro
  assert.deepEqual(parseInline('[x](javascript:alert(1))'), [{ kind: 'text', text: '[x](javascript:alert(1))' }]);
});

test('inline: html cru não é interpretado', () => {
  assert.deepEqual(parseInline('<b>oi</b>'), [{ kind: 'text', text: '<b>oi</b>' }]);
});

test('blocos: título, parágrafo e régua', () => {
  const blocks = parseMarkdown('# Título\n\nlinha um\nlinha dois\n\n---');
  assert.deepEqual(
    blocks.map((b) => b.kind),
    ['heading', 'paragraph', 'hr'],
  );
  assert.equal(blocks[0].kind === 'heading' && blocks[0].level, 1);
});

test('blocos: lista com marcadores e numerada', () => {
  const blocks = parseMarkdown('- a\n- b\n\n1. c\n2. d');
  assert.deepEqual(
    blocks.map((b) => (b.kind === 'item' ? b.ordered : b.kind)),
    [false, false, true, true],
  );
});

test('blocos: checkbox de tarefa', () => {
  const blocks = parseMarkdown('- [x] feito\n- [ ] aberto');
  assert.equal(blocks[0].kind, 'item');
  if (blocks[0].kind === 'item') {
    assert.equal(blocks[0].task, true);
    assert.equal(blocks[0].done, true);
    assert.deepEqual(blocks[0].inlines, [{ kind: 'text', text: 'feito' }]);
  }
  if (blocks[1].kind === 'item') assert.equal(blocks[1].done, false);
});

test('blocos: citação e bloco de código com cerca', () => {
  const blocks = parseMarkdown('> cuidado\n\n```ts\nconst a = 1;\n```');
  assert.equal(blocks[0].kind, 'quote');
  assert.equal(blocks[1].kind, 'code');
  if (blocks[1].kind === 'code') {
    assert.equal(blocks[1].lang, 'ts');
    assert.equal(blocks[1].text, 'const a = 1;');
  }
});

test('blocos: código não é interpretado como markdown', () => {
  const blocks = parseMarkdown('```\n# não é título\n**nem negrito**\n```');
  assert.equal(blocks.length, 1);
  if (blocks[0].kind === 'code') assert.equal(blocks[0].text, '# não é título\n**nem negrito**');
});

test('texto vazio não gera bloco', () => {
  assert.deepEqual(parseMarkdown('   \n\n'), []);
});
