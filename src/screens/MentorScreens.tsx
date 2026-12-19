import { changeScreen, useScreenState } from '../hooks/useScreenState';
import { useScreenScroll } from '../hooks/useScreenScroll';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronRight,
  Clock,
  FileText,
  Flag,
  Keyboard,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ENVIRONMENTS,
  getGuidanceStyleLabel,
  selectMentorActionForTurn,
  type ConversationMessage,
  type EnvironmentId,
  type EnvironmentMeta,
  type MentorAction,
  type PublicUser,
  type ScriptureReference,
  type SessionRecapResponse,
} from '../../shared/types';
import { AudioWaveform } from '../components/AudioWaveform';
import { BiblicalEnvironment } from '../components/BiblicalEnvironment';
import { MentorCaptions } from '../components/MentorCaptions';
import { appendTranscript } from '../utils/mentorCaptions';
import { readStarterPlan, talkStarters } from '../utils/talkStarters';
import { MentorAvatar } from '../components/MentorAvatar';
import {
  GoldFlourish,
  ParchmentSheet,
  StorybookIcon,
  StorybookSpeechBubble,
} from '../components/SanctuaryThemeKit';
import { ScriptureCard } from '../components/ScriptureCard';
import { api, ApiError } from '../services/api';
import { GeminiLiveClient } from '../services/GeminiLiveClient';
import { AmbientSanctuaryAudio, MentorAudioPlayer } from '../services/MentorAudioPlayer';
import { TurnAudioRecorder } from '../services/TurnAudioRecorder';
import { canStartVoiceDirectly, rememberVoiceAccess } from '../services/microphonePermission';

type TalkPhase = 'home' | 'consent' | 'active' | 'reflection';
type TalkInputMode = 'voice' | 'keyboard';
type TalkConnectionStatus =
  | 'Connecting...'
  | 'Ready to talk'
  | 'Listening...'
  | 'Reflecting...'
  | 'Speaking...'
  | 'Connection interrupted';

const SESSION_DURATION_SECONDS = 300; // Strict 5-minute limit

function formatCountdown(secondsLeft: number): string {
  const safe = Math.max(0, Math.floor(secondsLeft));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getTimeGreeting(firstName: string): { headline: string; prompt: string } {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) {
    return {
      headline: `Good morning, ${firstName}.`,
      prompt: 'What would you like to explore today?',
    };
  }
  if (hour >= 12 && hour < 18) {
    return {
      headline: `Welcome back, ${firstName}.`,
      prompt: 'What would you like to explore today?',
    };
  }
  return {
    headline: `Good evening, ${firstName}.`,
    prompt: 'What would you like to explore today?',
  };
}

const HOME_MENTOR_BLESSINGS: Array<{ text: string; action: MentorAction }> = [
  { text: 'Peace be with you. What is on your heart today?', action: 'open_hand' },
  { text: 'Even five quiet minutes in Scripture can steady the whole day.', action: 'approve' },
  { text: 'Every honest question is welcome here.', action: 'thoughtful' },
  { text: 'The Lord is near to all who call on him in truth.', action: 'rejoice' },
  { text: 'Take a calm breath. There is no rush here.', action: 'compassionate' },
];

