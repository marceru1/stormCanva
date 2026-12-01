// Unidades de grade, conversões e colisão por empurrão.
// Regra do projeto: tudo aqui é geometria pura, em grid units.

export const GU = 10; // 1 unidade de grade = 10 px no zoom 1

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; w: number; h: number };

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const snapToGrid = (px: number) => Math.round(px / GU);

export function screenToWorld(clientX: number, clientY: number, rect: DOMRect, view: { x: number; y: number; zoom: number }): Point {
  return {
    x: (clientX - rect.left + view.x) / view.zoom,
    y: (clientY - rect.top + view.y) / view.zoom,
  };
}

export const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * Ids pegos por uma área de seleção (retângulo elástico): basta encostar, não
 * precisa conter o elemento. Área degenerada (clique puro) não seleciona nada.
 * Elementos travados podem ser selecionados — a trava barra mover/apagar, não
 * selecionar.
 */
export function marqueeHits(items: { id: string; rect: Rect }[], area: Rect): string[] {
  if (area.w <= 0 && area.h <= 0) return [];
  const touch = (a: Rect, b: Rect) =>
    a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
  return items.filter((it) => touch(it.rect, area)).map((it) => it.id);
}

/** menor cartão de imagem que ainda dá para usar (unidades de grade) */
export const MIN_IMAGE_BOX = { w: 6, h: 4 };

/**
 * Tamanho inicial de um cartão de imagem: o tamanho NATURAL da imagem em
 * unidades de grade (1 unidade = 10 px), encolhido proporcionalmente só quando
 * passa da área visível (`maxPx`). Nunca amplia. O usuário ajusta o resto na mão.
 */
export function imageBox(
  natural: { w: number; h: number },
  maxPx: { w: number; h: number },
): { w: number; h: number } {
  const nw = Math.max(1, Math.round(natural.w));
  const nh = Math.max(1, Math.round(natural.h));
  const scale = Math.min(1, Math.max(0.05, maxPx.w) / nw, Math.max(0.05, maxPx.h) / nh);
  return {
    w: Math.max(MIN_IMAGE_BOX.w, Math.round((nw * scale) / GU)),
    h: Math.max(MIN_IMAGE_BOX.h, Math.round((nh * scale) / GU)),
  };
}

const PAD = 1; // unidade de folga entre cartões

// ---------- guias magnéticas (smart guides) ----------

const EPS = 1e-6;

/** Linha de encaixe desenhada durante o arrasto, em unidades de grade. */
export type Guide = {
  axis: 'x' | 'y';
  /** coordenada da guia no eixo indicado */
  pos: number;
  /** extensão da guia no outro eixo (para cobrir os elementos envolvidos) */
  from: number;
  to: number;
};

export type SnapResult = {
  /** deslocamento a somar em X, em unidades de grade */
  dx: number;
  /** deslocamento a somar em Y, em unidades de grade */
  dy: number;
  guides: Guide[];
};

const xEdges = (r: Rect) => [r.x, r.x + r.w / 2, r.x + r.w];
const yEdges = (r: Rect) => [r.y, r.y + r.h / 2, r.y + r.h];

type Candidate = { delta: number; pos: number };

/**
 * Menor delta entre as bordas do que se move e as bordas dos vizinhos.
 * Empate fica com o primeiro candidato encontrado (borda esquerda/topo antes
 * do centro e da direita/base, porque é a ordem dos arrays de bordas).
 */
function closestEdge(
  movedEdges: number[],
  others: { id: string; rect: Rect }[],
  edgesOf: (r: Rect) => number[],
  threshold: number,
): Candidate | null {
  let best: Candidate | null = null;
  for (const { rect } of others) {
    for (const otherEdge of edgesOf(rect)) {
      for (const movedEdge of movedEdges) {
        const delta = otherEdge - movedEdge;
        if (Math.abs(delta) > threshold + EPS) continue;
        if (!best || Math.abs(delta) < Math.abs(best.delta) - EPS) best = { delta, pos: otherEdge };
      }
    }
  }
  return best;
}

/** Extensão da guia vertical (eixo X): cobre o que se move e quem compartilha a linha. */
function spanY(moved: Rect, others: { id: string; rect: Rect }[], pos: number) {
  let from = moved.y;
  let to = moved.y + moved.h;
  for (const { rect } of others) {
    if (xEdges(rect).some((e) => Math.abs(e - pos) <= EPS)) {
      from = Math.min(from, rect.y);
      to = Math.max(to, rect.y + rect.h);
    }
  }
  return { from, to };
}

