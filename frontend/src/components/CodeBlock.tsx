'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';

/**
 * Lightweight, language-agnostic tokenizer for the code samples in the docs
 * (a mix of TypeScript, bash/curl, JSON and pseudo-REST). It emits the same
 * .c/.k/.s/.f/.a spans the dark theme already styles in globals.css, so callers
 * can just pass a raw `code` string and get color — no per-call hand-markup.
 *
 *   .c comment   .k keyword   .a await/async   .s string·number·bool   .f call
 */
const TOKEN = new RegExp(
  [
    '(#[^\\n]*|(?<!:)\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/)', // 1 comments (# … // … /* */), but not ://
    '(`(?:\\\\.|[^`\\\\])*`|\'(?:\\\\.|[^\'\\\\])*\'|"(?:\\\\.|[^"\\\\])*")', // 2 strings
    '\\b(await|async)\\b', // 3 await/async (blue)
    '\\b(const|let|var|function|return|import|from|export|default|new|try|catch|throw|if|else|void|class|extends|typeof|interface|type)\\b', // 4 keywords (purple)
    '\\b(true|false|null|undefined)\\b', // 5 literals (orange)
    '(?<![\\w.])(\\d+(?:\\.\\d+)?)(?![\\w.])', // 6 numbers (orange), skipping IP/version fragments
    '\\.([A-Za-z_$][\\w$]*)(?=\\s*\\()', // 7 .method( call (green)
  ].join('|'),
  'g',
);

function highlight(code: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(code))) {
    if (m.index > last) out.push(code.slice(last, m.index));
    if (m[1]) out.push(<span key={key++} className="c">{m[1]}</span>);
    else if (m[2]) out.push(<span key={key++} className="s">{m[2]}</span>);
    else if (m[3]) out.push(<span key={key++} className="a">{m[3]}</span>);
    else if (m[4]) out.push(<span key={key++} className="k">{m[4]}</span>);
    else if (m[5]) out.push(<span key={key++} className="s">{m[5]}</span>);
    else if (m[7]) {
      // The leading dot is plain; only the method name is colored.
      out.push('.');
      out.push(<span key={key++} className="f">{m[7]}</span>);
    } else out.push(<span key={key++} className="s">{m[0]}</span>); // 6 number
    last = TOKEN.lastIndex;
  }
  if (last < code.length) out.push(code.slice(last));
  return out;
}

/**
 * Monospace code block with a copy button. `code` is the raw text copied to the
 * clipboard and, by default, syntax-highlighted on render. Pass pre-highlighted
 * JSX `children` to override the tokenizer for a specific block.
 */
export function CodeBlock({ code, children, lang }: { code: string; children?: ReactNode; lang?: string }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }
  return (
    <div className="codeblock">
      <button className="code-copy" onClick={copy} aria-label="Copy code">{copied ? 'Copied' : 'Copy'}</button>
      {lang && <div className="c" style={{ marginBottom: 8, fontSize: 11 }}>{lang}</div>}
      <pre>{children ?? highlight(code)}</pre>
    </div>
  );
}
