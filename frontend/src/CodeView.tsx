import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import hljs from 'highlight.js/lib/core';
import typescript from 'highlight.js/lib/languages/typescript';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import go from 'highlight.js/lib/languages/go';
import python from 'highlight.js/lib/languages/python';
import bash from 'highlight.js/lib/languages/bash';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import sql from 'highlight.js/lib/languages/sql';
import markdown from 'highlight.js/lib/languages/markdown';
import plaintext from 'highlight.js/lib/languages/plaintext';
import 'highlight.js/styles/atom-one-light.css';
import {
  CODE_LANGUAGES,
  FALLBACK_LANGUAGE,
  codeLineCount,
  languageLabel,
  normalizeLanguage,
  shouldHighlight,
} from './codeLang.ts';

// Só os módulos necessários: importar `highlight.js` inteiro traria ~190
// linguagens para um app que precisa caber num exe pequeno.
// O módulo `xml` também cobre HTML (não existe um módulo `html` separado).
hljs.registerLanguage('typescript', typescript);
hljs.registerLanguage('javascript', javascript);
hljs.registerLanguage('json', json);
hljs.registerLanguage('go', go);
hljs.registerLanguage('python', python);
hljs.registerLanguage('bash', bash);
hljs.registerLanguage('xml', xml);
hljs.registerLanguage('css', css);
hljs.registerLanguage('sql', sql);
hljs.registerLanguage('markdown', markdown);
// plaintext é o fallback: precisa existir para `hljs.highlight` não lançar.
hljs.registerLanguage(FALLBACK_LANGUAGE, plaintext);

type Props = {
  code: string;
  language: string;
  title?: string;
  editing: boolean;
  onCommitCode: (code: string) => void;
  onLanguageChange: (language: string) => void;
  onExitEditing: () => void;
};

// clique no seletor/botão não deve arrastar o cartão
const stopPointer = (e: ReactPointerEvent) => e.stopPropagation();

export function CodeView({
  code,
  language,
  title,
  editing,
  onCommitCode,
  onLanguageChange,
  onExitEditing,
}: Props) {
  const lang = normalizeLanguage(language);
  const highlightable = shouldHighlight(code);

  // useMemo por (code, language): trocar a linguagem ou sair da edição não
  // re-highlighta o mesmo texto.
  const html = useMemo(() => {
    if (!highlightable) return null;
    try {
      // hljs.highlight devolve HTML com o código de entrada já escapado
      // (entidades &lt; &gt; &amp;): é por isso que o dangerouslySetInnerHTML
      // abaixo é seguro, ao contrário de qualquer outro ponto do app.
      return hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
    } catch {
      return hljs.highlight(code, { language: FALLBACK_LANGUAGE }).value;
    }
  }, [code, lang, highlightable]);

  const [copied, setCopied] = useState(false);
  const copyTimer = useRef(0);

  const areaRef = useRef<HTMLTextAreaElement>(null);
  // rascunho alimentado por onInput: fonte da verdade do commit, mesmo quando
  // o textarea já desmontou antes do efeito de `editing` rodar.
  const draftRef = useRef('');
  const editingRef = useRef(false);

  const readCode = () => areaRef.current?.value ?? draftRef.current;

  // Commit central: qualquer caminho que tire do modo edição (clique no fundo,
  // outro elemento, troca de quadro, menu) passa por aqui. Mesmo padrão do
  // texto do cartão em ElementView.tsx: não depender do blur do browser.
  useEffect(() => {
    if (editing) {
      editingRef.current = true;
      draftRef.current = code;
      return;
    }
    if (!editingRef.current) return;
    editingRef.current = false;
    onCommitCode(readCode());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  // Desmonte enquanto edita (troca de quadro, remoção): comita o rascunho.
  const commitRef = useRef(onCommitCode);
  commitRef.current = onCommitCode;
  useEffect(
    () => () => {
      if (!editingRef.current) return;
      editingRef.current = false;
      commitRef.current(readCode());
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    if (!editing) return;
    const node = areaRef.current;
    if (!node) return;
    node.focus();
    const end = node.value.length;
    node.setSelectionRange(end, end);
  }, [editing]);

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);

  const exit = () => {
    // sai da edição; o efeito acima (editing -> false) comita o rascunho.
    if (editingRef.current) {
      draftRef.current = readCode();
      editingRef.current = false;
      onCommitCode(draftRef.current);
    }
    onExitEditing();
  };

  const copy = async () => {
    // se o blur do textarea ainda não re-renderizou, copia o rascunho visível
    const text = areaRef.current?.value ?? code;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1200);
    } catch (err) {
      console.error('[mesa] não consegui copiar', err);
    }
  };

  return (
    <div className="code-face">
      <div className="code-head">
        <select
          className="code-lang"
          value={lang}
          onPointerDown={stopPointer}
          onChange={(e) => onLanguageChange(e.target.value)}
          title="Linguagem do código"
          aria-label="Linguagem do código"
        >
          {lang === FALLBACK_LANGUAGE && (
            <option value={FALLBACK_LANGUAGE}>{languageLabel(FALLBACK_LANGUAGE)}</option>
          )}
          {CODE_LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>

        {title ? (
          <span className="code-title" title={title}>
            {title}
          </span>
        ) : null}

        <button className="code-copy" onPointerDown={stopPointer} onClick={() => void copy()}>
          {copied ? 'copiado' : 'copiar'}
        </button>
      </div>

      <div className="code-body">
        <pre className="code-pre">
          {html !== null ? (
            // eslint-disable-next-line react/no-danger -- hljs escapa o código de entrada
            <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            <code className="hljs code-plain">{code}</code>
          )}
        </pre>

        {!editing && !code && <span className="code-empty">cole ou escreva o código…</span>}

        {!editing && !highlightable && (
          <span className="code-warn">
            {codeLineCount(code)} linhas · destaque desligado acima de 2000
          </span>
        )}

        {editing && (
          <textarea
            ref={areaRef}
            className="code-edit"
            defaultValue={code}
            spellCheck={false}
            wrap="off"
            onPointerDown={stopPointer}
            onInput={(e) => {
              draftRef.current = e.currentTarget.value;
            }}
            onBlur={(e) => {
              // caminho complementar (clique fora do canvas); idempotente
              draftRef.current = e.currentTarget.value;
              if (!editingRef.current) return;
              editingRef.current = false;
              onCommitCode(draftRef.current);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
                e.preventDefault();
                exit();
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
