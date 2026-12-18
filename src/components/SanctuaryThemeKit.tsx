import { memo, type ReactNode } from 'react';
import { BrandMark } from './BrandMark';

/** Delicate olive branch tucking into the left or right edge of the cream parchment sheet */
export const OliveSprig = memo(function OliveSprig({
  side,
  className = '',
}: {
  side: 'left' | 'right';
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 96"
      fill="none"
      aria-hidden="true"
      className={`pointer-events-none select-none ${
        side === 'right' ? '-scale-x-100' : ''
      } ${className}`}
    >
      <path
        d="M4 92 C14 68 24 44 46 14"
        stroke="#5A6B33"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Left-facing leaves */}
      <path
        d="M14 70 C4 62 2 50 12 44 C19 52 19 62 14 70 Z"
        fill="#708440"
        stroke="#4D5C2B"
        strokeWidth="1"
      />
      <path
        d="M24 48 C14 40 13 28 24 23 C30 31 30 41 24 48 Z"
        fill="#7E9448"
        stroke="#4D5C2B"
        strokeWidth="1"
      />
      <path
        d="M36 28 C29 20 31 10 40 6 C44 14 43 22 36 28 Z"
        fill="#89A050"
        stroke="#4D5C2B"
        strokeWidth="1"
      />
      {/* Right-facing leaves */}
      <path
        d="M17 65 C28 62 39 66 42 74 C32 76 23 73 17 65 Z"
        fill="#667A39"
        stroke="#4D5C2B"
        strokeWidth="1"
      />
      <path
        d="M27 45 C38 41 49 44 53 52 C43 55 34 52 27 45 Z"
        fill="#7B9146"
        stroke="#4D5C2B"
        strokeWidth="1"
      />
      <path
        d="M38 26 C47 22 57 24 60 31 C52 34 44 32 38 26 Z"
        fill="#8CA253"
        stroke="#4D5C2B"
        strokeWidth="1"
      />
      {/* Small warm olive fruit */}
      <ellipse cx="26" cy="57" rx="3.2" ry="4.5" transform="rotate(-18 26 57)" fill="#96A856" stroke="#51612C" strokeWidth="0.9" />
    </svg>
  );
});

/** Curved golden brush-stroke underline beneath Lora serif headlines */
export const GoldFlourish = memo(function GoldFlourish({ className = 'w-40' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 220 16"
      fill="none"
      aria-hidden="true"
      className={`mx-auto block ${className}`}
    >
      <path
        d="M8 12 Q110 1 212 10"
        stroke="url(#goldFlourishGrad)"
        strokeWidth="4.5"
        strokeLinecap="round"
      />
      <defs>
        <linearGradient id="goldFlourishGrad" x1="8" y1="8" x2="212" y2="8" gradientUnits="userSpaceOnUse">
          <stop stopColor="#E6A122" stopOpacity="0.4" />
          <stop offset="0.3" stopColor="#EEAC2B" />
          <stop offset="0.7" stopColor="#F5C045" />
          <stop offset="1" stopColor="#E6A122" stopOpacity="0.3" />
        </linearGradient>
      </defs>
    </svg>
  );
});

/** Crisp cream storybook speech bubble next to mentor */
export const StorybookSpeechBubble = memo(function StorybookSpeechBubble({
  text,
  tailDirection = 'left',
  className = '',
}: {
  text: string;
  tailDirection?: 'left' | 'bottom';
  className?: string;
}) {
  return (
    <div
      className={`animate-sheet-enter relative rounded-[26px] border-[1.5px] border-[#4A3B22] bg-[#FFF9EB] px-4 py-2.5 text-center shadow-[0_10px_26px_rgba(24,20,10,0.24)] ${className}`}
    >
      <p className="font-serif text-[13px] font-medium italic leading-snug text-[#1D1810] sm:text-sm">
        {text}
      </p>
      {tailDirection === 'left' && (
        <span
          aria-hidden="true"
          className="absolute -left-2 bottom-4 h-3.5 w-3.5 rotate-45 border-b-[1.5px] border-l-[1.5px] border-[#4A3B22] bg-[#FFF9EB]"
        />
      )}
      {tailDirection === 'bottom' && (
        <span
          aria-hidden="true"
          className="absolute -bottom-2 left-1/2 h-3.5 w-3.5 -translate-x-1/2 rotate-45 border-b-[1.5px] border-r-[1.5px] border-[#4A3B22] bg-[#FFF9EB]"
        />
      )}
    </div>
  );
});

/** Illuminated cream parchment sheet with optional left & right olive sprigs */
export const ParchmentSheet = memo(function ParchmentSheet({
  children,
  showSprigs = true,
  className = '',
}: {
  children: ReactNode;
  showSprigs?: boolean;
  className?: string;
}) {
  return (
    <div className={`parchment-sheet animate-sheet-enter sheet-body relative rounded-[26px] sm:rounded-[30px] ${className}`}>
      {showSprigs && (
        <>
          <OliveSprig
            side="left"
            className="absolute -left-0.5 top-8 h-10 w-5 opacity-70 sm:top-10 sm:h-18 sm:w-12"
          />
          <OliveSprig
            side="right"
            className="absolute -right-0.5 top-8 h-10 w-5 opacity-70 sm:top-10 sm:h-18 sm:w-12"
          />
        </>
      )}
      <div className="relative z-10">{children}</div>
    </div>
  );
});

