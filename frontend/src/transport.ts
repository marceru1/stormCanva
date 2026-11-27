import type { Action, C2S, S2C } from '../../shared/protocol.ts';
import * as store from './store.ts';
import { loadStoredView } from './store.ts';
import { backend, isDesktop, type BoardMeta } from './platform.ts';

/**
 * Dois transportes, um contrato:
 *  - backend: tudo local; cada ação marca o quadro como "sujo" e um debounce grava o arquivo
 *  - web:     WebSocket para um servidor mesa (colaboração)
 */

const readKey = (k: string, make: () => string) => {
  let v = localStorage.getItem(k);
  if (!v) {
    v = make();
    localStorage.setItem(k, v);
  }
  return v;
};

export const userId = readKey('mesa.uid', () => crypto.randomUUID());
export const userName = readKey('mesa.name', () => 'Eu');
export const setUserName = (name: string) => localStorage.setItem('mesa.name', name.trim() || 'Eu');

export const mode: 'backend' | 'web' = isDesktop ? 'backend' : 'web';

// ---------------------------------------------------------------- backend

let saveTimer = 0;
let saving = false;
let dirty = false;

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = window.setTimeout(() => void flushSave(), 250);
}

async function flushSave() {
  saveTimer = 0;
  const boardId = store.getState().boardId;
  if (!backend || !boardId) return;
  if (saving) {
    dirty = true;
    return;
  }

  saving = true;
  dirty = false;
  const s = store.getState();
  try {
    await backend.saveBoard({
      id: boardId,
      title: s.title,
      seq: s.seq,
      elements: Object.values(s.elements),
    });
    store.setStatus('online');
  } catch (err) {
    console.error('[mesa] falha ao salvar', err);
    store.setStatus('offline');
    dirty = true;
  } finally {
    saving = false;
    if (dirty) scheduleSave();
  }
}

export async function flushNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = 0;
  }
  await flushSave();
}

// ---------------------------------------------------------------- web

let ws: WebSocket | null = null;
let boardIdWeb = '';
let retry = 0;
let stopped = false;
const unacked = new Map<string, Action>();

function open() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  store.setStatus('connecting');

  ws.onopen = () => {
    retry = 0;
    store.setStatus('online');
    send({ k: 'join', boardId: boardIdWeb, lastSeq: store.getState().seq, userId, name: userName });
    flush();
  };

  ws.onmessage = (ev) => {
    try {
      handle(JSON.parse(ev.data as string) as S2C);
    } catch {}
  };

  ws.onclose = () => {
    if (stopped) return;
    store.setStatus('offline');
    retry = Math.min(retry + 1, 5);
    setTimeout(() => {
      if (!stopped) open();
    }, 400 * 2 ** retry);
  };

  ws.onerror = () => ws?.close();
}

function send(msg: C2S) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function flush() {
  for (const action of unacked.values()) send({ k: 'act', action });
}

function handle(msg: S2C) {
  switch (msg.k) {
    case 'snapshot':
      store.loadSnapshot({ seq: msg.seq, title: msg.title, elements: msg.elements });
      flush();
      break;
    case 'actions':
      for (const it of msg.actions) {
        if (!unacked.delete(it.action.id)) store.applyRemote(it.action);
      }
      store.setSeq(msg.seq);
      break;
    case 'action':
      if (!unacked.delete(msg.action.id)) store.applyRemote(msg.action);
      store.setSeq(Math.max(store.getState().seq, msg.seq));
      break;
    case 'ack':
      unacked.delete(msg.id);
      store.setSeq(Math.max(store.getState().seq, msg.seq));
      break;
    case 'nack':
      unacked.delete(msg.id);
      console.warn('[mesa] ação recusada:', msg.reason);
      break;
    case 'presence':
      store.setPeers(msg.peers);
      break;
    case 'cursor':
      store.setCursor(msg.userId, msg.name, msg.x, msg.y);
      break;
  }
}

// ---------------------------------------------------------------- envio

store.setSender((action: Action) => {
  if (isDesktop) {
    store.setSeq(store.getState().seq + 1);
    dirty = true;
    scheduleSave();
    return;
  }
  unacked.set(action.id, action);
  flush();
});

// ---------------------------------------------------------------- API

export async function listBoards(): Promise<BoardMeta[]> {
  if (backend) return backend.listBoards();
  const res = await fetch('/api/boards');
  const data = (await res.json()) as { boards: BoardMeta[] };
  return data.boards;
}

export async function createBoard(title: string): Promise<BoardMeta> {
  if (backend) {
    const doc = await backend.createBoard(title);
    return { id: doc.id, title: doc.title, seq: doc.seq, updatedAt: doc.updatedAt ?? '' };
  }
  const res = await fetch('/api/boards', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
  const data = (await res.json()) as { board: BoardMeta };
  return data.board;
}

// URLs antigas gravavam a porta do servidor de mídia (muda a cada execução).
const migrateMediaUrl = (el: MnElement): MnElement => {
  const content = el.content as Record<string, unknown> | undefined;
  const url = content?.url;
  if (typeof url === 'string') {
    const m = url.match(/^https?:\/\/127\.0\.0\.1:\d+\/media\/(.+)$/);
    if (m) return { ...el, content: { ...content, url: `media/${m[1]}` } };
  }
  return el;
};

export async function openBoard(id: string) {
  if (backend) {
    const doc = await backend.loadBoard(id);
    const elements = (doc.elements ?? []).map((el) => migrateMediaUrl({ ...el, boardId: id }));
    store.setBoard(id);
    store.loadSnapshot({ seq: doc.seq ?? 0, title: doc.title ?? 'Sem título', elements });
    store.setView(loadStoredView(id) ?? { x: 0, y: 0, zoom: 1 });
    store.setStatus('online');
    localStorage.setItem('mesa.lastBoard', id);
    return;
  }
  boardIdWeb = id;
  store.setBoard(id);
  store.setView(loadStoredView(id) ?? { x: 0, y: 0, zoom: 1 });
  stopped = false;
  open();
}

export async function renameBoard(title: string) {
  if (backend) {
    dirty = true;
    scheduleSave();
    return;
  }
  const id = store.getState().boardId;
  if (!id) return;
  await fetch(`/api/boards/${id}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title }),
  });
}

export async function exportBoard() {
  const id = store.getState().boardId;
  if (!backend || !id) return null;
  await flushNow();
  return backend.exportBoard(id);
}

export async function importBoard() {
  if (!backend) return null;
  return backend.importBoard();
}

export function sendCursor(x: number, y: number) {
  if (isDesktop) return;
  pending = { x, y };
  if (cursorTimer) return;
  cursorTimer = window.setTimeout(() => {
    if (pending) send({ k: 'cursor', x: pending.x, y: pending.y });
    pending = null;
    cursorTimer = 0;
  }, 50);
}

let cursorTimer = 0;
let pending: { x: number; y: number } | null = null;

export function disconnect() {
  stopped = true;
  ws?.close();
}
