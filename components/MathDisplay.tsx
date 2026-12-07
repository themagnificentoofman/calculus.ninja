'use client';

import { useMemo } from 'react';
import { normalizeMath, renderMath, renderAnswerEntry } from '@/lib/render-math.mjs';

interface MathDisplayProps {
  math: string;
  block?: boolean;
  answerEntry?: boolean;
}

export function MathDisplay({ math, block = false, answerEntry = false }: MathDisplayProps) {
  const source = answerEntry ? math : normalizeMath(math);
  const html = useMemo(() => {
    try {
      // Render the complete expression. Splitting around \\text{...} can sever
      // fractions, nested groups, environments, or paired \\left / \\right.
      return answerEntry ? renderAnswerEntry(source, block) : renderMath(source, block);
    } catch {
      return null;
    }
  }, [source, block, answerEntry]);

  // Old saved games can contain unsupported LaTeX. Keep their content visible
  // as escaped React text, and recover automatically when the formula changes.
  if (html === null) {
    const readableSource = /[\u0000-\u001f\u007f]/.test(source) ? JSON.stringify(source).slice(1, -1) : source;
    return <span className="math-source whitespace-pre-wrap break-words font-mono text-sm" role="note" aria-label="Formula shown as source">{answerEntry&&<span className="mb-2 block font-sans text-amber-200">This expression cannot be previewed yet. Check incomplete groups or unsupported commands. Your source is unchanged.</span>}{readableSource}</span>;
  }
  return <span className={`math-display max-w-full min-w-0 overflow-x-auto overflow-y-hidden ${block ? 'block' : 'inline-block align-middle'}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
