// Testes do escritor de PDF:
//   node --test frontend/src/export-pdf.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPdf, jpegSize } from './export-pdf.ts';

/** JPEG mínimo com SOF0 válido (640×480) + preenchimento para passar de 1 kB. */
function fakeJpeg(w = 640, h = 480, filler = 2048): Uint8Array {
  const sof = [
    0xff, 0xc0, 0x00, 0x11, 0x08, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff, 0x03,
    0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
  ];
  const out = new Uint8Array(2 + sof.length + filler + 2);
  out.set([0xff, 0xd8], 0);
  out.set(sof, 2);
  out.fill(0x11, 2 + sof.length, 2 + sof.length + filler);
  out.set([0xff, 0xd9], out.length - 2);
  return out;
}

const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

test('jpegSize lê as dimensões do SOF', () => {
  assert.deepEqual(jpegSize(fakeJpeg(640, 480)), { w: 640, h: 480 });
  assert.deepEqual(jpegSize(fakeJpeg(1920, 1080)), { w: 1920, h: 1080 });
  assert.deepEqual(jpegSize(new Uint8Array()), { w: 1, h: 1 });
  assert.deepEqual(jpegSize(new Uint8Array([0, 1, 2, 3])), { w: 1, h: 1 });
});

test('buildPdf gera um PDF 1.4 com uma página e o JPEG embutido', () => {
  const jpeg = fakeJpeg();
  const pdf = buildPdf(jpeg, 100, 50);
  const text = latin1(pdf);

  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.endsWith('%%EOF\n'));
  assert.match(text, /\/MediaBox \[0 0 100 50\]/);
  assert.match(text, /\/Width 640 \/Height 480/);
  assert.match(text, /\/Filter \/DCTDecode/);
  assert.ok(text.includes('/Type /XObject'));
  assert.ok(pdf.length > 1024, `PDF pequeno demais: ${pdf.length} bytes`);
});

test('buildPdf aponta o startxref e o xref para offsets válidos', () => {
  const text = latin1(buildPdf(fakeJpeg(), 200, 100));

  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)?.[1]);
  assert.ok(Number.isFinite(startxref));
  assert.equal(text.slice(startxref, startxref + 4), 'xref');

  const firstEntry = /xref\n0 6\n0000000000 65535 f \n(\d{10}) 00000 n/.exec(text)?.[1];
  assert.ok(firstEntry);
  assert.equal(text.slice(Number(firstEntry), Number(firstEntry) + 7), '1 0 obj');
});

test('buildPdf arredonda o MediaBox e nunca fica com página zero', () => {
  const text = latin1(buildPdf(fakeJpeg(), 0.2, 0.4));
  assert.match(text, /\/MediaBox \[0 0 1 1\]/);
});
