import { useEffect, useRef } from 'react';
import type { MnElement } from './protocol.ts';
import { GU } from './geometry.ts';

const W = 196;
const H = 132;
const PAD = 8;
const MARGIN = 60; // margem em px do mundo ao redor do conteúdo

const FILL: Record<string, string> = {
  card: '#ffffff',
  board: '#fdece4',
  image: '#1f2430',
  link: '#f4511c',
  draw: '#1f2430',
};

type Props = {
  elements: MnElement[];
  view: { x: number; y: number; zoom: number };
  canvas: { w: number; h: number };
  onNavigate: (worldX: number, worldY: number) => void;
};

/**
 * Mapa do quadro: desenha o conteúdo e o retângulo da viewport.
 * Clicar ou arrastar move a câmera — como no mapa do Maestri.
 */
export function Minimap({ elements, view, canvas, onNavigate }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const map = useRef({ minX: 0, minY: 0, scale: 1, ox: PAD, oy: PAD });

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const ctx = node.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    if (node.width !== W * dpr) {
      node.width = W * dpr;
      node.height = H * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const rects = elements.map((el) => ({
      x: (el.x ?? 0) * GU,
      y: (el.y ?? 0) * GU,
      w: (el.w ?? 26) * GU,
      h: (el.h ?? 10) * GU,
      type: el.type,
    }));

    const vp = {
      x: view.x / view.zoom,
      y: view.y / view.zoom,
      w: (canvas.w || 900) / view.zoom,
      h: (canvas.h || 600) / view.zoom,
    };

    const minX = Math.min(vp.x, ...rects.map((r) => r.x)) - MARGIN;
    const minY = Math.min(vp.y, ...rects.map((r) => r.y)) - MARGIN;
    const maxX = Math.max(vp.x + vp.w, ...rects.map((r) => r.x + r.w)) + MARGIN;
    const maxY = Math.max(vp.y + vp.h, ...rects.map((r) => r.y + r.h)) + MARGIN;

    const scale = Math.min(
      (W - PAD * 2) / Math.max(1, maxX - minX),
      (H - PAD * 2) / Math.max(1, maxY - minY),
    );
    const ox = PAD + ((W - PAD * 2) - (maxX - minX) * scale) / 2;
    const oy = PAD + ((H - PAD * 2) - (maxY - minY) * scale) / 2;
    map.current = { minX, minY, scale, ox, oy };

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#f7f4ef';
    ctx.fillRect(0, 0, W, H);

    // grade de pontos
    ctx.fillStyle = 'rgba(31,36,48,0.12)';
    for (let x = PAD; x < W - PAD; x += 12) {
      for (let y = PAD; y < H - PAD; y += 12) ctx.fillRect(x, y, 1, 1);
    }

    for (const r of rects) {
      const x = ox + (r.x - minX) * scale;
      const y = oy + (r.y - minY) * scale;
      const w = Math.max(2, r.w * scale);
      const h = Math.max(2, r.h * scale);
      ctx.fillStyle = FILL[r.type] ?? '#ffffff';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = 'rgba(31,36,48,0.38)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
    }

    // viewport atual
    ctx.strokeStyle = '#f4511c';
    ctx.lineWidth = 2;
    ctx.strokeRect(
      ox + (vp.x - minX) * scale,
      oy + (vp.y - minY) * scale,
      Math.max(4, vp.w * scale),
      Math.max(4, vp.h * scale),
    );
  }, [elements, view, canvas]);

  const toWorld = (clientX: number, clientY: number) => {
    const node = ref.current;
    if (!node) return { x: 0, y: 0 };
    const box = node.getBoundingClientRect();
    const m = map.current;
    return {
      x: (clientX - box.left - m.ox) / m.scale + m.minX,
      y: (clientY - box.top - m.oy) / m.scale + m.minY,
    };
  };

  const navigate = (clientX: number, clientY: number) => {
    const p = toWorld(clientX, clientY);
    onNavigate(p.x, p.y);
  };

  return (
    <div className="minimap" title="Mapa do quadro — clique ou arraste para navegar">
      <canvas
        ref={ref}
        style={{ width: W, height: H }}
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          navigate(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (!(e.buttons & 1)) return;
          navigate(e.clientX, e.clientY);
        }}
        onDoubleClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}
