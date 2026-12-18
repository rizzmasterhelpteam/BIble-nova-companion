import { memo, useState } from 'react';
import { BookOpen, Check, ChevronDown, ChevronUp, Copy } from 'lucide-react';
import type { ScriptureReference } from '../../shared/types';

export interface ScriptureCardProps {
  scripture: ScriptureReference;
  compact?: boolean;
  variant?: 'dark' | 'parchment';
}

export const ScriptureCard = memo(function ScriptureCard({
  scripture,
  compact = false,
  variant = 'parchment',
}: ScriptureCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const formatted = `${scripture.reference} (${scripture.translation})\n"${scripture.text}"`;
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  };

  const isParchment = variant === 'parchment';

  return (
    <article
      className={`rounded-2xl border transition-colors ${
        isParchment
          ? 'border-[#D9A74A]/65 bg-[#FFFBF0] text-[#1D1810] shadow-[0_6px_18px_rgba(32,24,10,0.1)]'
          : 'border-[#546346] bg-[#1F271B]/90 text-[#F6EFDF]'
      } ${compact ? 'p-3.5' : 'p-4 sm:p-5'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <BookOpen
              className={`h-4 w-4 shrink-0 ${isParchment ? 'text-[#B87714]' : 'text-[#F3C55A]'}`}
              aria-hidden="true"
            />
            <h4
              className={`font-serif text-sm font-bold sm:text-base ${
                isParchment ? 'text-[#1D1810]' : 'text-[#F6EFDF]'
              }`}
            >
              {scripture.reference}
            </h4>
          </div>
          <p
            className={`mt-0.5 text-xs font-medium ${
              isParchment ? 'text-[#6A5C44]' : 'text-[#C2BBA9]'
            }`}
          >
            {scripture.translation}
            {!scripture.isExactQuote && ' · Paraphrase'}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`Copy ${scripture.reference}`}
            className={`inline-flex h-11 w-11 items-center justify-center rounded-xl transition-colors ${
              isParchment
                ? 'text-[#5A4D38] hover:bg-[#EBD5A0]/50 hover:text-[#1D1810]'
                : 'text-[#C2BBA9] hover:bg-[#414B39]/50 hover:text-[#F6EFDF]'
            }`}
          >
            {copied ? <Check className="h-4 w-4 text-[#4C7A2D]" /> : <Copy className="h-4 w-4" />}
          </button>

          {scripture.context && scripture.context.length > 1 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-label={expanded ? `Collapse ${scripture.reference}` : `Expand ${scripture.reference}`}
              className={`inline-flex h-11 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                isParchment
                  ? 'text-[#7C5312] hover:bg-[#EBD5A0]/50 hover:text-[#1D1810]'
                  : 'text-[#F3C55A] hover:bg-[#414B39]/50'
              }`}
            >
              <span>{expanded ? 'Less' : 'Context'}</span>
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      </div>

      <blockquote
        className={`mt-2.5 font-serif leading-relaxed ${
          compact ? 'text-sm' : 'text-[15px] sm:text-base'
        } ${isParchment ? 'text-[#2B2216]' : 'text-[#F6EFDF]/95'}`}
      >
        {scripture.isExactQuote ? `“${scripture.text}”` : scripture.text}
      </blockquote>

      {expanded && scripture.context && scripture.context.length > 0 && (
        <div
          className={`mt-3 space-y-1.5 border-t pt-3 text-xs leading-relaxed ${
            isParchment
              ? 'border-[#D9A74A]/35 text-[#4B4030]'
              : 'border-[#414B39] text-[#C2BBA9]'
          }`}
        >
          <p className={`font-semibold ${isParchment ? 'text-[#9B6310]' : 'text-[#F3C55A]'}`}>
            Surrounding passage ({scripture.translation})
          </p>
          {scripture.context.map((line) => (
            <p key={line} className="font-serif">
              {line}
            </p>
          ))}
        </div>
      )}
    </article>
  );
});
