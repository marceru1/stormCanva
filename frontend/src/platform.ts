import type { MnElement } from '../../shared/protocol.ts';

export type BoardMeta = { id: string; title: string; seq: number; updatedAt: string; elements?: number };
export type BoardDoc = {
  id: string;
  title: string;
  seq: number;
  elements: MnElement[];
  createdAt?: string;
  updatedAt?: string;
};

/**
 * Backend de desktop. Duas implementações possíveis, mesmo contrato:
 *  - Wails:    window.go.main.App (bindings gerados pelo Go)
 *  - Electron: window.mesa (preload com IPC)
 * Sem nenhum dos dois, o app roda no modo servidor (HTTP + WebSocket).
 */
export type DesktopBackend = {
  isDesktop: true;
  kind: 'wails' | 'electron';
  listBoards(): Promise<BoardMeta[]>;
  createBoard(title: string): Promise<BoardDoc>;
  loadBoard(id: string): Promise<BoardDoc>;
  saveBoard(doc: BoardDoc): Promise<{ id: string; updatedAt: string; seq: number }>;
  deleteBoard(id: string): Promise<unknown>;
  exportBoard(id: string): Promise<string | null>;
  importBoard(): Promise<BoardMeta | null>;
  addMedia(name: string, bytes: Uint8Array): Promise<string>;
  pickImage?: () => Promise<string | null>;
  mediaBase?: () => Promise<string>;
  dataDir(): Promise<string>;
  revealDataDir(): Promise<unknown>;
  openExternal(url: string): Promise<unknown>;
  onNewBoard?: (cb: () => void) => () => void;
  onImport?: (cb: () => void) => () => void;
  onExport?: (cb: () => void) => () => void;
};

type WailsApp = Record<string, (...args: any[]) => Promise<any>>;

const wailsApp: WailsApp | undefined = (window as unknown as { go?: { main?: { App?: WailsApp } } }).go
  ?.main?.App;

type ElectronApi = Omit<
  DesktopBackend,
  'kind' | 'isDesktop' | 'onNewBoard' | 'onImport' | 'onExport'
> & {
  isDesktop: true;
  onNewBoard: (cb: () => void) => () => void;
  onImport: (cb: () => void) => () => void;
  onExport: (cb: () => void) => () => void;
};

const electron = (window as unknown as { mesa?: ElectronApi }).mesa;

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
      importBoard: () => wailsApp.ImportBoard().then((meta: BoardMeta | null) => meta ?? null),
      addMedia: (name, bytes) => wailsApp.AddMedia(name, toBase64(bytes)),
      pickImage: () => wailsApp.PickImage().then((url: string) => url || null),
      mediaBase: () => wailsApp.MediaBase(),
      dataDir: () => wailsApp.DataDir(),
      revealDataDir: () => wailsApp.RevealDataDir(),
      openExternal: (url) => wailsApp.OpenExternal(url),
    }
  : electron
    ? { ...electron, kind: 'electron' }
    : undefined;

export const isDesktop = Boolean(backend);
export const runtimeKind: 'wails' | 'electron' | 'web' = backend?.kind ?? 'web';
