// Exportação do quadro em Markdown: texto puro para colar num README, num doc
// ou num chat. Sem dependência nova e sem tocar no DOM — funções puras,
// testadas em export-md.test.ts.
//
// O cartão já guarda markdown: o texto entra como está, sem escape nem
// re-renderização. Os outros tipos são traduzidos para a forma mais próxima.
//
// Hierarquia do documento: o H1 é o título do quadro. Moldura (frame) é H2 e o
// que está dentro dela é H3 — para isso os títulos que o cartão já trazia são
// rebaixados, nunca promovidos (senão um "#" do cartão competiria com o título
// do documento).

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

type Rect = { x: number; y: number; w: number; h: number };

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

const rectOf = (el: MnElement): Rect | null =>
  typeof el.x === 'number' && typeof el.y === 'number'
    ? { x: el.x, y: el.y, w: el.w ?? 0, h: el.h ?? 0 }
    : null;

/** Centro do elemento dentro da moldura — tolera elemento meio para fora. */
function dentro(outer: Rect, inner: Rect): boolean {
  const cx = inner.x + inner.w / 2;
  const cy = inner.y + inner.h / 2;
  return cx >= outer.x && cx <= outer.x + outer.w && cy >= outer.y && cy <= outer.y + outer.h;
}

/** URL de mídia sempre relativa ao quadro: `media/<arquivo>`, não a porta local. */
function mediaPath(url: string): string {
  const local = url.match(/^https?:\/\/127\.0\.0\.1:\d+\/media\/(.+)$/);
  return local ? `media/${local[1]}` : url;
}

/** Nome do arquivo no fim da URL, último recurso para o texto alternativo. */
function fileNameOf(url: string): string {
  const clean = url.split(/[?#]/)[0];
  return clean.slice(clean.lastIndexOf('/') + 1);
}

/** Cerca maior que qualquer sequência de crases do código, para não fechar antes. */
function codeFence(code: string): string {
  const runs = code.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  return '`'.repeat(Math.max(3, longest + 1));
}

/**
 * Rebaixa os títulos ATX de um markdown em `levels` níveis (máximo h6), sem
 * tocar no que está dentro de bloco de código.
 */
export function demoteHeadings(md: string, levels: number): string {
  if (levels <= 0) return md;
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of md.split('\n')) {
    const cerca = line.match(/^\s*(`{3,})/);
    if (cerca) {
      if (!fence) fence = cerca[1];
      else if (line.trim().startsWith(fence)) fence = null;
      out.push(line);
      continue;
    }
    if (!fence) {
      const h = line.match(/^(#{1,6})(\s.*)$/);
      if (h) {
        out.push(`${'#'.repeat(Math.min(6, h[1].length + levels))}${h[2]}`);
        continue;
      }
    }
    out.push(line);
  }
  return out.join('\n');
}

/** Markdown de um elemento; string vazia quando não há o que exportar. */
function blockOf(el: MnElement, nivelTitulo = 1): string {
  switch (el.type) {
    case 'board':
      return `## ${text(el.content.title).trim() || 'Quadro'}`;

    case 'card': {
      // já é markdown: não escape, não re-renderize — só rebaixa os títulos
      const corpo = text(el.content.text).trim();
      return corpo ? demoteHeadings(corpo, nivelTitulo) : '';
    }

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
      // título que o usuário deu > nome do arquivo guardado > nome no fim da URL
      const alt =
        text(el.content.title).trim() || text(el.content.name).trim() || fileNameOf(url) || 'imagem';
      return `![${alt}](${url})`;
    }

    case 'draw':
      // traço não tem o que textualizar: fica fora do corpo (contado no rodapé)
      return '';

    default:
      return '';
  }
}

/**
 * Quadro inteiro em Markdown: cabeçalho com título e data, depois o conteúdo na
 * ordem visual. Molduras viram seção e levam junto o que está dentro delas.
 */
export function boardToMarkdown({ title, elements, now = new Date() }: MarkdownInput): string {
  const name = title.trim() || 'Sem título';
  const header = `# ${name}\n\n_exportado do Storm Canva em ${stamp(now)}_\n\n---`;

  const ordem = visualElements(elements);
  const molduras = ordem.filter((el) => el.type === 'board' && rectOf(el));

  /** moldura mais interna que contém o elemento (parentId tem prioridade) */
  const donoDe = (el: MnElement): MnElement | null => {
    if (el.type === 'board') return null;
    if (el.parentId) {
      const pai = molduras.find((f) => f.id === el.parentId);
      if (pai) return pai;
    }
    const r = rectOf(el);
    if (!r) return null;
    let melhor: MnElement | null = null;
    let menorArea = Number.POSITIVE_INFINITY;
    for (const f of molduras) {
      const fr = rectOf(f);
      if (!fr || !dentro(fr, r)) continue;
      const area = fr.w * fr.h;
      if (area < menorArea) {
        melhor = f;
        menorArea = area;
      }
    }
    return melhor;
  };

  const partes: string[] = [];
  const emitidos = new Set<string>();
  let desenhos = 0;

  for (const el of ordem) {
    if (emitidos.has(el.id)) continue;
    if (el.type === 'draw') {
      desenhos += 1;
      emitidos.add(el.id);
      continue;
    }
    // quem está dentro de moldura sai junto com ela
    if (donoDe(el)) continue;

    if (el.type === 'board') {
      const filhos = ordem.filter((outro) => donoDe(outro)?.id === el.id);
      const titulo = text(el.content.title).trim() || 'Quadro';
      // moldura com o mesmo nome do quadro não repete o título (já é o H1)
      const repete = titulo.toLowerCase() === name.toLowerCase();
      const bloco: string[] = [];
      if (!repete) bloco.push(`## ${titulo}`);
      for (const filho of filhos) {
        emitidos.add(filho.id);
        if (filho.type === 'draw') {
          desenhos += 1;
          continue;
        }
        const corpo = blockOf(filho, repete ? 1 : 2);
        if (corpo) bloco.push(corpo);
      }
      if (bloco.length) partes.push(bloco.join('\n\n'));
      emitidos.add(el.id);
      continue;
    }

    const corpo = blockOf(el, 1);
    emitidos.add(el.id);
    if (corpo) partes.push(corpo);
  }

  const corpo = partes.join('\n\n');
  const rodape =
    desenhos > 0
      ? `> _${desenhos} ${desenhos === 1 ? 'anotação desenhada' : 'anotações desenhadas'} não ${desenhos === 1 ? 'entra' : 'entram'} no markdown._`
      : '';

  const fim = [corpo, rodape].filter(Boolean).join('\n\n');
  return fim ? `${header}\n\n${fim}\n` : `${header}\n`;
}
