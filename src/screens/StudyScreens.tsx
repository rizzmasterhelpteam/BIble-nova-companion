import { useScreenState } from '../hooks/useScreenState';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Mic,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  selectMentorActionForTurn,
  type ConversationMessage,
  type CustomStudyConfig,
  type EnvironmentMeta,
  type MentorAction,
  type PublicUser,
  type ScriptureReference,
  type StudyFeedbackResponse,
  type StudyModeId,
} from '../../shared/types';
import { AudioWaveform } from '../components/AudioWaveform';
import { MentorAvatar } from '../components/MentorAvatar';
import {
  GoldFlourish,
  OliveSprig,
  ParchmentSheet,
  StorybookIcon,
  StorybookSpeechBubble,
  type StorybookIconName,
} from '../components/SanctuaryThemeKit';
import { ScriptureCard } from '../components/ScriptureCard';
import { api, ApiError } from '../services/api';
import { MentorAudioPlayer } from '../services/MentorAudioPlayer';
import { TurnAudioRecorder, type RecordedClip } from '../services/TurnAudioRecorder';

type StudyPhase = 'hub' | 'configure' | 'session' | 'feedback';

interface StudyCardMeta {
  id: Exclude<StudyModeId, 'custom_study'>;
  title: string;
  shortDesc: string;
  description: string;
  icon: StorybookIconName;
  iconBg: string;
}

const BUILTIN_STUDIES: StudyCardMeta[] = [
  {
    id: 'understand_passage',
    title: 'Understand a Bible Passage',
    shortDesc: 'Explore a verse or chapter in depth.',
    description:
      'Walk step by step through a chapter or verse—exploring who wrote it, what it meant, and how it speaks today.',
    icon: 'bible_glow',
    iconBg: 'bg-[#FCE5A6]',
  },
  {
    id: 'peace_difficult_times',
    title: 'Peace in Difficult Times',
    shortDesc: "Find comfort and guidance in Scripture.",
    description:
      'Bring anxiety, grief, or uncertainty into a calm, Scripture-grounded conversation without pressure.',
    icon: 'mountains_sun',
    iconBg: 'bg-[#FDF0C5]',
  },
  {
    id: 'prayer_together',
    title: 'Prayer Together',
    shortDesc: 'Follow a guided prayer study.',
    description:
      'Practice simple, heartfelt prayer together around gratitude, family, strength, forgiveness, or guidance.',
    icon: 'praying_hands',
    iconBg: 'bg-[#E4EFFA]',
  },
  {
    id: 'living_faith',
    title: 'Living Your Faith',
    shortDesc: "Apply God's Word to your everyday life.",
    description:
      'Apply biblical wisdom to relationships, patience, work, and daily decisions—with optional roleplay practice.',
    icon: 'sprout',
    iconBg: 'bg-[#EAF3D2]',
  },
];

const QUICK_PASSAGES = [
  'Psalm 23:1-3',
  'Philippians 4:6-7',
  'John 14:27',
  'Proverbs 3:5-6',
  'Romans 8:28',
  'Matthew 11:28-30',
];

const PRAYER_TOPICS = [
  'Gratitude',
  'Strength',
  'Peace',
  'Family',
  'Forgiveness',
  'Guidance',
  'Personal prayer request',
];

const LIVING_TOPICS = [
  'Forgiveness and grace in a strained relationship',
  'Patience and gentleness during conflict',
  'Honesty and wisdom in everyday work',
  'Trusting God when facing an uncertain decision',
  'Caring for others without burning out',
];

const CUSTOM_EXAMPLES: Array<CustomStudyConfig> = [
  {
    title: 'The Peace of Psalm 23',
    topic: 'What does it mean that the Lord restores the soul in busy seasons?',
    passage: 'Psalm 23:1-3',
    depth: 'balanced',
    personalContext: 'Looking for practical rhythms of rest during a demanding month.',
  },
  {
    title: 'Forgiving Without Forgetting Wisdom',
    topic: 'How does Scripture teach us to forgive while maintaining healthy boundaries?',
    passage: 'Ephesians 4:32',
    depth: 'deep',
    personalContext: 'Wanting both compassion and clarity in family conversations.',
  },
  {
    title: 'Beginning a Gentle Prayer Habit',
    topic: 'How can I build a simple five-minute daily prayer practice?',
    passage: 'Philippians 4:6-7',
    depth: 'gentle',
    personalContext: 'Often distracted in the morning and want something realistic.',
  },
];

const FEATURED_FALLBACK: ScriptureReference = {
  reference: 'Psalm 119:105',
  book: 'Psalm',
  chapter: 119,
  verseStart: 105,
  verseEnd: 105,
  text: 'Your word is a lamp to my feet, and a light for my path.',
  translation: 'WEB',
  isExactQuote: true,
  validated: true,
};

const STUDY_FEATURED_REFS = [
  'Psalm 119:105',
  'Psalm 23:1-3',
  'Philippians 4:6-7',
  'Proverbs 3:5-6',
  'John 14:27',
];

const STUDY_TAP_WHISPERS = [
  'Tap again for another verse to meditate on.',
  'Let Scripture unfold at a peaceful pace.',
  'Every chapter opens new light when read slowly.',
  'Bring your questions — we will study together.',
];

