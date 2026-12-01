import { useEffect, useRef, useState } from 'react';

type Props = {
  initial: string;
  boards: { id: string; title: string }[];
  /** id do quadro de destino; '' = criar/ir para o Inbox */
  target: string;
  onTarget: (id: string) => void;
  onSubmit: (text: string) => Promise<void>;
  onCancel: () => void;
};

const INBOX = '';

/**
 * Modal da captura rápida: a pessoa cola o que quiser (texto, link ou endereço
 * de imagem) e o Go decide o que criar no quadro Inbox.
 */
export function CaptureModal({ initial, boards, target, onTarget, onSubmit, onCancel }: Props) {
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);

  const submit = async () => {
    if (busy) return;
    if (!text.trim()) {
      setError('cole um texto, um link ou o endereço de uma imagem');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSubmit(text.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'não consegui salvar');
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop" onPointerDown={onCancel}>
      <div className="dialog capture-dialog" onPointerDown={(e) => e.stopPropagation()}>
        <h2>Captura rápida</h2>

        <label className="capture-target-row">
          <span className="capture-target-label">salvar em</span>
          <select
            className="dialog-input capture-target"
            value={target}
            onChange={(e) => onTarget(e.target.value)}
          >
            {!boards.some((b) => b.title.trim().toLowerCase() === 'inbox') && (
              <option value={INBOX}>Inbox (cria se precisar)</option>
            )}
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.title}
              </option>
            ))}
          </select>
        </label>
        <textarea
          ref={field}
          className="dialog-input capture-input"
          rows={4}
          spellCheck={false}
          placeholder="cole aqui: texto vira cartão · link vira link · endereço de imagem vira a imagem"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onCancel();
            }
            // Enter salva; Shift+Enter quebra linha (texto de várias linhas)
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <p className="dialog-hint">
          Texto vira cartão · link vira link · endereço de imagem vira a imagem.
          <br />
          Enter salva · Shift+Enter quebra linha · Esc fecha.
        </p>
        {error && (
          <span className="export-error" role="alert">
            {error}
          </span>
        )}
        <div className="dialog-actions">
          <button className="btn" onClick={onCancel} disabled={busy}>
            cancelar
          </button>
          <button className="btn primary" onClick={() => void submit()} disabled={busy}>
            {busy ? 'salvando…' : 'salvar'}
          </button>
        </div>
      </div>
    </div>
  );
}
