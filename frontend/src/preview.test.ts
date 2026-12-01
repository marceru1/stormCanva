// Testes das utilidades puras do preview de link:
//   node --test frontend/src/preview.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  linkPreviewOf,
  previewHost,
  previewImageSrc,
  previewFaviconSrc,
  resolveMediaUrl,
  type LinkPreview,
} from './preview.ts';

const preview = (patch: Partial<LinkPreview> = {}): LinkPreview => ({
  url: 'https://exemplo.com/noticia',
  title: 'Uma notícia',
  description: 'Resumo curto',
  image: 'media/abc123.png',
  favicon: 'media/def456.ico',
  fetchedAt: '2026-11-30T12:00:00Z',
  ...patch,
});

test('linkPreviewOf recusa valores que não são um preview utilizável', () => {
  assert.equal(linkPreviewOf(undefined), null);
  assert.equal(linkPreviewOf({}), null);
  assert.equal(linkPreviewOf({ preview: null }), null);
  assert.equal(linkPreviewOf({ preview: 'texto' }), null);
  assert.equal(linkPreviewOf({ preview: [] }), null);
  assert.equal(linkPreviewOf({ preview: {} }), null);
  assert.equal(linkPreviewOf({ preview: { url: 'https://x.com' } }), null);
});

test('linkPreviewOf aceita preview parcial e normaliza os campos', () => {
  const p = linkPreviewOf({ preview: { title: '  Só título  ', image: 'media/x.png' } });
  assert.ok(p);
  assert.equal(p.title, 'Só título');
  assert.equal(p.image, 'media/x.png');
  assert.equal(p.url, '');
  assert.equal(p.description, '');
});

test('previewHost usa a URL do preview e cai para a URL do cartão', () => {
  assert.equal(previewHost(preview(), 'https://outro.com/x'), 'exemplo.com');
  assert.equal(previewHost(preview({ url: '' }), 'https://cartao.com/pagina'), 'cartao.com');
  assert.equal(previewHost(preview({ url: 'não é url' }), 'também não'), 'também não');
});

test('resolveMediaUrl junta media/ com o mediaBase sem tocar em URLs externas', () => {
  assert.equal(resolveMediaUrl('media/foto.png', 'http://127.0.0.1:9000/media/'), 'http://127.0.0.1:9000/media/foto.png');
  assert.equal(resolveMediaUrl('media/foto.png'), 'media/foto.png');
  assert.equal(resolveMediaUrl('https://cdn.com/foto.png', 'http://127.0.0.1:9000/media/'), 'https://cdn.com/foto.png');
});

test('previewImageSrc e previewFaviconSrc devolvem vazio quando não há arquivo', () => {
  const base = 'http://127.0.0.1:9000/media/';
  assert.equal(previewImageSrc(preview(), base), 'http://127.0.0.1:9000/media/abc123.png');
  assert.equal(previewFaviconSrc(preview(), base), 'http://127.0.0.1:9000/media/def456.ico');
  assert.equal(previewImageSrc(preview({ image: '' }), base), '');
  assert.equal(previewFaviconSrc(preview({ favicon: '' }), base), '');
});
