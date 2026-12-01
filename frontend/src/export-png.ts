// Rasterizador do quadro: o quadro é DOM (divs dentro de .world), então o
// caminho é clonar o mundo, embutir as imagens como data URL e desenhar o DOM
// dentro de um SVG <foreignObject> num canvas.
//
// Sem html2canvas: o clone + CSS da página é o que faz o PNG parecer a tela.

import { exportBounds, type ExportRect } from './export-bounds.ts';

export type PngOptions = {
  /** exporta só a seleção atual (seleção vazia = quadro inteiro) */
  selection?: boolean;
  /** escala do raster (padrão 2); reduzida sozinha se passar do limite do canvas */
  scale?: number;
  /** folga em px em volta do conteúdo (padrão 40) */
  padding?: number;
};

export type PngResult = { blob: Blob; width: number; height: number; scale: number };

/** Resultado do raster antes de virar PNG/JPEG (o PDF usa o mesmo). */
export type RenderedBoard = {
  canvas: HTMLCanvasElement;
  /** tamanho em px de device do canvas */
  width: number;
  height: number;
  /** escala efetivamente usada (pode ter sido reduzida) */
  scale: number;
  /** tamanho lógico do recorte, em px do mundo */
  logicalWidth: number;
  logicalHeight: number;
};

const RASTER_ERROR = 'não consegui rasterizar este quadro';
const EMPTY_ERROR = 'não há nada para exportar';
const DEFAULT_SCALE = 2;
/** tempo máximo para buscar/embutir cada imagem */
const IMAGE_TIMEOUT_MS = 5000;

// Limites do canvas do Chromium. O lado é 16k; a área fica bem abaixo dos
// ~268M px porque 268M × 4 bytes já passa de 1 GB de memória.
const MAX_SIDE = 16384;
const MAX_AREA = 64_000_000;

// Variáveis do tema que os cartões usam via var(--…). São copiadas para o
// wrapper do clone: no documento do SVG não existe <html>/:root para herdá-las.
const CSS_VARS = [
  '--paper',
  '--panel',
  '--ink',
  '--muted',
  '--line',
  '--brand',
  '--brand-soft',
  '--dot',
  '--shadow',
  '--serif',
  '--mono',
];

/** Cor do papel do app (--paper); #f7f4ef é só a reserva. */
function paperColor(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
  return value || '#f7f4ef';
}

/** Escala do transform do .world (matrix(a,b,c,d,e,f)). */
function transformScale(transform: string): number {
  if (!transform || transform === 'none') return 1;
  try {
    const scale = new DOMMatrixReadOnly(transform).a;
    return Number.isFinite(scale) && scale > 0 ? scale : 1;
  } catch {
    return 1;
  }
}

type Measurement = { rects: ExportRect[]; selected: Set<string> };

/**
 * Mede cada `.el` em px do mundo (desfazendo pan/zoom). Usa o DOM em vez do
 * estado porque cartões sem altura definida só têm a altura real depois de
 * renderizados, e o markdown pode mudar o tamanho.
 */
function measureWorld(world: HTMLElement): Measurement {
  const scale = transformScale(getComputedStyle(world).transform);
  const worldRect = world.getBoundingClientRect();
  const nodes = Array.from(world.querySelectorAll<HTMLElement>('.el'));
  const rects = nodes.map((node) => {
    const r = node.getBoundingClientRect();
    return {
      id: node.dataset.id ?? '',
      x: (r.left - worldRect.left) / scale,
      y: (r.top - worldRect.top) / scale,
      w: r.width / scale,
      h: r.height / scale,
    };
  });
  const selected = new Set(
    nodes.filter((node) => node.classList.contains('is-selected')).map((node) => node.dataset.id ?? ''),
  );
  return { rects, selected };
}

/** Tira o que é interface (e não conteúdo) e os estados visuais da seleção. */
function cleanClone(world: HTMLElement): HTMLElement {
  const clone = world.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll('.guide, .draw-draft, .resize-handle, .el-lock, .md-placeholder')
    .forEach((node) => node.remove());
  clone.querySelectorAll('.is-selected, .in-group').forEach((node) => {
    node.classList.remove('is-selected', 'in-group');
  });
  // contentEditable não deve viajar para o SVG (sem cursor, sem edição)
  clone.querySelectorAll('[contenteditable]').forEach((node) => node.removeAttribute('contenteditable'));
  return clone;
}

