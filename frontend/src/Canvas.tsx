import { useEffect, useMemo, useRef, useState } from 'react';
import { GU, clamp, imageBox, marqueeHits, pushOut, screenToWorld, snapRects, snapToGrid, type Guide } from './geometry.ts';
import { measureImage } from './image.ts';
import { resolveMediaUrl } from './preview.ts';
import * as store from './store.ts';
import { expandSelection, groupIdOf, isLocked } from './selection.ts';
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
import { linkPreviewOf } from './preview.ts';

type Interaction =
  | { mode: 'pan'; startX: number; startY: number; view: store.View }
  | { mode: 'drag'; start: { x: number; y: number }; primaryId: string; origins: Map<string, { x: number; y: number }> }
  | { mode: 'resize'; id: string; originPx: { x: number; y: number } }
  | { mode: 'draw'; shape: DrawShape; points: number[]; stroke: string; strokeWidth: number }
  | { mode: 'marquee'; startClient: { x: number; y: number }; additive: boolean };

type Draft = { shape: DrawShape; points: number[]; stroke: string; strokeWidth: number };

/** o que o menu de botão direito (no fundo) pode criar */
export type NewKind = 'card' | 'todo' | 'code' | 'link' | 'image' | 'board' | 'folder';

export const NEW_ITEMS: { kind: NewKind; label: string; hint: string }[] = [
  { kind: 'card', label: 'Cartão', hint: 'nota de texto' },
  { kind: 'todo', label: 'Lista de tarefas', hint: 'checklist com progresso' },
  { kind: 'code', label: 'Cartão de código', hint: 'com syntax highlight' },
  { kind: 'link', label: 'Link', hint: 'com preview' },
  { kind: 'image', label: 'Imagem', hint: 'do arquivo ou de uma URL' },
  { kind: 'board', label: 'Quadro (moldura)', hint: 'frame para o modo apresentação' },
  { kind: 'folder', label: 'Novo quadro', hint: 'cria outro quadro do app' },
];