/** Centered Bible Nova Voice header over olive canopy matching all mockups */
export function TopBrandBar({
  rightSlot,
  leftSlot,
}: {
  rightSlot?: ReactNode;
  leftSlot?: ReactNode;
}) {
  return (
    <div className="relative z-20 flex min-h-11 items-center justify-between gap-1 px-1">
      <div className="min-w-[44px]">{leftSlot}</div>
      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <BrandMark size={28} />
        <span aria-hidden="true" className="h-5 w-px bg-[#F6EFDF]/55" />
        <span className="font-sans text-[clamp(15px,4.6vw,18px)] font-bold tracking-tight whitespace-nowrap text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.5)]">
          Bible Nova Voice
        </span>
      </div>
      <div className="flex min-w-[44px] justify-end">{rightSlot}</div>
    </div>
  );
}

export type StorybookIconName =
  | 'bible_glow'
  | 'sprout'
  | 'dove'
  | 'praying_hands'
  | 'crown'
  | 'sunrise_cross'
  | 'cairn_stones'
  | 'storm_cloud'
  | 'olive_branch'
  | 'signpost'
  | 'question_bible'
  | 'mountains_sun'
  | 'plus'
  | 'target'
  | 'graduation'
  | 'heart'
  | 'compass';

/** Warm storybook-illustrated vector icons matching the mockup option tiles & study cards */
export function StorybookIcon({
  name,
  className = 'h-9 w-9',
}: {
  name: StorybookIconName;
  className?: string;
}) {
  switch (name) {
    case 'bible_glow':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M24 8v4M15 11l2 3M33 11l-2 3M10 18l3 1M38 18l-3 1" stroke="#E29E20" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M8 22c5-2 11-1 16 3 5-4 11-5 16-3v15c-5-2-11-1-16 3-5-4-11-5-16-3V22Z" fill="#FFF4D1" stroke="#2D2315" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M24 25v15" stroke="#2D2315" strokeWidth="2" />
          <path d="M12 27c3-.5 6 0 8 1.5M36 27c-3-.5-6 0-8 1.5M12 32c3-.5 6 0 8 1.5M36 32c-3-.5-6 0-8 1.5" stroke="#B68B3A" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'sprout':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <ellipse cx="24" cy="39" rx="12" ry="3.5" fill="#7D5838" stroke="#2D2315" strokeWidth="1.8" />
          <path d="M24 38V22" stroke="#3F6E2A" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M24 25C15 24 11 17 13 11c7 0 13 5 11 14Z" fill="#7FB14B" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
          <path d="M24 23c9-1 13-8 11-14-7 0-13 5-11 14Z" fill="#9BC85C" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      );
    case 'dove':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M10 30c6 5 18 5 25-2 3-3 4-7 3-11-3 2-6 2-8 1 0-5-4-9-9-10 0 5-2 8-5 10-4-1-8 0-10 3 4 1 6 4 4 9Z" fill="#FFFDF7" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
          <circle cx="33" cy="21" r="1.4" fill="#2D2315" />
          <path d="M37 21l5-3" stroke="#5A7A32" strokeWidth="2" strokeLinecap="round" />
          <ellipse cx="42" cy="17" rx="3" ry="1.8" transform="rotate(-25 42 17)" fill="#7EA147" stroke="#2D2315" strokeWidth="1.2" />
        </svg>
      );
    case 'praying_hands':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M24 7v4M15 10l2 3M33 10l-2 3M11 17l3 1M37 17l-3 1" stroke="#E29E20" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M24 15l-7 15-4 8h9l2-8V15Z" fill="#F2C08D" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
          <path d="M24 15l7 15 4 8h-9l-2-8V15Z" fill="#E6AF7A" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
          <path d="M12 38h24" stroke="#5A7EA6" strokeWidth="4" strokeLinecap="round" />
        </svg>
      );
    case 'crown':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M24 8v4M14 11l2 3M34 11l-2 3" stroke="#E29E20" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M10 35l-2-15 10 7 6-11 6 11 10-7-2 15H10Z" fill="#F6C348" stroke="#2D2315" strokeWidth="2.2" strokeLinejoin="round" />
          <rect x="10" y="34" width="28" height="4" rx="2" fill="#E29E20" stroke="#2D2315" strokeWidth="2" />
        </svg>
      );
    case 'sunrise_cross':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M11 36c4-5 9-7 13-7s9 2 13 7" fill="#FBE08B" />
          <path d="M24 12v22M17 19h14" stroke="#B67115" strokeWidth="3.4" strokeLinecap="round" />
          <path d="M8 38c6-4 11-5 16-5s10 1 16 5" stroke="#2D2315" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M13 16l2 2M35 16l-2 2M10 25h3M35 25h3" stroke="#E29E20" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
    case 'cairn_stones':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <ellipse cx="24" cy="37" rx="14" ry="5" fill="#B7A98B" stroke="#2D2315" strokeWidth="2" />
          <ellipse cx="24" cy="29" rx="10.5" ry="4.4" fill="#C9BC9E" stroke="#2D2315" strokeWidth="2" />
          <ellipse cx="24" cy="22" rx="7.5" ry="3.8" fill="#DBD0B6" stroke="#2D2315" strokeWidth="2" />
          <ellipse cx="24" cy="16" rx="4.5" ry="2.8" fill="#EAE2CD" stroke="#2D2315" strokeWidth="2" />
        </svg>
      );
    case 'storm_cloud':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M14 29h21a7 7 0 0 0 1-13.9A9.5 9.5 0 0 0 17.6 13a7.5 7.5 0 0 0-3.6 16Z" fill="#7D8590" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
          <path d="M25 24l-5 9h5l-3 8 9-11h-5l3-6h-4Z" fill="#F8CA46" stroke="#2D2315" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      );
    case 'olive_branch':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M11 39C18 30 26 21 37 11" stroke="#53682C" strokeWidth="2.4" strokeLinecap="round" />
          <ellipse cx="18" cy="24" rx="5" ry="2.8" transform="rotate(-45 18 24)" fill="#7E9B47" stroke="#2D2315" strokeWidth="1.5" />
          <ellipse cx="27" cy="17" rx="5" ry="2.8" transform="rotate(-45 27 17)" fill="#8CAB50" stroke="#2D2315" strokeWidth="1.5" />
          <ellipse cx="29" cy="29" rx="5" ry="2.8" transform="rotate(20 29 29)" fill="#73903F" stroke="#2D2315" strokeWidth="1.5" />
          <circle cx="22" cy="31" r="3" fill="#9BB357" stroke="#2D2315" strokeWidth="1.4" />
        </svg>
      );
    case 'signpost':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M24 10v30" stroke="#7A5230" strokeWidth="3.5" strokeLinecap="round" />
          <path d="M12 15h20l5 4-5 4H12v-8Z" fill="#D59E5C" stroke="#2D2315" strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M36 25H16l-5 4 5 4h20v-8Z" fill="#C48947" stroke="#2D2315" strokeWidth="1.8" strokeLinejoin="round" />
        </svg>
      );
    case 'question_bible':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M21 14a3.5 3.5 0 1 1 5.6 2.8c-1.2.9-2.1 1.6-2.1 3.2" stroke="#D98B14" strokeWidth="3" strokeLinecap="round" />
          <circle cx="24.5" cy="23.5" r="1.7" fill="#D98B14" />
          <path d="M9 28c5-2 10-1 15 2.5C29 27 34 26 39 28v11c-5-2-10-1-15 2.5C19 38 14 37 9 39V28Z" fill="#FFF4D1" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      );
    case 'mountains_sun':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <circle cx="24" cy="18" r="7" fill="#F8C84A" />
          <path d="M24 7v3M14 11l2 2M34 11l-2 2M10 19h3M35 19h3" stroke="#E59F22" strokeWidth="2" strokeLinecap="round" />
          <path d="M6 38l11-15 7 9 6-8 12 14H6Z" fill="#63783E" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
          <path d="M19 38c3-4 6-6 9-6" stroke="#F8E7B9" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
    case 'plus':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M24 13v22M13 24h22" stroke="#2D2315" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
      );
    case 'target':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <circle cx="23" cy="25" r="12" stroke="#8C5B14" strokeWidth="2.4" />
          <circle cx="23" cy="25" r="7" stroke="#8C5B14" strokeWidth="2.2" />
          <circle cx="23" cy="25" r="2.6" fill="#C97F10" />
          <path d="M23 25l13-13M31 12h5v5" stroke="#2D2315" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'graduation':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M8 21l16-8 16 8-16 8-16-8Z" fill="#F5CB62" stroke="#2D2315" strokeWidth="2" strokeLinejoin="round" />
          <path d="M14 25v8c0 3 5 5 10 5s10-2 10-5v-8" stroke="#2D2315" strokeWidth="2" strokeLinecap="round" />
          <path d="M38 22v10" stroke="#8C5B14" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    case 'heart':
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <path d="M24 38s-12-7.5-14-16c-1.4-5.7 3-10 8-10 3 0 5 1.8 6 4 1-2.2 3-4 6-4 5 0 9.4 4.3 8 10-2 8.5-14 16-14 16Z" fill="#FCE29C" stroke="#2D2315" strokeWidth="2.2" strokeLinejoin="round" />
        </svg>
      );
    case 'compass':
    default:
      return (
        <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
          <circle cx="24" cy="24" r="14" fill="#FFF4D1" stroke="#2D2315" strokeWidth="2.2" />
          <path d="M30 18l-4 9-9 4 4-9 9-4Z" fill="#E6A122" stroke="#2D2315" strokeWidth="1.8" strokeLinejoin="round" />
          <circle cx="24" cy="24" r="2" fill="#2D2315" />
        </svg>
      );
  }
}