export function MentorScreens({
  user,
  environment,
  onSelectEnvironment,
  onOpenStudy,
  onOpenGuidanceSettings,
  onRequireSubscription,
  onJournalSaved,
  onActiveOverlayChange,
}: {
  user: PublicUser;
  environment: EnvironmentMeta;
  onSelectEnvironment: (envId: EnvironmentId, autoDayNight: boolean) => void;
  onOpenStudy: () => void;
  onOpenGuidanceSettings: () => void;
  onRequireSubscription: (message?: string) => void;
  onJournalSaved: () => void;
  onActiveOverlayChange: (immersive: boolean) => void;
}) {
  const [phase, setCurrentPhase] = useState<TalkPhase>('home');
  const starters = useMemo(() => talkStarters(readStarterPlan(user)), [user]);
  const setPhase = useCallback((next: TalkPhase) => {
    changeScreen(() => {
      setCurrentPhase(next);
      onActiveOverlayChange(next === 'consent' || next === 'active');
    });
  }, [onActiveOverlayChange]);
  useScreenScroll(phase);
  const [envMenuOpen, setEnvMenuOpen] = useScreenState(false);
  const [tapIndex, setTapIndex] = useState(-1);
  const [tapBubbleVisible, setTapBubbleVisible] = useState(false);
  const envMenuRef = useRef<HTMLDivElement | null>(null);
  const tapTimerRef = useRef<number | null>(null);

  // Active Talk Session state
  const [inputMode, setInputMode] = useState<TalkInputMode>('voice');
  const [status, setStatus] = useState<TalkConnectionStatus>('Ready to talk');
  const [secondsLeft, setSecondsLeft] = useState<number>(SESSION_DURATION_SECONDS);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [streamedId, setStreamedId] = useState<string | null>(null);
  const currentMessage = messages.at(-1);
  const streaming = currentMessage?.id === streamedId;
  const liveCaption = currentMessage && (streaming || currentMessage.role === 'mentor')
    ? currentMessage.text.trim()
    : '';
  const [captionsEnabled, setCaptionsEnabled] = useState<boolean>(user.preferences.liveCaptions);
  const [activeScriptures, setActiveScriptures] = useState<ScriptureReference[]>([]);
  const [scriptureExpanded, setScriptureExpanded] = useState(false);
  const [reflectionHint, setReflectionHint] = useState<string>('');
  const [mentorAction, setMentorAction] = useState<MentorAction>('speaking_base');
  const [isSpeakingAudio, setIsSpeakingAudio] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [micCapturing, setMicCapturing] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(!user.preferences.spokenReplies);
  const [drawerOpen, setDrawerOpen] = useScreenState(false);
  const [reportOpen, setReportOpen] = useScreenState(false);
  const [reportReason, setReportReason] = useState('');
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [ttsRetryText, setTtsRetryText] = useState<string | null>(null);
  const [sendingTurn, setSendingTurn] = useState(false);
  const [recordingFallback, setRecordingFallback] = useState(false);

  // Reflection state
  const [recap, setRecap] = useState<SessionRecapResponse | null>(null);
  const [recapLoading, setRecapLoading] = useState(false);
  const [journalNote, setJournalNote] = useState('');
  const [savedToJournal, setSavedToJournal] = useState(false);
  const [savingJournal, setSavingJournal] = useState(false);

  // Audio & live refs
  const playerRef = useRef<MentorAudioPlayer | null>(null);
  const liveClientRef = useRef<GeminiLiveClient | null>(null);
  const ambientRef = useRef<AmbientSanctuaryAudio | null>(null);
  const transcriptRef = useRef<ConversationMessage | null>(null);

  const beginTurn = () => {
    transcriptRef.current = null;
    setStreamedId(null);
    setScriptureExpanded(false);
    setActiveScriptures([]);
    setReflectionHint('');
    setTtsRetryText(null);
  };

  const receiveTranscript = (role: ConversationMessage['role'], chunk: string, action?: MentorAction) => {
    if (role === 'user' && transcriptRef.current?.role !== 'user') beginTurn();
    const message = appendTranscript(transcriptRef.current, role, chunk, action);
    transcriptRef.current = message;
    setStreamedId(message.id);
    setMessages(prev => prev.at(-1)?.id === message.id
      ? [...prev.slice(0, -1), message]
      : [...prev, message]);
  };

  const sessionContentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    sessionContentRef.current?.scrollTo(0, 0);
  }, [currentMessage?.id, captionsEnabled]);
  const recorderRef = useRef<TurnAudioRecorder | null>(null);
  const micEnergyRef = useRef<number>(0);
  const messagesRef = useRef<ConversationMessage[]>([]);
  const phaseRef = useRef<TalkPhase>('home');
  const liveConnectedRef = useRef<boolean>(false);
  const connectingRef = useRef(false);
  const sessionVersion = useRef(0);
  const wantsMic = useRef(false);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useLayoutEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => () => onActiveOverlayChange(false), [onActiveOverlayChange]);

  // Initialize audio player once
  useEffect(() => {
    const player = new MentorAudioPlayer((playing) => {
      setIsSpeakingAudio(playing);
      if (playing) {
        setStatus('Speaking...');
        ambientRef.current?.setDucked(true);
      } else {
        ambientRef.current?.setDucked(false);
        setStatus((prev) =>
          prev === 'Speaking...'
            ? liveClientRef.current?.isMicActive()
              ? 'Listening...'
              : 'Ready to talk'
            : prev
        );
      }
    });
    player.setVolume(user.preferences.playbackVolume);
    playerRef.current = player;
    ambientRef.current = new AmbientSanctuaryAudio();
    recorderRef.current = new TurnAudioRecorder();

    return () => {
      sessionVersion.current++;
      liveClientRef.current?.disconnect();
      recorderRef.current?.discard();
      ambientRef.current?.stop();
      player.dispose();
    };
  }, []);

  useEffect(() => {
    playerRef.current?.setVolume(user.preferences.playbackVolume);
  }, [user.preferences.playbackVolume]);

  // Ambient sanctuary audio lifecycle (disabled by default; ducks while speaking/listening)
  useEffect(() => {
    if (phase === 'active' && user.preferences.ambientSound) {
      ambientRef.current?.start();
    } else {
      ambientRef.current?.stop();
    }
  }, [phase, user.preferences.ambientSound]);

  useEffect(() => {
    ambientRef.current?.setDucked(isSpeakingAudio || micCapturing);
  }, [isSpeakingAudio, micCapturing]);

  // Close environment dropdown on outside click or Escape key
  useEffect(() => {
    if (!envMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (envMenuRef.current && !envMenuRef.current.contains(e.target as Node)) {
        setEnvMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setEnvMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [envMenuOpen]);

  useEffect(() => {
    return () => {
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    };
  }, []);

  const handleMentorTap = useCallback(() => {
    setTapIndex((prev) => (prev + 1) % HOME_MENTOR_BLESSINGS.length);
    setTapBubbleVisible(true);
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      setTapBubbleVisible(false);
    }, 4500);
  }, []);

  // Stop live resources on page backgrounding (Android WebView / tab hide safety)
  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden && phaseRef.current === 'active') {
        wantsMic.current = false;
        liveClientRef.current?.stopMicrophone();
        recorderRef.current?.discard();
        setRecordingFallback(false);
        setMicMuted(true);
        playerRef.current?.stopReply();
        setMicCapturing(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const stopAllLiveResources = useCallback(() => {
    connectingRef.current = false;
    sessionVersion.current++;
    wantsMic.current = false;
    liveConnectedRef.current = false;
    liveClientRef.current?.disconnect();
    liveClientRef.current = null;
    recorderRef.current?.discard();
    setRecordingFallback(false);
    playerRef.current?.interrupt();
    setMicCapturing(false);
    micEnergyRef.current = 0;
  }, []);

  const transitionToReflection = useCallback(async () => {
    stopAllLiveResources();
    setPhase('reflection');
    setSavedToJournal(false);
    setJournalNote('');

    const historySnapshot = messagesRef.current;
    if (historySnapshot.length === 0) {
      setRecap({
        title: 'A quiet pause together',
        whatWeExplored: 'You opened a quiet session without recording a conversation yet.',
        scriptureToRemember: [],
        todaysTakeaway: 'Even a quiet moment of stillness is a meaningful place to begin.',
        momentToReflect: 'What would you like to bring into your next conversation?',
      });
      return;
    }

    setRecapLoading(true);
    try {
      const generated = await api.sessionRecap(historySnapshot);
      const fallbackRefs = historySnapshot.flatMap((m) => m.scriptureReferences || []).slice(0, 2);
      setRecap({
        title:
          typeof generated?.title === 'string' && generated.title.trim()
            ? generated.title
            : 'Time in Scripture and reflection',
        whatWeExplored:
          typeof generated?.whatWeExplored === 'string' && generated.whatWeExplored.trim()
            ? generated.whatWeExplored
            : `We shared ${historySnapshot.length} thoughtful exchanges together.`,
        scriptureToRemember: Array.isArray(generated?.scriptureToRemember)
          ? generated.scriptureToRemember
          : fallbackRefs,
        todaysTakeaway:
          typeof generated?.todaysTakeaway === 'string' && generated.todaysTakeaway.trim()
            ? generated.todaysTakeaway
            : 'Carry one honest truth from today’s conversation into the rest of your day.',
        momentToReflect:
          typeof generated?.momentToReflect === 'string' && generated.momentToReflect.trim()
            ? generated.momentToReflect
            : 'What stayed with you most from our time together?',
      });
    } catch {
      const refs = historySnapshot.flatMap((m) => m.scriptureReferences || []);
      setRecap({
        title: 'Time in Scripture and reflection',
        whatWeExplored: `We shared ${historySnapshot.length} thoughtful exchanges together.`,
        scriptureToRemember: refs.slice(0, 2),
        todaysTakeaway: 'Carry one honest truth from today’s conversation into the rest of your day.',
        momentToReflect: 'What stayed with you most from our time together?',
      });
    } finally {
      setRecapLoading(false);
    }
  }, [stopAllLiveResources, setPhase]);

  // Strict 5-minute countdown timer
  useEffect(() => {
    if (phase !== 'active') return;
    const interval = setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(interval);
  }, [phase]);

  useEffect(() => {
    if (phase === 'active' && secondsLeft === 0) void transitionToReflection();
  }, [phase, secondsLeft, transitionToReflection]);

  const startConversation = async () => {
    if (!user.entitlement.active) {
      onRequireSubscription('An active subscription is required to start a live Talk session.');
      return;
    }
    const version = ++sessionVersion.current;
    const granted = await canStartVoiceDirectly();
    if (version !== sessionVersion.current || document.hidden || phaseRef.current !== phase) return;
    if (granted) void startActiveSession('voice');
    else setPhase('consent');
  };

  const startActiveSession = async (mode: TalkInputMode) => {
    if (!user.entitlement.active) {
      onRequireSubscription('An active subscription is required to start a live Talk session.');
      return;
    }

    stopAllLiveResources();
    const version = sessionVersion.current;
    wantsMic.current = mode === 'voice';
    setPhase('active');
    setInputMode(mode);
    setSecondsLeft(SESSION_DURATION_SECONDS);
    setMessages([]);
    beginTurn();
    setSessionError(null);
    setMicMuted(false);
    setSpeakerMuted(!user.preferences.spokenReplies);
    playerRef.current?.setMuted(!user.preferences.spokenReplies);
    setMentorAction('speaking_base');

    if (mode === 'keyboard') {
      setStatus('Ready to talk');
      return;
    }

    // Request signed short-lived Live Token and connect over /ws/live
    connectingRef.current = true;
    setStatus('Connecting...');
    try {
      const issued = await api.requestLiveToken();
      if (version !== sessionVersion.current) return;
      setSecondsLeft(issued.maxSessionSeconds || SESSION_DURATION_SECONDS);

      const player = playerRef.current!;
      const client = new GeminiLiveClient(player, {
        onReady: () => {
          liveConnectedRef.current = true;
          setStatus(client.isMicActive() ? 'Listening...' : 'Ready to talk');
        },
        onInputTranscript: (chunk) => {
          receiveTranscript('user', chunk);
          if (client.isMicActive()) setMentorAction('lean_in');
        },
        onOutputTranscript: (chunk, action) => {
          receiveTranscript('mentor', chunk, action);
          if (action) setMentorAction(action);
        },
        onScripture: (refs) => {
          setActiveScriptures((prev) => {
            const merged = [...prev];
            for (const r of refs) {
              if (!merged.some((x) => x.reference === r.reference)) {
                merged.unshift(r);
              }
            }
            return merged.slice(0, 3);
          });
        },
        onTurnComplete: () => {
          transcriptRef.current = null;
          if (!player.isPlaying()) {
            setStatus(client.isMicActive() ? 'Listening...' : 'Ready to talk');
          }
        },
        onInterrupted: () => {
          // An input delta may already have arrived for the interrupting user.
          if (transcriptRef.current?.role === 'mentor') transcriptRef.current = null;
          setStatus(client.isMicActive() ? 'Listening...' : 'Ready to talk');
        },
        onMicStateChange: (capturing) => {
          setMicCapturing(capturing);
          if (capturing) {
            rememberVoiceAccess();
            setMentorAction('lean_in');
            setStatus((prev) => (prev === 'Speaking...' ? prev : 'Listening...'));
          } else {
            setStatus((prev) => (prev === 'Listening...' ? 'Ready to talk' : prev));
          }
        },
        onMicLevel: (rms) => {
          micEnergyRef.current = rms;
        },
        onSessionTimeout: () => {
          void transitionToReflection();
        },
        onEntitlementLost: (msg) => {
          stopAllLiveResources();
          setPhase('home');
          onRequireSubscription(msg);
        },
        onError: (msg) => {
          setSessionError(msg);
          setStatus('Connection interrupted');
        },
        onClose: (code) => {
          liveConnectedRef.current = false;
          if (code !== 1000 && code !== 4408 && code !== 4402 && phaseRef.current === 'active') {
            setStatus('Connection interrupted');
          }
        },
      });

      liveClientRef.current = client;
      await client.connect(issued);
      if (version !== sessionVersion.current) return;
      connectingRef.current = false;
      if (wantsMic.current && !document.hidden) {
        await client.startMicrophone();
      }
    } catch (err) {
      if (version !== sessionVersion.current) return;
      connectingRef.current = false;
      wantsMic.current = false;
      if (err instanceof ApiError && err.status === 402) {
        stopAllLiveResources();
        setPhase('home');
        onRequireSubscription(err.message);
        return;
      }
      const message =
        err instanceof Error
          ? err.message
          : 'Microphone or live voice could not connect. You can continue with keyboard mode.';
      setSessionError(message);
      setInputMode('keyboard');
      setStatus('Ready to talk');
    }
  };

  const sendTextMessage = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || sendingTurn) return;

    setTextDraft('');
    beginTurn();
    setSessionError(null);
    playerRef.current?.interrupt();

    const userMsg: ConversationMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...messagesRef.current, userMsg];
    setMessages(nextHistory);

    // If live WebSocket is active, forward text into the same live session preserving context
    if (liveConnectedRef.current && liveClientRef.current?.sendTextTurn(trimmed)) {
      setStatus('Reflecting...');
      setMentorAction('thoughtful');
      return;
    }

    // Otherwise use structured mentor turn with optional TTS playback
    setSendingTurn(true);
    setStatus('Reflecting...');
    setMentorAction('thoughtful');
    try {
      const turn = await api.mentorTurn({
        message: trimmed,
        history: messagesRef.current,
        includeAudio: !speakerMuted,
      });

      const mentorMsg: ConversationMessage = {
        id: `m_${Date.now()}`,
        role: 'mentor',
        text: turn.spokenReply,
        timestamp: new Date().toISOString(),
        scriptureReferences: turn.scriptureReferences,
        mentorAction: turn.mentorAction,
      };
      setMessages((prev) => [...prev, mentorMsg]);
      setReflectionHint(turn.reflectionQuestion);
      setMentorAction(
        selectMentorActionForTurn({
          text: turn.spokenReply,
          explicitAction: turn.mentorAction,
        })
      );
      const turnRefs = Array.isArray(turn?.scriptureReferences) ? turn.scriptureReferences : [];
      if (turnRefs.length > 0) {
        setActiveScriptures(turnRefs);
      }

      if (turn.audioBase64 && !playerRef.current?.isMuted()) {
        await playerRef.current?.playWavBase64(turn.audioBase64, turn.audioMimeType || 'audio/wav');
      } else {
        setStatus('Ready to talk');
        if (turn.ttsError && !speakerMuted) {
          setTtsRetryText(turn.spokenReply);
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 402) {
        stopAllLiveResources();
        setPhase('home');
        onRequireSubscription(err.message);
        return;
      }
      setSessionError(
        err instanceof Error ? err.message : 'Unable to reach your Bible mentor right now.'
      );
      setStatus('Connection interrupted');
    } finally {
      setSendingTurn(false);
    }
  };

  const handleSendKeyboardMessage = async (e?: FormEvent) => {
    e?.preventDefault();
    await sendTextMessage(textDraft);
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
      // Keep retry control visible
    }
  };

  const resumeLiveMic = async () => {
    const client = liveClientRef.current;
    wantsMic.current = true;
    setMicMuted(false);
    if (!client || connectingRef.current || !liveConnectedRef.current) return;
    try {
      await client.startMicrophone();
      if (client !== liveClientRef.current || !wantsMic.current || document.hidden) return;
      client.setMicMuted(false);
      setSessionError(null);
    } catch (err) {
      if (client !== liveClientRef.current || !wantsMic.current) return;
      wantsMic.current = false;
      setSessionError(err instanceof Error ? err.message : 'Microphone permission was not granted.');
      setInputMode('keyboard');
    }
  };

  const handleToggleMode = async () => {
    if (inputMode === 'voice') {
      wantsMic.current = false;
      recorderRef.current?.discard();
      setRecordingFallback(false);
      setMicCapturing(false);
      liveClientRef.current?.setMicMuted(true);
      setMicMuted(true);
      setInputMode('keyboard');
      setStatus(isSpeakingAudio ? 'Speaking...' : 'Ready to talk');
    } else {
      wantsMic.current = true;
      setInputMode('voice');
      if (connectingRef.current || (liveConnectedRef.current && liveClientRef.current)) {
        await resumeLiveMic();
      } else {
        try {
          const recorder = recorderRef.current;
          if (!recorder) return;
          await recorder.start();
          if (!recorder.isRecording()) return;
          rememberVoiceAccess();
          setMicMuted(false);
          setRecordingFallback(true);
          setMicCapturing(true);
          setStatus('Listening...');
          setMentorAction('lean_in');
        } catch {
          setSessionError('Microphone unavailable. Continue typing below.');
          setInputMode('keyboard');
        }
      }
    }
  };

  const handleFinishFallbackRecording = async () => {
    if (!recorderRef.current?.isRecording()) return;
    setRecordingFallback(false);
    setMicCapturing(false);
    const clip = await recorderRef.current.stop();
    if (!clip) {
      setStatus('Ready to talk');
      return;
    }
    URL.revokeObjectURL(clip.previewUrl);
    setStatus('Reflecting...');
    try {
      const { transcript } = await api.transcribeAudio(clip.audioBase64, clip.mimeType);
      if (transcript.trim()) {
        setTextDraft(transcript.trim());
        setInputMode('keyboard');
      }
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Could not transcribe audio clip.');
    } finally {
      setStatus('Ready to talk');
    }
  };

  const handleDiscardRecording = () => {
    if (recorderRef.current?.isRecording()) {
      recorderRef.current.discard();
      setRecordingFallback(false);
      setMicCapturing(false);
    }
    setTextDraft('');
    setStatus(liveClientRef.current?.isMicActive() ? 'Listening...' : 'Ready to talk');
  };

  const handleStopReply = () => {
    playerRef.current?.stopReply();
    setStatus(liveClientRef.current?.isMicActive() ? 'Listening...' : 'Ready to talk');
  };

  const handleSaveToJournal = async () => {
    if (!recap || savingJournal) return;
    setSavingJournal(true);
    try {
      await api.saveJournal({
        title: recap.title,
        sessionType: 'talk',
        guidanceStyle: user.preferences.guidanceStyle,
        summary: recap.whatWeExplored,
        scriptureReferences: Array.isArray(recap.scriptureToRemember)
          ? recap.scriptureToRemember
          : [],
        takeaway: recap.todaysTakeaway,
        reflectionPrompt: recap.momentToReflect,
        userNotes: journalNote,
        messages: user.preferences.saveTranscripts ? messages : [],
      });
      setSavedToJournal(true);
      onJournalSaved();
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Unable to save to journal.');
    } finally {
      setSavingJournal(false);
    }
  };

  const handleSubmitReport = async (e: FormEvent) => {
    e.preventDefault();
    if (!reportReason.trim()) return;
    try {
      await api.submitReport({
        sessionType: 'talk',
        reason: reportReason,
        excerpt: liveCaption || messages[messages.length - 1]?.text,
      });
      setReportSubmitted(true);
      setReportReason('');
    } catch {
      // ignore
    }
  };

  const getWaveformEnergy = useCallback(() => {
    const playback = playerRef.current?.getRmsEnergy() || 0;
    if (playback > 0.005) return playback;
    if (recordingFallback) return recorderRef.current?.getInputLevel() || 0;
    return micCapturing ? micEnergyRef.current : 0;
  }, [micCapturing, recordingFallback]);

  const getReplyProgress = useCallback(() => playerRef.current?.getReplyProgress() ?? null, []);
  const getMentorRms = useCallback(() => playerRef.current?.getRmsEnergy() || 0, []);

  const firstName = user.name.trim().split(/\s+/)[0] || 'friend';
  const greeting = getTimeGreeting(firstName);

  // ==================== TALK HOME (Matches 61505677 Mockup 1:1) ====================
  if (phase === 'home') {
    const activeBlessing = tapIndex >= 0 ? HOME_MENTOR_BLESSINGS[tapIndex] : null;
    return (
      <div className="relative mx-auto flex w-full max-w-[460px] flex-col max-lg:h-full lg:pb-4 lg:max-w-[520px] lg:pt-2">
        {/* Compact environment switcher floating discreetly at top-right of landscape */}
        <div className="z-30 flex items-center justify-end px-1 max-lg:absolute max-lg:right-0 lg:relative">
          <div className="relative" ref={envMenuRef}>
            <button
              type="button"
              onClick={() => setEnvMenuOpen((v) => !v)}
              aria-expanded={envMenuOpen}
              aria-label="Choose biblical environment"
              className="inline-flex h-11 items-center gap-1.5 rounded-full border border-[#F8E2A8]/55 bg-[#2A331C]/75 px-3.5 text-xs font-semibold text-[#FFFDF7] shadow-md backdrop-blur-md transition-colors hover:bg-[#2A331C]/92"
            >
              <Sun className="h-3.5 w-3.5 text-[#F6C84C]" />
              <span>{environment.name}</span>
            </button>

            {envMenuOpen && (
              <div className="parchment-sheet absolute right-0 top-12 z-40 max-h-[min(60dvh,420px)] w-68 max-w-[85vw] overflow-y-auto overscroll-contain rounded-2xl p-2 shadow-2xl">
                <button
                  type="button"
                  onClick={() => {
                    onSelectEnvironment(environment.id, true);
                    setEnvMenuOpen(false);
                  }}
                  className={`flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-xs font-semibold ${
                    user.preferences.autoDayNight
                      ? 'bg-[#FCE39E] text-[#1D1810]'
                      : 'text-[#3E3628] hover:bg-[#F3E4BE]'
                  }`}
                >
                  <div>
                    <p className="font-bold">Automatic day &amp; night</p>
                    <p className="text-[10.5px] font-normal text-[#5C4E38]">Follows your local time of day</p>
                  </div>
                  {user.preferences.autoDayNight && <Check className="h-3.5 w-3.5 text-[#A4680A]" />}
                </button>
                <div className="my-1.5 border-t border-[#D7C7A0]" />
                {ENVIRONMENTS.map((env) => {
                  const selected =
                    !user.preferences.autoDayNight && user.preferences.environmentId === env.id;
                  return (
                    <button
                      key={env.id}
                      type="button"
                      onClick={() => {
                        onSelectEnvironment(env.id, false);
                        setEnvMenuOpen(false);
                      }}
                      className={`flex min-h-[42px] w-full items-center justify-between rounded-xl px-3 py-1.5 text-left text-xs font-semibold ${
                        selected
                          ? 'bg-[#FCE39E] text-[#1D1810]'
                          : 'text-[#3E3628] hover:bg-[#F3E4BE]'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <p className="truncate font-bold">{env.name}</p>
                        <p className="truncate text-[10.5px] font-normal text-[#5C4E38]">
                          {env.subtitle}
                        </p>
                      </div>
                      {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[#A4680A]" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Mentor rising directly out of the sunlit landscape behind the parchment card */}
        <div className="home-stage relative z-10 -mb-7 flex items-end justify-center lg:mt-1 lg:-mb-8">
          <MentorAvatar
            action={tapBubbleVisible && activeBlessing ? activeBlessing.action : 'teach'}
            interactive={true}
            onTapReaction={handleMentorTap}
            reducedMotion={user.preferences.reducedMotion}
            size="stage"
            className={tapBubbleVisible ? 'home-mentor greeting-mentor' : 'home-mentor'}
          />
          {tapBubbleVisible && activeBlessing && (
            <div className="pointer-events-none absolute right-0 top-12 z-30 max-w-[48%] sm:right-1 sm:max-w-[215px]">
              <StorybookSpeechBubble text={activeBlessing.text} tailDirection="left" />
            </div>
          )}
        </div>

        {/* Illuminated Cream Parchment Sheet with Floating Session Badge straddling top edge */}
        <div className="relative z-20">
          <div className="relative z-30 -mb-4 flex justify-center">
            <div className="inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-[#D99216] bg-gradient-to-b from-[#FFF8E2] to-[#FCE9B6] px-4 py-1.5 text-xs font-bold text-[#1D1810] shadow-[0_6px_16px_rgba(32,22,8,0.2)]">
              <Clock className="h-3.5 w-3.5 text-[#5C4518]" aria-hidden="true" />
              <span>5 min per talk · Unlimited sessions</span>
            </div>
          </div>

          <ParchmentSheet className="pt-6 sm:pt-9">
            <div className="text-center">
              <h1 className="font-serif text-[26px] font-bold leading-tight text-[#1D1810] sm:text-[32px]">
                {greeting.headline}
              </h1>
              <GoldFlourish className="mt-1.5 w-36" />
              <p className="mt-2 text-sm font-medium text-[#3E3628] sm:text-[15px]">
                {greeting.prompt}
              </p>
            </div>

            <div className="mt-3 space-y-2 sm:mt-5 sm:space-y-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void startConversation()}
                  className="btn-gold-gloss flex min-h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-3 text-base font-bold sm:min-h-[54px]"
                >
                  <Mic className="h-5 w-5 shrink-0" />
                  <span>Start a conversation</span>
                </button>
                <button
                  type="button"
                  aria-label="Start with keyboard"
                  onClick={() => void startActiveSession('keyboard')}
                  className="btn-cream-outline flex w-12 shrink-0 items-center justify-center rounded-full sm:w-[54px]"
                >
                  <Keyboard className="h-5 w-5 text-[#3D4B26]" />
                </button>
              </div>

              <button
                type="button"
                onClick={onOpenStudy}
                className="btn-cream-outline flex min-h-12 w-full sm:min-h-[52px] items-center justify-center gap-2.5 rounded-full px-6 text-base font-bold"
              >
                <BookOpen className="h-5 w-5 text-[#3D4B26]" />
                <span>Explore Scripture</span>
              </button>

              <button
                type="button"
                onClick={onOpenGuidanceSettings}
                className="parchment-tile flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-1 text-left"
              >
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[#FCE6AE]">
                  <StorybookIcon name="graduation" className="h-8 w-8" />
                </span>
                <span aria-hidden="true" className="h-9 w-px bg-[#D7C7A0]" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-[#6B5D45]">Guidance style</p>
                  <p className="font-sans text-[15px] font-bold text-[#1D1810]">
                    {getGuidanceStyleLabel(user.preferences.guidanceStyle)}
                  </p>
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-[#3E3628]" />
              </button>
            </div>
          </ParchmentSheet>
        </div>
      </div>
    );
  }

  // ==================== MICROPHONE CONSENT ====================
  if (phase === 'consent') {
    return (
      <div className="pt-safe pb-safe mx-auto flex min-h-full max-w-[500px] flex-col justify-center">
        <div className="relative -mb-6 flex justify-center">
          <MentorAvatar
            action="lean_in"
            className="consent-mentor"
            reducedMotion={user.preferences.reducedMotion}
            size="medium"
          />
        </div>

        <ParchmentSheet>
          <div className="text-center">
            <h1 className="font-serif text-2xl font-bold text-[#1D1810] sm:text-[28px]">
              Before your voice session
            </h1>
            <GoldFlourish className="mt-1.5 w-36" />
            <p className="mt-2 text-sm leading-relaxed text-[#3E3628]">
              You can talk to your mentor or use the keyboard.
            </p>
          </div>

          <dl className="mt-3 space-y-2 rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-3 text-sm">
            <div>
              <dt className="font-bold text-[#1D1810]">Why microphone access is needed</dt>
              <dd className="mt-0.5 text-[#4A4030]">
                To listen to your questions, reflections, or prayers and reply naturally in real time.
              </dd>
            </div>
            <div className="border-t border-[#EAE0C8] pt-2">
              <dt className="font-bold text-[#1D1810]">When recording starts and stops</dt>
              <dd className="mt-0.5 text-[#4A4030]">
                Once you allow access, starting a voice conversation turns on the mic. Listening stops when you mute, type, leave the app or end the session.
              </dd>
            </div>
            <div className="border-t border-[#EAE0C8] pt-2">
              <dt className="font-bold text-[#1D1810]">How your voice is processed</dt>
              <dd className="mt-0.5 text-[#4A4030]">
                Audio is streamed securely to generate your mentor&apos;s response and is not stored as raw audio recordings by default.
              </dd>
            </div>
          </dl>

          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={() => void startActiveSession('voice')}
              className="btn-gold-gloss flex min-h-12 sm:flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold"
            >
              <Mic className="h-4 w-4" />
              <span>Continue to microphone</span>
            </button>
            <button
              type="button"
              onClick={() => void startActiveSession('keyboard')}
              className="btn-cream-outline flex min-h-12 sm:flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold"
            >
              <Keyboard className="h-4 w-4 text-[#3D4B26]" />
              <span>Use keyboard</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPhase('home')}
            className="mt-1 h-11 w-full text-sm font-semibold text-[#5C4E38] hover:text-[#1D1810]"
          >
            Cancel
          </button>
        </ParchmentSheet>
      </div>
    );
  }

  // ==================== ACTIVE TALK SESSION (IMMERSIVE FULL-BLEED SANCTUARY) ====================
  if (phase === 'active') {
    const isFinal30s = secondsLeft <= 30;
    return (
      <div className="safe-sides live-session fixed inset-0 z-40 flex flex-col overflow-hidden text-[#1D1810]">
        <BiblicalEnvironment
          environment={environment}
          animationsEnabled={user.preferences.environmentalAnimations}
          reducedMotion={user.preferences.reducedMotion}
          fixedBackdrop={false}
        />

        {/* Olive-glass Session Header */}
        <header className="pt-safe nav-olive-glass relative z-20 flex shrink-0 items-center justify-between gap-1 border-b px-2 pb-1 text-[#FFFDF7] sm:px-6">
          <div className="flex min-w-0 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:gap-3">
            <span
              data-testid="session-timer"
              className={`rounded-full border px-2 py-0.5 font-mono text-xs font-bold tabular-nums sm:text-sm ${
                isFinal30s
                  ? 'border-amber-300 bg-amber-500/25 text-amber-100'
                  : 'border-[#F3C857]/55 bg-[#FFF6DC]/15 text-[#FFF8E4]'
              }`}
            >
              {formatCountdown(secondsLeft)} left
            </span>
            <span
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F2E9D2]"
              aria-live="polite"
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  status === 'Speaking...' || status === 'Listening...'
                    ? 'animate-pulse bg-[#F6CB5B]'
                    : status === 'Reflecting...'
                      ? 'animate-pulse bg-[#A6C96E]'
                      : status === 'Connection interrupted'
                        ? 'bg-amber-400'
                        : 'bg-[#8DB85A]'
                }`}
              />
              <span>{status}</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCaptionsEnabled((v) => !v)}
              aria-pressed={captionsEnabled}
              className={`inline-flex h-11 items-center rounded-full px-2.5 text-xs font-bold transition-colors whitespace-nowrap ${
                captionsEnabled
                  ? 'nav-gold-active text-[#1D1810]'
                  : 'border border-[#F6EFDF]/25 text-[#F6EFDF] hover:bg-white/10'
              }`}
            >
              Captions
            </button>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open transcript"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[#F6EFDF]/90 hover:bg-white/15"
            >
              <FileText className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setReportOpen(true);
                setReportSubmitted(false);
              }}
              aria-label="Report AI response"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[#F6EFDF]/90 hover:bg-white/15"
            >
              <Flag className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Center Stage — Intact live caption card first + expandable Scripture + viewport-aware mentor stage */}
        <main className="relative z-20 flex min-h-0 flex-1 flex-col items-center overflow-hidden px-4 pt-2 pb-0 sm:px-6">
          <div className="session-stage flex h-full min-h-0 w-full max-w-2xl flex-col items-center gap-1">
            <div ref={sessionContentRef} className="session-content flex min-w-0 w-full flex-col items-center justify-start gap-2 overflow-y-auto px-1 pt-0.5 pb-1">
              {sessionError && (
                <div
                  role="alert"
                  className="flex w-full shrink-0 items-center justify-between gap-3 rounded-2xl border border-[#D9822B] bg-[#FFF4E0]/95 px-4 py-3 text-xs font-semibold text-[#6F3809] shadow-lg backdrop-blur"
                >
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-[#B85C0B]" />
                    <span>{sessionError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSessionError(null)}
                    aria-label="Dismiss error"
                    className="p-1 text-[#6F3809] hover:text-[#1D1810]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              {captionsEnabled && liveCaption && currentMessage && (
                <div className="parchment-sheet flex w-full max-w-xl shrink-0 flex-col rounded-[22px] px-4 pb-3">
                  <MentorCaptions
                    key={currentMessage.id}
                    text={liveCaption}
                    speaker={currentMessage.role}
                    streaming={streaming}
                    getProgress={isSpeakingAudio && !speakerMuted ? getReplyProgress : undefined}
                    reducedMotion={user.preferences.reducedMotion}
                  />
                  {(activeScriptures.length > 0 || ttsRetryText) && (
                    <div className="mt-1 flex flex-wrap items-center justify-center gap-1 border-t border-[#E6D6AE]/80 pt-1">
                      {activeScriptures.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setScriptureExpanded((v) => !v)}
                          aria-expanded={scriptureExpanded}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-[#D4AE68]/70 bg-[#FAF0D8] px-3 py-1 text-xs font-bold text-[#5E4114] transition-colors hover:bg-[#F3E2BA]"
                        >
                          <BookOpen className="h-3.5 w-3.5 text-[#B4740E]" aria-hidden="true" />
                          <span>{activeScriptures[0].reference}</span>
                          <span className="text-[11px] font-semibold text-[#8C5B12]">
                            {scriptureExpanded ? 'Hide verse' : 'Read verse'}
                          </span>
                        </button>
                      )}
                      {ttsRetryText && (
                        <button
                          type="button"
                          onClick={handleRetryTts}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold text-[#9C610B] hover:underline"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>Retry voice playback</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeScriptures.length > 0 && (!captionsEnabled || !liveCaption || scriptureExpanded) && (
                <div className="w-full max-w-xl shrink-0 space-y-2">
                  {activeScriptures.slice(0, 1).map((sc) => (
                    <ScriptureCard key={sc.reference} scripture={sc} compact variant="parchment" />
                  ))}
                </div>
              )}

              {!captionsEnabled && currentMessage?.role === 'mentor' && (
                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="btn-cream-outline min-h-11 shrink-0 rounded-full px-4 text-sm font-bold"
                >
                  Read reply
                </button>
              )}

              {reflectionHint && (!captionsEnabled || !liveCaption) && (
                <p className="max-w-lg shrink-0 rounded-full border border-[#D99216]/60 bg-[#FFF8E4]/92 px-4 py-1.5 text-center text-xs font-semibold text-[#4A3614] shadow-sm">
                  Reflection: {reflectionHint}
                </p>
              )}
              {messages.length === 0 && !sendingTurn && !liveCaption && (
                <div className="flex w-full max-w-xl shrink-0 flex-col items-center gap-2 pt-1">
                  <div className="starter-hint rounded-full border border-[#F5D687]/45 bg-[#2A331C]/75 px-4 py-1.5 text-center text-xs font-semibold text-[#FFFDF7] backdrop-blur-md">
                    {inputMode === 'keyboard' ? 'Choose a prompt or write a message' : 'Choose a prompt or speak aloud'}
                  </div>
                  <div className="flex flex-wrap justify-center gap-2">
                    {starters.map((starter) => (
                      <button
                        key={starter}
                        type="button"
                        onClick={() => void sendTextMessage(starter)}
                        className="parchment-tile inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold text-[#1D1810] shadow-md"
                      >
                        <Sparkles className="h-3.5 w-3.5 text-[#C87E0F]" aria-hidden="true" />
                        <span>{starter}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="session-portrait relative flex items-end justify-center">
              <MentorAvatar
                action={mentorAction === 'lean_in' && !micCapturing ? 'speaking_base' : mentorAction}
                getAudioRms={getMentorRms}
                isSpeakingAudio={isSpeakingAudio && !speakerMuted}
                reducedMotion={user.preferences.reducedMotion}
                size="stage"
                className="session-mentor"
              />
            </div>
          </div>
        </main>

        {/* Bottom Olive-Glass Controls Bar */}
        <footer className="pb-safe nav-olive-glass relative z-20 shrink-0 border-t px-2 pt-1 text-[#FFFDF7] sm:px-6">
          <div className="mx-auto max-w-2xl space-y-1.5">
            <div className="session-waveform mx-auto w-full max-w-md">
              <AudioWaveform
                active={isSpeakingAudio || micCapturing}
                getEnergy={getWaveformEnergy}
                reducedMotion={user.preferences.reducedMotion}
                label={isSpeakingAudio ? 'Mentor speaking waveform' : 'Microphone waveform'}
              />
            </div>

            {inputMode === 'keyboard' && (
              <form onSubmit={handleSendKeyboardMessage} className="flex items-center gap-2">
                <input
                  type="text"
                  value={textDraft}
                  onChange={(e) => setTextDraft(e.target.value)}
                  placeholder="Write a message…"
                  aria-label="Message your Bible mentor"
                  className="parchment-input h-12 flex-1 rounded-full px-4 text-sm font-medium"
                />
                {textDraft && (
                  <button
                    type="button"
                    onClick={handleDiscardRecording}
                    aria-label="Discard draft"
                    className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-[#F6EFDF]/30 bg-white/10 text-[#F6EFDF] hover:bg-white/20"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="submit"
                  disabled={!textDraft.trim() || sendingTurn}
                  aria-label="Send message"
                  className="btn-gold-gloss inline-flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-45"
                >
                  <Send className="h-5 w-5" />
                </button>
              </form>
            )}

            {recordingFallback && (
              <div className="flex items-center justify-between rounded-full border border-[#F3C55A]/60 bg-[#FFF8E4] px-4 py-2 text-[#1D1810]">
                <span className="text-xs font-bold">Recording voice note...</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDiscardRecording}
                    className="min-h-[36px] rounded-full px-3 text-xs font-semibold text-[#5C4E38] hover:bg-[#EFE2C0]"
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    onClick={handleFinishFallbackRecording}
                    className="btn-gold-gloss min-h-[36px] rounded-full px-4 text-xs font-bold"
                  >
                    Transcribe
                  </button>
                </div>
              </div>
            )}

            <div className="session-actions flex flex-wrap items-center justify-center gap-1.5 sm:gap-3">
              {/* Mic mute */}
              {inputMode === 'voice' && !recordingFallback && (
                <button
                  type="button"
                  onClick={() => {
                    if (micMuted) {
                      void resumeLiveMic();
                    } else {
                      wantsMic.current = false;
                      setMicMuted(true);
                      liveClientRef.current?.setMicMuted(true);
                    }
                  }}
                  aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
                  className={`inline-flex h-11 min-w-[48px] items-center justify-center gap-2 rounded-full border px-4 text-xs font-bold transition-colors ${
                    micMuted
                      ? 'border-amber-300/70 bg-amber-900/50 text-amber-100'
                      : 'border-[#F6EFDF]/28 bg-white/10 text-[#FFFDF7] hover:bg-white/20'
                  }`}
                >
                  {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4 text-[#F8CD56]" />}
                  <span className="hidden sm:inline">{micMuted ? 'Mic off' : 'Mic on'}</span>
                </button>
              )}

              {/* Speaker mute */}
              <button
                type="button"
                onClick={() => {
                  const next = !speakerMuted;
                  setSpeakerMuted(next);
                  playerRef.current?.setMuted(next);
                }}
                aria-label={speakerMuted ? 'Unmute speaker' : 'Mute speaker'}
                className={`inline-flex h-11 min-w-[48px] items-center justify-center gap-2 rounded-full border px-4 text-xs font-bold transition-colors ${
                  speakerMuted
                    ? 'border-amber-300/70 bg-amber-900/50 text-amber-100'
                    : 'border-[#F6EFDF]/28 bg-white/10 text-[#FFFDF7] hover:bg-white/20'
                }`}
              >
                {speakerMuted ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4 text-[#F8CD56]" />
                )}
                <span className="hidden sm:inline">{speakerMuted ? 'Muted' : 'Audio'}</span>
              </button>

              {/* Voice / Keyboard toggle */}
              <button
                type="button"
                onClick={handleToggleMode}
                aria-label={inputMode === 'voice' ? 'Switch to keyboard' : 'Switch to voice'}
                className="inline-flex h-11 min-w-[48px] items-center justify-center gap-2 rounded-full border border-[#F6EFDF]/28 bg-white/10 px-4 text-xs font-bold text-[#FFFDF7] hover:bg-white/20"
              >
                {inputMode === 'voice' ? (
                  <>
                    <Keyboard className="h-4 w-4 text-[#F8CD56]" />
                    <span className="max-sm:sr-only">Keyboard</span>
                  </>
                ) : (
                  <>
                    <Mic className="h-4 w-4 text-[#F8CD56]" />
                    <span>Voice</span>
                  </>
                )}
              </button>

              {/* Stop reply (barge-in) */}
              {isSpeakingAudio && (
                <button
                  type="button"
                  onClick={handleStopReply}
                  aria-label="Stop mentor reply"
                  className="btn-gold-gloss inline-flex h-11 items-center justify-center gap-2 rounded-full px-4 text-xs font-bold"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  <span className="max-sm:sr-only">Stop reply</span>
                </button>
              )}

              {/* End Session */}
              <button
                type="button"
                onClick={() => void transitionToReflection()}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-[#A83C34] px-4 text-xs font-bold text-white shadow-md transition-colors hover:bg-[#BF483F]"
              >
                <PhoneOff className="h-4 w-4" />
                <span>End<span className="max-sm:sr-only"> session</span></span>
              </button>
            </div>
          </div>
        </footer>

        {/* Transcript Drawer */}
        {drawerOpen && (
          <div
            className="safe-sides fixed inset-0 z-50 flex justify-end bg-[#181E12]/65 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Conversation transcript"
          >
            <div className="parchment-sheet flex h-full w-full max-w-md flex-col rounded-none border-l border-[#D5C39C]">
              <div className="pt-safe flex items-center justify-between border-b border-[#D5C39C] px-5 py-4">
                <h2 className="font-serif text-lg font-bold text-[#1D1810]">Transcript</h2>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close transcript"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#C6B892] bg-[#FFFDF7] text-[#3E3628]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="pb-safe flex-1 space-y-3 overflow-y-auto p-5">
                {messages.length === 0 ? (
                  <p className="text-sm text-[#5C4E38]">
                    Your conversation transcript will appear here as you speak or write.
                  </p>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-2xl p-3.5 text-sm leading-relaxed ${
                        m.role === 'user'
                          ? 'ml-6 border border-[#D99216]/50 bg-[#FCE8B2] text-[#1D1810]'
                          : 'mr-6 border border-[#D8C69E] bg-[#FFFDF7] text-[#1D1810]'
                      }`}
                    >
                      <p className="mb-1 text-xs font-bold text-[#7A5615]">
                        {m.role === 'user' ? firstName : 'Bible Voice'}
                      </p>
                      <p className={m.role === 'mentor' ? 'font-serif' : ''}>{m.text}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Report Response Modal */}
        {reportOpen && (
          <div
            className="pt-safe pb-safe safe-sides fixed inset-0 z-50 flex items-center justify-center bg-[#181E12]/65 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label="Report AI response"
          >
            <ParchmentSheet showSprigs={false} className="mx-3 max-h-full w-full max-w-md overflow-y-auto overscroll-contain">
              <div className="flex items-center justify-between">
                <h2 className="font-serif text-xl font-bold text-[#1D1810]">Report a response</h2>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  aria-label="Close report dialog"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#C6B892] bg-[#FFFDF7] text-[#3E3628]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              {reportSubmitted ? (
                <div className="mt-4 space-y-4">
                  <p className="text-sm text-[#3E3628]">
                    Thank you for letting us know. Your report has been recorded for review.
                  </p>
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    className="btn-gold-gloss h-11 w-full rounded-full text-sm font-bold"
                  >
                    Done
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmitReport} className="mt-4 space-y-4">
                  <label htmlFor="report-reason" className="block text-sm font-medium text-[#3E3628]">
                    What felt inaccurate, unhelpful, or concerning?
                  </label>
                  <textarea
                    id="report-reason"
                    rows={3}
                    required
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="Share a brief note..."
                    className="parchment-input w-full rounded-2xl p-3 text-sm"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setReportOpen(false)}
                      className="btn-cream-outline h-11 rounded-full px-5 text-sm font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="btn-gold-gloss h-11 rounded-full px-5 text-sm font-bold"
                    >
                      Submit report
                    </button>
                  </div>
                </form>
              )}
            </ParchmentSheet>
          </div>
        )}
      </div>
    );
  }

  // ==================== SESSION REFLECTION ====================
  return (
    <div className="mx-auto max-w-[600px] pb-8">
      <div className="relative -mb-6 flex justify-center">
        <MentorAvatar
          key="reflection"
          action="pray"
          reducedMotion={user.preferences.reducedMotion}
          size="medium"
        />
      </div>

      <ParchmentSheet>
        <div className="text-center">
          <div className="mx-auto mb-1 inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#9A630D]">
            <Sparkles className="h-3.5 w-3.5" />
            <span>Session Reflection</span>
          </div>
          <h1 className="font-serif text-2xl font-bold text-[#1D1810] sm:text-3xl">
            {recapLoading ? 'Preparing your reflection...' : recap?.title || 'Time in Scripture'}
          </h1>
          <GoldFlourish className="mt-1.5 w-36" />
        </div>

        {recapLoading ? (
          <div className="mt-6 space-y-3">
            <div className="h-18 animate-pulse rounded-2xl bg-[#EEDFB8]" />
            <div className="h-24 animate-pulse rounded-2xl bg-[#EEDFB8]" />
            <div className="h-16 animate-pulse rounded-2xl bg-[#EEDFB8]" />
          </div>
        ) : (
          recap && (
            <div className="mt-5 space-y-4">
              <section className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4">
                <h2 className="text-xs font-bold uppercase tracking-wide text-[#8C5B14]">
                  What we explored
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-[#2D2418] sm:text-base">
                  {recap.whatWeExplored}
                </p>
              </section>

              {Array.isArray(recap.scriptureToRemember) && recap.scriptureToRemember.length > 0 && (
                <section className="space-y-2.5">
                  <h2 className="text-xs font-bold uppercase tracking-wide text-[#8C5B14]">
                    Scripture to remember
                  </h2>
                  {recap.scriptureToRemember.map((sc) => (
                    <ScriptureCard key={sc.reference} scripture={sc} variant="parchment" />
                  ))}
                </section>
              )}

              <section className="parchment-tile-selected rounded-2xl p-4">
                <h2 className="text-xs font-bold uppercase tracking-wide text-[#7E500A]">
                  Today&apos;s takeaway
                </h2>
                <p className="mt-1.5 font-serif text-base font-medium leading-relaxed text-[#1D1810]">
                  {recap.todaysTakeaway}
                </p>
              </section>

              <section className="rounded-2xl border border-[#D8C69E] bg-[#FFFDF7] p-4">
                <h2 className="text-xs font-bold uppercase tracking-wide text-[#4D6429]">
                  A moment to reflect
                </h2>
                <p className="mt-1.5 font-serif text-sm italic leading-relaxed text-[#3E3628]">
                  {recap.momentToReflect}
                </p>
              </section>

              {!savedToJournal && (
                <div>
                  <label htmlFor="reflection-note" className="mb-1.5 block text-xs font-semibold text-[#5C4E38]">
                    Personal reflection note (optional — saved only if you choose Save to Journal)
                  </label>
                  <textarea
                    id="reflection-note"
                    rows={3}
                    value={journalNote}
                    onChange={(e) => setJournalNote(e.target.value)}
                    placeholder="Write a personal thought or prayer to keep in your Spiritual Journal..."
                    className="parchment-input w-full rounded-2xl p-3.5 text-sm"
                  />
                </div>
              )}

              <div className="flex flex-col gap-2.5 pt-2 sm:flex-row">
                <button
                  type="button"
                  disabled={savedToJournal || savingJournal}
                  onClick={handleSaveToJournal}
                  className="btn-gold-gloss flex min-h-12 sm:flex-1 items-center justify-center gap-2 rounded-full px-5 text-sm font-bold disabled:opacity-65"
                >
                  {savedToJournal ? (
                    <>
                      <Check className="h-4 w-4" />
                      <span>Saved to Journal</span>
                    </>
                  ) : (
                    <span>{savingJournal ? 'Saving...' : 'Save to Journal'}</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void startConversation()}
                  className="btn-cream-outline flex min-h-12 sm:flex-1 items-center justify-center rounded-full px-5 text-sm font-bold"
                >
                  Start another conversation
                </button>

                <button
                  type="button"
                  onClick={() => setPhase('home')}
                  className="flex h-[50px] items-center justify-center rounded-full border border-[#C6B892] bg-[#FFFDF7]/70 px-5 text-sm font-semibold text-[#3E3628] hover:text-[#1D1810]"
                >
                  Return home
                </button>
              </div>
            </div>
          )
        )}
      </ParchmentSheet>
    </div>
  );
}
