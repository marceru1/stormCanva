import { useMemo, type ReactNode } from 'react';
import { backend } from './platform.ts';
import { parseMarkdown, type Block, type Inline } from './markdown.ts';

/** Segmentos inline → elementos React (texto do usuário nunca vira HTML). */
function inlineNodes(inlines: Inline[]): ReactNode[] {
  return inlines.map((seg, i) => {
    switch (seg.kind) {
      case 'strong':
        return <strong key={i}>{seg.text}</strong>;
      case 'em':
        return <em key={i}>{seg.text}</em>;
      case 'del':
        return <del key={i}>{seg.text}</del>;
      case 'code':
        return <code key={i}>{seg.text}</code>;
      case 'link':
        return (
          <a
            key={i}
            className="md-link"
            href={seg.href}
            title={seg.href}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void backend?.openExternal(seg.href);
            }}
          >
            {seg.text}
          </a>
        );
      default:
        return <span key={i}>{seg.text}</span>;
    }
  });
}

type ListGroup = { ordered: boolean; items: Extract<Block, { kind: 'item' }>[] };

/** Renderiza o markdown de um cartão. Só leitura: editar é no texto cru. */
export function MarkdownView({ text }: { text: string }) {
  const groups = useMemo(() => {
    const blocks = parseMarkdown(text);
    const out: (Block | ListGroup)[] = [];
    let list: ListGroup | null = null;
    for (const block of blocks) {
      if (block.kind === 'item') {
        if (!list || list.ordered !== block.ordered) {
          list = { ordered: block.ordered, items: [] };
          out.push(list);
        }
        list.items.push(block);
        continue;
      }
      list = null;
      out.push(block);
    }
    return out;
  }, [text]);

  return (
    <div className="md">
      {groups.map((block, i) => {
        if ('items' in block) {
          const Tag = block.ordered ? 'ol' : 'ul';
          return (
            <Tag key={i}>
              {block.items.map((item, j) => (
                <li key={j} className={item.task ? 'md-task' : undefined}>
                  {item.task && <span className={`md-box${item.done ? ' is-done' : ''}`}>{item.done ? '☑' : '☐'}</span>}
                  <span className={item.done ? 'md-done' : undefined}>{inlineNodes(item.inlines)}</span>
                </li>
              ))}
            </Tag>
          );
        }
        switch (block.kind) {
          case 'heading': {
            const Tag = `h${block.level}` as 'h1';
            return <Tag key={i}>{inlineNodes(block.inlines)}</Tag>;
          }
          case 'quote':
            return <blockquote key={i}>{inlineNodes(block.inlines)}</blockquote>;
          case 'code':
            return (
              <pre key={i} className="md-code">
                <code>{block.text}</code>
              </pre>
            );
          case 'hr':
            return <hr key={i} />;
          default:
            return <p key={i}>{inlineNodes(block.inlines)}</p>;
        }
      })}
    </div>
  );
}
