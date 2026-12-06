import React from 'react';

interface FormattedCueTextProps {
  text: string;
  largeText?: boolean;
}

function renderInlineSegments(line: string): React.ReactNode[] {
  // Split on **bold** or [Source N] safely using React nodes only
  const tokenRegex = /(\*\*[^*]+\*\*|\[Source\s+\d+\])/g;
  const parts = line.split(tokenRegex);

  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#F8FAFC]">
          {part.slice(2, -2)}
        </strong>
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

const LEAD_IN_REGEX = /^\*\*(Say First|Direct Answer|Opening Hook|Lead-in):\*\*\s*(.*)$/i;

export function FormattedCueText({ text, largeText = false }: FormattedCueTextProps) {
  const lines = text.split(/\r?\n/);

  return (
    <div
      className={`space-y-3 text-[#E2E8F0] ${
        largeText ? 'text-[18.5px] leading-[1.72]' : 'text-[15.5px] leading-[1.64]'
      }`}
    >
      {lines.map((rawLine, index) => {
        const trimmed = rawLine.trim();
        if (!trimmed) return null;

        const leadMatch = trimmed.match(LEAD_IN_REGEX);
        if (leadMatch) {
          const label = leadMatch[1];
          const body = leadMatch[2] || '';
          return (
            <div
              key={index}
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
            <div key={index} className="flex items-start gap-3 pl-1">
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
          <p key={index} className="text-[#E2E8F0]">
            {renderInlineSegments(trimmed)}
          </p>
        );
      })}
    </div>
  );
}
