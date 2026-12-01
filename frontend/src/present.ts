// Geometria da apresentação: união de caixas, enquadramento de câmera e a
// sequência de frames. Tudo aqui é puro (sem DOM) para rodar no `node --test`.
//
// Unidades: `Rect` em **px de mundo** (já multiplicado por GU). Quem converte
// unidades de grade em px é `presentFrames`, usando o mesmo GU do canvas.

import { GU, clamp, type Rect } from './geometry.ts';
import type { MnElement } from './protocol.ts';

export type Viewport = { w: number; h: number };
export type ZoomLimit = { min: number; max: number };
export type FitView = { x: number; y: number; zoom: number };

/**
 * Zoom da apresentação. O teto é o mesmo do canvas (3): um frame padrão de
 * 34×20 unidades de grade tem 340×200 px e, com zoom 1, ocuparia só 18% da
 * largura de uma tela 1920 — apresentação é para encher a tela.
 */
export const ZOOM_LIMIT: ZoomLimit = { min: 0.15, max: 3 };

/** Folga em volta do frame, como fração de cada lado da viewport. */
export const PRESENT_PADDING = 0.12;

const DEFAULT_W = 26; // mesmos padrões do canvas (ElementView/Canvas)
const DEFAULT_H = 10;

/** Uma caixa pode vir de um elemento com `x`/`y` nulos (posição automática). */
export type Box = {
  x?: number | null;
  y?: number | null;
  w?: number | null;
  h?: number | null;
};

/**
 * União das caixas, ignorando quem não tem `x`/`y` numéricos.
 * `w`/`h` ausentes ou nulos contam como 0 (retângulo degenerado).
 * Devolve `null` quando não sobra nenhuma caixa.
 */
export function bboxOf(rects: readonly (Box | null | undefined)[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const r of rects) {
    if (!r || typeof r.x !== 'number' || typeof r.y !== 'number') continue;
    if (!Number.isFinite(r.x) || !Number.isFinite(r.y)) continue;
    const w = typeof r.w === 'number' && Number.isFinite(r.w) ? Math.max(0, r.w) : 0;
    const h = typeof r.h === 'number' && Number.isFinite(r.h) ? Math.max(0, r.h) : 0;
    const x = Math.min(r.x, r.x + w);
    const y = Math.min(r.y, r.y + h);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + w > maxX) maxX = x + w;
    if (y + h > maxY) maxY = y + h;
  }

  if (minX === Infinity) return null;
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * View que centraliza `bbox` na viewport e a enquadra com `padding` (fração de
 * cada lado). O zoom é limitado por `limit` — na apresentação, no máximo 1.
 *
 * A câmera do canvas é `translate(-view.x, -view.y) scale(view.zoom)`: um ponto
 * de mundo `p` aparece na tela em `p * zoom - view`. Centralizar o centro da
 * bbox na viewport dá `view = centro * zoom - viewport / 2`.
 */
export function fitView(
  bbox: Rect,
  viewport: Viewport,
  padding = PRESENT_PADDING,
  limit: ZoomLimit = ZOOM_LIMIT,
): FitView {
  const pad = clamp(padding, 0, 0.45);
  const availW = Math.max(1, viewport.w * (1 - pad * 2));
  const availH = Math.max(1, viewport.h * (1 - pad * 2));
  const bw = Math.max(1, Math.abs(bbox.w));
  const bh = Math.max(1, Math.abs(bbox.h));

  const zoom = clamp(Math.min(availW / bw, availH / bh), limit.min, limit.max);

  const cx = bbox.x + bbox.w / 2;
  const cy = bbox.y + bbox.h / 2;

  return {
    x: cx * zoom - viewport.w / 2,
    y: cy * zoom - viewport.h / 2,
    zoom,
  };
}

/** Um frame pronto para apresentar: a caixa já em px de mundo. */
export type Frame = { id: string; rect: Rect };

function rectOf(el: MnElement): Rect | null {
  if (el.x == null || el.y == null) return null;
  return {
    x: el.x * GU,
    y: el.y * GU,
    w: (el.w ?? DEFAULT_W) * GU,
    h: (el.h ?? DEFAULT_H) * GU,
  };
}

function orderOf(el: MnElement): number | null {
  const present = el.content?.present;
  if (!present || typeof present !== 'object') return null;
  const order = (present as { order?: unknown }).order;
  return typeof order === 'number' && Number.isFinite(order) ? order : null;
}

const byRank = (a: MnElement, b: MnElement) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0);
const byPosition = (a: MnElement, b: MnElement) => (a.y ?? 0) - (b.y ?? 0) || (a.x ?? 0) - (b.x ?? 0);

const toFrames = (els: MnElement[]): Frame[] =>
  els
    .map((el) => {
      const rect = rectOf(el);
      return rect ? { id: el.id, rect } : null;
    })
    .filter((f): f is Frame => f !== null);

/**
 * Sequência da apresentação:
 * 1. se o quadro tem elementos `board`, eles são os frames — ordenados por
 *    `content.present.order` quando existe (quem tem order vem antes, em ordem
 *    numérica) e por `rank` no resto;
 * 2. sem boards, apresenta a seleção atual, ordenada por `y` e depois `x`;
 * 3. sem seleção, apresenta todos os cartões, também por `y`/`x`.
 */
export function presentFrames(
  elements: readonly MnElement[],
  selection: readonly string[] = [],
): Frame[] {
  const placed = elements.filter((el) => el.x != null && el.y != null);
  if (!placed.length) return [];

  const boards = placed
    .filter((el) => el.type === 'board')
    .sort((a, b) => {
      const oa = orderOf(a);
      const ob = orderOf(b);
      if (oa != null && ob != null) return oa - ob || byRank(a, b);
      if (oa != null) return -1;
      if (ob != null) return 1;
      return byRank(a, b);
    });
  if (boards.length) return toFrames(boards);

  const selected = placed.filter((el) => selection.includes(el.id)).sort(byPosition);
  if (selected.length) return toFrames(selected);

  return toFrames(placed.filter((el) => el.type === 'card').sort(byPosition));
}