/** Extensão da guia horizontal (eixo Y). */
function spanX(moved: Rect, others: { id: string; rect: Rect }[], pos: number) {
  let from = moved.x;
  let to = moved.x + moved.w;
  for (const { rect } of others) {
    if (yEdges(rect).some((e) => Math.abs(e - pos) <= EPS)) {
      from = Math.min(from, rect.x);
      to = Math.max(to, rect.x + rect.w);
    }
  }
  return { from, to };
}

/**
 * Calcula o encaixe magnético de `moving` contra os vizinhos.
 *
 * - Candidatos: bordas esquerda/centro/direita e topo/meio/base de cada vizinho.
 * - `threshold` é a distância máxima em **unidades de grade** — na tela:
 *   `6 / zoom / GU` (6 px).
 * - A grade entra como fallback de cada eixo (arredondar para a unidade
 *   inteira), garantindo que a posição final continue inteira. O encaixe em
 *   elemento vence a grade quando os dois estão dentro do limiar.
 * - `moving` pode ser fracionário; quem chama decide quando arredondar.
 *
 * Não devolve guia quando o eixo caiu só na grade (não há nada a alinhar).
 */
export function snapRects(
  moving: Rect,
  others: { id: string; rect: Rect }[],
  threshold: number,
): SnapResult {
  const guides: Guide[] = [];

  const sx = closestEdge(xEdges(moving), others, xEdges, threshold);
  const dx = sx ? sx.delta : Math.round(moving.x) - moving.x;
  if (sx) {
    const snapped = { ...moving, x: moving.x + sx.delta };
    guides.push({ axis: 'x', pos: sx.pos, ...spanY(snapped, others, sx.pos) });
  }

  const sy = closestEdge(yEdges(moving), others, yEdges, threshold);
  const dy = sy ? sy.delta : Math.round(moving.y) - moving.y;
  if (sy) {
    const snapped = { ...moving, y: moving.y + sy.delta };
    guides.push({ axis: 'y', pos: sy.pos, ...spanX(snapped, others, sy.pos) });
  }

  return { dx, dy, guides };
}

// ---------- alinhar / distribuir ----------

export type AlignMode = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

/** Posição nova de cada retângulo, na mesma ordem da entrada. */
export type Placed = { x: number; y: number };

const leftOf = (rs: Rect[]) => Math.min(...rs.map((r) => r.x));
const rightOf = (rs: Rect[]) => Math.max(...rs.map((r) => r.x + r.w));
const topOf = (rs: Rect[]) => Math.min(...rs.map((r) => r.y));
const bottomOf = (rs: Rect[]) => Math.max(...rs.map((r) => r.y + r.h));

/**
 * Alinha os retângulos pela **bounding box da seleção** (não pelo primeiro).
 * Sempre devolve posições inteiras; `centerX`/`centerY` arredondam no máximo
 * meia unidade quando a caixa tem paridade ímpar.
 */
export function alignRects(rects: Rect[], mode: AlignMode): Placed[] {
  if (!rects.length) return [];
  const left = leftOf(rects);
  const right = rightOf(rects);
  const top = topOf(rects);
  const bottom = bottomOf(rects);
  const cx = (left + right) / 2;
  const cy = (top + bottom) / 2;

  return rects.map((r) => {
    switch (mode) {
      case 'left':
        return { x: left, y: r.y };
      case 'centerX':
        return { x: Math.round(cx - r.w / 2), y: r.y };
      case 'right':
        return { x: right - r.w, y: r.y };
      case 'top':
        return { x: r.x, y: top };
      case 'centerY':
        return { x: r.x, y: Math.round(cy - r.h / 2) };
      case 'bottom':
        return { x: r.x, y: bottom - r.h };
    }
  });
}

/** Ordem visual: linha (y) primeiro, depois coluna (x). */
export function visualOrder(rects: Rect[]): number[] {
  return rects
    .map((_, i) => i)
    .sort((a, b) => rects[a].y - rects[b].y || rects[a].x - rects[b].x);
}

/**
 * Distribui espaçamento igual (vão entre bordas) no eixo pedido.
 * Primeiro e último da ordem visual ficam parados; os do meio são reflowados.
 * Com menos de 3 retângulos não há o que distribuir: devolve tudo como está.
 */
