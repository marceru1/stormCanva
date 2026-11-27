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

const PAD = 1; // unidade de folga entre cartões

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
