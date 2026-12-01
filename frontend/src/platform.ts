import type { MnElement } from './protocol.ts';
import type { LinkPreview } from './preview.ts';

export type { LinkPreview } from './preview.ts';

export type BoardMeta = { id: string; title: string; seq: number; updatedAt: string; elements?: number };
export type BoardDoc = {
  id: string;
  title: string;
  seq: number;
  elements: MnElement[];
  createdAt?: string;
  updatedAt?: string;
};

/** Backend de desktop (Wails: window.go.main.App, bindings gerados pelo Go). */
export type DesktopBackend = {
  isDesktop: true;
  kind: 'wails';
  listBoards(): Promise<BoardMeta[]>;
  createBoard(title: string): Promise<BoardDoc>;
  loadBoard(id: string): Promise<BoardDoc>;
  saveBoard(doc: BoardDoc): Promise<{ id: string; updatedAt: string; seq: number }>;
  deleteBoard(id: string): Promise<unknown>;
  exportBoard(id: string): Promise<string | null>;
  /** grava bytes (PNG/PDF/MD) no caminho escolhido; '' = cancelado */
  saveFileBytes?: (name: string, data: Uint8Array) => Promise<string>;
  importBoard(): Promise<BoardMeta | null>;
  addMedia(name: string, bytes: Uint8Array): Promise<string>;
  pickImage?: () => Promise<string | null>;
  mediaBase?: () => Promise<string>;
  dataDir(): Promise<string>;
  revealDataDir(): Promise<unknown>;
  openExternal(url: string): Promise<unknown>;
  fetchLinkPreview(url: string): Promise<LinkPreview>;
  onNewBoard?: (cb: () => void) => () => void;
  onImport?: (cb: () => void) => () => void;
  onExport?: (cb: () => void) => () => void;
  /** captura global: o Inbox pode ter sido criado/alterado por fora da UI */
  onInboxCapture?: (cb: () => void) => () => void;
  /** captura rápida: abre o modal já com o clipboard (atalho global) */
  onCaptureOpen?: (cb: (text: string) => void) => () => void;
  /** grava o que foi colado no modal no quadro escolhido ('' = Inbox) */
  captureSubmit?: (text: string, boardId: string) => Promise<CaptureResult>;
};

export type CaptureResult = { boardId: string; kind: string; message: string };

type WailsApp = Record<string, (...args: any[]) => Promise<any>>;

/** Eventos do runtime do Wails (não são métodos do App). */
type WailsRuntime = { EventsOn?: (event: string, cb: (...args: any[]) => void) => () => void };

const wailsApp: WailsApp | undefined = (window as unknown as { go?: { main?: { App?: WailsApp } } }).go
  ?.main?.App;

const wailsRuntime = (window as unknown as { runtime?: WailsRuntime }).runtime;

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

export const backend: DesktopBackend | undefined = wailsApp
  ? {
      isDesktop: true,
      kind: 'wails',
      listBoards: () => wailsApp.ListBoards(),
      createBoard: (title) => wailsApp.CreateBoard(title),
      loadBoard: (id) => wailsApp.LoadBoard(id),
      saveBoard: (doc) => wailsApp.SaveBoard(doc),
      deleteBoard: (id) => wailsApp.DeleteBoard(id),
      exportBoard: (id) => wailsApp.ExportBoard(id).then((path: string) => path || null),
      // []byte viaja como base64 no JSON do Wails (mesmo caminho do AddMedia)
      saveFileBytes: (name, data) =>
        wailsApp.SaveFileBytes(name, toBase64(data)).then((path: string) => path || ''),
      importBoard: () => wailsApp.ImportBoard().then((meta: BoardMeta | null) => meta ?? null),
      addMedia: (name, bytes) => wailsApp.AddMedia(name, toBase64(bytes)),
      pickImage: () => wailsApp.PickImage().then((url: string) => url || null),
      mediaBase: () => wailsApp.MediaBase(),
      dataDir: () => wailsApp.DataDir(),
      revealDataDir: () => wailsApp.RevealDataDir(),
      openExternal: (url) => wailsApp.OpenExternal(url),
      fetchLinkPreview: (url) => wailsApp.FetchLinkPreview(url),
      onInboxCapture: wailsRuntime?.EventsOn
        ? (cb) => wailsRuntime.EventsOn!('inbox:captured', cb)
        : undefined,
      onCaptureOpen: wailsRuntime?.EventsOn
        ? (cb: (text: string) => void) =>
            wailsRuntime.EventsOn!('capture:open', (text: unknown) => cb(String(text ?? '')))
        : undefined,
      captureSubmit: (text: string, boardId: string) => wailsApp.CaptureSubmit(text, boardId),
    }
  : undefined;

export const isDesktop = Boolean(backend);
