// Markdown mínimo para o cartão de texto: sem dependência, sem innerHTML.
// O parser devolve blocos tipados e o MarkdownView monta elementos React — então
// não existe caminho para HTML cru do usuário virar markup.

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'strong'; text: string }
  | { kind: 'em'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'del'; text: string }
  | { kind: 'link'; text: string; href: string };

export type Block =
  | { kind: 'heading'; level: number; inlines: Inline[] }
  | { kind: 'paragraph'; inlines: Inline[] }
  | { kind: 'quote'; inlines: Inline[] }
  | { kind: 'item'; ordered: boolean; task: boolean; done: boolean; inlines: Inline[] }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'hr' };

const LINK = /^\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/;
const STRONG = /^(?:\*\*([^*]+)\*\*|__([^_]+)__)/;
const DEL = /^~~([^~]+)~~/;
const EM = /^(?:\*([^*\n]+)\*|_([^_\n]+)_)/;
const CODE = /^`([^`]+)`/;

/** Quebra o texto de um bloco em pedaços com ênfase, código e links. */
export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let buf = '';
  let i = 0;

  const flush = () => {
    if (buf) out.push({ kind: 'text', text: buf });
    buf = '';
  };

  while (i < src.length) {
    const rest = src.slice(i);
    const code = rest.match(CODE);
    if (code) {
      flush();
      out.push({ kind: 'code', text: code[1] });
      i += code[0].length;
      continue;
    }
    const link = rest.match(LINK);
    if (link) {
      flush();
      out.push({ kind: 'link', text: link[1] || link[2], href: link[2] });
      i += link[0].length;
      continue;
    }
    const strong = rest.match(STRONG);
    if (strong) {
      flush();
      out.push({ kind: 'strong', text: strong[1] ?? strong[2] });
      i += strong[0].length;
      continue;
    }
    const del = rest.match(DEL);
    if (del) {
      flush();
      out.push({ kind: 'del', text: del[1] });
      i += del[0].length;
      continue;
    }
    const em = rest.match(EM);
    if (em) {
      flush();
      out.push({ kind: 'em', text: em[1] ?? em[2] });
      i += em[0].length;
      continue;
    }
    buf += src[i];
    i += 1;
  }
  flush();
  return out;
}

/**
 * Blocos suportados: título (#..######), parágrafo (quebra de linha preservada),
 * citação (>), lista (-, * ou 1.) com checkbox (- [ ] / - [x]), bloco de código
 * (```lang) e régua (---). Sem tabela, sem HTML cru, sem aninhamento.
 */
export function parseMarkdown(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  let i = 0;

  const flushPara = () => {
    if (!para.length) return;
    blocks.push({ kind: 'paragraph', inlines: parseInline(para.join('\n')) });
    para = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    const fence = line.match(/^\s*```(\w*)\s*$/);
    if (fence) {
      flushPara();
      const lang = fence[1] ?? '';
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1; // fecha a cerca (ou engole o fim do texto)
      blocks.push({ kind: 'code', lang, text: code.join('\n') });
      continue;
    }

    if (!line.trim()) {
      flushPara();
      i += 1;
      continue;
    }

    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushPara();
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    const heading = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (heading) {
      flushPara();
      blocks.push({ kind: 'heading', level: heading[1].length, inlines: parseInline(heading[2].trim()) });
      i += 1;
      continue;
    }

    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushPara();
      blocks.push({ kind: 'quote', inlines: parseInline(quote[1]) });
      i += 1;
      continue;
    }

    const item = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/);
    if (item) {
      flushPara();
      let rest = item[2];
      let task = false;
      let done = false;
      const box = rest.match(/^\[( |x|X)\]\s*(.*)$/);
      if (box) {
        task = true;
        done = box[1].toLowerCase() === 'x';
        rest = box[2];
      }
      blocks.push({
        kind: 'item',
        ordered: /^\d/.test(item[1]),
        task,
        done,
        inlines: parseInline(rest),
      });
      i += 1;
      continue;
    }

    para.push(line);
    i += 1;
  }

  flushPara();
  return blocks;
}