/** Todas as regras acessíveis da página; folhas cross-origin são ignoradas. */
function collectCss(): string {
  const parts: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      for (const rule of Array.from(sheet.cssRules)) parts.push(rule.cssText);
    } catch {
      // folha protegida por CORS: não dá para ler, segue sem ela
    }
  }
  return parts.join('\n');
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('falha ao ler a imagem'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Embute cada <img> como data URL. Sem isso o SVG cross-origin contamina o
 * canvas e o toBlob falha. Imagem que não carregar (https sem CORS, arquivo
 * sumido, servidor pendurado) é removida — o cartão sai sem a imagem, mas o
 * export não quebra nem fica preso.
 */
async function inlineImages(root: HTMLElement): Promise<void> {
  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(
    images.map(async (img) => {
      const src = img.getAttribute('src') ?? '';
      if (src.startsWith('data:')) return;
      if (!src) {
        img.remove();
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), IMAGE_TIMEOUT_MS);
      try {
        const response = await fetch(src, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        img.src = await blobToDataUrl(await response.blob());
      } catch {
        img.remove();
      } finally {
        clearTimeout(timer);
      }
    }),
  );
}

/** Escala efetiva: nunca passa do lado/área máxima do canvas. */
function clampScale(requested: number, width: number, height: number): number {
  const side = Math.min(MAX_SIDE / width, MAX_SIDE / height);
  const area = Math.sqrt(MAX_AREA / (width * height));
  const fit = Math.min(requested, side, area);
  return Number.isFinite(fit) && fit > 0 ? Math.max(0.05, fit) : 1;
}

/** Monta o SVG com o clone dentro e devolve o data URL que o <img> carrega. */
function buildSvgDataUrl(clone: HTMLElement, bounds: { x: number; y: number; w: number; h: number }): string {
  const paper = paperColor();

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('width', String(bounds.w));
  svg.setAttribute('height', String(bounds.h));
  svg.setAttribute('viewBox', `0 0 ${bounds.w} ${bounds.h}`);

  const foreign = document.createElementNS('http://www.w3.org/2000/svg', 'foreignObject');
  foreign.setAttribute('x', '0');
  foreign.setAttribute('y', '0');
  foreign.setAttribute('width', String(bounds.w));
  foreign.setAttribute('height', String(bounds.h));

  const wrapper = document.createElement('div');
  wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  wrapper.style.width = `${bounds.w}px`;
  wrapper.style.height = `${bounds.h}px`;
  wrapper.style.position = 'relative';
  wrapper.style.overflow = 'hidden';
  wrapper.style.background = paper;

  // herança que vinha do <body> na tela (fonte e cor base dos cartões)
  const body = getComputedStyle(document.body);
  wrapper.style.color = body.color;
  wrapper.style.fontFamily = body.fontFamily;
  wrapper.style.fontSize = body.fontSize;
  wrapper.style.lineHeight = body.lineHeight;
  wrapper.style.setProperty('-webkit-font-smoothing', 'antialiased');

  const root = getComputedStyle(document.documentElement);
  for (const name of CSS_VARS) {
    const value = root.getPropertyValue(name).trim();
    if (value) wrapper.style.setProperty(name, value);
  }

  const style = document.createElement('style');
  style.textContent = collectCss();
  wrapper.appendChild(style);

  // posiciona o mundo no canto do recorte; a escala já foi aplicada no canvas
  clone.style.position = 'absolute';
  clone.style.left = '0';
  clone.style.top = '0';
  clone.style.width = '0';
  clone.style.height = '0';
  clone.style.transform = `translate(${-bounds.x}px, ${-bounds.y}px)`;
  clone.style.transformOrigin = '0 0';
  wrapper.appendChild(clone);

  foreign.appendChild(wrapper);
  svg.appendChild(foreign);

  const markup = new XMLSerializer().serializeToString(svg);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(RASTER_ERROR));
    image.src = src;
  });
}

/**
 * Rasteriza o recorte do quadro para um canvas. É a base do PNG e do PDF.
 * Precisa rodar no renderer (usa document, fetch, canvas).
 */
export async function renderBoardCanvas(opts: PngOptions = {}): Promise<RenderedBoard> {
  const world = document.querySelector<HTMLElement>('.world');
  if (!world) throw new Error(RASTER_ERROR);

  const { rects, selected } = measureWorld(world);
  const bounds = exportBounds(rects, selected, { selection: opts.selection, padding: opts.padding });
  if (!bounds) throw new Error(EMPTY_ERROR);

  const clone = cleanClone(world);
  await inlineImages(clone);

  const scale = clampScale(opts.scale ?? DEFAULT_SCALE, bounds.w, bounds.h);
  const width = Math.max(1, Math.round(bounds.w * scale));
  const height = Math.max(1, Math.round(bounds.h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(RASTER_ERROR);

  // fundo = papel do app, sem a grade de pontos
  ctx.fillStyle = paperColor();
  ctx.fillRect(0, 0, width, height);

  const image = await loadImage(buildSvgDataUrl(clone, bounds));
  ctx.drawImage(image, 0, 0, width, height);

  return { canvas, width, height, scale, logicalWidth: bounds.w, logicalHeight: bounds.h };
}

/** Rasteriza e converte para PNG. */
export async function renderBoardPng(opts: PngOptions = {}): Promise<PngResult> {
  const rendered = await renderBoardCanvas(opts);
  const blob = await new Promise<Blob | null>((resolve) => rendered.canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error(RASTER_ERROR);
  return { blob, width: rendered.width, height: rendered.height, scale: rendered.scale };
}
