// Linguagens do cartão de código: lista fixa das que registramos no highlight.js
// e normalização dos apelidos que o usuário pode digitar no content.
// Só dados e funções puras — nada de importar highlight.js aqui, para o teste
// rodar com `node --test` sem bundler.

export type CodeLanguage = {
  /** id canônico usado em `hljs.highlight` */
  id: string;
  label: string;
  aliases: readonly string[];
};

/** Uma entrada por módulo registrado em CodeView.tsx (o xml cobre HTML). */
export const CODE_LANGUAGES: readonly CodeLanguage[] = [
  { id: 'typescript', label: 'TypeScript', aliases: ['ts', 'tsx', 'mts', 'cts'] },
  { id: 'javascript', label: 'JavaScript', aliases: ['js', 'jsx', 'mjs', 'cjs'] },
  { id: 'json', label: 'JSON', aliases: ['jsonc'] },
  { id: 'go', label: 'Go', aliases: ['golang'] },
  { id: 'python', label: 'Python', aliases: ['py', 'gyp', 'ipython'] },
  { id: 'bash', label: 'Bash', aliases: ['sh', 'zsh', 'shell'] },
  { id: 'xml', label: 'HTML / XML', aliases: ['html', 'xhtml', 'svg', 'rss', 'atom', 'xsl', 'xsd', 'plist'] },
  { id: 'css', label: 'CSS', aliases: [] },
  { id: 'sql', label: 'SQL', aliases: [] },
  { id: 'markdown', label: 'Markdown', aliases: ['md', 'mkdown', 'mkd'] },
];

/** Fallback: language id registrado no core do highlight.js para texto sem cor. */
export const FALLBACK_LANGUAGE = 'plaintext';

/** Acima disto o highlight é desligado e o código aparece em texto puro. */
export const MAX_HIGHLIGHT_LINES = 2000;

/** Id canônico a partir do que estiver gravado no content (`ts`, `TypeScript`, lixo…). */
export function normalizeLanguage(input: unknown): string {
  if (typeof input !== 'string') return FALLBACK_LANGUAGE;
  const key = input.trim().toLowerCase();
  if (!key) return FALLBACK_LANGUAGE;
  if (key === FALLBACK_LANGUAGE || key === 'text' || key === 'txt') return FALLBACK_LANGUAGE;
  for (const lang of CODE_LANGUAGES) {
    if (lang.id === key || lang.aliases.includes(key)) return lang.id;
  }
  return FALLBACK_LANGUAGE;
}

/** Rótulo do seletor; `plaintext` não está na lista, então tem rótulo próprio. */
export function languageLabel(id: string): string {
  if (id === FALLBACK_LANGUAGE) return 'Texto';
  return CODE_LANGUAGES.find((lang) => lang.id === id)?.label ?? id;
}

export function codeLineCount(code: string): number {
  if (!code) return 0;
  return code.split('\n').length;
}

/** Código muito grande não passa pelo highlight (evita travar a digitação). */
export function shouldHighlight(code: string, maxLines: number = MAX_HIGHLIGHT_LINES): boolean {
  return codeLineCount(code) <= maxLines;
}
