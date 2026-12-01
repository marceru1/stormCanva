// Nome de arquivo do export. Puro (sem DOM) para o teste rodar no node.
// Testado em export-name.test.ts.

/**
 * Título → nome seguro: minúsculas, sem acento, só `[a-z0-9]` separado por
 * hífen. Vazio (ou só símbolos) vira "quadro" para o diálogo nunca abrir sem nome.
 */
export function safeFileName(title: string): string {
  const clean = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || 'quadro';
}

/**
 * `<título> - <data ISO>.<ext>` — a data (YYYY-MM-DD) evita sobrescrever o
 * export de ontem sem o usuário perceber.
 */
export function exportFileName(title: string, ext: string, date: Date = new Date()): string {
  const iso = date.toISOString().slice(0, 10);
  const suffix = ext.replace(/^\./, '');
  return `${safeFileName(title)} - ${iso}.${suffix}`;
}
