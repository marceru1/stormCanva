// Agrupamento e trava — lógica pura sobre o mapa de elementos.
// Os dois campos vivem em `content` (opaco para o Go), então persistem no JSON
// sem mexer no envelope `MnElement` nem no backend:
//   content.groupId?: string  — id do grupo
//   content.locked?: boolean  — elemento travado

import type { MnElement } from './protocol.ts';

export function groupIdOf(el: MnElement): string | null {
  const g = el.content.groupId;
  return typeof g === 'string' && g ? g : null;
}

export function isLocked(el: MnElement): boolean {
  return el.content.locked === true;
}

/**
 * Expande uma seleção para incluir todos os membros dos grupos tocados.
 * Um elemento sem grupo (ou grupo com um membro só) fica como está.
 * Elementos travados entram normalmente: é assim que se consegue destravar.
 */
export function expandSelection(
  elements: Record<string, MnElement>,
  ids: string[],
): string[] {
  const groups = new Set<string>();
  const out = new Set<string>();

  for (const id of ids) {
    const el = elements[id];
    if (!el) continue;
    out.add(id);
    const g = groupIdOf(el);
    if (g) groups.add(g);
  }

  if (groups.size) {
    for (const el of Object.values(elements)) {
      const g = groupIdOf(el);
      if (g && groups.has(g)) out.add(el.id);
    }
  }

  return [...out];
}

/** Quantos elementos pertencem ao grupo (para badge/contagem, se necessário). */
export function groupMemberCount(
  elements: Record<string, MnElement>,
  groupId: string,
): number {
  let n = 0;
  for (const el of Object.values(elements)) if (groupIdOf(el) === groupId) n += 1;
  return n;
}

/** Ids travados dentre os informados (útil para guardas e relatórios). */
export function lockedIds(
  elements: Record<string, MnElement>,
  ids: string[],
): string[] {
  return ids.filter((id) => {
    const el = elements[id];
    return el ? isLocked(el) : false;
  });
}

/** Ids que podem sofrer mutação de layout (arrastar/redimensionar/apagar). */
export function unlockedIds(
  elements: Record<string, MnElement>,
  ids: string[],
): string[] {
  return ids.filter((id) => {
    const el = elements[id];
    return el ? !isLocked(el) : false;
  });
}
