// Bounding box do export (PNG/PDF). Puro de propósito: recebe retângulos já em
// px do mundo e devolve o recorte arredondado para fora, com padding.
// Testado em export-bounds.test.ts.

/** Retângulo de um elemento já renderizado, em px do mundo (zoom 1). */
export type ExportRect = { id: string; x: number; y: number; w: number; h: number };

/** Recorte do export, em px do mundo. */
export type ExportBounds = { x: number; y: number; w: number; h: number };

export type BoundsOptions = {
  /** exporta só a seleção; seleção vazia cai no quadro inteiro */
  selection?: boolean;
  /** folga em px em volta do conteúdo (padrão 40) */
  padding?: number;
};

export const DEFAULT_EXPORT_PADDING = 40;

/**
 * União dos retângulos escolhidos, expandida pelo padding e arredondada para
 * fora (piso no canto, teto na borda oposta) para não cortar meio pixel.
 * Devolve `null` quando não há nada para exportar.
 */
export function exportBounds(
  rects: ExportRect[],
  selectedIds: Iterable<string> = [],
  opts: BoundsOptions = {},
): ExportBounds | null {
  const padding = Math.max(0, opts.padding ?? DEFAULT_EXPORT_PADDING);
  const ids = new Set(selectedIds);
  // "só a seleção" sem seleção nenhuma = quadro inteiro (regra do menu)
  const chosen = opts.selection ? rects.filter((r) => ids.has(r.id)) : rects;
  const usable = chosen.length ? chosen : rects;
  if (!usable.length) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of usable) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }

  const x = Math.floor(minX - padding);
  const y = Math.floor(minY - padding);
  return {
    x,
    y,
    w: Math.max(1, Math.ceil(maxX + padding) - x),
    h: Math.max(1, Math.ceil(maxY + padding) - y),
  };
}
