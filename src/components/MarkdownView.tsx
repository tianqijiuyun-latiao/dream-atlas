import React from 'react';

interface MarkdownViewProps {
  content: string;
}

export type MarkdownBlock =
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'hr' }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'quote'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'paragraph'; lines: string[] };

const HEADING_RE = /^(#{1,6})\s*(.*)$/;
const HR_RE = /^(\*\*\*+|---+|___+)\s*$/;
const UL_RE = /^\s*[-*•]\s+(.*)$/;
const UL_BARE_RE = /^\s*[-*•]\s*$/;
const OL_RE = /^\s*\d+\.\s+(.*)$/;
const OL_BARE_RE = /^\s*\d+\.\s*$/;

function isBlockStarter(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('```')) return true;
  if (/^#{1,6}(\s|$)/.test(trimmed)) return true;
  if (trimmed.startsWith('>')) return true;
  if (UL_RE.test(line) || UL_BARE_RE.test(line)) return true;
  if (OL_RE.test(line) || OL_BARE_RE.test(line)) return true;
  if (HR_RE.test(trimmed)) return true;
  return false;
}

/**
 * Pure block parser with a strict loop-progress invariant (`i > prevI`)
 * so partial/malformed streaming Markdown chunks (e.g. `"### "`, `"- "`,
 * unclosed code fences) can never trigger an infinite loop or OOM.
 */
export function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const prevI = i;
    const line = lines[i];
    const trimmed = line.trim();

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        i += 1;
      }
      blocks.push({ kind: 'code', lang, code: codeLines.join('\n') });
      continue;
    }

    // Blank line
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(trimmed)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // Headings (`#` .. `######`, including incomplete streaming `"### "`)
    if (/^#{1,6}(\s|$)/.test(trimmed)) {
      const headingMatch = trimmed.match(HEADING_RE);
      const level = headingMatch ? Math.min(4, headingMatch[1].length) : 1;
      const headingText = headingMatch ? headingMatch[2].trim() : '';
      if (headingText) {
        blocks.push({ kind: 'heading', level, text: headingText });
      }
      i += 1;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ kind: 'quote', lines: quoteLines });
      continue;
    }

    // Unordered list
    if (UL_RE.test(line) || UL_BARE_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && (UL_RE.test(lines[i]) || UL_BARE_RE.test(lines[i]))) {
        const text = lines[i].replace(/^\s*[-*•]\s*/, '');
        if (text.trim()) {
          items.push(text);
        }
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ kind: 'ul', items });
      }
      continue;
    }

    // Ordered list
    if (OL_RE.test(line) || OL_BARE_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && (OL_RE.test(lines[i]) || OL_BARE_RE.test(lines[i]))) {
        const text = lines[i].replace(/^\s*\d+\.\s*/, '');
        if (text.trim()) {
          items.push(text);
        }
        i += 1;
      }
      if (items.length > 0) {
        blocks.push({ kind: 'ol', items });
      }
      continue;
    }

    // Paragraph (gather contiguous normal lines)
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockStarter(lines[i])) {
      paraLines.push(lines[i]);
      i += 1;
    }

    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', lines: paraLines });
    }

    // Mandatory forward-progress guard
    if (i <= prevI) {
      i = prevI + 1;
    }
  }

  return blocks;
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|《[^》]+》)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={key++} className="md-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('《') && token.endsWith('》')) {
      nodes.push(
        <span key={key++} className="md-book-ref">
          {token}
        </span>
      );
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

const MarkdownViewInner: React.FC<MarkdownViewProps> = ({ content }) => {
  const blocks = React.useMemo(() => parseMarkdownBlocks(content), [content]);

  return (
    <div className="md-root">
      {blocks.map((block, idx) => {
        switch (block.kind) {
          case 'code':
            return (
              <pre key={idx} className="md-code-block">
                {block.lang && <div className="md-code-lang">{block.lang}</div>}
                <code>{block.code}</code>
              </pre>
            );
          case 'hr':
            return <hr key={idx} className="md-hr" />;
          case 'heading':
            return (
              <div key={idx} className={`md-h md-h${block.level}`}>
                {renderInline(block.text)}
              </div>
            );
          case 'quote':
            return (
              <blockquote key={idx} className="md-quote">
                {block.lines.map((ql, qIdx) => (
                  <div key={qIdx}>{renderInline(ql)}</div>
                ))}
              </blockquote>
            );
          case 'ul':
            return (
              <ul key={idx} className="md-list">
                {block.items.map((it, itIdx) => (
                  <li key={itIdx}>{renderInline(it)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={idx} className="md-list">
                {block.items.map((it, itIdx) => (
                  <li key={itIdx}>{renderInline(it)}</li>
                ))}
              </ol>
            );
          case 'paragraph':
            return (
              <p key={idx} className="md-p">
                {block.lines.map((pl, pIdx) => (
                  <React.Fragment key={pIdx}>
                    {pIdx > 0 && <br />}
                    {renderInline(pl)}
                  </React.Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
};

export const MarkdownView = React.memo(MarkdownViewInner);
