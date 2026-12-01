// Geometria pura do desenho livre e das formas (SVG inline, sem dependência).
// Pontos são pares x,y em unidades de grade, ABSOLUTOS no quadro; o envelope
// x/y/w/h do elemento é a bounding box (inteira, para fora) desses pontos.
import { GU } from './geometry.ts';

export type DrawShape = 'free' | 'rect' | 'ellipse' | 'arrow';
export type Tool = 'select' | DrawShape;
export type DrawBox = { x: number; y: number; w: number; h: number };

export const DRAW_MIN = 1; // unidade mínima de caixa (aresta degenerada vira 1)
export const MIN_STROKE = 1;
export const MAX_STROKE = 6;
export const SAMPLE_STEP = 0.5; // amostragem do traço livre, em unidades de grade
export const MAX_FREE_POINTS = 1200;

export const STROKE_PRESETS = ['#f4511c', '#1f2430', '#e8b21a'] as const;
export const WIDTH_PRESETS = [1, 2, 4] as const;

export type DrawContent = {
  shape: DrawShape;
  points: number[];
  stroke: string;
  fill: string;
  strokeWidth: number;
};

const SHAPES = new Set<string>(['free', 'rect', 'ellipse', 'arrow']);

export const isDrawShape = (v: unknown): v is DrawShape =>
  typeof v === 'string' && SHAPES.has(v);

/** arredonda para 0,5 unidade — a precisão combinada do traço */
export const roundHalf = (v: number) => Math.round(v * 2) / 2;

export const clampStroke = (v: number) =>
  Number.isFinite(v) ? Math.min(MAX_STROKE, Math.max(MIN_STROKE, Math.round(v))) : 2;

/** lê o content opaco com defaults defensivos (dados antigos/parciais) */
export function readDrawContent(content: Record<string, unknown> | null | undefined): DrawContent {
  const src = content ?? {};
  const raw = Array.isArray(src.points) ? src.points : [];
  const points: number[] = [];
  for (const n of raw) if (typeof n === 'number' && Number.isFinite(n)) points.push(n);
  if (points.length % 2 === 1) points.pop();

  return {
    shape: isDrawShape(src.shape) ? src.shape : 'free',
    points,
    stroke: typeof src.stroke === 'string' && src.stroke ? src.stroke : '#1f2430',
    fill: typeof src.fill === 'string' && src.fill ? src.fill : 'none',
    strokeWidth: typeof src.strokeWidth === 'number' ? clampStroke(src.strokeWidth) : 2,
  };
}

/** bounding box inteira, arredondada para fora (todos os pontos cabem dentro) */
export function boundsOfPoints(points: number[]): DrawBox {
  if (points.length < 2) return { x: 0, y: 0, w: DRAW_MIN, h: DRAW_MIN };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < points.length; i += 2) {
    minX = Math.min(minX, points[i]);
    minY = Math.min(minY, points[i + 1]);
    maxX = Math.max(maxX, points[i]);
    maxY = Math.max(maxY, points[i + 1]);
  }

  const x = Math.floor(minX);
  const y = Math.floor(minY);
  return {
    x,
    y,
    w: Math.max(DRAW_MIN, Math.ceil(maxX) - x),
    h: Math.max(DRAW_MIN, Math.ceil(maxY) - y),
  };
}

/** caixa de um arrasto de dois pontos — normaliza arrasto invertido */
export function twoPointBox(a: { x: number; y: number }, b: { x: number; y: number }): DrawBox {
  return boundsOfPoints([a.x, a.y, b.x, b.y]);
}

/**
 * Pontos canônicos da forma:
 * - rect/ellipse: os cantos da caixa normalizada (a direção do arrasto não importa)
 * - arrow: mantém início → fim (a direção importa)
 */
export function pointsForShape(
  shape: DrawShape,
  a: { x: number; y: number },
  b: { x: number; y: number },
): number[] {
  if (shape === 'arrow') return [roundHalf(a.x), roundHalf(a.y), roundHalf(b.x), roundHalf(b.y)];
  const box = twoPointBox(a, b);
  return [box.x, box.y, box.x + box.w, box.y + box.h];
}

/** pontos absolutos → coordenadas locais em px, relativas à caixa */
export function localPoints(points: number[], box: DrawBox): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    out.push((points[i] - box.x) * GU, (points[i + 1] - box.y) * GU);
  }
  return out;
}

/** coordenadas locais em px → pontos absolutos (inverso de localPoints) */
export function absolutePoints(local: number[], box: DrawBox): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < local.length; i += 2) {
    out.push(box.x + local[i] / GU, box.y + local[i + 1] / GU);
  }
  return out;
}

/** escala os pontos proporcionais à nova caixa (usada no resize) */
export function scalePoints(points: number[], from: DrawBox, to: DrawBox): number[] {
  if (from.w <= 0 || from.h <= 0) return [...points];
  const sx = to.w / from.w;
  const sy = to.h / from.h;
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    out.push(
      roundHalf(to.x + (points[i] - from.x) * sx),
      roundHalf(to.y + (points[i + 1] - from.y) * sy),
    );
  }
  return out;
}

/** translada os pontos (usado ao mover/duplicar um desenho) */
export function translatePoints(points: number[], dx: number, dy: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    out.push(roundHalf(points[i] + dx), roundHalf(points[i + 1] + dy));
  }
  return out;
}

/**
 * Amostra o traço livre: arredonda para 0,5 unidade, ignora movimento menor
 * que `minDist` e limita a `max` pontos (um undo só, no fim).
 */
export function appendSample(
  points: number[],
  x: number,
  y: number,
  minDist = SAMPLE_STEP,
  max = MAX_FREE_POINTS,
): number[] {
  if (points.length / 2 >= max) return points;
  const nx = roundHalf(x);
  const ny = roundHalf(y);
  if (points.length >= 2) {
    const dx = nx - points[points.length - 2];
    const dy = ny - points[points.length - 1];
    if (dx * dx + dy * dy < minDist * minDist) return points;
  }
  return [...points, nx, ny];
}

/** comprimento da polilinha, em unidades de grade */
export function pathLength(points: number[]): number {
  let len = 0;
  for (let i = 2; i + 1 < points.length; i += 2) {
    len += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1]);
  }
  return len;
}

/** evita criar um desenho no clique sem arrasto */
export function hasDrawableStroke(points: number[], min = DRAW_MIN): boolean {
  return points.length >= 4 && pathLength(points) >= min;
}
