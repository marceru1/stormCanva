import { useCallback, useEffect, useMemo, useState } from 'react';
import { Canvas, type NewKind } from './Canvas.tsx';
import { Presenter } from './Presenter.tsx';
import { CaptureModal } from './CaptureModal.tsx';
import { ExportMenu } from './ExportMenu.tsx';
import { presentFrames, type Frame } from './present.ts';
import * as store from './store.ts';
import { backend, type BoardMeta } from './platform.ts';
import type { Tool } from './draw.ts';
import { clamp, imageBox } from './geometry.ts';
import { measureImage } from './image.ts';
import { resolveMediaUrl } from './preview.ts';
import {
  createBoard,
  exportBoard,
  flushNow,
  importBoard,
  listBoards,
  openBoard,
  renameBoard,
} from './transport.ts';

/** ponto em unidades de grade (posição no quadro) */
type Pt = { x: number; y: number };

export function App() {
  const s = store.useStore();
  const [boards, setBoards] = useState<BoardMeta[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dataDir, setDataDir] = useState('');
  const [dialog, setDialog] = useState<{ kind: 'link' | 'image'; value: string } | null>(null);
  // confirmação do "limpar quadro" (exclui tudo de uma vez, com undo)
  const [confirmClear, setConfirmClear] = useState(false);
  // modal da captura rápida (atalho global abre; o botão da topbar também)
  const [capture, setCapture] = useState<{ text: string; target: string } | null>(null);
  const [captureMsg, setCaptureMsg] = useState('');
  // ferramenta de desenho vive aqui para a topbar e a barra flutuante compartilharem
  const [tool, setTool] = useState<Tool>('select');
  // frames ficam congelados ao apresentar: mexer na seleção não muda a sequência
  const [presenting, setPresenting] = useState<Frame[] | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const list = await listBoards();
        setBoards(list);

        let id = localStorage.getItem('mesa.lastBoard');

        if (!id || !list.some((b) => b.id === id)) id = list[0]?.id;

        if (!id) {
          const meta = await createBoard('Meu quadro');
          setBoards([meta]);
          id = meta.id;
        }

        if (backend?.mediaBase) store.setMediaBase(await backend.mediaBase());
        await openBoard(id);
        if (backend) setDataDir(await backend.dataDir());
        setReady(true);
      } catch (err) {
        console.error(err);
        setError(err instanceof Error ? err.message : 'falha ao abrir');
      }
    })();
  }, []);

  useEffect(() => {
    document.title = s.title ? `Storm Canva · ${s.title}` : 'Storm Canva';
  }, [s.title]);

  // flush ao fechar a janela (o processo principal espera)
  useEffect(() => {
    const w = window as unknown as { __mesaFlush?: () => Promise<void> };
    w.__mesaFlush = flushNow;
    const onFlush = () => void flushNow();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void flushNow();
    };
    window.addEventListener('blur', onFlush);
    window.addEventListener('pagehide', onFlush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      delete w.__mesaFlush;
      window.removeEventListener('blur', onFlush);
      window.removeEventListener('pagehide', onFlush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const refreshBoards = async () => setBoards(await listBoards());

  const newBoard = async () => {
    await flushNow();
    const meta = await createBoard('Novo quadro');
    await refreshBoards();
    await openBoard(meta.id);
  };

  const doImport = async () => {
    const meta = await importBoard();
    if (!meta) return;
    await refreshBoards();
    await openBoard(meta.id);
  };

  const doExport = async () => {
    const file = await exportBoard();
    if (file) console.info('[mesa] exportado para', file);
  };

  // menus nativos existem só no Electron; no Wails as mesmas ações são botões
  useEffect(() => {
    if (!backend) return;
    const offs = [
      backend.onNewBoard?.(() => void newBoard()),
      backend.onImport?.(() => void doImport()),
      backend.onExport?.(() => void doExport()),
    ].filter(Boolean) as (() => void)[];
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // captura global: o Inbox pode ter nascido ou mudado por fora da UI —
  // recarrega a lista para ele aparecer no seletor sem reiniciar o app
  useEffect(() => {
    const off = backend?.onInboxCapture?.(() => void refreshBoards());
    return () => off?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** abre o modal de captura já apontando para o Inbox (se ele existir) */
  const openCapture = (text: string) => {
    const inbox = boards.find((b) => b.title.trim().toLowerCase() === 'inbox');
    setCapture({ text, target: inbox?.id ?? '' });
  };

  // atalho global: o Go traz a janela para frente e manda o clipboard pronto
  useEffect(() => {
    const off = backend?.onCaptureOpen?.((text) => openCapture(text));
    return () => off?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boards]);

  // aviso do Inbox some sozinho
  useEffect(() => {
    if (!captureMsg) return;
    const id = window.setTimeout(() => setCaptureMsg(''), 4000);
    return () => window.clearTimeout(id);
  }, [captureMsg]);

  const submitCapture = async (text: string) => {
    if (!backend?.captureSubmit) return;
    // comita o que está em edição antes de o Go escrever no mesmo quadro
    await flushNow();
    const res = await backend.captureSubmit(text, capture?.target ?? '');
    setCapture(null);
    setCaptureMsg(res.message);
    await refreshBoards();
    // se o Inbox é o quadro aberto, recarrega para o novo elemento aparecer
    if (res.boardId === store.getState().boardId) await openBoard(res.boardId);
  };

  const switchBoard = async (id: string) => {
    if (id === s.boardId) return;
    await flushNow();
    await openBoard(id);
  };

  const rename = async (title: string) => {
    store.setTitle(title);
    await renameBoard(title);
    setBoards((bs) => bs.map((b) => (b.id === s.boardId ? { ...b, title } : b)));
  };

  // posição capturada pelo menu de botão direito (unidades de grade)
  const [pendingAt, setPendingAt] = useState<{ x: number; y: number } | null>(null);

  /** ponto do clique (quando veio do menu) ou o centro da tela, já ajustado pela largura */
  const spot = (at: { x: number; y: number } | null | undefined, w = 26) =>
    at ? { x: Math.round(at.x - w / 2), y: Math.round(at.y - 2) } : center();

  const center = () => {
    const v = s.view;
    return {
      x: Math.round((window.innerWidth / 2 - 260 + v.x) / v.zoom / 10) - 13,
      y: Math.round((window.innerHeight / 2 - 140 + v.y) / v.zoom / 10) - 2,
    };
  };

  const addCard = (at?: Pt) => {
    const id = store.createElement({ type: 'card', ...spot(at, 26), w: 26, content: { text: '' } });
    if (id) {
      store.setSelection([id]);
      store.setEditing(id);
    }
  };

  const addTodo = (at?: Pt) => {
    const id = store.createElement({
      type: 'todo',
      ...spot(at, 30),
      w: 30,
      h: 20,
      content: { items: [{ id: crypto.randomUUID(), text: '', done: false }] },
    });
    if (id) {
      store.setSelection([id]);
      store.setEditing(id);
    }
  };

  const addBoard = (at?: Pt) => {
    const id = store.createElement({
      type: 'board',
      ...spot(at, 26),
      w: 26,
      h: 14,
      content: { title: 'Novo quadro', icon: '🗂' },
    });
    if (id) store.setSelection([id]);
  };

  const addLink = (at?: Pt) => {
    setPendingAt(at ?? null);
    setDialog({ kind: 'link', value: '' });
  };
  const addCode = (at?: Pt) => {
    const id = store.createElement({
      type: 'code',
      ...spot(at, 34),
      w: 34,
      h: 24,
      content: { code: '', language: 'typescript' },
    });
    if (id) {
      store.setSelection([id]);
      store.setEditing(id);
    }
  };
  /** tamanho inicial do cartão de imagem: natural, só encolhido se não couber na tela */
  const imageBoxAt = async (url: string) => {
    const src = resolveMediaUrl(url, store.getState().mediaBase);
    const natural = await measureImage(src);
    return imageBox(natural, { w: window.innerWidth * 0.88, h: window.innerHeight * 0.8 });
  };

  /** posiciona no clique, mas puxa para dentro se o cartão passar da área visível */
  const place = (at: Pt, w: number, h: number) => {
    const v = store.getState().view;
    const left = v.x / v.zoom / 10;
    const top = v.y / v.zoom / 10;
    const visW = window.innerWidth / v.zoom / 10;
    const visH = (window.innerHeight - 56) / v.zoom / 10;
    const x = Math.round(at.x - w / 2);
    const y = Math.round(at.y - 2);
    return {
      x: Math.round(clamp(x, left + 1, Math.max(left + 1, left + visW - w - 1))),
      y: Math.round(clamp(y, top + 1, Math.max(top + 1, top + visH - h - 1))),
    };
  };

  const addImage = async (at?: Pt) => {
    if (backend?.pickImage) {
      const url = await backend.pickImage();
      if (!url) return;
      const box = await imageBoxAt(url);
      const pos = at ? place(at, box.w, box.h) : spot(at, box.w);
      const id = store.createElement({ type: 'image', ...pos, w: box.w, h: box.h, content: { url } });
      if (id) store.setSelection([id]);
      return;
    }
    setPendingAt(at ?? null);
    setDialog({ kind: 'image', value: '' });
  };

  /** ponto único de criação usado pelo menu de botão direito do canvas */
  const createAt = (kind: NewKind, at?: Pt) => {
    switch (kind) {
      case 'card': return addCard(at);
      case 'todo': return addTodo(at);
      case 'board': return addBoard(at);
      case 'code': return addCode(at);
      case 'link': return addLink(at);
      case 'image': return void addImage(at);
      case 'folder': return void newBoard();
    }
  };

  const submitDialog = async () => {
    if (!dialog) return;
    const value = dialog.value.trim();
    const at = pendingAt;
    setDialog(null);
    setPendingAt(null);
    if (!value) return;

    if (dialog.kind === 'link') {
      let title = value;
      let host = '';
      try {
        const u = new URL(value);
        host = u.host;
        title = u.pathname === '/' ? u.host : u.host + u.pathname;
      } catch {}
      store.createElement({ type: 'link', ...spot(at, 26), w: 26, content: { url: value, title, site: host } });
      return;
    }

    const box = await imageBoxAt(value);
    const pos = at ? place(at, box.w, box.h) : spot(at, box.w);
    store.createElement({ type: 'image', ...pos, w: box.w, h: box.h, content: { url: value } });
  };

  const statusLabel = s.status === 'offline' ? 'não salvou' : 'salvo';
  const total = Object.keys(s.elements).length;

  const presentable = useMemo(
    () => presentFrames(Object.values(s.elements), s.selection),
    [s.elements, s.selection],
  );
  const stopPresenting = useCallback(() => setPresenting(null), []);
  const startPresenting = () => {
    if (presentable.length) setPresenting(presentable);
  };
  const presentTitle = presentable.length
    ? `Apresentar ${presentable.length} ${presentable.length === 1 ? 'frame' : 'frames'}`
    : 'Nada para apresentar: crie um quadro, selecione elementos ou adicione cartões';

  if (error) {
    return (
      <div className="fatal">
        <h1>Não consegui abrir o quadro</h1>
        <p>{error}</p>
        <button className="btn" onClick={() => location.reload()}>
          tentar de novo
        </button>
      </div>
    );
  }

  return (
    <div className={presenting ? 'app is-presenting' : 'app'}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">▚</span>
          <span className="brand-name">Storm Canva</span>
        </div>

        <span className="switcher-label" title="Trocar de quadro">🗂</span>
        <select
          className="board-select"
          value={s.boardId ?? ''}
          onChange={(e) => void switchBoard(e.target.value)}
          title="Trocar de quadro"
          disabled={!ready}
        >
          {boards.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>

        <input
          className="board-title"
          value={s.title}
          placeholder="Sem título"
          onChange={(e) => store.setTitle(e.target.value)}
          onBlur={(e) => void rename(e.target.value.trim() || 'Sem título')}
          disabled={!ready}
        />

        <div className="topbar-actions">
          <button
            className="btn ghost"
            onClick={startPresenting}
            disabled={!presentable.length}
            title={presentTitle}
          >
            ▶ apresentar
          </button>
          <button className="btn ghost" onClick={() => void newBoard()} title="Novo quadro (outro quadro do app)">
            novo quadro
          </button>
          <button
            className="btn ghost"
            onClick={() => openCapture('')}
            title="Captura rápida para o Inbox (atalho: Ctrl+Alt+C em qualquer lugar)"
          >
            capturar
          </button>
          <button className="btn ghost" onClick={() => void doImport()} title="Importar quadro (.json)">importar</button>
          <ExportMenu />
          <button
            className="btn ghost danger"
            onClick={() => setConfirmClear(true)}
            disabled={total === 0}
            title={total === 0 ? 'O quadro já está vazio' : 'Excluir todos os elementos deste quadro'}
          >
            limpar
          </button>
          <span className="layout-group" title="auto-layout: reposiciona a seleção (ou todos os cartões)">
            <span className="layout-label">auto-layout</span>
            <button className="btn ghost small" onClick={() => store.autoLayout('grid')} title="auto-layout: grade">
              grade
            </button>
            <button className="btn ghost small" onClick={() => store.autoLayout('column')} title="auto-layout: coluna">
              coluna
            </button>
          </span>
        </div>

        <div className="topbar-right">
          <button className="btn ghost small" onClick={() => void backend?.revealDataDir()} title={dataDir}>
            pasta de dados
          </button>
          <span className={`status status-${s.status}`}>
            <i />
            {statusLabel}
          </span>
        </div>
      </header>

      {ready ? (
        <Canvas tool={tool} onToolChange={setTool} presenting={presenting !== null} onCreate={createAt} />
      ) : (
        <div className="booting">abrindo o quadro…</div>
      )}

      {dialog && (
        <div className="dialog-backdrop" onPointerDown={() => setDialog(null)}>
          <div className="dialog" onPointerDown={(e) => e.stopPropagation()}>
            <h2>{dialog.kind === 'link' ? 'Novo link' : 'Nova imagem'}</h2>
            <input
              autoFocus
              className="dialog-input"
              placeholder={dialog.kind === 'link' ? 'https://…' : 'URL ou mesa-media://…'}
              value={dialog.value}
              onChange={(e) => setDialog({ ...dialog, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') submitDialog();
                if (e.key === 'Escape') setDialog(null);
              }}
            />
            <p className="dialog-hint">
              {dialog.kind === 'image'
                ? 'Você também pode arrastar arquivos para o quadro ou colar uma imagem.'
                : 'Duplo clique no cartão abre o link no navegador.'}
            </p>
            <div className="dialog-actions">
              <button className="btn" onClick={() => setDialog(null)}>cancelar</button>
              <button className="btn primary" onClick={submitDialog}>adicionar</button>
            </div>
          </div>
        </div>
      )}

      {confirmClear && (
        <div className="dialog-backdrop" onPointerDown={() => setConfirmClear(false)}>
          <div
            className="dialog"
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setConfirmClear(false);
            }}
          >
            <h2>Limpar quadro</h2>
            <p className="dialog-hint">
              Excluir os <strong>{total}</strong> elementos de “{s.title}”? Isso inclui os travados.
              <br />
              Dá para desfazer com <strong>Ctrl+Z</strong>.
            </p>
            <div className="dialog-actions">
              <button className="btn" autoFocus onClick={() => setConfirmClear(false)}>
                cancelar
              </button>
              <button
                className="btn primary danger"
                onClick={() => {
                  store.clearBoard();
                  setConfirmClear(false);
                }}
              >
                excluir tudo
              </button>
            </div>
          </div>
        </div>
      )}

      {capture && (
        <CaptureModal
          initial={capture.text}
          boards={boards.map((b) => ({ id: b.id, title: b.title }))}
          target={capture.target}
          onTarget={(id) => setCapture((c) => (c ? { ...c, target: id } : c))}
          onSubmit={submitCapture}
          onCancel={() => setCapture(null)}
        />
      )}

      {captureMsg && <div className="toast">{captureMsg}</div>}

      <footer className="statusbar">
        <span>seq {s.seq}</span>
        <span>{Object.keys(s.elements).length} elementos</span>
        <span>{Math.round(s.view.zoom * 100)}%</span>
        <span className="spacer" />
        <span className="datapath">{dataDir}</span>
      </footer>

      {presenting && <Presenter frames={presenting} onClose={stopPresenting} />}
    </div>
  );
}
