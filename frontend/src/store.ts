import { useSyncExternalStore } from 'react';
import type { Action, MnElement, MoveItem } from './protocol.ts';
import {
  alignRects,
  distributeRects,
  layoutColumn,
  layoutGrid,
  type AlignMode,
  type Placed,
  type Rect,
} from './geometry.ts';
import { groupIdOf, isLocked } from './selection.ts';

export { expandSelection, groupIdOf, groupMemberCount, isLocked } from './selection.ts';

export type View = { x: number; y: number; zoom: number };
export type Status = 'online' | 'offline';

export type State = {
  boardId: string | null;
  title: string;
  elements: Record<string, MnElement>;
  seq: number;
  status: Status;
  selection: string[];
  editing: string | null;
  view: View;
  mediaBase: string;
};

let state: State = {
  boardId: null,
  title: '',
  elements: {},
  seq: 0,
  status: 'online',
  selection: [],
  editing: null,
  view: { x: 0, y: 0, zoom: 1 },
  mediaBase: '',
};

const listeners = new Set<() => void>();
let sender: (a: Action) => void = () => {};

type Draft = { type: Action['type']; boardId: string; payload: any };
const undoStack: Draft[] = [];
const redoStack: Draft[] = [];

export const getState = () => state;
export const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export const useStore = () => useSyncExternalStore(subscribe, getState, getState);

const notify = () => listeners.forEach((l) => l());
const patch = (p: Partial<State>) => {
  state = { ...state, ...p };
  notify();
};

export const setSender = (fn: (a: Action) => void) => {
  sender = fn;
};
export const setStatus = (status: Status) => patch({ status });
export const setSeq = (seq: number) => {
  if (seq !== state.seq) patch({ seq });
};
export const setView = (view: View) => {
  patch({ view });
  scheduleViewSave();
};

export const setMediaBase = (mediaBase: string) => patch({ mediaBase });

// guarda pan/zoom por quadro: ao reabrir, a câmera volta para onde estava
let viewTimer = 0;
function scheduleViewSave() {
  if (!state.boardId) return;
  if (viewTimer) clearTimeout(viewTimer);
  viewTimer = window.setTimeout(() => {
    viewTimer = 0;
    try {
      localStorage.setItem(`mesa.view.${state.boardId}`, JSON.stringify(state.view));
    } catch {}
  }, 200);
}

export function loadStoredView(boardId: string): View | null {
  try {
    const raw = localStorage.getItem(`mesa.view.${boardId}`);
    if (!raw) return null;
    const v = JSON.parse(raw) as View;
    if (typeof v?.x === 'number' && typeof v?.y === 'number' && typeof v?.zoom === 'number') return v;
  } catch {}
  return null;
}
export const setSelection = (selection: string[]) => patch({ selection });
export const setEditing = (editing: string | null) => patch({ editing });
export const setTitle = (title: string) => patch({ title });
export const setBoard = (boardId: string) => patch({ boardId });

export function loadSnapshot({ seq, title, elements }: { seq: number; title: string; elements: MnElement[] }) {
  const map: Record<string, MnElement> = {};
  for (const e of elements) map[e.id] = e;
  undoStack.length = 0;
  redoStack.length = 0;
  state = { ...state, seq, title, elements: map, status: 'online', selection: [], editing: null };
  notify();
}

// ---------- redução ----------