export function StudyScreens({
  user,
  onRequireSubscription,
  onJournalSaved,
}: {
  user: PublicUser;
  environment: EnvironmentMeta;
  onRequireSubscription: (message?: string) => void;
  onJournalSaved: () => void;
}) {
  const [phase, setPhase] = useScreenState<StudyPhase>('hub');
  useScreenScroll(phase);
  const [featuredVerse, setFeaturedVerse] = useState<ScriptureReference>(FEATURED_FALLBACK);
  const [featuredIdx, setFeaturedIdx] = useState(0);
  const [studyWhisper, setStudyWhisper] = useState<string | null>(null);
  const [selectedMode, setSelectedMode] = useState<StudyModeId>('understand_passage');
  const whisperTimerRef = useRef<number | null>(null);

  // Configuration state
  const [passageInput, setPassageInput] = useState('Psalm 23:1-3');
  const [passagePreview, setPassagePreview] = useState<ScriptureReference | null>(null);
  const previewRequest = useRef(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [passageLookupError, setPassageLookupError] = useState<string | null>(null);
  const [prayerTopic, setPrayerTopic] = useState('Peace');
  const [livingTopic, setLivingTopic] = useState(LIVING_TOPICS[0]);
  const [roleplayEnabled, setRoleplayEnabled] = useState(false);
  const [customConfig, setCustomConfig] = useState<CustomStudyConfig>({
    title: '',
    topic: '',
    passage: '',
    depth: 'balanced',
    personalContext: '',
  });

  // Active study session state
  const [studyTitle, setStudyTitle] = useState('Bible Study');
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [activeScriptures, setActiveScriptures] = useState<ScriptureReference[]>([]);
  const [reflectionQuestion, setReflectionQuestion] = useState('');
  const [practicalNote, setPracticalNote] = useState('');
  const [mentorAction, setMentorAction] = useState<MentorAction>('teach');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ttsRetryText, setTtsRetryText] = useState<string | null>(null);
  const [speakerMuted, setSpeakerMuted] = useState(!user.preferences.spokenReplies);
  const [isSpeakingAudio, setIsSpeakingAudio] = useState(false);

  // Voice recording clip review
  const [isRecording, setIsRecording] = useState(false);
  const [recordedClip, setRecordedClip] = useState<RecordedClip | null>(null);
  const [transcribing, setTranscribing] = useState(false);

  // Feedback state
  const [feedback, setFeedback] = useState<StudyFeedbackResponse | null>(null);
  const [loadingFeedback, setLoadingFeedback] = useState(false);
  const [userNotes, setUserNotes] = useState('');
  const [savingJournal, setSavingJournal] = useState(false);
  const [savedToJournal, setSavedToJournal] = useState(false);

  const playerRef = useRef<MentorAudioPlayer | null>(null);
  const recorderRef = useRef<TurnAudioRecorder | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    void api
      .lookupScripture(STUDY_FEATURED_REFS[featuredIdx] || 'Psalm 119:105')
      .then((res) => {
        if (active && res.passage) setFeaturedVerse(res.passage);
      })
      .catch(() => {
        // Keep verified WEB fallback
      });
    return () => {
      active = false;
    };
  }, [featuredIdx]);

  useEffect(() => {
    return () => {
      if (whisperTimerRef.current) window.clearTimeout(whisperTimerRef.current);
    };
  }, []);

  const handleStudyMentorTap = useCallback(() => {
    setFeaturedIdx((prev) => {
      const next = (prev + 1) % STUDY_FEATURED_REFS.length;
      setStudyWhisper(STUDY_TAP_WHISPERS[next % STUDY_TAP_WHISPERS.length]);
      return next;
    });
    if (whisperTimerRef.current) window.clearTimeout(whisperTimerRef.current);
    whisperTimerRef.current = window.setTimeout(() => setStudyWhisper(null), 3800);
  }, []);

  useEffect(() => {
    const player = new MentorAudioPlayer((playing) => {
      setIsSpeakingAudio(playing);
    });
    player.setVolume(user.preferences.playbackVolume);
    player.setMuted(!user.preferences.spokenReplies);
    playerRef.current = player;
    recorderRef.current = new TurnAudioRecorder();
    const stopWhenHidden = () => {
      if (!document.hidden) return;
      recorderRef.current?.discard();
      setIsRecording(false);
    };
    document.addEventListener('visibilitychange', stopWhenHidden);

    return () => {
      document.removeEventListener('visibilitychange', stopWhenHidden);
      recorderRef.current?.discard();
      player.dispose();
    };
  }, []);

  useEffect(() => {
    playerRef.current?.setVolume(user.preferences.playbackVolume);
  }, [user.preferences.playbackVolume]);

  useEffect(() => {
    // Only advance the transcript. Scrolling an end marker also moves the page.
    const transcript = messagesRef.current;
    transcript?.scrollTo({
      top: transcript.scrollHeight,
      behavior: user.preferences.reducedMotion ? 'auto' : 'smooth',
    });
  }, [messages, sending, user.preferences.reducedMotion]);

  const getMentorRms = useCallback(() => playerRef.current?.getRmsEnergy() || 0, []);
  const getMicEnergy = useCallback(
    () => (isRecording ? recorderRef.current?.getInputLevel() || 0 : 0),
    [isRecording]
  );

  const handleLookupPreview = async (query: string) => {
    const request = ++previewRequest.current;
    setPassageLookupError(null);
    setPassagePreview(null);
    setPreviewLoading(Boolean(query.trim()));
    if (!query.trim()) return;
    try {
      const res = await api.lookupScripture(query.trim());
      if (request === previewRequest.current) setPassagePreview(res.passage);
    } catch {
      if (request !== previewRequest.current) return;
      setPassageLookupError(
        'That exact reference is not in the bundled quick-preview list, but you can still study it together.'
      );
    } finally {
      if (request === previewRequest.current) setPreviewLoading(false);
    }
  };

  const openModeConfigurator = (mode: StudyModeId) => {
    setError(null);
    setSelectedMode(mode);
    setPhase('configure');
    if (mode === 'understand_passage') {
      void handleLookupPreview(passageInput);
    }
  };

  const sendStudyTurn = async (
    text: string,
    currentHistory: ConversationMessage[],
    overrideConfig?: {
      mode: StudyModeId;
      passage?: string;
      prayerTopic?: string;
      livingTopic?: string;
      roleplayEnabled?: boolean;
      customStudy?: CustomStudyConfig;
    }
  ) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    const mode = overrideConfig?.mode ?? selectedMode;
    setError(null);
    setTtsRetryText(null);
    playerRef.current?.interrupt();

    const userMsg: ConversationMessage = {
      id: `su_${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...currentHistory, userMsg];
    setMessages(nextHistory);
    setSending(true);
    setMentorAction('thoughtful');

    try {
      const turn = await api.studyTurn({
        message: trimmed,
        studyMode: mode,
        history: currentHistory,
        passage:
          mode === 'understand_passage'
            ? overrideConfig?.passage ?? passageInput
            : mode === 'custom_study'
              ? (overrideConfig?.customStudy ?? customConfig).passage
              : undefined,
        prayerTopic: mode === 'prayer_together' ? overrideConfig?.prayerTopic ?? prayerTopic : undefined,
        livingTopic: mode === 'living_faith' ? overrideConfig?.livingTopic ?? livingTopic : undefined,
        roleplayEnabled:
          mode === 'living_faith' ? overrideConfig?.roleplayEnabled ?? roleplayEnabled : undefined,
        customStudy: mode === 'custom_study' ? overrideConfig?.customStudy ?? customConfig : undefined,
        includeAudio: user.preferences.spokenReplies && !speakerMuted,
      });

      const mentorMsg: ConversationMessage = {
        id: `sm_${Date.now()}`,
        role: 'mentor',
        text: turn.spokenReply,
        timestamp: new Date().toISOString(),
        scriptureReferences: turn.scriptureReferences,
        mentorAction: turn.mentorAction,
      };
      setMessages((prev) => [...prev, mentorMsg]);
      setReflectionQuestion(turn.reflectionQuestion);
      setPracticalNote(turn.practicalApplication);
      setMentorAction(
        selectMentorActionForTurn({
          text: turn.spokenReply,
          explicitAction: turn.mentorAction,
          studyMode: mode,
        })
      );

      const turnRefs = Array.isArray(turn?.scriptureReferences) ? turn.scriptureReferences : [];
      if (turnRefs.length > 0) {
        setActiveScriptures((prev) => {
          const merged = [...prev];
          for (const ref of turnRefs) {
            if (!merged.some((r) => r.reference === ref.reference)) {
              merged.unshift(ref);
            }
          }
          return merged.slice(0, 4);
        });
      }

      if (turn.audioBase64 && !speakerMuted) {
        await playerRef.current?.playWavBase64(turn.audioBase64, turn.audioMimeType || 'audio/wav');
      } else if (turn.ttsError && user.preferences.spokenReplies && !speakerMuted) {
        setTtsRetryText(turn.spokenReply);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onRequireSubscription(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to reach your Bible mentor right now.');
    } finally {
      setSending(false);
    }
  };

  const handleBeginStudy = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!user.entitlement.active) {
      onRequireSubscription('An active subscription is required to start guided Bible studies.');
      return;
    }
    if (selectedMode === 'custom_study') {
      if (!customConfig.title.trim() || !customConfig.topic.trim()) {
        setError('Please enter a study title and topic or question.');
        return;
      }
    }

    let computedTitle = 'Guided Bible Study';
    let openingMessage = '';
    if (selectedMode === 'understand_passage') {
      const ref = passageInput.trim() || 'Psalm 23:1-3';
      computedTitle = `Study: ${ref}`;
      openingMessage = `Please guide me through ${ref}. Explain its context, meaning, and one gentle reflection question to start.`;
    } else if (selectedMode === 'peace_difficult_times') {
      computedTitle = 'Peace in Difficult Times';
      openingMessage =
        'I would like to spend time in Scripture for peace during a difficult or uncertain season.';
    } else if (selectedMode === 'prayer_together') {
      computedTitle = `Prayer Together: ${prayerTopic}`;
      openingMessage = `Let us pray together about ${prayerTopic.toLowerCase()}. Please share a grounding verse and guide our prayer.`;
    } else if (selectedMode === 'living_faith') {
      computedTitle = 'Living Your Faith';
      openingMessage = roleplayEnabled
        ? `Let us practice living out my faith around "${livingTopic}" using a gentle interactive scenario.`
        : `Let us explore biblical wisdom for "${livingTopic}".`;
    } else {
      computedTitle = customConfig.title.trim();
      openingMessage = `I would like to begin my custom study "${customConfig.title.trim()}" on: ${customConfig.topic.trim()}${
        customConfig.passage?.trim() ? ` (Passage: ${customConfig.passage.trim()})` : ''
      }.`;
    }

    setStudyTitle(computedTitle);
    setMessages([]);
    setActiveScriptures(passagePreview && selectedMode === 'understand_passage' ? [passagePreview] : []);
    setReflectionQuestion('');
    setPracticalNote('');
    setFeedback(null);
    setSavedToJournal(false);
    setUserNotes('');
    setDraft('');
    setError(null);
    setPhase('session');

    await sendStudyTurn(openingMessage, [], {
      mode: selectedMode,
      passage: passageInput,
      prayerTopic,
      livingTopic,
      roleplayEnabled,
      customStudy: customConfig,
    });
  };

  const handleSendDraft = async (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    await sendStudyTurn(text, messages);
  };

  const handleToggleRecording = async () => {
    setError(null);
    if (isRecording) {
      setIsRecording(false);
      const clip = await recorderRef.current?.stop();
      if (clip) {
        setRecordedClip(clip);
      }
      return;
    }

    try {
      playerRef.current?.interrupt();
      if (recordedClip) {
        URL.revokeObjectURL(recordedClip.previewUrl);
        setRecordedClip(null);
      }
      const recorder = recorderRef.current;
      if (!recorder) return;
      await recorder.start();
      if (!recorder.isRecording()) return;
      setIsRecording(true);
      setMentorAction('lean_in');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Microphone access was not granted. You can type your response below.'
      );
    }
  };

  const handleDiscardClip = () => {
    if (recordedClip) {
      URL.revokeObjectURL(recordedClip.previewUrl);
      setRecordedClip(null);
    }
  };

  const handleTranscribeClip = async () => {
    if (!recordedClip) return;
    setTranscribing(true);
    setError(null);
    try {
      const res = await api.transcribeAudio(recordedClip.audioBase64, recordedClip.mimeType);
      URL.revokeObjectURL(recordedClip.previewUrl);
      setRecordedClip(null);
      if (res.transcript.trim()) {
        setDraft((prev) => `${prev ? `${prev} ` : ''}${res.transcript.trim()}`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onRequireSubscription(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to transcribe audio right now.');
    } finally {
      setTranscribing(false);
    }
  };

  const handleRetryTts = async () => {
    if (!ttsRetryText) return;
    try {
      const res = await api.synthesizeTts(ttsRetryText);
      if (res.audioBase64) {
        setTtsRetryText(null);
        await playerRef.current?.playWavBase64(res.audioBase64, res.mimeType || 'audio/wav');
      }
    } catch {
      // Keep retry button available
    }
  };

  const handleGetSpiritualInsight = async () => {
    if (messages.length === 0) return;
    playerRef.current?.interrupt();
    setLoadingFeedback(true);
    setError(null);
    try {
      const res = await api.studyFeedback({
        studyMode: selectedMode,
        studyTitle,
        history: messages,
      });
      setFeedback(res);
      setPhase('feedback');
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        onRequireSubscription(err.message);
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to generate spiritual insight right now.');
    } finally {
      setLoadingFeedback(false);
    }
  };

  const handleSaveAndFinish = async () => {
    if (!feedback || savingJournal) return;
    setSavingJournal(true);
    setError(null);
    try {
      await api.saveJournal({
        title: feedback.suggestedTitle || studyTitle,
        sessionType: 'study',
        studyMode: selectedMode,
        guidanceStyle: user.preferences.guidanceStyle,
        summary: `${feedback.keyTeaching} ${feedback.whatYouUnderstood}`.trim(),
        scriptureReferences:
          Array.isArray(feedback.relevantScripture) && feedback.relevantScripture.length > 0
            ? feedback.relevantScripture
            : activeScriptures,
        takeaway: feedback.practicalApplication,
        reflectionPrompt: feedback.reflectionPrompt,
        userNotes,
        messages: user.preferences.saveTranscripts ? messages : [],
      });
      setSavedToJournal(true);
      onJournalSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save study to journal.');
    } finally {
      setSavingJournal(false);
    }
  };

  // ==================== STUDY HUB (Matches cea7e55b Mockup 1:1) ====================
  if (phase === 'hub') {
    return (
      <div className="mx-auto flex w-full max-w-[500px] flex-col lg:max-w-[600px] lg:pb-4">
        {/* Storybook Sky Header flanked by olive sprigs — luminous readability over any environment */}
        <header className="relative z-10 mx-auto rounded-3xl bg-[radial-gradient(ellipse_at_center,rgba(255,248,225,0.95)_0%,rgba(255,248,225,0.74)_56%,rgba(255,248,225,0)_88%)] px-3 py-1 text-center sm:px-6 sm:py-2.5">
          <div className="inline-flex items-center justify-center gap-1.5">
            <OliveSprig side="left" className="h-9 w-7 -rotate-45 opacity-95 drop-shadow" />
            <h1 className="font-serif text-[28px] font-bold leading-none text-[#1D1810] sm:text-[40px]">
              Bible Study
            </h1>
            <OliveSprig side="right" className="h-9 w-7 rotate-45 opacity-95 drop-shadow" />
          </div>
          <GoldFlourish className="mt-1 w-36" />
          <p className="mt-1 text-sm font-semibold text-[#1D1810] drop-shadow-[0_1px_4px_rgba(255,248,225,0.95)]">
            Explore Scripture in guided sessions.
          </p>
        </header>

        {/* Mentor on Left + Cream Scripture Verse Card on Right */}
        <div className="relative z-10 -mb-5 flex items-end justify-between gap-1 sm:gap-4">
          <div className="relative w-[46%] shrink-0 sm:w-52">
            {studyWhisper && (
              <div className="pointer-events-none absolute -top-12 left-1 z-30 w-44">
                <StorybookSpeechBubble text={studyWhisper} tailDirection="bottom" />
              </div>
            )}
            <MentorAvatar
              action={studyWhisper ? 'approve' : 'hero'}
              interactive={true}
              onTapReaction={handleStudyMentorTap}
              reducedMotion={user.preferences.reducedMotion}
              size="medium"
              className="study-mentor"
            />
          </div>

          <div className="relative mb-6 min-w-0 flex-1 rounded-[22px] border-[1.5px] border-[#D8C59A] bg-[#FFF8E8]/96 px-2 py-2.5 sm:px-3.5 text-center shadow-[0_12px_28px_rgba(30,22,8,0.2)]">
            <OliveSprig
              side="right"
              className="absolute -right-2 -top-4 h-10 w-8 rotate-12 opacity-90"
            />
            <blockquote className="font-serif text-[13.5px] font-semibold italic leading-snug text-[#1D1810] sm:text-[15px]">
              “{featuredVerse.text}”
            </blockquote>
            <div className="mt-2 flex items-center justify-center gap-1.5">
              <span aria-hidden="true" className="h-px w-4 bg-[#C5A464]" />
              <span className="rounded-full bg-[#F2CA6E] px-2.5 py-0.5 text-[10.5px] font-bold tracking-wider text-[#261D0D] uppercase">
                {featuredVerse.reference}
              </span>
              <span aria-hidden="true" className="h-px w-4 bg-[#C5A464]" />
            </div>
          </div>
        </div>

        {/* Parchment Container with 5 Stacked Study Rows */}
        <ParchmentSheet showSprigs={false} className="z-20 p-2.5 sm:p-4">
          <div className="space-y-1.5 sm:space-y-2">
            {BUILTIN_STUDIES.map((study) => (
              <button
                key={study.id}
                type="button"
                onClick={() => openModeConfigurator(study.id)}
                className="parchment-tile flex min-h-[60px] w-full items-center gap-2 rounded-[18px] px-2.5 py-1.5 sm:gap-3 sm:py-2.5 text-left"
              >
                <span
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:h-12 sm:w-12 ${study.iconBg}`}
                >
                  <StorybookIcon name={study.icon} className="h-9 w-9" />
                </span>
                <span aria-hidden="true" className="h-9 w-px bg-[#D7C7A0]" />
                <div className="min-w-0 flex-1">
                  <h2 className="font-serif text-base font-bold leading-tight text-[#1D1810] sm:text-[18px]">
                    {study.title}
                  </h2>
                  <p className="mt-0.5 text-xs leading-snug text-[#4B4132]">
                    {study.shortDesc}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#3E3628]" />
              </button>
            ))}

            {/* 5th Dashed Card: Create Your Own Study */}
            <button
              type="button"
              onClick={() => openModeConfigurator('custom_study')}
              className="flex min-h-[60px] w-full items-center gap-2 rounded-[18px] border-2 border-dashed border-[#8E8765] bg-[#FFFDF7]/92 px-2.5 py-1.5 sm:gap-3 sm:py-2.5 text-left transition-all hover:border-[#D99216] hover:bg-[#FFF8E4]"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:h-12 sm:w-12 bg-[#EAEAB8]">
                <StorybookIcon name="plus" className="h-8 w-8" />
              </span>
              <span aria-hidden="true" className="h-9 w-px bg-[#D7C7A0]" />
              <div className="min-w-0 flex-1">
                <h2 className="font-serif text-base font-bold leading-tight text-[#1D1810] sm:text-[18px]">
                  Create Your Own Study
                </h2>
                <p className="mt-0.5 text-xs leading-snug text-[#4B4132]">
                  Choose your own topic, passage, or question.
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[#3E3628]" />
            </button>
          </div>
        </ParchmentSheet>
      </div>
    );
  }

  // ==================== STUDY CONFIGURATOR ====================
  if (phase === 'configure') {
    const modeInfo = BUILTIN_STUDIES.find((s) => s.id === selectedMode);
    return (
      <div className="mx-auto flex w-full max-w-[620px] flex-col gap-2 sm:gap-4 sm:pb-6">
        <button
          type="button"
          onClick={() => setPhase('hub')}
          className="inline-flex h-10 w-fit items-center gap-1.5 rounded-full border border-[#F8E2A8]/50 bg-[#2A331C]/75 px-4 text-xs font-bold text-[#FFFDF7] shadow-md backdrop-blur-md hover:bg-[#2A331C]/95"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Bible Study</span>
        </button>

        <ParchmentSheet>
          <form onSubmit={handleBeginStudy} className="space-y-3 sm:space-y-5">
            <div className="text-center">
              <p className="text-xs font-bold uppercase tracking-wide text-[#9A630D]">
                {selectedMode === 'custom_study' ? 'Custom Study Builder' : 'Prepare Your Study'}
              </p>
              <h1 className="mt-1 font-serif text-2xl font-bold text-[#1D1810] sm:text-3xl">
                {selectedMode === 'custom_study'
                  ? 'Create Your Own Study'
                  : modeInfo?.title || 'Guided Study'}
              </h1>
              <GoldFlourish className="mt-1.5 w-36" />
              <p className="mt-2 text-sm text-[#3E3628]">
                {selectedMode === 'custom_study'
                  ? 'Shape the topic, passage, and depth so your mentor meets you right where you are.'
                  : modeInfo?.description}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-2xl border border-[#D9822B] bg-[#FFF2DF] px-4 py-3 text-sm font-medium text-[#7A3B08]"
              >
                {error}
              </div>
            )}

            {/* Mode 1: Understand a Bible Passage */}
            {selectedMode === 'understand_passage' && (
              <div className="space-y-4">
                <div>
                  <label htmlFor="study-passage" className="mb-1.5 block text-sm font-bold text-[#1D1810]">
                    Choose or enter a Bible passage
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="study-passage"
                      type="text"
                      value={passageInput}
                      onChange={(e) => setPassageInput(e.target.value)}
                      placeholder="e.g., Psalm 23:1-3 or Romans 8:28"
                      className="parchment-input h-12 flex-1 rounded-full px-4 text-sm font-medium"
                    />
                    <button
                      type="button"
                      onClick={() => void handleLookupPreview(passageInput)}
                      className="btn-cream-outline inline-flex h-12 items-center gap-1.5 rounded-full px-4 text-sm font-bold"
                    >
                      <Search className="h-4 w-4 text-[#8C5B14]" />
                      <span>Preview</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {QUICK_PASSAGES.map((ref) => (
                    <button
                      key={ref}
                      type="button"
                      onClick={() => {
                        setPassageInput(ref);
                        void handleLookupPreview(ref);
                      }}
                      className={`min-h-[38px] rounded-full px-3.5 text-xs font-bold transition-all ${
                        passageInput === ref ? 'parchment-tile-selected text-[#1D1810]' : 'parchment-tile text-[#3E3628]'
                      }`}
                    >
                      {ref}
                    </button>
                  ))}
                </div>

                {previewLoading && (
                  <div role="status" className="min-h-28 rounded-2xl bg-[#FFFDF7] p-4 text-sm text-[#5C4E38]">
                    Loading passage...
                  </div>
                )}
                {passagePreview && <ScriptureCard scripture={passagePreview} variant="parchment" compact />}
                {passageLookupError && <p className="text-xs font-medium text-[#5C4E38]">{passageLookupError}</p>}
              </div>
            )}

            {/* Mode 2: Peace in Difficult Times */}
            {selectedMode === 'peace_difficult_times' && (
              <div className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4 text-sm leading-relaxed text-[#3E3628]">
                Your mentor will open with gentle Scripture and leave space for you to share as much or as little as feels comfortable.
              </div>
            )}

            {/* Mode 3: Prayer Together */}
            {selectedMode === 'prayer_together' && (
              <div className="space-y-3">
                <p className="text-sm font-bold text-[#1D1810]">What would you like to pray about?</p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {PRAYER_TOPICS.map((topic) => {
                    const selected = prayerTopic === topic;
                    return (
                      <button
                        key={topic}
                        type="button"
                        onClick={() => setPrayerTopic(topic)}
                        aria-pressed={selected}
                        className={`flex min-h-[48px] items-center justify-between rounded-2xl px-4 text-left text-sm font-semibold transition-all ${
                          selected ? 'parchment-tile-selected text-[#1D1810]' : 'parchment-tile text-[#3E3628]'
                        }`}
                      >
                        <span>{topic}</span>
                        {selected && <Check className="h-4 w-4 text-[#A4680A]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Mode 4: Living Your Faith */}
            {selectedMode === 'living_faith' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <p className="text-sm font-bold text-[#1D1810]">Choose a focus area</p>
                  {LIVING_TOPICS.map((topic) => {
                    const selected = livingTopic === topic;
                    return (
                      <button
                        key={topic}
                        type="button"
                        onClick={() => setLivingTopic(topic)}
                        aria-pressed={selected}
                        className={`flex min-h-[48px] w-full items-center justify-between rounded-2xl px-4 py-2.5 text-left text-sm font-semibold transition-all ${
                          selected ? 'parchment-tile-selected text-[#1D1810]' : 'parchment-tile text-[#3E3628]'
                        }`}
                      >
                        <span>{topic}</span>
                        {selected && <Check className="h-4 w-4 shrink-0 text-[#A4680A]" />}
                      </button>
                    );
                  })}
                </div>

                <label className="parchment-tile flex min-h-[56px] cursor-pointer items-center justify-between gap-4 rounded-2xl px-4 py-3">
                  <div>
                    <p className="text-sm font-bold text-[#1D1810]">Interactive roleplay practice</p>
                    <p className="text-xs text-[#5C4E38]">
                      Practice a thoughtful response to a real-life moment with gentle guidance.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={roleplayEnabled}
                    onChange={(e) => setRoleplayEnabled(e.target.checked)}
                    className="h-5 w-5 accent-[#D99216]"
                  />
                </label>
              </div>
            )}

            {/* Mode 5: Custom Study Builder */}
            {selectedMode === 'custom_study' && (
              <div className="space-y-4">
                <div>
                  <p className="mb-2 text-xs font-bold text-[#7A5615]">Try an example prompt</p>
                  <div className="flex flex-wrap gap-2">
                    {CUSTOM_EXAMPLES.map((ex) => (
                      <button
                        key={ex.title}
                        type="button"
                        onClick={() => setCustomConfig(ex)}
                        className="parchment-tile min-h-[38px] rounded-full px-3.5 text-xs font-semibold text-[#1D1810]"
                      >
                        {ex.title}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="custom-title" className="mb-1.5 block text-sm font-bold text-[#1D1810]">
                    Study title
                  </label>
                  <input
                    id="custom-title"
                    type="text"
                    required
                    value={customConfig.title}
                    onChange={(e) => setCustomConfig((p) => ({ ...p, title: e.target.value }))}
                    placeholder="e.g., Finding Peace in Psalm 23"
                    className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="custom-topic" className="mb-1.5 block text-sm font-bold text-[#1D1810]">
                    Topic or question
                  </label>
                  <textarea
                    id="custom-topic"
                    required
                    rows={3}
                    value={customConfig.topic}
                    onChange={(e) => setCustomConfig((p) => ({ ...p, topic: e.target.value }))}
                    placeholder="What question or theme would you like to explore in Scripture?"
                    className="parchment-input w-full rounded-2xl p-3.5 text-sm"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="custom-passage" className="mb-1.5 block text-sm font-bold text-[#1D1810]">
                      Bible passage (optional)
                    </label>
                    <input
                      id="custom-passage"
                      type="text"
                      value={customConfig.passage || ''}
                      onChange={(e) => setCustomConfig((p) => ({ ...p, passage: e.target.value }))}
                      placeholder="e.g., Matthew 5:1-12"
                      className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                    />
                  </div>

                  <div>
                    <label htmlFor="custom-depth" className="mb-1.5 block text-sm font-bold text-[#1D1810]">
                      Study depth
                    </label>
                    <select
                      id="custom-depth"
                      value={customConfig.depth}
                      onChange={(e) =>
                        setCustomConfig((p) => ({
                          ...p,
                          depth: e.target.value as CustomStudyConfig['depth'],
                        }))
                      }
                      className="parchment-input h-12 w-full rounded-full px-4 text-sm"
                    >
                      <option value="gentle">Gentle reflection</option>
                      <option value="balanced">Balanced study</option>
                      <option value="deep">Deep historical &amp; biblical context</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="custom-context" className="mb-1.5 block text-sm font-bold text-[#1D1810]">
                    Personal context (optional)
                  </label>
                  <textarea
                    id="custom-context"
                    rows={2}
                    value={customConfig.personalContext || ''}
                    onChange={(e) =>
                      setCustomConfig((p) => ({ ...p, personalContext: e.target.value }))
                    }
                    placeholder="Share any context that would make this study more helpful for your season."
                    className="parchment-input w-full rounded-2xl p-3.5 text-sm"
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap-reverse justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPhase('hub')}
                className="btn-cream-outline h-12 rounded-full px-4 text-sm font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-gold-gloss inline-flex h-12 items-center justify-center gap-2 rounded-full px-4 text-sm font-bold"
              >
                <span>Start guided study</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        </ParchmentSheet>
      </div>
    );
  }

  // ==================== INTERACTIVE STUDY SESSION ====================
  if (phase === 'session') {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 sm:gap-4 sm:pb-8">
        {/* Top bar */}
        <div className="parchment-sheet flex flex-wrap items-center justify-between gap-3 rounded-[24px] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                playerRef.current?.interrupt();
                recorderRef.current?.discard();
                setPhase('hub');
              }}
              aria-label="Exit study"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#C6B892] bg-[#FFFDF7] text-[#3E3628] hover:text-[#1D1810]"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h1 className="font-serif text-base font-bold text-[#1D1810] sm:text-lg">
                {studyTitle}
              </h1>
              <p className="text-xs font-medium text-[#5C4E38]">
                World English Bible (WEB) · Voice or written study
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const next = !speakerMuted;
                setSpeakerMuted(next);
                playerRef.current?.setMuted(next);
              }}
              aria-label={speakerMuted ? 'Enable spoken replies' : 'Mute spoken replies'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#C6B892] bg-[#FFFDF7] text-[#3E3628] hover:border-[#D99216]"
            >
              {speakerMuted ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4 text-[#A4680A]" />
              )}
            </button>

            <button
              type="button"
              disabled={messages.length < 2 || loadingFeedback}
              onClick={() => void handleGetSpiritualInsight()}
              className="btn-gold-gloss inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold disabled:opacity-45 sm:text-sm"
            >
              <Sparkles className="h-4 w-4" />
              <span>{loadingFeedback ? 'Preparing...' : 'Get spiritual insight'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 lg:grid-cols-12 lg:gap-4 lg:items-start">
          {/* Left column: Compact animated mentor & referenced Scripture */}
          <div className="space-y-3 lg:col-span-4">
            <ParchmentSheet showSprigs={false} className="p-2 text-center lg:p-4">
              <div className="flex justify-center">
                <MentorAvatar
                  action={mentorAction}
                  getAudioRms={getMentorRms}
                  isSpeakingAudio={isSpeakingAudio && !speakerMuted}
                  reducedMotion={user.preferences.reducedMotion}
                  size="medium"
                  className="study-session-mentor"
                />
              </div>
              {isSpeakingAudio && (
                <button
                  type="button"
                  onClick={() => playerRef.current?.interrupt()}
                  className="btn-gold-gloss mt-2 inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-bold"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span>Stop voice</span>
                </button>
              )}
              {ttsRetryText && (
                <button
                  type="button"
                  onClick={() => void handleRetryTts()}
                  className="mt-2 inline-flex h-9 items-center gap-1.5 text-xs font-bold text-[#9A630D] hover:underline"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Retry spoken reply</span>
                </button>
              )}
              {reflectionQuestion && (
                <div className="parchment-tile-selected mt-3 w-full rounded-2xl p-3.5 text-left">
                  <p className="text-xs font-bold text-[#8C570A]">Question to consider</p>
                  <p className="mt-1 font-serif text-sm font-medium leading-relaxed text-[#1D1810]">
                    {reflectionQuestion}
                  </p>
                </div>
              )}
              {practicalNote && (
                <p className="mt-3 text-left text-xs leading-relaxed text-[#4B4132]">
                  <strong className="text-[#8C570A]">Practice: </strong>
                  {practicalNote}
                </p>
              )}
            </ParchmentSheet>

            {activeScriptures.length > 0 && (
              <div className="space-y-2.5">
                {activeScriptures.map((sc) => (
                  <ScriptureCard key={sc.reference} scripture={sc} variant="parchment" compact />
                ))}
              </div>
            )}
          </div>

          {/* Right column: Study dialogue & voice/text input */}
          <div className="parchment-sheet flex min-w-0 flex-col rounded-[28px] lg:col-span-8">
            <div ref={messagesRef} className="max-h-[min(460px,44dvh)] min-h-[min(208px,32dvh)] flex-auto space-y-3.5 overflow-y-auto p-3 lg:min-h-[300px] lg:max-h-[460px] lg:p-5">
              {error && (
                <div
                  role="alert"
                  className="rounded-2xl border border-[#D9822B] bg-[#FFF2DF] px-4 py-3 text-sm font-medium text-[#7A3B08]"
                >
                  {error}
                </div>
              )}

              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      m.role === 'user'
                        ? 'border border-[#D99216]/55 bg-[#FCE6A6] text-[#1D1810]'
                        : 'border border-[#D8C69E] bg-[#FFFDF7] text-[#1D1810]'
                    }`}
                  >
                    <p className="mb-1 text-xs font-bold text-[#7A5615]">
                      {m.role === 'user' ? 'You' : 'Bible Voice'}
                    </p>
                    <p className={m.role === 'mentor' ? 'font-serif text-[15px]' : ''}>{m.text}</p>
                  </div>
                </div>
              ))}

              {sending && (
                <div className="flex items-start">
                  <div className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] px-4 py-3 text-sm font-medium text-[#5C4E38]">
                    Reflecting on Scripture...
                  </div>
                </div>
              )}
            </div>

            {isRecording && (
              <div className="border-t border-[#D7C7A0] bg-[#FAF0D8] px-5 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-bold text-[#8C570A]">Listening...</span>
                  <div className="flex-1">
                    <AudioWaveform
                      active={true}
                      getEnergy={getMicEnergy}
                      reducedMotion={user.preferences.reducedMotion}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleToggleRecording()}
                    className="btn-gold-gloss inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    <span>Stop</span>
                  </button>
                </div>
              </div>
            )}

            {recordedClip && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#D7C7A0] bg-[#FAF0D8] px-5 py-3">
                <span className="text-xs font-semibold text-[#3E3628]">
                  Voice note recorded ({Math.max(1, Math.round(recordedClip.durationMs / 1000))}s)
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDiscardClip}
                    className="btn-cream-outline inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Discard</span>
                  </button>
                  <button
                    type="button"
                    disabled={transcribing}
                    onClick={() => void handleTranscribeClip()}
                    className="btn-gold-gloss inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-xs font-bold disabled:opacity-50"
                  >
                    <span>{transcribing ? 'Transcribing...' : 'Transcribe to message'}</span>
                  </button>
                </div>
              </div>
            )}

            <form
              onSubmit={handleSendDraft}
              className="flex items-center gap-2 border-t border-[#D7C7A0] p-2 sm:p-4"
            >
              <button
                type="button"
                onClick={() => void handleToggleRecording()}
                aria-label={isRecording ? 'Stop recording' : 'Record voice response'}
                className={`inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border transition-colors ${
                  isRecording
                    ? 'border-[#D99216] bg-[#FCE5A6] text-[#8C570A]'
                    : 'border-[#C6B892] bg-[#FFFDF7] text-[#3D4B26] hover:border-[#D99216]'
                }`}
              >
                <Mic className="h-5 w-5" />
              </button>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Ask a question or share your reflection..."
                aria-label="Study message"
                className="parchment-input h-12 flex-1 rounded-full px-4 text-sm font-medium"
              />
              <button
                type="submit"
                disabled={!draft.trim() || sending}
                aria-label="Send study message"
                className="btn-gold-gloss inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full disabled:opacity-45"
              >
                <Send className="h-5 w-5" />
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  // ==================== STUDY FEEDBACK ====================
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-2 sm:gap-4 sm:pb-8">
      <ParchmentSheet>
        <div className="text-center">
          <p className="text-xs font-bold uppercase tracking-wide text-[#9A630D]">
            Spiritual Insight · Study Summary
          </p>
          <h1 className="mt-1 font-serif text-2xl font-bold text-[#1D1810] sm:text-3xl">
            {feedback?.suggestedTitle || studyTitle}
          </h1>
          <GoldFlourish className="mt-1.5 w-36" />
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-2xl border border-[#D9822B] bg-[#FFF2DF] px-4 py-3 text-sm font-medium text-[#7A3B08]"
          >
            {error}
          </div>
        )}

        {feedback && (
          <div className="mt-5 space-y-4">
            <section className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#8C5B14]">
                Key biblical teaching
              </h2>
              <p className="mt-1.5 font-serif text-base leading-relaxed text-[#1D1810]">
                {feedback.keyTeaching}
              </p>
            </section>

            <section className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#8C5B14]">
                What you understood
              </h2>
              <p className="mt-1.5 text-sm leading-relaxed text-[#3E3628]">
                {feedback.whatYouUnderstood}
              </p>
            </section>

            {Array.isArray(feedback.relevantScripture) && feedback.relevantScripture.length > 0 && (
              <section className="space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wide text-[#8C5B14]">
                  Relevant Scripture
                </h2>
                {feedback.relevantScripture.map((sc) => (
                  <ScriptureCard key={sc.reference} scripture={sc} variant="parchment" />
                ))}
              </section>
            )}

            <section className="parchment-tile-selected rounded-2xl p-4">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#7E500A]">
                Practical application
              </h2>
              <p className="mt-1.5 text-sm font-medium leading-relaxed text-[#1D1810]">
                {feedback.practicalApplication}
              </p>
            </section>

            <section className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#4D6429]">
                Something to reflect on
              </h2>
              <p className="mt-1.5 font-serif text-base italic leading-relaxed text-[#2D2418]">
                {feedback.reflectionPrompt}
              </p>
            </section>

            <div>
              <label htmlFor="study-notes" className="mb-1.5 block text-xs font-bold text-[#5C4E38]">
                Personal reflection notes (optional)
              </label>
              <textarea
                id="study-notes"
                rows={3}
                value={userNotes}
                onChange={(e) => setUserNotes(e.target.value)}
                placeholder="Write a personal thought, prayer, or verse you want to carry forward..."
                className="parchment-input w-full rounded-2xl p-3.5 text-sm"
              />
            </div>

            {savedToJournal && (
              <div className="flex items-center gap-2 rounded-2xl border border-[#7E9648] bg-[#EEF5DE] px-4 py-3 text-sm font-semibold text-[#2B4016]">
                <Check className="h-4 w-4 text-[#4C7A2D]" />
                <span>Saved to your Spiritual Journal.</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2.5 pt-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={savingJournal || savedToJournal}
                onClick={() => void handleSaveAndFinish()}
                className="btn-gold-gloss flex h-12 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold disabled:opacity-55"
              >
                <Check className="h-4 w-4" />
                <span>
                  {savedToJournal
                    ? 'Saved to Journal'
                    : savingJournal
                      ? 'Saving...'
                      : 'Save and finish study'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setPhase('session')}
                className="btn-cream-outline flex h-12 items-center justify-center rounded-full px-5 text-sm font-bold"
              >
                Continue studying
              </button>

              <button
                type="button"
                onClick={() => openModeConfigurator('understand_passage')}
                className="parchment-tile flex h-11 items-center justify-center rounded-full px-4 text-xs font-bold text-[#3E3628]"
              >
                Explore another passage
              </button>

              <button
                type="button"
                onClick={() => setPhase('configure')}
                className="parchment-tile flex h-11 items-center justify-center rounded-full px-4 text-xs font-bold text-[#3E3628]"
              >
                Try again
              </button>
            </div>
          </div>
        )}
      </ParchmentSheet>
    </div>
  );
}
