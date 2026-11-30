import { useEffect, useMemo, useRef, useState } from 'react';
import { GU, clamp, pushOut, screenToWorld, snapToGrid } from './geometry.ts';
import * as store from './store.ts';
import { backend } from './platform.ts';
import { ElementView } from './ElementView.tsx';
import { DrawView, DrawSvg } from './DrawView.tsx';
import { DrawToolbar } from './DrawToolbar.tsx';
import { Minimap } from './Minimap.tsx';
import {
  STROKE_PRESETS,
  appendSample,
  boundsOfPoints,
  clampStroke,
  hasDrawableStroke,
  readDrawContent,
  roundHalf,
  scalePoints,
  translatePoints,
  type DrawShape,
  type Tool,
} from './draw.ts';

type Interaction =
  | { mode: 'pan'; startX: number; startY: number; view: store.View }
  | { mode: 'drag'; start: { x: number; y: number }; primaryId: string; origins: Map<string, { x: number; y: number }> }
  | { mode: 'resize'; id: string; originPx: { x: number; y: number } }
  | { mode: 'draw'; shape: DrawShape; points: number[]; stroke: string; strokeWidth: number };

type Draft = { shape: DrawShape; points: number[]; stroke: string; strokeWidth: number };

type Props = {
  tool: Tool;
  onToolChange: (tool: Tool) => void;
};

const PREF_STROKE = 'mesa.draw.stroke';
const PREF_WIDTH = 'mesa.draw.width';

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