function applyTo(elements: Record<string, MnElement>, a: Action): Record<string, MnElement> {
  switch (a.type) {
    case 'element.create': {
      const el = a.payload.element;
      const prev = elements[el.id];
      return { ...elements, [el.id]: prev ? { ...prev, ...el, version: prev.version + 1 } : el };
    }
    case 'element.update': {
      const el = elements[a.payload.id];
      if (!el) return elements;
      return { ...elements, [a.payload.id]: { ...el, content: { ...el.content, ...a.payload.content } } };
    }
    case 'elements.update': {
      const next = { ...elements };
      for (const u of a.payload.updates) {
        const el = next[u.id];
        if (el) next[u.id] = { ...el, content: { ...el.content, ...u.content } };
      }
      return next;
    }
    case 'element.resize': {
      const el = elements[a.payload.id];
      if (!el) return elements;
      const content = a.payload.content ? { ...el.content, ...a.payload.content } : el.content;
      return { ...elements, [a.payload.id]: { ...el, w: a.payload.w, h: a.payload.h, content } };
    }
    case 'elements.move': {
      const next = { ...elements };
      for (const m of a.payload.moves) {
        const el = next[m.id];
        if (!el) continue;
        next[m.id] = m.content
          ? { ...el, x: m.x, y: m.y, content: { ...el.content, ...m.content } }
          : { ...el, x: m.x, y: m.y };
      }
      return next;
    }
    case 'element.delete': {
      const next = { ...elements };
      delete next[a.payload.id];
      return next;
    }
    case 'elements.delete': {
      const next = { ...elements };
      for (const id of a.payload.ids) delete next[id];
      return next;
    }
    case 'elements.create': {
      const next = { ...elements };
      for (const el of a.payload.elements) {
        const prev = next[el.id];
        next[el.id] = prev ? { ...prev, ...el, version: prev.version + 1 } : el;
      }
      return next;
    }
    default:
      return elements;
  }
}

function inverseDraft(a: Action): Draft | null {
  const els = state.elements;
  switch (a.type) {
    case 'element.create':
      return { type: 'element.delete', boardId: a.boardId, payload: { id: a.payload.element.id } };
    case 'element.update': {
      const el = els[a.payload.id];
      if (!el) return null;
      return { type: 'element.update', boardId: a.boardId, payload: { id: el.id, content: el.content } };
    }
    case 'elements.update': {
      // Restaura SÓ as chaves tocadas, com o valor anterior — inclusive
      // `undefined`, que remove a chave no merge do applyTo. Sem isso, um
      // groupId recém-adicionado sobreviveria ao undo.
      const updates = a.payload.updates
        .map((u) => {
          const el = els[u.id];
          if (!el) return null;
          const content: Record<string, unknown> = {};
          for (const key of Object.keys(u.content)) content[key] = el.content[key];
          return { id: u.id, content };
        })
        .filter(Boolean) as { id: string; content: Record<string, unknown> }[];
      return updates.length
        ? { type: 'elements.update', boardId: a.boardId, payload: { updates } }
        : null;
    }
    case 'element.resize': {
      const el = els[a.payload.id];
      if (!el) return null;
      return {
        type: 'element.resize',
        boardId: a.boardId,
        payload: {
          id: el.id,
          w: el.w ?? 26,
          h: el.h ?? 8,
          // desenhos guardam os pontos no content: o undo precisa restaurá-los
          ...(a.payload.content ? { content: el.content } : {}),
        },
      };
    }
    case 'elements.move': {
      const moves = a.payload.moves
        .map((m) => {
          const el = els[m.id];
          if (!el) return null;
          return {
            id: m.id,
            x: el.x ?? 0,
            y: el.y ?? 0,
            ...(m.content ? { content: el.content } : {}),
          };
        })
        .filter(Boolean) as MoveItem[];
      return moves.length ? { type: 'elements.move', boardId: a.boardId, payload: { moves } } : null;
    }
    case 'element.delete': {
      const el = els[a.payload.id];
      if (!el) return null;
      return { type: 'element.create', boardId: a.boardId, payload: { element: el } };
    }
    case 'elements.delete': {
      const elements = a.payload.ids.map((id) => els[id]).filter(Boolean);
      return elements.length ? { type: 'elements.create', boardId: a.boardId, payload: { elements } } : null;
    }
    case 'elements.create': {
      const ids = a.payload.elements.map((el) => el.id).filter((id) => els[id]);
      return ids.length ? { type: 'elements.delete', boardId: a.boardId, payload: { ids } } : null;
    }
    default:
      return null;
  }
}

