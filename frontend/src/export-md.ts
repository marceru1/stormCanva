// Exportação do quadro em Markdown: texto puro para colar num README, num doc
// ou num chat. Sem dependência nova e sem tocar no DOM — funções puras,
// testadas em export-md.test.ts.
//
// O cartão já guarda markdown: o texto entra como está, sem escape nem
// re-renderização. Os outros tipos são traduzidos para a forma mais próxima.

import { visualOrder } from './geometry.ts';
import { linkPreviewOf } from './preview.ts';
import { parseTodo } from './todo.ts';
import type { MnElement } from './protocol.ts';

export type MarkdownInput = {
  title: string;
  elements: MnElement[];
  /** injetável para o teste sair determinístico; padrão = agora */
  now?: Date;
};

const text = (value: unknown): string => (typeof value === 'string' ? value : value == null ? '' : String(value));

const pad2 = (n: number) => String(n).padStart(2, '0');

/** `2026-12-01 14:32` no fuso local (o mesmo relógio que o usuário vê). */
export function stamp(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(
    d.getHours(),
  )}:${pad2(d.getMinutes())}`;
}

/**
 * Nome de arquivo seguro: minúsculas, sem acento, palavras separadas por hífen.
 * `"Meu Quadro — Ação!"` → `"meu-quadro-acao"`. Vazio vira `"quadro"`.
 */
export function safeFileName(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // remove os acentos separados pelo NFD
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'quadro';
}

/**
 * Ordem visual: de cima para baixo, esquerda para a direita — a mesma
 * `visualOrder` do canvas. Quem não tem `x`/`y` (posição automática) vai para
 * o fim, preservando a ordem de entrada.
 */
function visualElements(elements: MnElement[]): MnElement[] {
  const placed: MnElement[] = [];
  const floating: MnElement[] = [];

  for (const el of elements) {
    if (typeof el.x === 'number' && typeof el.y === 'number') placed.push(el);
    else floating.push(el);
  }

  const rects = placed.map((el) => ({
    x: el.x as number,
    y: el.y as number,
    w: el.w ?? 0,
    h: el.h ?? 0,
  }));

  return [...visualOrder(rects).map((i) => placed[i]), ...floating];
}

/** URL de mídia sempre relativa ao quadro: `media/<arquivo>`, não a porta local. */
function mediaPath(url: string): string {
  const local = url.match(/^https?:\/\/127\.0\.0\.1:\d+\/media\/(.+)$/);
  return local ? `media/${local[1]}` : url;
}

/** Nome do arquivo no fim da URL, usado como texto alternativo da imagem. */
function fileNameOf(url: string): string {
  const clean = url.split(/[?#]/)[0];
  return clean.slice(clean.lastIndexOf('/') + 1);
}

/** Cerca maior que qualquer sequência de crases do código, para não fecha antes. */
function codeFence(code: string): string {
  const runs = code.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  return '`'.repeat(Math.max(3, longest + 1));
}

/** Markdown de um elemento; string vazia quando não há o que exportar. */
function blockOf(el: MnElement): string {
  switch (el.type) {
    case 'board':
      return `## ${text(el.content.title).trim() || 'Quadro'}`;

    case 'card':
      // já é markdown: não escape, não re-renderize
      return text(el.content.text).trim();

    case 'todo': {
      const { title, items } = parseTodo(el.content);
      const lines = items.map((item) => {
        const label = item.text.trim();
        return `- [${item.done ? 'x' : ' '}]${label ? ` ${label}` : ''}`;
      });
      const head = title.trim() ? `**${title.trim()}**` : '';
      return [head, lines.join('\n')].filter(Boolean).join('\n\n');
    }

    case 'code': {
      const code = text(el.content.code).replace(/\s+$/, '');
      if (!code) return '';
      const lang = text(el.content.language).trim();
      const fence = codeFence(code);
      return `${fence}${lang}\n${code}\n${fence}`;
    }

    case 'link': {
      const url = text(el.content.url).trim();
      const preview = linkPreviewOf(el.content);
      const label = (preview?.title || text(el.content.title).trim() || url).trim();
      return url ? `[${label}](${url})` : label;
    }

    case 'image': {
      const url = mediaPath(text(el.content.url).trim());
      if (!url) return '';
      const alt = text(el.content.title).trim() || fileNameOf(url) || 'imagem';
      return `![${alt}](${url})`;
    }

    case 'draw':
      // não há o que textualizar num traço
      return '_(anotação desenhada)_';

    default:
      return '';
  }
}

/**
 * Quadro inteiro em Markdown: cabeçalho com título e data, depois um bloco por
 * elemento na ordem visual, separados por uma linha em branco.
 */
export function boardToMarkdown({ title, elements, now = new Date() }: MarkdownInput): string {
  const name = title.trim() || 'Sem título';
  const header = `# ${name}\n\n_exportado do Storm Canva em ${stamp(now)}_\n\n---`;

  const body = visualElements(elements)
    .map(blockOf)
    .filter((block) => block.trim().length > 0)
    .join('\n\n');

  return body ? `${header}\n\n${body}\n` : `${header}\n`;
}
