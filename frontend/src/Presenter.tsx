import { useCallback, useEffect, useRef, useState } from 'react';
import { PRESENT_PADDING, ZOOM_LIMIT, fitView, type Frame } from './present.ts';
import * as store from './store.ts';

type Props = {
  /** Frames congelados no momento em que a apresentação começou. */
  frames: Frame[];
  onClose: () => void;
};

const DURATION = 320; // ms
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

const viewportOf = () => ({ w: window.innerWidth, h: window.innerHeight });
const fitOf = (frame: Frame) => fitView(frame.rect, viewportOf(), PRESENT_PADDING, ZOOM_LIMIT);

/**
 * Apresentação em tela cheia: anima a câmera de um frame para o outro e volta
 * à view anterior ao sair. Não toca no DOM do canvas — só chama `store.setView`.
 */
export function Presenter({ frames, onClose }: Props) {
  const [index, setIndex] = useState(0);
  const indexRef = useRef(0);
  const framesRef = useRef(frames);
  framesRef.current = frames;

  const animRef = useRef(0);
  const initialView = useRef(store.getState().view);
  const initialSelection = useRef(store.getState().selection);

  // onClose muda de identidade a cada render do App (que re-renderiza a cada
  // quadro da animação); guardar em ref evita reassinar os listeners.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const cancelAnim = useCallback(() => {
    if (animRef.current) {
      cancelAnimationFrame(animRef.current);
      animRef.current = 0;
    }
  }, []);

  const animateTo = useCallback(
    (target: store.View) => {
      cancelAnim();
      const from = store.getState().view;
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / DURATION);
        const k = easeOutCubic(t);
        store.setView({
          x: from.x + (target.x - from.x) * k,
          y: from.y + (target.y - from.y) * k,
          zoom: from.zoom + (target.zoom - from.zoom) * k,
        });
        animRef.current = t < 1 ? requestAnimationFrame(tick) : 0;
      };
      animRef.current = requestAnimationFrame(tick);
    },
    [cancelAnim],
  );

  const go = useCallback((next: number) => {
    const total = framesRef.current.length;
    if (!total) return;
    const clamped = Math.max(0, Math.min(total - 1, next));
    if (clamped === indexRef.current) return;
    indexRef.current = clamped;
    setIndex(clamped);
  }, []);

  // câmera: anima para o frame atual (na montagem também, saindo da view atual)
  useEffect(() => {
    const frame = framesRef.current[index];
    if (!frame) return;
    animateTo(fitOf(frame));
  }, [index, animateTo]);

  // entrada/saída: limpa edição/seleção e devolve tudo ao sair
  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    store.setEditing(null);
    store.setSelection([]);
    return () => {
      cancelAnim();
      store.setView(initialView.current);
      store.setSelection(initialSelection.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // janela redimensionada: reposiciona o frame atual sem animar
  useEffect(() => {
    const onResize = () => {
      const frame = framesRef.current[indexRef.current];
      if (!frame) return;
      cancelAnim();
      store.setView(fitOf(frame));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [cancelAnim]);

  // teclado: captura na fase de captura para o canvas não reagir (undo/delete)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      let handled = true;
      switch (e.key) {
        case 'ArrowRight':
        case ' ':
        case 'Spacebar':
        case 'PageDown':
          go(indexRef.current + 1);
          break;
        case 'ArrowLeft':
        case 'PageUp':
          go(indexRef.current - 1);
          break;
        case 'Home':
          go(0);
          break;
        case 'End':
          go(framesRef.current.length - 1);
          break;
        case 'Escape':
          closeRef.current();
          break;
        default:
          handled = false;
      }
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go]);

  return (
    <div
      className="presenter"
      tabIndex={-1}
      onClick={() => go(indexRef.current + 1)}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <button
        className="presenter-close"
        title="Sair da apresentação (Esc)"
        onClick={(e) => {
          e.stopPropagation();
          closeRef.current();
        }}
      >
        ×
      </button>

      <div className="presenter-hud">
        <span className="presenter-count">
          {index + 1} / {frames.length}
        </span>
        <span className="presenter-hint">← → navegam · Esc sai</span>
      </div>
    </div>
  );
}