export function distributeRects(rects: Rect[], axis: 'x' | 'y'): Placed[] {
  const out = rects.map((r) => ({ x: r.x, y: r.y }));
  const n = rects.length;
  if (n < 3) return out;

  const pos = (r: Rect) => (axis === 'x' ? r.x : r.y);
  const size = (r: Rect) => (axis === 'x' ? r.w : r.h);
  const order = visualOrder(rects);
  const first = rects[order[0]];
  const last = rects[order[n - 1]];

  const start = pos(first);
  const end = pos(last) + size(last);
  const sizes = rects.reduce((sum, r) => sum + size(r), 0);
  const gap = (end - start - sizes) / (n - 1);

  let cursor = start;
  for (const i of order) {
    const p = Math.round(cursor);
    if (axis === 'x') out[i].x = p;
    else out[i].y = p;
    cursor += size(rects[i]) + gap;
  }

  // arredondamento pode deixar a última ponta 1 unidade fora: restaura
  const lastIndex = order[n - 1];
  if (axis === 'x') out[lastIndex].x = pos(last);
  else out[lastIndex].y = pos(last);

  return out;
}

// ---------- auto-layout ----------

export type LayoutOpts = {
  /** colunas da grade; padrão = ceil(sqrt(n)) */
  columns?: number;
  /** vão entre células, em unidades de grade (padrão 2) */
  gap?: number;
  originX?: number;
  originY?: number;
};

/**
 * Grade de N colunas. Usa a célula do maior elemento (largura × altura) para
 * garantir que nada se sobreponha, qualquer que seja a mistura de tamanhos.
 * A ordem é a visual atual (y, depois x) para o resultado ser previsível.
 */
export function layoutGrid(rects: Rect[], opts: LayoutOpts = {}): Placed[] {
  const out = rects.map((r) => ({ x: r.x, y: r.y }));
  const n = rects.length;
  if (!n) return out;

  const gap = opts.gap ?? 2;
  const columns = Math.max(1, Math.min(opts.columns ?? Math.ceil(Math.sqrt(n)), n));
  const originX = opts.originX ?? leftOf(rects);
  const originY = opts.originY ?? topOf(rects);
  const cellW = Math.max(...rects.map((r) => r.w));
  const cellH = Math.max(...rects.map((r) => r.h));

  visualOrder(rects).forEach((i, k) => {
    const col = k % columns;
    const row = Math.floor(k / columns);
    out[i] = {
      x: Math.round(originX + col * (cellW + gap)),
      y: Math.round(originY + row * (cellH + gap)),
    };
  });

  return out;
}

/** Coluna única: empilha na ordem visual, com vão fixo entre as bordas. */
export function layoutColumn(rects: Rect[], opts: LayoutOpts = {}): Placed[] {
  const out = rects.map((r) => ({ x: r.x, y: r.y }));
  if (!rects.length) return out;

  const gap = opts.gap ?? 2;
  const x = opts.originX ?? leftOf(rects);
  let y = opts.originY ?? topOf(rects);

  for (const i of visualOrder(rects)) {
    out[i] = { x: Math.round(x), y: Math.round(y) };
    y += rects[i].h + gap;
  }

  return out;
}

/**
 * Dado um retângulo que acabou de ser solto, devolve as novas posições dos
 * vizinhos que ele encosta.
 *
 * Regra: cada vizinho se afasta pela **penetração real + folga**, no eixo de
 * menor sobreposição, a partir da posição dele — não em cascata.
 * Sem cascata porque o dominó encadeado era o que arremessava elementos
 * ("vai pra pqp"): um empurrado empurrava o seguinte, que voltava a empurrar
 * o primeiro, até o limite de iterações.
 */
export function pushOut(moved: Rect, others: { id: string; rect: Rect }[]) {
  const result: { id: string; x: number; y: number }[] = [];

  for (const { id, rect: o } of others) {
    const overlapX = Math.min(moved.x + moved.w, o.x + o.w) - Math.max(moved.x, o.x);
    const overlapY = Math.min(moved.y + moved.h, o.y + o.h) - Math.max(moved.y, o.y);
    if (overlapX <= 0 || overlapY <= 0) continue;

    if (overlapX <= overlapY) {
      // sai pela lateral mais próxima
      const dir = o.x + o.w / 2 <= moved.x + moved.w / 2 ? -1 : 1;
      result.push({ id, x: Math.round(o.x + dir * (overlapX + PAD)), y: o.y });
    } else {
      // sai por cima/baixo
      const dir = o.y + o.h / 2 <= moved.y + moved.h / 2 ? -1 : 1;
      result.push({ id, x: o.x, y: Math.round(o.y + dir * (overlapY + PAD)) });
    }
  }

  return result;
}