const replay = (d: Draft) => ({ id: crypto.randomUUID(), ...d }) as Action;

/** Aplica local, registra undo e agenda o salvamento. */
export function perform(a: Action) {
  const inv = inverseDraft(a);
  state = { ...state, elements: applyTo(state.elements, a) };
  if (inv) {
    undoStack.push(inv);
    if (undoStack.length > 200) undoStack.shift();
    redoStack.length = 0;
  }
  notify();
  sender(a);
}

export function undo() {
  const d = undoStack.pop();
  if (!d) return;
  const a = replay(d);
  const inv = inverseDraft(a);
  state = { ...state, elements: applyTo(state.elements, a) };
  if (inv) redoStack.push(inv);
  notify();
  sender(a);
}

export function redo() {
  const d = redoStack.pop();
  if (!d) return;
  const a = replay(d);
  const inv = inverseDraft(a);
  state = { ...state, elements: applyTo(state.elements, a) };
  if (inv) undoStack.push(inv);
  notify();
  sender(a);
}

// ---------- comandos de domínio ----------

export function createElement(partial: Partial<MnElement> & { type: MnElement['type'] }): string | null {
  const boardId = state.boardId;
  if (!boardId) return null;
  const el: MnElement = {
    id: crypto.randomUUID(),
    boardId,
    parentId: null,
    section: 'canvas',
    x: 0,
    y: 0,
    w: 26,
    h: null,
    rank: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    content: {},
    version: 1,
    ...partial,
    // explícito DEPOIS do spread para não ser sobrescrito (o spread também traz `type`)
    type: partial.type,
  };
  perform({ id: crypto.randomUUID(), boardId, type: 'element.create', payload: { element: el } });
  return el.id;
}

export function moveElements(moves: MoveItem[]) {
  const boardId = state.boardId;
  if (!boardId) return;
  // trava é guarda de domínio, não só de UI: elemento travado nunca se move
  const allowed = moves.filter((m) => {
    const el = state.elements[m.id];
    return el && !isLocked(el);
  });
  if (!allowed.length) return;
  perform({ id: crypto.randomUUID(), boardId, type: 'elements.move', payload: { moves: allowed } });
}

export function resizeElement(id: string, w: number, h: number, content?: Record<string, unknown>) {
  const boardId = state.boardId;
  const el = state.elements[id];
  if (!boardId || !el || isLocked(el)) return;
  perform({
    id: crypto.randomUUID(),
    boardId,
    type: 'element.resize',
    payload: { id, w, h, ...(content ? { content } : {}) },
  });
}

export function updateContent(id: string, content: Record<string, unknown>) {
  const boardId = state.boardId;
  if (!boardId) return;
  perform({ id: crypto.randomUUID(), boardId, type: 'element.update', payload: { id, content } });
}

/** Exclui todos os elementos do quadro como UM passo de undo (Ctrl+Z volta tudo). */
export function clearBoard() {
  const boardId = state.boardId;
  const ids = Object.keys(state.elements);
  if (!boardId || !ids.length) return;
  perform({ id: crypto.randomUUID(), boardId, type: 'elements.delete', payload: { ids } });
  patch({ selection: [], editing: null });
}

export function deleteElements(ids: string[]) {
  const boardId = state.boardId;
  if (!boardId) return;
  // travado não apaga — nem pelo Delete nem pelo menu "Remover"
  const allowed = ids.filter((id) => {
    const el = state.elements[id];
    return el && !isLocked(el);
  });
  if (!allowed.length) return;
  for (const id of allowed) {
    perform({ id: crypto.randomUUID(), boardId, type: 'element.delete', payload: { id } });
  }
  patch({ selection: [], editing: null });
}

// ---------- comandos de layout (alinhar / distribuir / auto-layout) ----------

type Item = { id: string; rect: Rect };

