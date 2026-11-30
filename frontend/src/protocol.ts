// Contrato de tipos do quadro (modelo de dados + undo/redo do desktop).
// Só tipos: é apagado no build.

export type ElementType = 'board' | 'card' | 'image' | 'link' | 'draw';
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

/** Item de `elements.move`; `content` existe para desenhos (os pontos absolutos
 *  precisam andar junto com x/y na mesma ação de undo). */
export type MoveItem = { id: string; x: number; y: number; content?: Record<string, unknown> };

export type Action =
  | { id: string; boardId: string; type: 'element.create'; payload: { element: MnElement } }
  | { id: string; boardId: string; type: 'element.update'; payload: { id: string; content: Record<string, unknown> } }
  | { id: string; boardId: string; type: 'element.resize'; payload: { id: string; w: number; h: number; content?: Record<string, unknown> } }
  | { id: string; boardId: string; type: 'elements.move'; payload: { moves: MoveItem[] } }
  | { id: string; boardId: string; type: 'element.delete'; payload: { id: string } };
