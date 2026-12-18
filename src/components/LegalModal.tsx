import { X } from 'lucide-react';
import { GoldFlourish } from './SanctuaryThemeKit';

export type LegalDocType = 'terms' | 'privacy' | 'disclaimer' | 'about' | null;

export function LegalModal({
  doc,
  onClose,
}: {
  doc: LegalDocType;
  onClose: () => void;
}) {
  if (!doc) return null;

  const titles: Record<Exclude<LegalDocType, null>, string> = {
    terms: 'Terms of Use',
    privacy: 'Privacy Policy',
    disclaimer: 'AI Companion Disclaimer',
    about: 'About Bible Nova Voice',
  };

  return (
    <div
      className="safe-sides fixed inset-0 z-50 flex items-end justify-center bg-[#181E12]/65 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
    >
      <div className="parchment-sheet pb-safe flex max-h-[min(88dvh,calc(100dvh-var(--safe-top)))] w-full max-w-2xl flex-col rounded-t-[30px] text-[#1D1810] sm:rounded-[30px]">
        <div className="flex items-center justify-between border-b border-[#D5C39C] px-6 py-4">
          <div>
            <h2 id="legal-modal-title" className="font-serif text-xl font-bold text-[#1D1810]">
              {titles[doc]}
            </h2>
            <GoldFlourish className="mx-0 mt-1 w-24" />
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#C6B892] bg-[#FFFDF7] text-[#3E3628] hover:border-[#8D7F5A] hover:text-[#1D1810]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 text-sm leading-relaxed text-[#3E3628]">
          {doc === 'terms' && (
            <>
              <p>
                Welcome to <strong className="text-[#1D1810]">Bible Nova Voice</strong>. By creating an account or using the service, you agree to use this AI Bible companion respectfully for personal Scripture exploration, reflection, and prayer support.
              </p>
              <p>
                <strong className="text-[#1D1810]">AI Companion Nature:</strong> Bible Nova Voice is an artificial intelligence software companion. It is not a divine figure, pastor, priest, licensed counselor, or medical provider.
              </p>
              <p>
                <strong className="text-[#1D1810]">Subscriptions:</strong> Paid subscriptions grant unlimited 5-minute Talk sessions and unlimited Guided Bible Study sessions while active. Subscriptions are billed through Google Play and can be canceled anytime in your Google Play account settings. You always retain access to your saved Spiritual Journal entries even after a subscription ends.
              </p>
            </>
          )}

          {doc === 'privacy' && (
            <>
              <p>
                Your privacy and spiritual reflections are handled with care. Bible Nova Voice processes your spoken or typed input strictly to deliver real-time AI responses during your session.
              </p>
              <p>
                <strong className="text-[#1D1810]">Audio Handling:</strong> Raw microphone audio is streamed or transcribed for your active turn and is not retained in application storage by default.
              </p>
              <p>
                <strong className="text-[#1D1810]">Transcripts &amp; Journal Control:</strong> You decide whether conversation transcripts are saved in your Spiritual Journal via Privacy &amp; Data settings. When transcript saving is disabled, conversation turns are not persisted. You may export all your account data as JSON or permanently delete your account at any time.
              </p>
            </>
          )}

          {doc === 'disclaimer' && (
            <>
              <p>
                Bible Nova Voice is an AI-powered Bible study and reflection companion—not God, Jesus Christ, the Holy Spirit, a prophet, or an ordained minister.
              </p>
              <p>
                Exact Bible quotations are grounded in the public-domain World English Bible (WEB) and clearly labeled with their translation. Reflections and practical applications are AI-generated to help you think and study, and they never replace real-world faith communities, pastoral care, medical treatment, or professional mental health counseling.
              </p>
              <p>
                If you are experiencing a crisis, abuse, or thoughts of self-harm, please reach out immediately to emergency services, a trusted loved one, or a local crisis helpline (such as 988 in the United States and Canada).
              </p>
            </>
          )}

          {doc === 'about' && (
            <>
              <p className="font-serif text-base font-bold text-[#1D1810]">
                Find peace. Grow in faith.
              </p>
              <p>
                Bible Nova Voice was created as a calm, Scripture-centered companion for meaningful daily reflection, guided Bible study, and unhurried moments of prayer.
              </p>
              <p>
                Explore God’s Word, one conversation at a time—across welcoming Christian traditions and grounded in the World English Bible (Public Domain).
              </p>
            </>
          )}
        </div>

        <div className="border-t border-[#D5C39C] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="btn-gold-gloss h-12 w-full rounded-full text-sm font-bold"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
