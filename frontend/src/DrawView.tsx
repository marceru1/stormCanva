import type { PointerEvent as ReactPointerEvent } from 'react';
import type { MnElement } from './protocol.ts';
import { GU } from './geometry.ts';
import {
  boundsOfPoints,
  localPoints,
  readDrawContent,
  type DrawBox,
  type DrawShape,
} from './draw.ts';

type DrawSvgProps = {
  shape: DrawShape;
  points: number[];
  /** caixa usada para converter os pontos absolutos em locais */
  source: DrawBox;
  /** caixa renderizada (difere da fonte durante o resize) */
  view: DrawBox;
  stroke: string;
  fill?: string;
  strokeWidth: number;
  markerId: string;
  /** só o desenho real recebe ponteiro; o rascunho é decorativo */
  interactive?: boolean;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Corpo SVG compartilhado entre o elemento salvo e o rascunho do arrasto.
 * Fica dentro de um <svg>; o chamador posiciona o wrapper.
 */
export function DrawSvg({
  shape,
  points,
  source,
  view,
  stroke,
  fill = 'none',
  strokeWidth,
  markerId,
  interactive = false,
}: DrawSvgProps) {
  if (points.length < 4) return null;

  // pontos absolutos → locais (px) → escala do preview de resize
  const sx = source.w > 0 ? view.w / source.w : 1;
  const sy = source.h > 0 ? view.h / source.h : 1;
  const local = localPoints(points, source);
  const scaled: number[] = [];
  for (let i = 0; i + 1 < local.length; i += 2) {
    scaled.push(round2(local[i] * sx), round2(local[i + 1] * sy));
  }

  const W = view.w * GU;
  const H = view.h * GU;
  const poly = scaled.join(' ');
  const x1 = scaled[0];
  const y1 = scaled[1];
  const x2 = scaled[scaled.length - 2];
  const y2 = scaled[scaled.length - 1];

  // traço invisível e mais grosso: facilita acertar a forma sem bloquear o fundo.
  // non-scaling-stroke mantém a área de acerto constante em qualquer zoom.
  const hit = {
    fill: 'none',
    stroke: 'transparent',
    strokeWidth: Math.max(12, strokeWidth * 3),
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    vectorEffect: 'non-scaling-stroke' as const,
    style: { pointerEvents: (interactive ? 'stroke' : 'none') as 'stroke' | 'none' },
  };

  const visible = {
    fill: shape === 'free' || shape === 'arrow' ? 'none' : fill,
    stroke,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };

  return (
    <>
      {shape === 'arrow' && (
        <defs>
          <marker
            id={markerId}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="10"
            markerHeight="10"
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path d="M0 0 L10 5 L0 10 Z" fill={stroke} />
          </marker>
        </defs>
      )}

      {shape === 'free' && (
        <>
          <polyline points={poly} {...hit} />
          <polyline points={poly} {...visible} />
        </>
      )}

      {shape === 'arrow' && (
        <>
          <line x1={x1} y1={y1} x2={x2} y2={y2} {...hit} />
          <line x1={x1} y1={y1} x2={x2} y2={y2} {...visible} markerEnd={`url(#${markerId})`} />
        </>
      )}

      {shape === 'ellipse' && (
        <>
          <ellipse cx={W / 2} cy={H / 2} rx={W / 2} ry={H / 2} {...hit} />
          <ellipse cx={W / 2} cy={H / 2} rx={W / 2} ry={H / 2} {...visible} />
        </>
      )}

      {shape === 'rect' && (
        <>
          <rect x={0} y={0} width={W} height={H} {...hit} />
          <rect x={0} y={0} width={W} height={H} {...visible} />
        </>
      )}
    </>
  );
}

type Props = {
  el: MnElement;
  pos: { x: number; y: number };
  size?: { w: number; h: number };
  selected: boolean;
  onPointerDown: (e: ReactPointerEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onResizeStart: (e: ReactPointerEvent) => void;
};

/**
 * Elemento `draw` no mundo: um <svg> absoluto com overflow visível.
 * O wrapper não captura ponteiro no vazio (pointer-events: none); só o traço
 * desenhado (hit path com stroke transparente) responde. Assim as formas não
 * bloqueiam o fundo nem o pan.
 */
export function DrawView({ el, pos, size, selected, onPointerDown, onContextMenu, onResizeStart }: Props) {
  const content = readDrawContent(el.content);
  const fallback = boundsOfPoints(content.points);

  const source: DrawBox = {
    x: el.x ?? fallback.x,
    y: el.y ?? fallback.y,
    w: Math.max(1, el.w ?? fallback.w),
    h: Math.max(1, el.h ?? fallback.h),
  };
  const view: DrawBox = {
    x: pos.x,
    y: pos.y,
    w: Math.max(1, size?.w ?? source.w),
    h: Math.max(1, size?.h ?? source.h),
  };

  const W = view.w * GU;
  const H = view.h * GU;

  return (
    <div
      className={`el el-draw${selected ? ' is-selected' : ''}`}
      data-id={el.id}
      style={{ left: view.x * GU, top: view.y * GU, width: W, height: H }}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
    >
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        style={{ display: 'block', overflow: 'visible', pointerEvents: 'none' }}
        aria-hidden="true"
      >
        <DrawSvg
          shape={content.shape}
          points={content.points}
          source={source}
          view={view}
          stroke={content.stroke}
          fill={content.fill}
          strokeWidth={content.strokeWidth}
          markerId={`arrow-${el.id}`}
          interactive
        />
      </svg>
      {selected && <div className="resize-handle" onPointerDown={onResizeStart} />}
    </div>
  );
}