const rectOf = (el: MnElement): Rect => ({ x: el.x!, y: el.y!, w: el.w ?? 26, h: el.h ?? 8 });

/** Ids da seleção que dá para posicionar (ignora board/auto e pais). */
function selectionItems(): Item[] {
  const items: Item[] = [];
  for (const id of state.selection) {
    const el = state.elements[id];
    if (!el || el.section !== 'canvas' || el.x == null || el.y == null) continue;
    items.push({ id, rect: rectOf(el) });
  }
  return items;
}

/** Aplica as posições numa única `elements.move` (um passo de undo). */
function applyPositions(items: Item[], placed: Placed[]) {
  const moves = items
    .map((it, i) => ({ id: it.id, x: placed[i].x, y: placed[i].y }))
    .filter((m) => {
      const el = state.elements[m.id];
      return el && (el.x !== m.x || el.y !== m.y);
    });
  if (moves.length) moveElements(moves);
}

/** Alinha a seleção (2+ elementos) pela bounding box dela. */
export function alignSelection(mode: AlignMode) {
  const items = selectionItems();
  if (items.length < 2) return;
  applyPositions(items, alignRects(items.map((i) => i.rect), mode));
}

/** Distribui a seleção (3+ elementos) com vãos iguais. */
export function distributeSelection(axis: 'x' | 'y') {
  const items = selectionItems();
  if (items.length < 3) return;
  applyPositions(items, distributeRects(items.map((i) => i.rect), axis));
}

/**
 * Auto-layout da seleção; sem seleção, de todos os cartões do quadro.
 * Grade ou coluna, sempre mexendo em tudo de uma vez (um undo).
 */
export function autoLayout(kind: 'grid' | 'column') {
  const selected = selectionItems();
  const items = selected.length
    ? selected
    : Object.values(state.elements)
        .filter((el) => el.section === 'canvas' && el.type === 'card' && el.x != null && el.y != null)
        .map((el) => ({ id: el.id, rect: rectOf(el) }));
  if (!items.length) return;

  const rects = items.map((i) => i.rect);
  applyPositions(items, kind === 'grid' ? layoutGrid(rects) : layoutColumn(rects));
}

// ---------- grupos e trava ----------

/** Aplica várias mudanças de `content` como UM passo de undo. */
function updateMany(updates: { id: string; content: Record<string, unknown> }[]) {
  const boardId = state.boardId;
  if (!boardId || !updates.length) return;
  perform({
    id: crypto.randomUUID(),
    boardId,
    type: 'elements.update',
    payload: { updates },
  });
}

const selectedElements = (ids?: string[]) =>
  (ids ?? state.selection)
    .map((id) => state.elements[id])
    .filter((el): el is MnElement => Boolean(el));

/** Dá um groupId novo a 2+ elementos selecionados (uma ação, um undo). */
export function groupSelection(ids?: string[]): string | null {
  const boardId = state.boardId;
  const els = selectedElements(ids);
  if (!boardId || els.length < 2) return null;
  const groupId = crypto.randomUUID();
  updateMany(els.map((el) => ({ id: el.id, content: { groupId } })));
  return groupId;
}

/** Remove o groupId dos membros selecionados que têm grupo (uma ação). */
export function ungroupSelection(ids?: string[]) {
  const els = selectedElements(ids).filter((el) => groupIdOf(el) !== null);
  if (!els.length) return;
  updateMany(els.map((el) => ({ id: el.id, content: { groupId: undefined } })));
}

/**
 * Trava tudo que está selecionado; se já estiver tudo travado, destrava.
 * `undefined` remove a chave, mantendo o JSON limpo.
 */
export function toggleLock(ids?: string[]) {
  const els = selectedElements(ids);
  if (!els.length) return;
  const locked = !els.every(isLocked);
  updateMany(els.map((el) => ({ id: el.id, content: { locked: locked ? true : undefined } })));
}
