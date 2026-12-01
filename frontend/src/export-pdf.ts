// Export em PDF sem dependência: uma página do tamanho do conteúdo, com o
// mesmo rasterizador do PNG. O JPEG entra como /DCTDecode, então o PDF só
// precisa montar 5 objetos + xref.
//
// `buildPdf` é puro (testado em export-pdf.test.ts); `exportBoardPdf` usa DOM.

import { renderBoardCanvas } from './export-png.ts';

const JPEG_QUALITY = 0.92;
/** escala do raster do PDF (2× = texto nítido no papel) */
const PDF_SCALE = 2;
/** 1 px CSS = 0.75 pt (96 dpi → 72 dpi) */
const PX_TO_PT = 0.75;

export type PdfOptions = { selection?: boolean };

/** Tamanho em pixels de um JPEG (SOF0/1/2…); 1×1 se não reconhecer. */
export function jpegSize(bytes: Uint8Array): { w: number; h: number } {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return { w: 1, h: 1 };
  let i = 2;
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = bytes[i + 1];
    // marcadores sem comprimento
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) break; // fim da imagem / início dos dados
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2) break;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const h = (bytes[i + 5] << 8) | bytes[i + 6];
      const w = (bytes[i + 7] << 8) | bytes[i + 8];
      return w > 0 && h > 0 ? { w, h } : { w: 1, h: 1 };
    }
    i += 2 + length;
  }
  return { w: 1, h: 1 };
}

/**
 * Escreve um PDF 1.4 mínimo de uma página com o JPEG ocupando a página toda.
 * `w`/`h` são o /MediaBox em pontos.
 */
export function buildPdf(jpeg: Uint8Array, w: number, h: number): Uint8Array {
  const image = jpegSize(jpeg);
  const pageW = Math.max(1, Math.round(w));
  const pageH = Math.max(1, Math.round(h));

  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  let offset = 0;
  const text = (value: string) => {
    const bytes = encoder.encode(value);
    parts.push(bytes);
    offset += bytes.length;
  };
  const raw = (bytes: Uint8Array) => {
    parts.push(bytes);
    offset += bytes.length;
  };
  const offsets: number[] = [];

  text('%PDF-1.4\n');

  offsets[1] = offset;
  text('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  offsets[2] = offset;
  text('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  offsets[3] = offset;
  text(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
      '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
  );

  offsets[4] = offset;
  text(
    '4 0 obj\n<< /Type /XObject /Subtype /Image ' +
      `/Width ${image.w} /Height ${image.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
      `/Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
  );
  raw(jpeg);
  text('\nendstream\nendobj\n');

  // cm mapeia o quadrado unitário da imagem para a página inteira
  const content = `q\n${pageW} 0 0 ${pageH} 0 0 cm\n/Im0 Do\nQ\n`;
  offsets[5] = offset;
  text(`5 0 obj\n<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

  const xref = offset;
  text('xref\n0 6\n0000000000 65535 f \n');
  for (let i = 1; i <= 5; i++) text(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  text(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(offset);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

function canvasJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('não consegui rasterizar este quadro'))),
      'image/jpeg',
      JPEG_QUALITY,
    );
  });
}

/** Exporta o quadro (ou a seleção) num PDF de uma página do tamanho do conteúdo. */
export async function exportBoardPdf(opts: PdfOptions = {}): Promise<Blob> {
  const rendered = await renderBoardCanvas({ selection: opts.selection, scale: PDF_SCALE });
  const jpeg = new Uint8Array(await (await canvasJpeg(rendered.canvas)).arrayBuffer());
  const pageW = rendered.logicalWidth * PX_TO_PT;
  const pageH = rendered.logicalHeight * PX_TO_PT;
  // cópia com buffer ArrayBuffer: o Blob não aceita Uint8Array<ArrayBufferLike>
  const pdf = new Uint8Array(buildPdf(jpeg, pageW, pageH));
  return new Blob([pdf], { type: 'application/pdf' });
}
