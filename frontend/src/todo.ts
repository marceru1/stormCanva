// Modelo e operações puras do cartão de tarefas.
// Tudo mora dentro de `content` (opaco para o Go): nenhum campo daqui exige
// mudança de backend nem migração de arquivo.
//
// Testes: node --test src/todo.test.ts

export type TodoItem = {
  id: string;
  text: string;
  done: boolean;
  /** ISO 8601, reservado para lembretes futuros. Nunca descartar ao editar. */
  due?: string;
};

export type TodoContent = {
  title?: string;
  items?: TodoItem[];
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function parseItem(raw: unknown, index: number): TodoItem | null {
  if (!isRecord(raw)) return null;
  const item: TodoItem = {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `item-${index}`,
    text: typeof raw.text === 'string' ? raw.text : '',
    done: raw.done === true,
  };
  // `due` é preservado mesmo sem UI nesta versão: apagar aqui perderia dado futuro.
  if (typeof raw.due === 'string' && raw.due) item.due = raw.due;
  return item;
}

/** Normaliza o `content` vindo do disco/undo para o formato da UI. */
export function parseTodo(content: Record<string, unknown>): { title: string; items: TodoItem[] } {
  const rawItems = Array.isArray(content.items) ? content.items : [];
  const items: TodoItem[] = [];
  rawItems.forEach((raw, index) => {
    const item = parseItem(raw, index);
    if (item) items.push(item);
  });
  return { title: typeof content.title === 'string' ? content.title : '', items };
}

export type TodoProgress = {
  total: number;
  done: number;
  /** fração concluída em [0, 1]; 0 quando não há itens */
  ratio: number;
  /** true só quando existe pelo menos um item e todos estão concluídos */
  complete: boolean;
};

export function progressOf(items: TodoItem[]): TodoProgress {
  const total = items.length;
  const done = items.filter((item) => item.done).length;
  return { total, done, ratio: total ? done / total : 0, complete: total > 0 && done === total };
}

export function newItem(text = '', id?: string): TodoItem {
  return { id: id ?? crypto.randomUUID(), text, done: false };
}

/** Acrescenta um item no fim; `id` explícito só para testes determinísticos. */
export function addItem(items: TodoItem[], text: string, id?: string): TodoItem[] {
  return [...items, newItem(text, id)];
}

export function removeItem(items: TodoItem[], id: string): TodoItem[] {
  return items.filter((item) => item.id !== id);
}

/** Inverte `done` sem tocar em nenhum outro campo (em especial `due`). */
export function toggleItem(items: TodoItem[], id: string): TodoItem[] {
  return items.map((item) => (item.id === id ? { ...item, done: !item.done } : item));
}

export function setItemText(items: TodoItem[], id: string, text: string): TodoItem[] {
  return items.map((item) => (item.id === id ? { ...item, text } : item));
}