type Props = {
  tool: Tool;
  onToolChange: (tool: Tool) => void;
  presenting?: boolean;
  onCreate?: (kind: NewKind, at?: { x: number; y: number }) => void;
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

export function Canvas({ tool, onToolChange, presenting = false, onCreate }: Props) {
  const s = store.useStore();
  const hostRef = useRef<HTMLDivElement>(null);
  const interaction = useRef<Interaction | null>(null);
  const dragPosRef = useRef<Record<string, { x: number; y: number }>>({});
  const resizeRef = useRef<{ id: string; w: number; h: number } | null>(null);

  // durante a apresentação o overlay captura os eventos; o ref é o cinto de
  // segurança para os listeners de window (teclado, colar, roda)
  const presentingRef = useRef(presenting);
  presentingRef.current = presenting;

  const [dragPos, setDragPos] = useState<Record<string, { x: number; y: number }>>({});
  const [guides, setGuides] = useState<Guide[]>([]);
  const [resizeSize, setResizeSize] = useState<{ id: string; w: number; h: number } | null>(null);
  const [canvasSize, setCanvasSize] = useState({ w: 0, h: 0 });
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // botão direito no fundo: criar algo exatamente no ponto do clique
  const [addMenu, setAddMenu] = useState<{ x: number; y: number; at: { x: number; y: number } } | null>(null);
  // retângulo elástico de seleção (arrasto no fundo com a ferramenta de seleção)
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const marqueePx = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  // espaço segurado = arrastar move a tela (o arrasto normal virou seleção)
  const spaceRef = useRef(false);
  const [titleEdit, setTitleEdit] = useState<{ id: string; value: string } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [stroke, setStroke] = useState<string>(() => readPref(PREF_STROKE) || STROKE_PRESETS[0]);
  const [strokeWidth, setStrokeWidth] = useState<number>(() => clampStroke(Number(readPref(PREF_WIDTH)) || 2));
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef(0);

  // aviso curto no rodapé do canvas (falha de preview, busca em andamento…)
  const notify = (text: string) => {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4500);
  };
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  const pointOf = (clientX: number, clientY: number) => {
    const host = hostRef.current!;
    return screenToWorld(clientX, clientY, host.getBoundingClientRect(), store.getState().view);
  };

  // ---- espaço = mover a tela (o arrasto com o botão esquerdo passou a selecionar) ----
  useEffect(() => {
    const isTyping = (t: EventTarget | null) => {
      const el = t instanceof Element ? t : null;
      return Boolean(el?.closest('input, textarea, select, [contenteditable="true"]'));
    };
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isTyping(e.target)) return;
      spaceRef.current = true;
      document.body.classList.add('is-space-pan');
      e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      spaceRef.current = false;
      document.body.classList.remove('is-space-pan');
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      document.body.classList.remove('is-space-pan');
    };
  }, []);

  // ---- zoom / pan pela roda ----
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (presentingRef.current) return;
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

      if (it.mode === 'marquee') {
        const r = host.getBoundingClientRect();
        const x1 = it.startClient.x;
        const y1 = it.startClient.y;
        const x2 = e.clientX;
        const y2 = e.clientY;
        marqueePx.current = { x1, y1, x2, y2 };
        setMarquee({
          x: Math.min(x1, x2) - r.left,
          y: Math.min(y1, y2) - r.top,
          w: Math.abs(x2 - x1),
          h: Math.abs(y2 - y1),
        });
        return;
      }

      if (it.mode === 'drag') {
        const dxGu = (p.x - it.start.x) / GU;
        const dyGu = (p.y - it.start.y) / GU;
        const state = store.getState();

        // caixa que se move: a da seleção inteira, para a guia refletir o conjunto
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (const [id, origin] of it.origins) {
          const el = state.elements[id];
          const w = el?.w ?? 26;
          const h = el?.h ?? 8;
          minX = Math.min(minX, origin.x + dxGu);
          minY = Math.min(minY, origin.y + dyGu);
          maxX = Math.max(maxX, origin.x + dxGu + w);
          maxY = Math.max(maxY, origin.y + dyGu + h);
        }

        let snapDx = 0;
        let snapDy = 0;
        let nextGuides: Guide[] = [];
        if (Number.isFinite(minX)) {
          const others = Object.values(state.elements).filter(
            (el) => el.section === 'canvas' && el.x != null && el.y != null && !it.origins.has(el.id),
          );
          const snap = snapRects(
            { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
            others.map((el) => ({
              id: el.id,
              rect: { x: el.x!, y: el.y!, w: el.w ?? 26, h: el.h ?? 8 },
            })),
            6 / state.view.zoom / GU, // 6 px de tela, em unidades de grade
          );
          snapDx = snap.dx;
          snapDy = snap.dy;
          nextGuides = snap.guides;
        }

        // arredonda o delta (não cada posição) para preservar os offsets do grupo
        const ndx = Math.round(dxGu + snapDx);
        const ndy = Math.round(dyGu + snapDy);
        const next: Record<string, { x: number; y: number }> = {};
        for (const [id, origin] of it.origins) {
          next[id] = { x: origin.x + ndx, y: origin.y + ndy };
        }
        dragPosRef.current = next;
        setDragPos(next);
        setGuides(nextGuides);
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
        const nx = roundHalf(p.x / GU);
        const ny = roundHalf(p.y / GU);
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

      if (it.mode === 'marquee') {
        const box = marqueePx.current;
        marqueePx.current = null;
        setMarquee(null);
        const host = hostRef.current;
        if (!box || !host) return;
        const area = {
          x: Math.min(box.x1, box.x2),
          y: Math.min(box.y1, box.y2),
          w: Math.abs(box.x2 - box.x1),
          h: Math.abs(box.y2 - box.y1),
        };
        // mede os elementos na tela: cobre altura automática, zoom e desenhos
        const rects = [...host.querySelectorAll<HTMLElement>('.el[data-id]')].map((node) => {
          const b = node.getBoundingClientRect();
          return { id: node.dataset.id ?? '', rect: { x: b.left, y: b.top, w: b.width, h: b.height } };
        });
        const hits = marqueeHits(rects, area);
        const state = store.getState();
        const ids = hits.length ? expandSelection(state.elements, hits) : [];
        const next = it.additive ? [...new Set([...state.selection, ...ids])] : ids;
        store.setSelection(next);
        return;
      }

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
          // travado não é empurrado: a trava vale também para a colisão
          const others = Object.values(state.elements).filter(
            (el) =>
              el.section === 'canvas' && el.x != null && el.id !== it.primaryId && !dragged[el.id] && !isLocked(el),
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
        setGuides([]);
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
        // imagem nasce no tamanho natural (só encolhe se não couber na tela)
        const box = isImage
          ? imageBox(
              await measureImage(resolveMediaUrl(url, store.getState().mediaBase)),
              { w: window.innerWidth * 0.88, h: window.innerHeight * 0.8 },
            )
          : { w: 26, h: null };
        // imagem entra no tamanho natural e nunca nasce fora da área visível
        const v = store.getState().view;
        const leftW = v.x / v.zoom / GU;
        const topW = v.y / v.zoom / GU;
        const visW = (canvasSize.w || window.innerWidth) / v.zoom / GU;
        const visH = (canvasSize.h || window.innerHeight - 56) / v.zoom / GU;
        const ih = box.h ?? 20;
        const ix = isImage
          ? Math.round(clamp(snapToGrid(p.x) - box.w / 2, leftW + 1, Math.max(leftW + 1, leftW + visW - box.w - 1)))
          : x;
        const iy = isImage
          ? Math.round(clamp(snapToGrid(p.y) - 2, topW + 1, Math.max(topW + 1, topW + visH - ih - 1)))
          : y;
        const id = store.createElement({
          type: isImage ? 'image' : 'link',
          x: ix,
          y: iy,
          w: box.w,
          h: box.h,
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
      if (presentingRef.current) return;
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
      if (presentingRef.current) return;
      const state = store.getState();
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      // checkbox/radio/botão não são "digitação": neles o Ctrl+Z deve desfazer o
      // quadro (é o que faz o undo do último toggle de tarefa funcionar).
      const isTextField =
        tag === 'INPUT' &&
        !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'range', 'color'].includes(
          (target as HTMLInputElement).type,
        );
      const typing =
        state.editing !== null ||
        isTextField ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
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
    // `pointOf` devolve px de mundo, mas o desenho inteiro (pontos, envelope
    // x/y/w/h e o DrawView, que multiplica por GU) trabalha em unidades de
    // grade. Sem dividir por GU o traço cai a 10× da distância e sai da tela.
    const p = pointOf(e.clientX, e.clientY);
    const x = roundHalf(p.x / GU);
    const y = roundHalf(p.y / GU);
    // par duplicado no início: o preview já tem 4 números e o clique puro não cria nada
    const points = [x, y, x, y];
    interaction.current = { mode: 'draw', shape, points, stroke, strokeWidth };
    setDraft({ shape, points, stroke, strokeWidth });
    store.setSelection([]);
    store.setEditing(null);
  };

  /** botão direito no fundo: menu para criar algo no ponto do clique */
  const openAddMenu = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.closest('.el')) return; // o menu do elemento cuida desse caso
    if (presentingRef.current) return;
    e.preventDefault();
    const box = hostRef.current?.getBoundingClientRect();
    if (!box) return;
    const p = pointOf(e.clientX, e.clientY);
    setMenu(null);
    store.setEditing(null);
    setAddMenu({
      x: Math.max(0, Math.min(e.clientX - box.left, box.width - 200)),
      y: Math.max(0, Math.min(e.clientY - box.top, box.height - 330)),
      // px de mundo → unidades de grade (mesma unidade do envelope)
      at: { x: p.x / GU, y: p.y / GU },
    });
  };

  // fecha o menu de adicionar em qualquer clique, tecla ou gesto fora dele
  useEffect(() => {
    if (!addMenu) return;
    const close = () => setAddMenu(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', close);
    window.addEventListener('wheel', close, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', close);
      window.removeEventListener('wheel', close);
    };
  }, [addMenu]);

  const onBackgroundDown = (e: React.PointerEvent) => {
    if (presentingRef.current) return;
    if (e.button !== 0 && e.button !== 1) return; // direito: só abre o menu de adicionar
    const target = e.target as HTMLElement;
    if (target.closest('.el')) return;
    const wantsPan = e.button === 1 || spaceRef.current;
    if (!wantsPan && tool !== 'select') {
      e.preventDefault();
      startDraw(e, tool);
      return;
    }
    store.setEditing(null);
    if (!wantsPan && !e.shiftKey && !e.ctrlKey && !e.metaKey) store.setSelection([]);

    if (wantsPan) {
      interaction.current = {
        mode: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        view: store.getState().view,
      };
      return;
    }

    // arrasto no fundo com a ferramenta de seleção = retângulo elástico
    e.preventDefault();
    marqueePx.current = { x1: e.clientX, y1: e.clientY, x2: e.clientX, y2: e.clientY };
    setMarquee({ x: 0, y: 0, w: 0, h: 0 });
    interaction.current = {
      mode: 'marquee',
      startClient: { x: e.clientX, y: e.clientY },
      additive: e.shiftKey || e.ctrlKey || e.metaKey,
    };
  };

  const onBackgroundDoubleClick = (e: React.MouseEvent) => {
    if (tool !== 'select') return;
    if (presentingRef.current) return;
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
    if (presentingRef.current) return;
    if (e.button !== 0) return;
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

    // Ctrl/Cmd+clique alterna o elemento (e o grupo dele) na seleção;
    // Shift+clique soma; clique puro seleciona só ele
    const toggling = e.ctrlKey || e.metaKey;
    let removed = false;

    if (toggling) {
      const group = expandSelection(state.elements, [id]);
      const allIn = group.every((gid) => state.selection.includes(gid));
      if (allIn) {
        store.setSelection(state.selection.filter((sid) => !group.includes(sid)));
        removed = true;
      } else {
        store.setSelection([...new Set([...state.selection, ...group])]);
      }
    } else {
      const base = e.shiftKey
        ? state.selection.includes(id)
          ? state.selection
          : [...state.selection, id]
        : state.selection.includes(id)
          ? state.selection
          : [id];
      store.setSelection(expandSelection(state.elements, base));
    }

    // desmarcar não inicia arrasto
    if (removed) return;

    const selection = store.getState().selection;
    const p = pointOf(e.clientX, e.clientY);
    // travado fica de fora do arrasto; a seleção mista move só o que está solto
    const origins = new Map<string, { x: number; y: number }>();
    for (const sid of selection) {
      const el = state.elements[sid];
      if (el && !isLocked(el) && el.x != null && el.y != null) origins.set(sid, { x: el.x, y: el.y });
    }
    // tudo travado: o drag nem começa
    if (!origins.size) return;

    // se o ponteiro caiu num travado, ancora o arrasto no primeiro solto
    const primaryId = origins.has(id) ? id : [...origins.keys()][0];
    interaction.current = { mode: 'drag', start: p, primaryId, origins };
    dragPosRef.current = {};
    setDragPos({});
    setGuides([]);
  };

  const openMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault();
    e.stopPropagation();
    // abrir o menu de contexto encerra a edição, comitando o texto pelo ElementView
    if (store.getState().editing !== null) store.setEditing(null);
    const box = hostRef.current?.getBoundingClientRect();
    if (!box) return;
    // botão direito: preserva a seleção múltipla (permite alinhar/distribuir o
    // grupo pelo menu) e expande para o grupo inteiro quando o item pertence a um
    const current = store.getState().selection;
    const selection = expandSelection(store.getState().elements, current.includes(id) ? current : [id]);
    store.setSelection(selection);
    const menuHeight = selection.length >= 2 ? 430 : 300;
    setMenu({
      id,
      x: Math.min(e.clientX - box.left, Math.max(0, box.width - 220)),
      y: Math.min(e.clientY - box.top, Math.max(0, box.height - menuHeight)),
    });
  };

  // Busca só quando o usuário pede. O resultado entra em content.preview com um
  // único element.update (um passo de undo); o Go guarda JSON + mídia em disco.
  const fetchPreview = async (id: string) => {
    const el = store.getState().elements[id];
    if (!el || !backend) return;
    const url = String(el.content.url ?? '');
    if (!url) {
      notify('este cartão não tem link para buscar');
      return;
    }
    notify('buscando preview…');
    try {
      const preview = await backend.fetchLinkPreview(url);
      store.updateContent(id, { preview });
      notify('preview atualizado');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : typeof err === 'string' ? err : 'falha de rede';
      console.error('[mesa] falha ao buscar preview', err);
      notify(`não consegui buscar o preview: ${message}`);
    }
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
    // a cópia nasce solta: herdar o groupId a colocaria no grupo sem querer
    // (para desenhos, os pontos absolutos também andam junto com x/y)
    const content: Record<string, unknown> =
      el.type === 'draw'
        ? { ...el.content, points: translatePoints(readDrawContent(el.content).points, 2, 2) }
        : { ...el.content };
    delete content.groupId;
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
    if (!el || isLocked(el) || el.x == null || el.y == null) return;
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

  const commitCode = (id: string, code: string) => {
    const state = store.getState();
    const el = state.elements[id];
    if (state.editing === id) store.setEditing(null);
    if (el && String(el.content.code ?? '') !== code) store.updateContent(id, { code });
  };

  const commitLanguage = (id: string, language: string) => {
    const el = store.getState().elements[id];
    if (el && String(el.content.language ?? '') !== language) store.updateContent(id, { language });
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

  // grupos com pelo menos um membro selecionado: todos os membros ganham o contorno
  const activeGroups = useMemo(() => {
    const groups = new Set<string>();
    for (const id of s.selection) {
      const el = s.elements[id];
      const g = el ? groupIdOf(el) : null;
      if (g) groups.add(g);
    }
    return groups;
  }, [s.selection, s.elements]);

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
        onContextMenu={openAddMenu}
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
              inGroup={activeGroups.has(groupIdOf(el) ?? '')}
              onPointerDown={(e) => onElementDown(e, el.id)}
              onContextMenu={(e) => openMenu(e, el.id)}
              mediaBase={s.mediaBase}
              onDoubleClick={() => {
                if (tool !== 'select') return;
                if (el.type === 'link' && backend && el.content.url) {
                  void backend.openExternal(String(el.content.url));
                  return;
                }
                // trava bloqueia edição de texto/legenda (o link acima ainda abre)
                if (isLocked(el)) {
                  store.setSelection(expandSelection(store.getState().elements, [el.id]));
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
              onUpdateContent={(content) => {
                // um flush de desmonte pode chegar depois de troca de quadro/remoção
                if (store.getState().elements[el.id]) store.updateContent(el.id, content);
              }}
              onConsumeEditing={() => {
                if (store.getState().editing !== null) store.setEditing(null);
              }}
              onCommitCode={(code) => commitCode(el.id, code)}
              onCommitLanguage={(language) => commitLanguage(el.id, language)}
              onExitEditing={() => store.setEditing(null)}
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

        {guides.map((g, i) => {
          // a espessura é dividida pelo zoom para a guia ficar com 1 px de tela
          const thickness = 1 / s.view.zoom;
          const style =
            g.axis === 'x'
              ? {
                  left: g.pos * GU - thickness / 2,
                  top: g.from * GU,
                  width: thickness,
                  height: (g.to - g.from) * GU,
                }
              : {
                  left: g.from * GU,
                  top: g.pos * GU - thickness / 2,
                  width: (g.to - g.from) * GU,
                  height: thickness,
                };
          return <div key={`${g.axis}-${i}`} className="guide" style={style} />;
        })}
      </div>

      {/* fora do .world: o retângulo é desenhado em px de tela, sem pan/zoom */}
      {marquee && (
        <div
          className="marquee"
          style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
        />
      )}

      {elements.length === 0 && (
        <div className="empty-hint">
          <strong>Botão direito</strong> no quadro cria qualquer coisa no ponto do clique ·
          <strong> duplo clique</strong> cria um cartão · <strong>arraste</strong> seleciona vários ·
          <strong> espaço + arrastar</strong> move o quadro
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

      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}

      {menu &&
        (() => {
          const el = s.elements[menu.id];
          if (!el) return null;
          const selection = s.selection.length ? s.selection : [el.id];
          const selected = selection
            .map((sid) => s.elements[sid])
            .filter((x): x is (typeof s.elements)[string] => Boolean(x));
          const elLocked = isLocked(el);
          const allLocked = selected.length > 0 && selected.every(isLocked);
          const groupIds = new Set(selected.map(groupIdOf).filter((g): g is string => Boolean(g)));
          const allSameGroup =
            groupIds.size === 1 && selected.every((x) => groupIdOf(x) === [...groupIds][0]);
          const hasTitle = Boolean(el.content.title);
          const preview = el.type === 'link' ? linkPreviewOf(el.content) : null;
          return (
            <div
              className="ctx-menu"
              style={{ left: menu.x, top: menu.y }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {el.type === 'link' && (
                <button
                  onClick={() => {
                    void fetchPreview(el.id);
                    setMenu(null);
                  }}
                >
                  Buscar preview
                </button>
              )}
              {el.type === 'link' && preview && (
                <button
                  onClick={() => {
                    store.updateContent(el.id, { preview: null });
                    setMenu(null);
                  }}
                >
                  Remover preview
                </button>
              )}
              {el.type === 'image' && !elLocked && (
                <button
                  onClick={() => {
                    setTitleEdit({ id: el.id, value: String(el.content.title ?? '') });
                    setMenu(null);
                  }}
                >
                  {hasTitle ? 'Editar título…' : 'Adicionar título…'}
                </button>
              )}
              {el.type === 'image' && hasTitle && !elLocked && (
                <button
                  onClick={() => {
                    store.updateContent(el.id, { title: '' });
                    setMenu(null);
                  }}
                >
                  Remover título
                </button>
              )}
              {s.selection.length >= 2 && (
                <>
                  <div className="ctx-sep" />
                  <span className="ctx-label">alinhar</span>
                  <div className="ctx-grid">
                    <button
                      title="alinhar à esquerda"
                      onClick={() => {
                        store.alignSelection('left');
                        setMenu(null);
                      }}
                    >
                      esquerda
                    </button>
                    <button
                      title="centralizar na horizontal"
                      onClick={() => {
                        store.alignSelection('centerX');
                        setMenu(null);
                      }}
                    >
                      centro (H)
                    </button>
                    <button
                      title="alinhar à direita"
                      onClick={() => {
                        store.alignSelection('right');
                        setMenu(null);
                      }}
                    >
                      direita
                    </button>
                    <button
                      title="alinhar ao topo"
                      onClick={() => {
                        store.alignSelection('top');
                        setMenu(null);
                      }}
                    >
                      topo
                    </button>
                    <button
                      title="centralizar na vertical"
                      onClick={() => {
                        store.alignSelection('centerY');
                        setMenu(null);
                      }}
                    >
                      centro (V)
                    </button>
                    <button
                      title="alinhar à base"
                      onClick={() => {
                        store.alignSelection('bottom');
                        setMenu(null);
                      }}
                    >
                      base
                    </button>
                  </div>
                  <div className="ctx-sep" />
                  <span className="ctx-label">distribuir</span>
                  <div className="ctx-grid">
                    <button
                      title="distribuir com vãos iguais na horizontal"
                      disabled={s.selection.length < 3}
                      onClick={() => {
                        store.distributeSelection('x');
                        setMenu(null);
                      }}
                    >
                      horizontal
                    </button>
                    <button
                      title="distribuir com vãos iguais na vertical"
                      disabled={s.selection.length < 3}
                      onClick={() => {
                        store.distributeSelection('y');
                        setMenu(null);
                      }}
                    >
                      vertical
                    </button>
                  </div>
                </>
              )}

              <button
                onClick={() => {
                  duplicate(el);
                  setMenu(null);
                }}
              >
                Duplicar
              </button>
              {selection.length >= 2 && !allSameGroup && (
                <button
                  onClick={() => {
                    store.groupSelection(selection);
                    setMenu(null);
                  }}
                >
                  Agrupar
                </button>
              )}
              {groupIds.size > 0 && (
                <button
                  onClick={() => {
                    store.ungroupSelection(selection);
                    setMenu(null);
                  }}
                >
                  Desagrupar
                </button>
              )}
              <button
                onClick={() => {
                  store.toggleLock(selection);
                  setMenu(null);
                }}
              >
                {allLocked ? 'Destravar' : 'Travar'}
              </button>
              <button
                className="danger"
                disabled={allLocked}
                title={allLocked ? 'Elementos travados não podem ser removidos' : undefined}
                onClick={() => {
                  store.deleteElements(selection);
                  setMenu(null);
                }}
              >
                {selection.length > 1 ? `Remover ${selection.length}` : 'Remover'}
              </button>
            </div>
          );
        })()}

      {addMenu && onCreate && (
        <div
          className="ctx-menu add-menu"
          style={{ left: addMenu.x, top: addMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span className="ctx-label">adicionar aqui</span>
          {NEW_ITEMS.filter((i) => i.kind !== 'folder').map((item) => (
            <button
              key={item.kind}
              title={item.hint}
              onClick={() => {
                onCreate(item.kind, addMenu.at);
                setAddMenu(null);
              }}
            >
              {item.label}
            </button>
          ))}
          <div className="ctx-sep" />
          {NEW_ITEMS.filter((i) => i.kind === 'folder').map((item) => (
            <button
              key={item.kind}
              title={item.hint}
              onClick={() => {
                onCreate(item.kind, addMenu.at);
                setAddMenu(null);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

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
