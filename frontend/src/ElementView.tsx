import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { MnElement } from './protocol.ts';
import { GU } from './geometry.ts';
import { isLocked } from './selection.ts';
import { TodoView } from './TodoView.tsx';
import { CodeView } from './CodeView.tsx';
import { MarkdownView } from './MarkdownView.tsx';
import {
  linkPreviewOf,
  previewFaviconSrc,
  previewHost,
  previewImageSrc,
  resolveMediaUrl,
} from './preview.ts';

type Props = {
  el: MnElement;
  pos: { x: number; y: number };
  size?: { w: number; h: number };
  selected: boolean;
  editing: boolean;
  /** membro de um grupo com algum membro selecionado: contorno tracejado */
  inGroup?: boolean;
  onPointerDown: (e: ReactPointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  mediaBase?: string;
  onDoubleClick: () => void;
  onResizeStart: (e: ReactPointerEvent) => void;
  onCommitText: (text: string) => void;
  onUpdateContent: (content: Record<string, unknown>) => void;
  onConsumeEditing: () => void;
  onCommitCode: (code: string) => void;
  onCommitLanguage: (language: string) => void;
  onExitEditing: () => void;
};

const textOf = (el: MnElement) => String(el.content.text ?? '');

export function ElementView({
  el,
  pos,
  size,
  selected,
  editing,
  inGroup = false,
  onPointerDown,
  onContextMenu,
  mediaBase,
  onDoubleClick,
  onResizeStart,
  onCommitText,
  onUpdateContent,
  onConsumeEditing,
  onCommitCode,
  onCommitLanguage,
  onExitEditing,
}: Props) {
  const editableRef = useRef<HTMLDivElement | null>(null);
  // texto corrente do contentEditable, alimentado por onInput: é a fonte da verdade
  // para comitar mesmo quando o blur do browser nunca dispara.
  const draftRef = useRef('');
  const editingRef = useRef(false);

  const readText = () => {
    const node = editableRef.current;
    if (node) return node.textContent ?? '';
    return draftRef.current;
  };

  // mantém o DOM do texto em sincronia, sem quebrar o cursor de quem está editando
  useEffect(() => {
    const node = editableRef.current;
    if (!node) return;
    if (document.activeElement === node) return;
    const next = textOf(el);
    if (node.textContent !== next) node.textContent = next;
  }, [el.content.text]);

  // Commit central: ao sair do modo edição (por qualquer caminho — clique no fundo,
  // clique em outro elemento/botão, menu de contexto, troca de quadro) comita aqui.
  // Não depender do blur do browser: o setEditing(null) re-renderiza com
  // contentEditable={false} antes de o blur disparar, e ele nunca chega.
  // Vale só para o cartão de texto: `todo` tem edição própria no TodoView.
  useEffect(() => {
    if (el.type !== 'card') return;
    if (editing) {
      editingRef.current = true;
      draftRef.current = editableRef.current?.textContent ?? textOf(el);
      return;
    }
    if (!editingRef.current) return;
    editingRef.current = false;
    onCommitText(readText());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  // Desmonte enquanto edita (troca de quadro, remoção): comita o rascunho.
  const commitRef = useRef(onCommitText);
  commitRef.current = onCommitText;
  useEffect(
    () => () => {
      if (el.type !== 'card') return;
      if (!editingRef.current) return;
      editingRef.current = false;
      commitRef.current(readText());
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    if (!editing) return;
    const node = editableRef.current;
    if (!node) return;
    node.focus();
    const range = document.createRange();
    range.selectNodeContents(node);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  }, [editing]);

  const w = size?.w ?? el.w ?? 26;
  const h = size?.h ?? el.h;
  const locked = isLocked(el);

  const style = {
    left: pos.x * GU,
    top: pos.y * GU,
    width: w * GU,
    height: h ? h * GU : undefined,
  } as const;

  const common = {
    className: `el el-${el.type}${selected ? ' is-selected' : ''}${locked ? ' is-locked' : ''}${inGroup ? ' in-group' : ''}`,
    style,
    onPointerDown,
    onContextMenu,
    onDoubleClick,
  };

  // preview só existe em link e depois que o usuário pediu a busca
  const preview = el.type === 'link' ? linkPreviewOf(el.content) : null;
  const text = textOf(el);
  const previewImage = preview ? previewImageSrc(preview, mediaBase) : '';
  const previewFavicon = preview ? previewFaviconSrc(preview, mediaBase) : '';
  const previewSite = preview ? previewHost(preview, String(el.content.url ?? '')) : '';

  return (
    <div {...common} data-id={el.id}>
      {el.type === 'card' && editing && (
        <div
          ref={(node) => {
            editableRef.current = node;
            // este nó nasce do zero a cada edição; o efeito de sincronia só roda
            // quando o conteúdo muda, então o texto entra aqui
            if (node && node.textContent !== textOf(el)) node.textContent = textOf(el);
          }}
          className="el-body"
          contentEditable={!locked}
          suppressContentEditableWarning
          spellCheck={false}
          onInput={(e) => {
            draftRef.current = e.currentTarget.textContent ?? '';
          }}
          onBlur={(e) => {
            // caminho complementar (ex.: clique fora do canvas); evita comitar 2x
            draftRef.current = e.currentTarget.textContent ?? '';
            if (!editingRef.current) return;
            editingRef.current = false;
            onCommitText(draftRef.current);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') (e.target as HTMLElement).blur();
          }}
          data-placeholder="Escreva algo…"
        />
      )}

      {el.type === 'card' && !editing && (
        <div className="el-body">
          {text ? <MarkdownView text={text} /> : <span className="md-placeholder">Escreva algo…</span>}
        </div>
      )}

      {el.type === 'board' && (
        <div className="board-face">
          <span className="board-icon">{String(el.content.icon ?? '🗂')}</span>
          <span className="board-name">
            {String(el.content.title ?? 'Quadro')}
          </span>
          <span className="board-hint">duplo clique para abrir (em breve)</span>
        </div>
      )}

      {el.type === 'image' && (
        <div className="media-face">
          {el.content.url ? (
            <img src={resolveMediaUrl(String(el.content.url), mediaBase)} alt="" draggable={false} />
          ) : (
            <span className="media-empty">imagem</span>
          )}
          {el.content.title ? (
            <div className="image-caption" title={String(el.content.title)}>
              {String(el.content.title)}
            </div>
          ) : null}
        </div>
      )}

      {el.type === 'link' &&
        (preview ? (
          <div className="link-face link-preview">
            {previewImage ? (
              <div className="link-preview-media">
                <img src={previewImage} alt="" draggable={false} />
              </div>
            ) : null}
            <div className="link-preview-body">
              <span className="link-site">
                {previewFavicon ? (
                  <img className="link-favicon" src={previewFavicon} alt="" draggable={false} />
                ) : null}
                {previewSite}
              </span>
              <span className="link-title">
                {preview.title || String(el.content.title ?? el.content.url ?? 'link')}
              </span>
              {preview.description ? <span className="link-desc">{preview.description}</span> : null}
            </div>
          </div>
        ) : (
          <div className="link-face">
            <span className="link-site">{safeHost(String(el.content.url ?? ''))}</span>
            <span className="link-title">{String(el.content.title ?? el.content.url ?? 'link')}</span>
          </div>
        ))}

      {el.type === 'todo' && (
        <TodoView
          el={el}
          editing={editing}
          onUpdateContent={onUpdateContent}
          onConsumeEditing={onConsumeEditing}
        />
      )}

      {el.type === 'code' && (
        <CodeView
          code={String(el.content.code ?? '')}
          language={String(el.content.language ?? '')}
          title={el.content.title ? String(el.content.title) : undefined}
          editing={editing}
          onCommitCode={onCommitCode}
          onLanguageChange={onCommitLanguage}
          onExitEditing={onExitEditing}
        />
      )}

      {locked && (
        <span className="el-lock" aria-hidden="true" title="Travado">
          🔒
        </span>
      )}

      {selected && !locked && <div className="resize-handle" onPointerDown={onResizeStart} />}
    </div>
  );
}

function safeHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
