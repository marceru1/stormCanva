// Contrato compartilhado entre servidor e cliente.
// Só tipos: é apagado no build (Node type stripping / esbuild).

export type ElementType = 'board' | 'card' | 'image' | 'link';
export type Section = 'canvas';

export type MnElement = {
  id: string;
  boardId: string;
  parentId: string | null;
  type: ElementType;
  section: Section;
  /** posição e tamanho em unidades de grade (inteiros); null = automático */
  x: number | null;
  y: number | null;
  w: number | null;
  h: number | null;
  rank: string;
  content: Record<string, unknown>;
  version: number;
};

export type Action =
  | { id: string; boardId: string; type: 'element.create'; payload: { element: MnElement } }
  | { id: string; boardId: string; type: 'element.update'; payload: { id: string; content: Record<string, unknown> } }
  | { id: string; boardId: string; type: 'element.resize'; payload: { id: string; w: number; h: number } }
  | { id: string; boardId: string; type: 'elements.move'; payload: { moves: { id: string; x: number; y: number }[] } }
  | { id: string; boardId: string; type: 'element.delete'; payload: { id: string } };

export type Peer = { userId: string; name: string; color: string };

// cliente -> servidor
export type C2S =
  | { k: 'join'; boardId: string; lastSeq: number; userId: string; name: string }
  | { k: 'act'; action: Action }
  | { k: 'cursor'; x: number; y: number }
  | { k: 'ping' };

// servidor -> cliente
export type S2C =
  | { k: 'hello'; userId: string }
  | { k: 'snapshot'; seq: number; title: string; elements: MnElement[] }
  | { k: 'actions'; seq: number; actions: { seq: number; action: Action; actor: string }[] }
  | { k: 'ack'; id: string; seq: number }
  | { k: 'nack'; id: string; reason: string }
  | { k: 'action'; seq: number; action: Action; actor: string }
  | { k: 'presence'; peers: Peer[] }
  | { k: 'cursor'; userId: string; name: string; x: number; y: number }
  | { k: 'pong' };
