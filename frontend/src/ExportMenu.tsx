// Menu de exportação da topbar. A lista fica como dado (EXPORT_ITEMS) para
// outra frente acrescentar o item dela sem editar este componente.

import { useEffect, useRef, useState } from 'react';
import * as store from './store.ts';
import { backend } from './platform.ts';
import { exportBoard, flushNow } from './transport.ts';
import { boardToMarkdown, safeFileName } from './export-md.ts';
import { renderBoardPng } from './export-png.ts';
import { exportBoardPdf } from './export-pdf.ts';
import { exportFileName } from './export-name.ts';

export type ExportItem = {
  key: string;
  label: string;
  hint?: string;
  run: () => Promise<void>;
};

/** Grava o blob no disco (diálogo do Wails) ou baixa pelo link no modo web. */
async function saveBlob(name: string, blob: Blob): Promise<void> {
  if (backend?.saveFileBytes) {
    await backend.saveFileBytes(name, new Uint8Array(await blob.arrayBuffer()));
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * Leva o quadro para Markdown: monta o texto puro e pede o destino no diálogo
 * nativo (`SaveFileBytes`). Sem backend (preview web), baixa pelo navegador.
 */
export async function exportBoardMarkdown(): Promise<void> {
  // comita o rascunho em edição antes de ler o estado (mesma regra do export JSON)
  await flushNow();
  const s = store.getState();
  const md = boardToMarkdown({ title: s.title, elements: Object.values(s.elements) });
  await saveBlob(`${safeFileName(s.title)}.md`, new Blob([md], { type: 'text/markdown;charset=utf-8' }));
}

const currentTitle = () => store.getState().title;

export const EXPORT_ITEMS: ExportItem[] = [
  {
    key: 'json',
    label: 'Quadro (.json)',
    hint: 'backup completo',
    run: async () => {
      await exportBoard();
    },
  },
  {
    key: 'png',
    label: 'Imagem (.png)',
    hint: 'quadro inteiro, 2×',
    run: async () => {
      const png = await renderBoardPng();
      await saveBlob(exportFileName(currentTitle(), 'png'), png.blob);
    },
  },
  {
    key: 'png-sel',
    label: 'Só a seleção (.png)',
    hint: 'recorte da seleção',
    run: async () => {
      const png = await renderBoardPng({ selection: true });
      await saveBlob(exportFileName(currentTitle(), 'png'), png.blob);
    },
  },
  {
    key: 'pdf',
    label: 'PDF (.pdf)',
    hint: 'página do tamanho do quadro',
    run: async () => {
      const pdf = await exportBoardPdf();
      await saveBlob(exportFileName(currentTitle(), 'pdf'), pdf);
    },
  },
  {
    key: 'md',
    label: 'Markdown (.md)',
    hint: 'texto, para colar em doc',
    run: async () => {
      await exportBoardMarkdown();
    },
  },
];

export function ExportMenu() {
  const s = store.useStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);

  const empty = Object.keys(s.elements).length === 0;

  // fecha ao clicar fora ou com Esc, como os menus de contexto do canvas
  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const run = async (item: ExportItem) => {
    if (busy) return;
    setBusy(item.key);
    setError('');
    try {
      await item.run();
      setOpen(false);
    } catch (err) {
      console.error('[mesa] export', err);
      setError(err instanceof Error ? err.message : 'falha ao exportar');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="export-menu" ref={rootRef}>
      <button
        className="btn ghost"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Exportar o quadro (.json, .png, .pdf ou .md)"
        onClick={() => {
          setOpen((value) => !value);
          setError('');
        }}
      >
        exportar ▾
      </button>

      {open && (
        <div className="ctx-menu" role="menu" aria-label="Exportar">
          <span className="ctx-label">exportar</span>
          {EXPORT_ITEMS.map((item) => {
            const disabled = busy !== null || (item.key !== 'json' && empty);
            return (
              <button
                key={item.key}
                role="menuitem"
                disabled={disabled}
                title={item.key !== 'json' && empty ? 'O quadro está vazio' : item.label}
                onClick={() => void run(item)}
              >
                {busy === item.key ? 'exportando…' : item.label}
                {item.hint && <span className="export-hint">{item.hint}</span>}
              </button>
            );
          })}
          {error && (
            <span className="export-error" role="alert">
              {error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
