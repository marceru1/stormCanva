// Teste puro da normalização de linguagem do cartão de código.
//   node --test src/codeLang.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FALLBACK_LANGUAGE,
  MAX_HIGHLIGHT_LINES,
  codeLineCount,
  languageLabel,
  normalizeLanguage,
  shouldHighlight,
} from './codeLang.ts';

test('apelido curto vira o id canônico', () => {
  assert.equal(normalizeLanguage('ts'), 'typescript');
  assert.equal(normalizeLanguage('js'), 'javascript');
  assert.equal(normalizeLanguage('py'), 'python');
  assert.equal(normalizeLanguage('sh'), 'bash');
  assert.equal(normalizeLanguage('md'), 'markdown');
});

test('id canônico passa direto, sem diferenciar maiúsculas/espaços', () => {
  assert.equal(normalizeLanguage('typescript'), 'typescript');
  assert.equal(normalizeLanguage('  TypeScript '), 'typescript');
  assert.equal(normalizeLanguage('GO'), 'go');
});

test('html e variantes caem no módulo xml (que cobre HTML no highlight.js)', () => {
  assert.equal(normalizeLanguage('html'), 'xml');
  assert.equal(normalizeLanguage('svg'), 'xml');
  assert.equal(normalizeLanguage('xml'), 'xml');
});

test('linguagem desconhecida, vazia ou inválida cai em plaintext', () => {
  assert.equal(normalizeLanguage('cobol'), FALLBACK_LANGUAGE);
  assert.equal(normalizeLanguage(''), FALLBACK_LANGUAGE);
  assert.equal(normalizeLanguage('   '), FALLBACK_LANGUAGE);
  assert.equal(normalizeLanguage(undefined), FALLBACK_LANGUAGE);
  assert.equal(normalizeLanguage(42), FALLBACK_LANGUAGE);
});

test('plaintext e apelidos de texto puro são preservados', () => {
  assert.equal(normalizeLanguage('plaintext'), FALLBACK_LANGUAGE);
  assert.equal(normalizeLanguage('txt'), FALLBACK_LANGUAGE);
  assert.equal(normalizeLanguage('TEXT'), FALLBACK_LANGUAGE);
});

test('rótulo legível para o seletor', () => {
  assert.equal(languageLabel('typescript'), 'TypeScript');
  assert.equal(languageLabel('xml'), 'HTML / XML');
  assert.equal(languageLabel('plaintext'), 'Texto');
});

test('contagem de linhas e corte do highlight em código grande', () => {
  assert.equal(codeLineCount(''), 0);
  assert.equal(codeLineCount('uma linha'), 1);
  assert.equal(codeLineCount('a\nb\nc'), 3);
  assert.equal(shouldHighlight('a\nb'), true);
  assert.equal(shouldHighlight('x\n'.repeat(MAX_HIGHLIGHT_LINES)), false);
  assert.equal(shouldHighlight('x\n'.repeat(MAX_HIGHLIGHT_LINES - 1)), true);
});
