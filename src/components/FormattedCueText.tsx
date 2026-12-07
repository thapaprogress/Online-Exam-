import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface FormattedCueTextProps {
  text: string;
  largeText?: boolean;
}

function renderInlineSegments(line: string): React.ReactNode[] {
  // Split on **bold**, `inline code`, or [Source N] safely using React nodes only
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[Source\s+\d+\])/g;
  const parts = line.split(tokenRegex);

  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#F8FAFC]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[#0B0F17] border border-white/[0.1] px-1.5 py-0.5 font-mono text-[0.86em] text-[#93C5FD]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (/^\[Source\s+\d+\]$/.test(part)) {
      return (
        <span
          key={idx}
          className="font-mono text-[11px] font-medium text-[#60A5FA] mx-0.5"
        >
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard errors in restricted frames
    }
  };

  return (
    <div className="rounded-lg border border-white/[0.1] bg-[#070B12] overflow-hidden my-2">
      <div className="flex items-center justify-between px-3.5 py-1.5 border-b border-white/[0.08] bg-[#0D1320]">
        <span className="font-mono text-[11px] uppercase tracking-wider text-[#94A3B8]">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-[11px] text-[#94A3B8] hover:text-white transition-colors"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[#16A34A]" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copy code
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto font-mono text-[13px] leading-[1.58] text-[#E2E8F0]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

const LEAD_IN_REGEX = /^\*\*(Say First|Direct Answer|Opening Hook|Lead-in):\*\*\s*(.*)$/i;

type ParsedBlock =
  | { type: 'code'; language: string; code: string }
  | { type: 'text'; lines: string[] };

function parseBlocks(text: string): ParsedBlock[] {
  const rawLines = text.split(/\r?\n/);
  const blocks: ParsedBlock[] = [];
  let inCode = false;
  let codeLang = '';
  let codeLines: string[] = [];
  let textLines: string[] = [];

  const flushText = () => {
    if (textLines.length > 0) {
      blocks.push({ type: 'text', lines: textLines });
      textLines = [];
    }
  };

  const flushCode = () => {
    blocks.push({ type: 'code', language: codeLang, code: codeLines.join('\n') });
    codeLang = '';
    codeLines = [];
  };

  for (const line of rawLines) {
    const fenceMatch = line.trim().match(/^```([a-zA-Z0-9_+#.-]*)\s*$/);
    if (fenceMatch) {
      if (!inCode) {
        flushText();
        inCode = true;
        codeLang = fenceMatch[1] || '';
      } else {
        flushCode();
        inCode = false;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
    } else {
      textLines.push(line);
    }
  }

  if (inCode && codeLines.length > 0) {
    // Still streaming an open fenced code block
    flushCode();
  } else {
    flushText();
  }

  return blocks;
}

export function FormattedCueText({ text, largeText = false }: FormattedCueTextProps) {
  const blocks = parseBlocks(text);

  return (
    <div
      className={`space-y-3 text-[#E2E8F0] ${
        largeText ? 'text-[18.5px] leading-[1.72]' : 'text-[15.5px] leading-[1.64]'
      }`}
    >
      {blocks.map((block, blockIdx) => {
        if (block.type === 'code') {
          return <CodeBlock key={`code-${blockIdx}`} language={block.language} code={block.code} />;
        }

        return (
          <React.Fragment key={`text-${blockIdx}`}>
            {block.lines.map((rawLine, index) => {
              const trimmed = rawLine.trim();
              if (!trimmed) return null;

              const leadMatch = trimmed.match(LEAD_IN_REGEX);
              if (leadMatch) {
                const label = leadMatch[1];
                const body = leadMatch[2] || '';
                return (
                  <div
                    key={`${blockIdx}-${index}`}
                    className="rounded-lg border border-[#3B82F6]/30 bg-[#0B0F17]/85 px-4 py-3.5 space-y-1.5"
                  >
                    <div className="font-mono text-[11px] font-medium uppercase tracking-wider text-[#60A5FA]">
                      {label}
                    </div>
                    <p
                      className={`font-medium text-[#F8FAFC] ${
                        largeText ? 'text-[19.5px] leading-[1.65]' : 'text-[16px] leading-[1.58]'
                      }`}
                    >
                      {renderInlineSegments(body)}
                    </p>
                  </div>
                );
              }

              const isBullet = /^[-*•]\s+/.test(trimmed);
              if (isBullet) {
                const content = trimmed.replace(/^[-*•]\s+/, '');
                return (
                  <div key={`${blockIdx}-${index}`} className="flex items-start gap-3 pl-1">
                    <span
                      aria-hidden="true"
                      className={`shrink-0 rounded-full bg-[#60A5FA] ${
                        largeText ? 'mt-3 h-1.5 w-1.5' : 'mt-2.5 h-1.5 w-1.5'
                      }`}
                    />
                    <p className="flex-1 text-[#E2E8F0]">{renderInlineSegments(content)}</p>
                  </div>
                );
              }

              return (
                <p key={`${blockIdx}-${index}`} className="text-[#E2E8F0]">
                  {renderInlineSegments(trimmed)}
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
}
