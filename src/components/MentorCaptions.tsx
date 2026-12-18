import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Captions, ChevronDown } from 'lucide-react';
import { captionPhrases } from '../utils/mentorCaptions';

const sizeKey = 'bnv_caption_large';

interface MentorCaptionsProps {
  text: string;
  speaker: 'user' | 'mentor';
  streaming: boolean;
  getProgress?: () => number | null;
  reducedMotion: boolean;
}

// Mount a new instance per message to reset following and the reading position.
export function MentorCaptions({ text, speaker, streaming, getProgress, reducedMotion }: MentorCaptionsProps) {
  const [large, setLarge] = useState(() => {
    try {
      return localStorage.getItem(sizeKey) === '1';
    } catch {
      return false;
    }
  });
  const [following, setFollowing] = useState(true);
  const [active, setActive] = useState(-1);
  const viewport = useRef<HTMLDivElement>(null);
  const targetTop = useRef(0);
  const phrases = useMemo(() => streaming ? [] : captionPhrases(text), [streaming, text]);

  useEffect(() => {
    if (!getProgress || streaming || phrases.length < 2 || reducedMotion ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setActive(-1);
      return;
    }
    const update = () => {
      const progress = getProgress();
      setActive(progress === null ? -1 : phrases.findIndex(p => progress < p.end));
    };
    update();
    const timer = window.setInterval(update, 100);
    return () => window.clearInterval(timer);
  }, [getProgress, streaming, phrases, reducedMotion]);

  useLayoutEffect(() => {
    const box = viewport.current;
    if (!box || !following) return;
    const follow = () => {
      const current = box.querySelector<HTMLElement>('.current-phrase');
      const line = parseFloat(getComputedStyle(box).lineHeight);
      if (streaming) {
        box.scrollTop = box.scrollHeight;
      } else if (current) {
        const top = Math.floor(current.offsetTop / line) * line;
        if (top < box.scrollTop - 1 || top + current.offsetHeight > box.scrollTop + box.clientHeight + 1) {
          box.scrollTop = top;
        }
      } else {
        // Resizing the keyboard or type should never leave a half-line at the top.
        box.scrollTop = Math.round(box.scrollTop / line) * line;
      }
      targetTop.current = box.scrollTop;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(box);
    return () => observer.disconnect();
  }, [text, streaming, active, large, following]);

  return (
    <div className="caption-panel">
      <div className="flex min-h-11 items-center gap-2 text-xs font-bold text-[#705019]">
        <Captions aria-hidden="true" className="h-5 w-5 shrink-0" />
        <span>{speaker === 'user' ? 'You' : 'Mentor'}</span>
        <div className="ml-auto flex items-center">
          {!following && (streaming || active !== -1) && (
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-1 px-2"
              onClick={() => setFollowing(true)}
            >
              <ChevronDown className="h-4 w-4" />
              {streaming ? 'Latest' : 'Follow'}
            </button>
          )}
          <button
            type="button"
            aria-pressed={large}
            aria-label="Large captions"
            className="inline-flex h-11 min-w-11 items-center justify-center rounded-full font-serif text-base aria-pressed:bg-[#FCE6AE]"
            onClick={() => {
              setLarge(!large);
              try {
                localStorage.setItem(sizeKey, large ? '0' : '1');
              } catch {
                // The control still works when storage is unavailable.
              }
            }}
          >
            Aa
          </button>
        </div>
      </div>
      <div
        ref={viewport}
        className="caption-text relative overflow-y-auto overscroll-contain"
        data-large={large}
        tabIndex={0}
        role="region"
        aria-label={speaker === 'user' ? 'Your captions' : 'Mentor captions'}
        onScroll={event => {
          const el = event.currentTarget;
          if (Math.abs(el.scrollTop - targetTop.current) > 2) {
            setFollowing(streaming && el.scrollHeight - el.scrollTop - el.clientHeight <= 3);
          }
        }}
      >
        <p aria-live="polite" aria-atomic="false">
          {streaming ? text : phrases.map((p, i) => (
            <span key={i} className={i === active ? 'current-phrase' : undefined}>{p.text}</span>
          ))}
        </p>
      </div>
    </div>
  );
}