export function Canvas({ tool, onToolChange }: Props) {
  const s = store.useStore();
  const hostRef = useRef<HTMLDivElement>(null);
  const interaction = useRef<Interaction | null>(null);
  const dragPosRef = useRef<Record<string, { x: number; y: number }>>({});
  const resizeRef = useRef<{ id: string; w: number; h: number } | null>(null);

  const [dragPos, setDragPos] = useState<Record<string, { x: number; y: number }>>({});
  const [resizeSize, setResizeSize] = useState<{ id: string; w: number; h: number } | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [titleEdit, setTitleEdit] = useState<{ id: string; value: string } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [stroke, setStroke] = useState<string>(() => readPref(PREF_STROKE) || STROKE_PRESETS[0]);
  const [strokeWidth, setStrokeWidth] = useState<number>(() => clampStroke(Number(readPref(PREF_WIDTH)) || 2));

  const pointOf = (clientX: number, clientY: number) => {
    const host = hostRef.current!;
    return screenToWorld(clientX, clientY, host.getBoundingClientRect(), store.getState().view);
  };

  // ---- zoom / pan pela roda ----
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = store.getState().view;
      if (e.ctrlKey || e.metaKey) {
        const rect = host.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const wx = (mx + v.x) / v.zoom;
        const wy = (my + v.y) / v.zoom;
        const zoom = clamp(v.zoom * Math.exp(-e.deltaY * 0.0015), 0.15, 3);
        store.setView({ x: wx * zoom - mx, y: wy * zoom - my, zoom });
      } else {
        store.setView({ ...v, x: v.x + e.deltaX, y: v.y + e.deltaY });
      }
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, []);

  // ---- arrastar / soltar ----
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const host = hostRef.current;
      if (!host) return;
      const p = screenToWorld(e.clientX, e.clientY, host.getBoundingClientRect(), store.getState().view);

      const it = interaction.current;
      if (!it) return;

      if (it.mode === 'pan') {
        store.setView({
          ...it.view,
          x: it.view.x - (e.clientX - it.startX),
          y: it.view.y - (e.clientY - it.startY),
        });
        return;
      }

      if (it.mode === 'drag') {
        const dx = p.x - it.start.x;
        const dy = p.y - it.start.y;
        const next: Record<string, { x: number; y: number }> = {};
        for (const [id, origin] of it.origins) {
          next[id] = {
            x: Math.round((origin.x * GU + dx) / GU),
            y: Math.round((origin.y * GU + dy) / GU),
          };
        }
        dragPosRef.current = next;
        setDragPos(next);
        return;
      }

      if (it.mode === 'resize') {
        const w = Math.max(6, Math.round((p.x - it.originPx.x) / GU));
        const h = Math.max(3, Math.round((p.y - it.originPx.y) / GU));
        resizeRef.current = { id: it.id, w, h };
        setResizeSize(resizeRef.current);
        return;
      }

      if (it.mode === 'draw') {
        const nx = roundHalf(p.x);
        const ny = roundHalf(p.y);
        if (it.shape === 'free') {
          const next = appendSample(it.points, nx, ny);
          if (next === it.points) return;
          it.points = next;
        } else {
          it.points = [it.points[0], it.points[1], nx, ny];
        }
        setDraft({ shape: it.shape, points: it.points, stroke: it.stroke, strokeWidth: it.strokeWidth });
      }
    };

    const onUp = () => {
      const it = interaction.current;
      if (!it) return;
      interaction.current = null;

      if (it.mode === 'drag') {
        const dragged = dragPosRef.current;
        const primaryNew = dragged[it.primaryId];
        const changed = Object.entries(dragged).some(([id, p]) => {
          const o = it.origins.get(id);
          return o && (o.x !== p.x || o.y !== p.y);
        });

        if (changed && primaryNew) {
          const state = store.getState();
          const primary = state.elements[it.primaryId];
          const rect = {
            x: primaryNew.x,
            y: primaryNew.y,
            w: primary?.w ?? 26,
            h: primary?.h ?? 8,
          };
          const others = Object.values(state.elements).filter(
            (el) => el.section === 'canvas' && el.x != null && el.id !== it.primaryId && !dragged[el.id],
          );
          const pushes = pushOut(
            rect,
            others.map((el) => ({
              id: el.id,
              rect: { x: el.x!, y: el.y!, w: el.w ?? 26, h: el.h ?? 8 },
            })),
          );

          const merged = new Map<string, { x: number; y: number }>();
          for (const p of pushes) merged.set(p.id, { x: p.x, y: p.y });
          for (const [id, p] of Object.entries(dragged)) merged.set(id, p);

          // desenhos guardam pontos absolutos: eles andam junto com x/y na MESMA ação
          store.moveElements(
            [...merged.entries()].map(([id, p]) => {
              const el = state.elements[id];
              if (el?.type === 'draw') {
                const c = readDrawContent(el.content);
                return {
                  id,
                  ...p,
                  content: {
                    points: translatePoints(c.points, p.x - (el.x ?? 0), p.y - (el.y ?? 0)),
                  },
                };
              }
              return { id, ...p };
            }),
          );
        }

        dragPosRef.current = {};
        setDragPos({});
      }

      if (it.mode === 'resize' && resizeRef.current) {
        const { id, w, h } = resizeRef.current;
        const el = store.getState().elements[id];
        if (el?.type === 'draw') {
          const c = readDrawContent(el.content);
          const from = {
            x: el.x ?? 0,
            y: el.y ?? 0,
            w: Math.max(1, el.w ?? 1),
            h: Math.max(1, el.h ?? 1),
          };
          // redimensionar também reescreve os pontos, na mesma ação de undo
          store.resizeElement(id, w, h, {
            points: scalePoints(c.points, from, { x: from.x, y: from.y, w, h }),
          });
        } else {
          store.resizeElement(id, w, h);
        }
        resizeRef.current = null;
        setResizeSize(null);
      }

      if (it.mode === 'draw') {
        if (hasDrawableStroke(it.points)) {
          const box = boundsOfPoints(it.points);
          const id = store.createElement({
            type: 'draw',
            x: box.x,
            y: box.y,
            w: box.w,
            h: box.h,
            content: {
              shape: it.shape,
              points: it.points,
              stroke: it.stroke,
              fill: 'none',
              strokeWidth: it.strokeWidth,
            },
          });
          if (id) store.setSelection([id]);
        }
        setDraft(null);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  // ---- tamanho do canvas (para o minimapa saber a viewport) ----
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const read = () => {
      const r = host.getBoundingClientRect();
      setCanvasSize({ w: r.width, h: r.height });
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  // ---- arquivos: arrastar e soltar / colar ----
  const importFiles = async (files: File[], clientX: number, clientY: number) => {
    if (!backend) return;
    const p = pointOf(clientX, clientY);
    let x = snapToGrid(p.x) - 13;
    let y = snapToGrid(p.y) - 2;
    for (const file of files) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const url = await backend.addMedia(file.name, bytes);
        const isImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
        const id = store.createElement({
          type: isImage ? 'image' : 'link',
          x,
          y,
          w: 26,
          h: isImage ? 20 : null,
          content: isImage
            ? { url, name: file.name }
            : { url, title: file.name, site: 'arquivo local' },
        });
        if (id) store.setSelection([id]);
      } catch (err) {
        console.error('[mesa] falha ao importar arquivo', err);
      }
      x += 3;
      y += 3;
    }
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (!backend) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      void importFiles(files, window.innerWidth / 2, window.innerHeight / 2);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- teclado ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const state = store.getState();
      const target = e.target as HTMLElement | null;
      const typing =
        state.editing !== null ||
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable === true;

      if (e.key === 'Escape') {
        if (interaction.current?.mode === 'draw') interaction.current = null;
        setDraft(null);
        onToolChange('select');
        store.setEditing(null);
        store.setSelection([]);
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        // editando: deixa o undo/redo nativo do contentEditable acontecer.
        // Chamar store.undo/redo aqui dessincroniza o DOM do estado.
        if (typing) return;
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }

      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const shortcuts: Record<string, Tool> = {
          v: 'select',
          r: 'rect',
          o: 'ellipse',
          a: 'arrow',
          p: 'free',
        };
        const next = shortcuts[e.key.toLowerCase()];
        if (next) {
          e.preventDefault();
          onToolChange(next);
          return;
        }
      }

      if (!typing && (e.key === 'Delete' || e.key === 'Backspace') && state.selection.length) {
        e.preventDefault();
        store.deleteElements(state.selection);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onToolChange]);

  // ---- handlers ----

  /** começa um desenho no ponto do ponteiro (só com ferramenta ativa) */
  const startDraw = (e: React.PointerEvent, shape: DrawShape) => {
    const p = pointOf(e.clientX, e.clientY);
    const x = roundHalf(p.x);
    const y = roundHalf(p.y);
    // par duplicado no início: o preview já tem 4 números e o clique puro não cria nada
    const points = [x, y, x, y];
    interaction.current = { mode: 'draw', shape, points, stroke, strokeWidth };
    setDraft({ shape, points, stroke, strokeWidth });
    store.setSelection([]);
    store.setEditing(null);
  };

  const onBackgroundDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.el')) return;
    if (tool !== 'select') {
      e.preventDefault();
      startDraw(e, tool);
      return;
    }
    if (!e.shiftKey) store.setSelection([]);
    store.setEditing(null);
    interaction.current = {
      mode: 'pan',
      startX: e.clientX,
      startY: e.clientY,
      view: store.getState().view,
    };
  };

  const onBackgroundDoubleClick = (e: React.MouseEvent) => {
    if (tool !== 'select') return;
    const target = e.target as HTMLElement;
    if (target.closest('.el')) return;
    const p = pointOf(e.clientX, e.clientY);
    const id = store.createElement({
      type: 'card',
      x: snapToGrid(p.x) - 13,
      y: snapToGrid(p.y) - 2,
      w: 26,
      content: { text: '' },
    });
    if (id) {
      store.setSelection([id]);
      store.setEditing(id);
    }
  };

  const onElementDown = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    // ferramenta de desenho ativa: o arrasto desenha por cima do que estiver embaixo
    if (tool !== 'select') {
      e.preventDefault();
      startDraw(e, tool);
      return;
    }
    const state = store.getState();
    if (state.editing === id) return;

    // sair da edição de outro cartão comita o texto (o ElementView observa editing)
    if (state.editing !== null) store.setEditing(null);

    const selection = e.shiftKey
      ? state.selection.includes(id)
        ? state.selection
        : [...state.selection, id]
      : state.selection.includes(id)
        ? state.selection
        : [id];
    store.setSelection(selection);

    const p = pointOf(e.clientX, e.clientY);
    const origins = new Map<string, { x: number; y: number }>();
    for (const sid of selection) {
      const el = state.elements[sid];
      if (el && el.x != null && el.y != null) origins.set(sid, { x: el.x, y: el.y });
    }
    interaction.current = { mode: 'drag', start: p, primaryId: id, origins };
    dragPosRef.current = {};
    setDragPos({});
  };

  const openMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    // abrir o menu de contexto encerra a edição, comitando o texto pelo ElementView
    if (store.getState().editing !== null) store.setEditing(null);
    const box = hostRef.current?.getBoundingClientRect();
    if (!box) return;
    store.setSelection([id]);
    setMenu({
      id,
      x: Math.min(e.clientX - box.left, Math.max(0, box.width - 200)),
      y: Math.min(e.clientY - box.top, Math.max(0, box.height - 190)),
    });
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
    };
  }, [menu]);

  const saveTitle = () => {
    if (!titleEdit) return;
    store.updateContent(titleEdit.id, { title: titleEdit.value.trim() });
    setTitleEdit(null);
  };

  const duplicate = (el: (typeof s.elements)[string]) => {
    const content =
      el.type === 'draw'
        ? { ...el.content, points: translatePoints(readDrawContent(el.content).points, 2, 2) }
        : { ...el.content };
    store.createElement({
      type: el.type,
      x: (el.x ?? 0) + 2,
      y: (el.y ?? 0) + 2,
      w: el.w ?? 26,
      h: el.h ?? null,
      content,
    });
  };

  const onResizeStart = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    const el = store.getState().elements[id];
    if (!el || el.x == null || el.y == null) return;
    interaction.current = {
      mode: 'resize',
      id,
      originPx: { x: el.x * GU, y: el.y * GU },
    };
    resizeRef.current = { id, w: el.w ?? 26, h: el.h ?? 8 };
  };

  const commitText = (id: string, text: string) => {
    const state = store.getState();
    const el = state.elements[id];
    if (state.editing === id) store.setEditing(null);
    if (el && String(el.content.text ?? '') !== text) store.updateContent(id, { text });
  };

  const navigate = (worldX: number, worldY: number) => {
    const v = store.getState().view;
    if (!canvasSize.w || !canvasSize.h) return;
    store.setView({
      ...v,
      x: worldX * v.zoom - canvasSize.w / 2,
      y: worldY * v.zoom - canvasSize.h / 2,
    });
  };

  const zoomBy = (factor: number) => {
    const host = hostRef.current!;
    const rect = host.getBoundingClientRect();
    const v = store.getState().view;
    const mx = rect.width / 2;
    const my = rect.height / 2;
    const wx = (mx + v.x) / v.zoom;
    const wy = (my + v.y) / v.zoom;
    const zoom = clamp(v.zoom * factor, 0.15, 3);
    store.setView({ x: wx * zoom - mx, y: wy * zoom - my, zoom });
  };

  const fit = () => {
    const host = hostRef.current!;
    const rect = host.getBoundingClientRect();
    const els = Object.values(store.getState().elements).filter((el) => el.x != null && el.y != null);
    if (!els.length) {
      store.setView({ x: 0, y: 0, zoom: 1 });
      return;
    }
    const minX = Math.min(...els.map((e) => e.x!)) * GU;
    const minY = Math.min(...els.map((e) => e.y!)) * GU;
    const maxX = Math.max(...els.map((e) => e.x! + (e.w ?? 26))) * GU;
    const maxY = Math.max(...els.map((e) => e.y! + (e.h ?? 8))) * GU;
    const zoom = clamp(
      Math.min(rect.width / (maxX - minX + 80), rect.height / (maxY - minY + 80)),
      0.15,
      1,
    );
    store.setView({
      x: minX * zoom - (rect.width - (maxX - minX) * zoom) / 2,
      y: minY * zoom - (rect.height - (maxY - minY) * zoom) / 2,
      zoom,
    });
  };

  const elements = useMemo(() => Object.values(s.elements), [s.elements]);
  // desenhos por cima de tudo: dá para anotar sobre imagens
  const ordered = useMemo(
    () => [...elements.filter((el) => el.type !== 'draw'), ...elements.filter((el) => el.type === 'draw')],
    [elements],
  );
  const draftBox = draft ? boundsOfPoints(draft.points) : null;

  return (
    <div className="canvas-wrap">
      <div
        ref={hostRef}
        className={`canvas${tool !== 'select' ? ' is-drawing' : ''}`}
        style={{
          backgroundSize: `${GU * 4 * s.view.zoom}px ${GU * 4 * s.view.zoom}px`,
          backgroundPosition: `${s.view.x}px ${s.view.y}px`,
        }}
        onPointerDown={onBackgroundDown}
        onDoubleClick={onBackgroundDoubleClick}
        onDragOver={(e) => {
          if (e.dataTransfer?.types.includes('Files')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
          }
        }}
        onDrop={(e) => {
          const files = [...(e.dataTransfer?.files ?? [])];
          if (!files.length) return;
          e.preventDefault();
          void importFiles(files, e.clientX, e.clientY);
        }}
      >
      <div
        className="world"
        style={{
          transform: `translate(${-s.view.x}px, ${-s.view.y}px) scale(${s.view.zoom})`,
          transformOrigin: '0 0',
        }}
      >
        {ordered.map((el) =>
          el.type === 'draw' ? (
            <DrawView
              key={el.id}
              el={el}
              pos={dragPos[el.id] ?? { x: el.x ?? 0, y: el.y ?? 0 }}
              size={resizeSize?.id === el.id ? { w: resizeSize.w, h: resizeSize.h } : undefined}
              selected={s.selection.includes(el.id)}
              onPointerDown={(e) => onElementDown(e, el.id)}
              onContextMenu={(e) => openMenu(e, el.id)}
              onResizeStart={(e) => onResizeStart(e, el.id)}
            />
          ) : (
            <ElementView
              key={el.id}
              el={el}
              pos={dragPos[el.id] ?? { x: el.x ?? 0, y: el.y ?? 0 }}
              size={resizeSize?.id === el.id ? { w: resizeSize.w, h: resizeSize.h } : undefined}
              selected={s.selection.includes(el.id)}
              editing={s.editing === el.id}
              onPointerDown={(e) => onElementDown(e, el.id)}
              onContextMenu={(e) => openMenu(e, el.id)}
              mediaBase={s.mediaBase}
              onDoubleClick={() => {
                if (tool !== 'select') return;
                if (el.type === 'link' && backend && el.content.url) {
                  void backend.openExternal(String(el.content.url));
                  return;
                }
                if (el.type === 'image') {
                  store.setSelection([el.id]);
                  setTitleEdit({ id: el.id, value: String(el.content.title ?? '') });
                  return;
                }
                store.setSelection([el.id]);
                store.setEditing(el.id);
              }}
              onResizeStart={(e) => onResizeStart(e, el.id)}
              onCommitText={(text) => commitText(el.id, text)}
            />
          ),
        )}

        {draft && draftBox && (
          <div
            className="draw-draft"
            style={{
              left: draftBox.x * GU,
              top: draftBox.y * GU,
              width: draftBox.w * GU,
              height: draftBox.h * GU,
            }}
          >
            <svg
              width={draftBox.w * GU}
              height={draftBox.h * GU}
              viewBox={`0 0 ${draftBox.w * GU} ${draftBox.h * GU}`}
              style={{ display: 'block', overflow: 'visible', pointerEvents: 'none' }}
              aria-hidden="true"
            >
              <DrawSvg
                shape={draft.shape}
                points={draft.points}
                source={draftBox}
                view={draftBox}
                stroke={draft.stroke}
                strokeWidth={draft.strokeWidth}
                markerId="arrow-draft"
              />
            </svg>
          </div>
        )}
      </div>

      {elements.length === 0 && (
        <div className="empty-hint">
          <strong>Duplo clique</strong> cria um cartão · arraste com o botão esquerdo para mover o quadro ·
          <strong> Ctrl/Cmd + roda</strong> dá zoom
        </div>
      )}
      </div>

      {/* controles ficam FORA do canvas: duplo clique neles não cria cartão */}
      <div className="overlay-side">
        <Minimap elements={elements} view={s.view} canvas={canvasSize} onNavigate={navigate} />
        <div className="zoom-controls">
          <button onClick={() => zoomBy(1.25)} title="aproximar">+</button>
          <button onClick={() => zoomBy(0.8)} title="afastar">−</button>
          <button onClick={fit} title="enquadrar">⤢</button>
        </div>
      </div>

      <DrawToolbar
        tool={tool}
        onTool={onToolChange}
        stroke={stroke}
        onStroke={(color) => {
          setStroke(color);
          writePref(PREF_STROKE, color);
        }}
        width={strokeWidth}
        onWidth={(w) => {
          const next = clampStroke(w);
          setStrokeWidth(next);
          writePref(PREF_WIDTH, String(next));
        }}
      />

      {menu &&
        (() => {
          const el = s.elements[menu.id];
          if (!el) return null;
          const hasTitle = Boolean(el.content.title);
          return (
            <div
              className="ctx-menu"
              style={{ left: menu.x, top: menu.y }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {el.type === 'image' && (
                <button
                  onClick={() => {
                    setTitleEdit({ id: el.id, value: String(el.content.title ?? '') });
                    setMenu(null);
                  }}
                >
                  {hasTitle ? 'Editar título…' : 'Adicionar título…'}
                </button>
              )}
              {el.type === 'image' && hasTitle && (
                <button
                  onClick={() => {
                    store.updateContent(el.id, { title: '' });
                    setMenu(null);
                  }}
                >
                  Remover título
                </button>
              )}
              <button
                onClick={() => {
                  duplicate(el);
                  setMenu(null);
                }}
              >
                Duplicar
              </button>
              <button
                className="danger"
                onClick={() => {
                  store.deleteElements([el.id]);
                  setMenu(null);
                }}
              >
                Remover
              </button>
            </div>
          );
        })()}

      {titleEdit && (
        <div className="dialog-backdrop" onPointerDown={() => setTitleEdit(null)}>
          <div className="dialog" onPointerDown={(e) => e.stopPropagation()}>
            <h2>Título da imagem</h2>
            <input
              autoFocus
              className="dialog-input"
              placeholder="ex.: Referência de capa"
              value={titleEdit.value}
              onChange={(e) => setTitleEdit({ ...titleEdit, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveTitle();
                if (e.key === 'Escape') setTitleEdit(null);
              }}
            />
            <p className="dialog-hint">Aparece na parte de baixo da imagem. Vazio = remove o título.</p>
            <div className="dialog-actions">
              <button className="btn" onClick={() => setTitleEdit(null)}>cancelar</button>
              <button className="btn primary" onClick={saveTitle}>salvar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
