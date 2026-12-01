import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { MnElement } from './protocol.ts';
import { addItem, parseTodo, progressOf, removeItem, setItemText, toggleItem } from './todo.ts';

type Props = {
  el: MnElement;
  editing: boolean;
  onUpdateContent: (content: Record<string, unknown>) => void;
  /** o `editing` do store é só um pedido de foco para o cartão de tarefas */
  onConsumeEditing: () => void;
};

const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

/**
 * Cartão de lista de tarefas.
 *
 * Edição é feita com `<input>` de verdade (nunca contentEditable — foi ali que o
 * app perdeu texto no passado) e o commit não depende do blur do browser:
 * rascunhos ficam em memória e são comitados também no desmonte.
 */
export function TodoView({ el, editing, onUpdateContent, onConsumeEditing }: Props) {
  const { title, items } = useMemo(() => parseTodo(el.content), [el.content]);
  const progress = progressOf(items);

  // cópia sempre atual: os commits leem daqui, sem closure velha
  const elRef = useRef(el);
  elRef.current = el;

  // rascunho por item; é a fonte da verdade enquanto o usuário digita
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;

  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const titleDraftRef = useRef(titleDraft);
  titleDraftRef.current = titleDraft;

  const [addText, setAddText] = useState('');

  const inputs = useRef<Record<string, HTMLInputElement | null>>({});
  const addRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const focusSeq = useRef(0);
  const [focusReq, setFocusReq] = useState<{ id: string; seq: number } | null>(null);

  const currentItems = () => parseTodo(elRef.current.content).items;

  // Espelha a mudança no ref antes de avisar o store: dois comandos no mesmo
  // tick (ex.: blur que comita o texto + clique que alterna o done) enxergam
  // sempre o último estado, sem depender do timing do re-render.
  const push = (patch: Record<string, unknown>) => {
    elRef.current = { ...elRef.current, content: { ...elRef.current.content, ...patch } };
    onUpdateContent(patch);
  };

  const requestFocus = (id: string) => {
    focusSeq.current += 1;
    setFocusReq({ id, seq: focusSeq.current });
  };

  // Tira o rascunho do mapa de forma síncrona: Enter seguido de blur não comita 2x
  // (dois `element.update` = dois passos de undo para uma edição só).
  const takeDraft = (id: string): string | undefined => {
    const draft = draftsRef.current[id];
    if (draft === undefined) return undefined;
    const next = { ...draftsRef.current };
    delete next[id];
    draftsRef.current = next;
    setDrafts(next);
    return draft;
  };

  const commitItem = (id: string) => {
    const draft = takeDraft(id);
    if (draft === undefined) return;
    const items = currentItems();
    const item = items.find((it) => it.id === id);
    if (!item || item.text === draft) return;
    push({ items: setItemText(items, id, draft) });
  };

  const commitTitle = () => {
    const draft = titleDraftRef.current;
    if (draft === null) return;
    titleDraftRef.current = null;
    setTitleDraft(null);
    const next = draft.trim();
    if (next === parseTodo(elRef.current.content).title) return;
    push({ title: next });
  };

  // Desmonte (troca de quadro, remoção, undo): comita o que estiver pendente
  // num update só, sem depender de blur.
  const flushRef = useRef<() => void>(() => {});
  flushRef.current = () => {
    const patch: Record<string, unknown> = {};

    const pendingTitle = titleDraftRef.current;
    if (pendingTitle !== null) {
      titleDraftRef.current = null;
      const next = pendingTitle.trim();
      if (next !== parseTodo(elRef.current.content).title) patch.title = next;
    }

    let items = parseTodo(elRef.current.content).items;
    let itemsChanged = false;
    for (const [id, text] of Object.entries(draftsRef.current)) {
      const item = items.find((it) => it.id === id);
      if (item && item.text !== text) {
        items = setItemText(items, id, text);
        itemsChanged = true;
      }
    }
    draftsRef.current = {};
    if (itemsChanged) patch.items = items;

    if (Object.keys(patch).length) push(patch);
  };
  useEffect(() => () => flushRef.current(), []);

  // `editing` (duplo clique / criação) = "quero começar a digitar agora".
  // Consumimos o pedido para não deixar o store travado em modo edição: com o
  // foco num checkbox, Ctrl+Z precisa chegar no undo do quadro.
  useEffect(() => {
    if (!editing) return;
    const firstEmpty = items.find((item) => !item.done && !item.text.trim());
    (firstEmpty ? inputs.current[firstEmpty.id] : addRef.current)?.focus();
    onConsumeEditing();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  useEffect(() => {
    if (!focusReq) return;
    if (focusReq.id === 'add') addRef.current?.focus();
    else inputs.current[focusReq.id]?.focus();
  }, [focusReq]);

  // Sem isto a roda sobre a lista dá pan no canvas em vez de rolar os itens.
  useEffect(() => {
    const node = listRef.current;
    if (!node) return;
    const onWheel = (e: WheelEvent) => {
      if (node.scrollHeight > node.clientHeight) e.stopPropagation();
    };
    node.addEventListener('wheel', onWheel, { passive: true });
    return () => node.removeEventListener('wheel', onWheel);
  }, []);

  const toggle = (id: string) => push({ items: toggleItem(currentItems(), id) });

  const remove = (id: string) => {
    takeDraft(id);
    push({ items: removeItem(currentItems(), id) });
  };

  const submitAdd = () => {
    const text = addText.trim();
    if (!text) return;
    push({ items: addItem(currentItems(), text) });
    setAddText('');
    addRef.current?.focus();
  };

  // Clique num controle interno: não inicia arrasto do cartão e encerra a edição
  // de qualquer outro elemento — o pointerdown parado não chega no Canvas, que
  // normalmente faz esse setEditing(null). Sem isso um cartão em edição ficaria
  // "preso" e engoliria o Ctrl+Z depois de um toggle.
  const interact = (e: ReactPointerEvent) => {
    e.stopPropagation();
    onConsumeEditing();
  };

  return (
    <div className="todo-card" onDoubleClick={stop}>
      <div className="todo-head">
        <input
          className="todo-title"
          value={titleDraft ?? title}
          placeholder="Tarefas"
          spellCheck={false}
          title="Título do cartão de tarefas"
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={commitTitle}
          onPointerDown={interact}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.currentTarget.blur();
            }
          }}
        />
        <span className={`todo-count${progress.complete ? ' is-done' : ''}`}>
          {progress.done}/{progress.total}
        </span>
      </div>

      <div
        className={`todo-progress${progress.complete ? ' is-done' : ''}`}
        role="progressbar"
        aria-label="Progresso das tarefas"
        aria-valuemin={0}
        aria-valuemax={progress.total || 1}
        aria-valuenow={progress.done}
      >
        <i style={{ width: `${Math.round(progress.ratio * 100)}%` }} />
      </div>

      <div className="todo-list" ref={listRef}>
        {items.map((item) => (
          <div key={item.id} className={`todo-item${item.done ? ' is-done' : ''}`}>
            <input
              className="todo-check"
              type="checkbox"
              checked={item.done}
              aria-label={`Concluir "${item.text || 'tarefa'}"`}
              onChange={() => toggle(item.id)}
              onPointerDown={interact}
            />
            <input
              className="todo-text"
              value={drafts[item.id] ?? item.text}
              placeholder="Nova tarefa"
              spellCheck={false}
              ref={(node) => {
                inputs.current[item.id] = node;
              }}
              onChange={(e) => {
                // captura antes do updater: `currentTarget` só vale durante o evento
                const value = e.currentTarget.value;
                setDrafts((prev) => ({ ...prev, [item.id]: value }));
              }}
              onBlur={() => commitItem(item.id)}
              onPointerDown={interact}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitItem(item.id);
                  e.currentTarget.blur();
                  return;
                }
                if (e.key === 'Escape') {
                  e.currentTarget.blur();
                  return;
                }
                if (e.key === 'Backspace' && e.currentTarget.value === '') {
                  // item vazio + Backspace = remove e leva o foco para o anterior
                  e.preventDefault();
                  const index = items.findIndex((it) => it.id === item.id);
                  const previous = index > 0 ? items[index - 1].id : 'add';
                  remove(item.id);
                  requestFocus(previous);
                }
              }}
            />
            <button
              className="todo-remove"
              type="button"
              title="Remover tarefa"
              aria-label="Remover tarefa"
              onPointerDown={interact}
              onClick={() => remove(item.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>

      <div className="todo-add">
        <span className="todo-add-plus" aria-hidden="true">
          +
        </span>
        <input
          ref={addRef}
          className="todo-add-input"
          value={addText}
          placeholder="Adicionar tarefa"
          spellCheck={false}
          onChange={(e) => setAddText(e.target.value)}
          onPointerDown={interact}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              submitAdd();
            } else if (e.key === 'Escape') {
              e.currentTarget.blur();
            }
          }}
        />
      </div>
    </div>
  );
}
