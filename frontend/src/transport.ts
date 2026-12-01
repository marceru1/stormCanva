import type { MnElement } from './protocol.ts';
import * as store from './store.ts';
import { loadStoredView } from './store.ts';
import { backend, type BoardMeta, type DesktopBackend } from './platform.ts';

/**
 * Transporte local: cada ação marca o quadro como "sujo" e um debounce grava o arquivo.
 */

function requireBackend(): DesktopBackend {
  if (!backend) throw new Error('Backend desktop indisponível: rode o app pelo Wails.');
  return backend;
}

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
  if (!boardId) return;
  if (!backend) {
    store.setStatus('offline');
    return;
  }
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
  // se há texto em edição, o blur comita o rascunho no estado antes de salvar
  // (caminho de fechamento de janela, troca de quadro etc.). Idempotente.
  // Textarea cobre o editor de código, que comita no onBlur pelo mesmo motivo.
  const active = document.activeElement as HTMLElement | null;
  if (active?.isContentEditable || active?.tagName === 'TEXTAREA') active.blur();
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = 0;
  }
  await flushSave();
}

// ---------------------------------------------------------------- envio

store.setSender(() => {
  store.setSeq(store.getState().seq + 1);
  dirty = true;
  scheduleSave();
});

// ---------------------------------------------------------------- API

export async function listBoards(): Promise<BoardMeta[]> {
  return requireBackend().listBoards();
}

export async function createBoard(title: string): Promise<BoardMeta> {
  const doc = await requireBackend().createBoard(title);
  return { id: doc.id, title: doc.title, seq: doc.seq, updatedAt: doc.updatedAt ?? '' };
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
  const doc = await requireBackend().loadBoard(id);
  const elements = (doc.elements ?? []).map((el) => migrateMediaUrl({ ...el, boardId: id }));
  store.setBoard(id);
  store.loadSnapshot({ seq: doc.seq ?? 0, title: doc.title ?? 'Sem título', elements });
  store.setView(loadStoredView(id) ?? { x: 0, y: 0, zoom: 1 });
  store.setStatus('online');
  localStorage.setItem('mesa.lastBoard', id);
}

export async function renameBoard(title: string) {
  void title;
  dirty = true;
  scheduleSave();
}

export async function exportBoard() {
  const id = store.getState().boardId;
  if (!id) return null;
  await flushNow();
  return requireBackend().exportBoard(id);
}

export async function importBoard() {
  return requireBackend().importBoard();
}
