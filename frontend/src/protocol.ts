// Contrato de tipos do quadro (modelo de dados + undo/redo do desktop).
// Só tipos: é apagado no build.

export type ElementType = 'board' | 'card' | 'image' | 'link' | 'todo';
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
