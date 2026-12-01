import { STROKE_PRESETS, WIDTH_PRESETS, type Tool } from './draw.ts';

type Props = {
  tool: Tool;
  onTool: (tool: Tool) => void;
  stroke: string;
  onStroke: (stroke: string) => void;
  width: number;
  onWidth: (width: number) => void;
};

const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: 'select', label: 'Selecionar', key: 'V' },
  { id: 'rect', label: 'Retângulo', key: 'R' },
  { id: 'ellipse', label: 'Elipse', key: 'O' },
  { id: 'arrow', label: 'Seta', key: 'A' },
  { id: 'free', label: 'Desenho livre', key: 'P' },
];

const STROKE_NAMES: Record<string, string> = {
  '#f4511c': 'laranja',
  '#1f2430': 'tinta',
  '#e8b21a': 'amarelo',
};

function ToolIcon({ id }: { id: Tool }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  switch (id) {
    case 'select':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 2l9 6.5-3.8.6 2 4.2-1.7.8-2-4.3L3 13z" {...common} fill="currentColor" strokeWidth={0.8} />
        </svg>
      );
    case 'rect':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <rect x="2.5" y="3.5" width="11" height="9" rx="1" {...common} />
        </svg>
      );
    case 'ellipse':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <ellipse cx="8" cy="8" rx="5.5" ry="4.5" {...common} />
        </svg>
      );
    case 'arrow':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 13L13 3M13 3H8.2M13 3v4.8" {...common} />
        </svg>
      );
    case 'free':
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M2.5 12c1.8-5.6 3.7-7.7 5.2-4.9 1.4 2.7 2.4 5.9 5.8.9" {...common} />
        </svg>
      );
  }
}

/** Barra flutuante de ferramentas, cor e espessura (canto inferior esquerdo). */
export function DrawToolbar({ tool, onTool, stroke, onStroke, width, onWidth }: Props) {
  return (
    <div className="draw-bar" role="toolbar" aria-label="Ferramentas de desenho">
      <div className="draw-group">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={tool === t.id ? 'active' : ''}
            onClick={() => onTool(t.id)}
            title={`${t.label} (${t.key})`}
            aria-label={`${t.label} (${t.key})`}
            aria-pressed={tool === t.id}
          >
            <ToolIcon id={t.id} />
          </button>
        ))}
      </div>

      <span className="draw-divider" />

      <div className="draw-group">
        {STROKE_PRESETS.map((color) => (
          <button
            key={color}
            type="button"
            className={`swatch${stroke === color ? ' active' : ''}`}
            style={{ background: color }}
            onClick={() => onStroke(color)}
            title={`Cor ${STROKE_NAMES[color] ?? color}`}
            aria-label={`Cor ${STROKE_NAMES[color] ?? color}`}
          />
        ))}
      </div>

      <span className="draw-divider" />

      <div className="draw-group">
        {WIDTH_PRESETS.map((w) => (
          <button
            key={w}
            type="button"
            className={`width-btn${width === w ? ' active' : ''}`}
            onClick={() => onWidth(w)}
            title={`Espessura ${w}px`}
            aria-label={`Espessura ${w}px`}
            aria-pressed={width === w}
          >
            <span style={{ height: w }} />
          </button>
        ))}
      </div>
    </div>
  );
}
