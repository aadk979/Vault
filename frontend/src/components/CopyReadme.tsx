'use client';

import { useState } from 'react';
import { Check, ClipboardCopy } from 'lucide-react';

/**
 * "Copy for AI" button. Copies a compact, self-contained Markdown digest of the
 * page (`markdown`) so a developer can paste the whole reference into an LLM in
 * one shot. Drop it into a docs page hero.
 */
export function CopyReadme({ markdown }: { markdown: string }) {
  const [copied, setCopied] = useState(false);
  function copy() {
    navigator.clipboard.writeText(markdown).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      onClick={copy}
      style={{ marginTop: 22, gap: 7 }}
      aria-label="Copy a compact README of this page for AI use"
    >
      {copied ? <Check size={15} strokeWidth={2.4} /> : <ClipboardCopy size={15} strokeWidth={1.9} />}
      {copied ? 'Copied for AI' : 'Copy all for AI'}
    </button>
  );
}
