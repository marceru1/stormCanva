// Menu "exportar" da topbar. Outras exportações (PNG/PDF) entram como itens
// deste mesmo array — o botão e a posição do menu ficam num lugar só.
import { useEffect, useRef, useState } from 'react';
import { boardToMarkdown, safeFileName } from './export-md.ts';
import { backend } from './platform.ts';
import * as store from './store.ts';
import { exportBoard, flushNow } from './transport.ts';

/**
 * Leva o quadro para Markdown: monta o texto puro e pede o destino no diálogo
 * nativo (`SaveFileBytes`). Sem backend (preview web), baixa pelo navegador.
 */
export async function exportBoardMarkdown(): Promise<void> {
  // comita o rascunho em edição antes de ler o estado (mesma regra do export JSON)
  await flushNow();
  const s = store.getState();
  const md = boardToMarkdown({ title: s.title, elements: Object.values(s.elements) });
  const fileName = `${safeFileName(s.title)}.md`;
  const bytes = new TextEncoder().encode(md);

  if (backend?.saveFileBytes) {
    await backend.saveFileBytes(fileName, bytes);
    return;
  }

  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

type ExportItem = {
  key: string;
  label: string;
  run: () => void;
};

const EXPORT_ITEMS: ExportItem[] = [
  {
    key: 'json',
    label: 'Quadro (.json)',
    run: () => {
      void exportBoard();
    },
  },
  {
    key: 'md',
    label: 'Markdown (.md)',
    run: () => {
      void exportBoardMarkdown();
    },
  },
];

export function ExportMenu() {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span className="export-menu" ref={wrap}>
      <button
        className="btn ghost"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Exportar o quadro"
      >
        exportar
      </button>
      {open && (
        <div className="ctx-menu export-dropdown" role="menu">
          <span className="ctx-label">exportar</span>
          {EXPORT_ITEMS.map((item) => (
            <button
              key={item.key}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                item.run();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
