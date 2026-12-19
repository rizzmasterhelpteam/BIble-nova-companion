export type GuidanceStyle = 'gentle' | 'teacher' | 'direct';

export type ChristianTradition =
  | 'non_denominational'
  | 'catholic'
  | 'protestant'
  | 'orthodox'
  | 'exploring'
  | 'unspecified';

export type EnvironmentId =
  | 'garden_of_peace'
  | 'shepherds_hills'
  | 'ancient_jerusalem'
  | 'still_waters'
  | 'candlelit_sanctuary'
  | 'under_the_stars';

export type MentorAction =
  | 'hero'
  | 'speaking_base'
  | 'thoughtful'
  | 'compassionate'
  | 'teach'
  | 'lean_in'
  | 'approve'
  | 'open_hand'
  | 'pray'
  | 'rejoice';

export type SubscriptionStatus =
  | 'none'
  | 'active'
  | 'pending'
  | 'canceled_active'
  | 'grace_period'
  | 'expired'
  | 'revoked'
  | 'refunded';

export type SubscriptionPlanId = 'biblenova' | 'biblenovayearly';

export function getPlanDisplayLabel(planId: SubscriptionPlanId | null | undefined): string {
  return planId === 'biblenovayearly' ? 'Yearly' : 'Monthly';
}

export type SupportedVoiceName = 'Fenrir' | 'Charon' | 'Puck' | 'Kore' | 'Zephyr';

export type StudyModeId =
  | 'understand_passage'
  | 'peace_difficult_times'
  | 'prayer_together'
  | 'living_faith'
  | 'custom_study';

export interface SubscriptionRecord {
  status: SubscriptionStatus;
  planId: SubscriptionPlanId | null;
  purchaseToken?: string | null;
  startedAt?: string | null;
  expiresAt?: string | null;
  graceEndsAt?: string | null;
  updatedAt: string;
  source: 'google_play' | 'dev_simulator' | 'none';
}

export interface EntitlementSummary {
  active: boolean;
  unlimited: boolean;
  dailyLimit: number;
  maxSessionSeconds: number;
  status: SubscriptionStatus;
  planId: SubscriptionPlanId | null;
  expiresAt: string | null;
  graceEndsAt: string | null;
  source: SubscriptionRecord['source'] | 'permanent';
}

export interface ScriptureReference {
  reference: string;
  book?: string;
  chapter?: number;
  verseStart?: number;
  verseEnd?: number;
  text: string;
  translation: string;
  isExactQuote: boolean;
  validated: boolean;
  context?: string[];
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'mentor';
  text: string;
  timestamp: string;
  scriptureReferences?: ScriptureReference[];
  mentorAction?: MentorAction;
}

export interface JournalEntry {
  id: string;
  userId: string;
  title: string;
  sessionType: 'talk' | 'study';
  studyMode?: StudyModeId;
  guidanceStyle: GuidanceStyle;
  createdAt: string;
  updatedAt: string;
  summary: string;
  scriptureReferences: ScriptureReference[];
  takeaway: string;
  reflectionPrompt?: string;
  userNotes: string;
  messages: ConversationMessage[];
}

export interface UserPreferences {
  guidanceStyle: GuidanceStyle;
  tradition: ChristianTradition;
  translation: 'WEB';
  spokenReplies: boolean;
  liveCaptions: boolean;
  reducedMotion: boolean;
  environmentalAnimations: boolean;
  ambientSound: boolean;
  voiceName: SupportedVoiceName;
  playbackVolume: number;
  environmentId: EnvironmentId;
  autoDayNight: boolean;
  saveTranscripts: boolean;
  saveSpiritualJournal: boolean;
}

export interface TalkStarterPlan {
  activity: 'prayer' | 'verse' | 'reflection';
  time: 'morning' | 'day' | 'night' | 'anytime';
}

export function parseTalkStarterPlan(raw: unknown): TalkStarterPlan | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { activity, time } = raw as Partial<TalkStarterPlan>;
  if (
    (activity === 'prayer' || activity === 'verse' || activity === 'reflection') &&
    (time === 'morning' || time === 'day' || time === 'night' || time === 'anytime')
  ) return { activity, time };
}

export interface OnboardingState {
  completed: boolean;
  goal: string;
  friction: string;
  guidanceStyle: GuidanceStyle;
  starterPlan?: TalkStarterPlan;
  planReady: boolean;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  hasPassword?: boolean;
  createdAt: string;
  onboarding: OnboardingState;
  preferences: UserPreferences;
  entitlement: EntitlementSummary;
}

export interface CustomStudyConfig {
  title: string;
  topic: string;
  passage?: string;
  depth: 'gentle' | 'balanced' | 'deep';
  personalContext?: string;
}

export interface MentorTurnResponse {
  spokenReply: string;
  caption: string;
  scriptureReferences: ScriptureReference[];
  reflectionQuestion: string;
  practicalApplication: string;
  mentorAction: MentorAction;
  sessionTopic: string;
  audioBase64?: string | null;
  audioMimeType?: string | null;
  ttsError?: string | null;
}

export interface StudyFeedbackResponse {
  keyTeaching: string;
  whatYouUnderstood: string;
  relevantScripture: ScriptureReference[];
  practicalApplication: string;
  reflectionPrompt: string;
  suggestedTitle: string;
}

export interface SessionRecapResponse {
  title: string;
  whatWeExplored: string;
  scriptureToRemember: ScriptureReference[];
  todaysTakeaway: string;
  momentToReflect: string;
}

export interface EnvironmentMeta {
  id: EnvironmentId;
  name: string;
  subtitle: string;
  timeOfDay: 'morning' | 'afternoon' | 'evening' | 'night';
  imagePath: string;
  overlayTint: string;
  animationKind: 'garden' | 'hills' | 'jerusalem' | 'waters' | 'sanctuary' | 'stars';
}

export const ENVIRONMENTS: EnvironmentMeta[] = [
  {
    id: 'garden_of_peace',
    name: 'Garden of Peace',
    subtitle: 'Ancient olive trees in warm morning light',
    timeOfDay: 'morning',
    imagePath: '/assets/environments/garden_of_peace.webp',
    overlayTint: 'from-[#171C17]/70 via-[#171C17]/15 to-[#171C17]/85',
    animationKind: 'garden',
  },
  {
    id: 'shepherds_hills',
    name: "The Shepherd's Hills",
    subtitle: 'Rolling green and golden afternoon meadows',
    timeOfDay: 'afternoon',
    imagePath: '/assets/environments/shepherds_hills.webp',
    overlayTint: 'from-[#171C17]/65 via-[#171C17]/10 to-[#171C17]/85',
    animationKind: 'hills',
  },
  {
    id: 'ancient_jerusalem',
    name: 'Ancient Jerusalem',
    subtitle: 'Warm sandstone arches at peaceful sunset',
    timeOfDay: 'evening',
    imagePath: '/assets/environments/ancient_jerusalem.webp',
    overlayTint: 'from-[#171C17]/68 via-[#171C17]/18 to-[#171C17]/88',
    animationKind: 'jerusalem',
  },
  {
    id: 'still_waters',
    name: 'By the Still Waters',
    subtitle: 'Calm early morning lake and misty hills',
    timeOfDay: 'morning',
    imagePath: '/assets/environments/still_waters.webp',
    overlayTint: 'from-[#171C17]/62 via-[#171C17]/12 to-[#171C17]/84',
    animationKind: 'waters',
  },
  {
    id: 'candlelit_sanctuary',
    name: 'Candlelit Sanctuary',
    subtitle: 'Quiet stone chamber with warm candlelight',
    timeOfDay: 'night',
    imagePath: '/assets/environments/candlelit_sanctuary.webp',
    overlayTint: 'from-[#171C17]/72 via-[#171C17]/20 to-[#171C17]/90',
    animationKind: 'sanctuary',
  },
  {
    id: 'under_the_stars',
    name: 'Under the Stars',
    subtitle: 'Still desert night sky and warm lantern light',
    timeOfDay: 'night',
    imagePath: '/assets/environments/under_the_stars.webp',
    overlayTint: 'from-[#171C17]/65 via-[#171C17]/15 to-[#171C17]/88',
    animationKind: 'stars',
  },
];

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  guidanceStyle: 'teacher',
  tradition: 'non_denominational',
  translation: 'WEB',
  spokenReplies: true,
  liveCaptions: true,
  reducedMotion: false,
  environmentalAnimations: true,
  ambientSound: false,
  voiceName: 'Fenrir',
  playbackVolume: 0.9,
  environmentId: 'garden_of_peace',
  autoDayNight: true,
  saveTranscripts: true,
  saveSpiritualJournal: true,
};

export function normalizeGuidanceStyle(raw: unknown): GuidanceStyle {
  if (typeof raw !== 'string') return 'teacher';
  const key = raw.trim().toLowerCase();
  if (key === 'gentle' || key === 'supportive' || key === 'gentle_companion') return 'gentle';
  if (key === 'teacher' || key === 'straight_talk' || key === 'biblical_teacher') return 'teacher';
  if (key === 'direct' || key === 'brutally_honest' || key === 'direct_wisdom') return 'direct';
  return 'teacher';
}

export function getGuidanceStyleLabel(style: GuidanceStyle): string {
  switch (style) {
    case 'gentle':
      return 'Gentle Companion';
    case 'direct':
      return 'Direct Wisdom';
    case 'teacher':
    default:
      return 'Biblical Teacher';
  }
}

export function getEnvironmentForHour(hour: number): EnvironmentId {
  if (hour >= 5 && hour < 11) return 'garden_of_peace';
  if (hour >= 11 && hour < 17) return 'shepherds_hills';
  if (hour >= 17 && hour < 20) return 'ancient_jerusalem';
  if (hour >= 20 && hour < 23) return 'candlelit_sanctuary';
  return 'under_the_stars';
}

export function buildOnboardingPreview(params: {
  firstName: string;
  goal: string;
  guidanceStyle: GuidanceStyle;
}): string {
  const name = params.firstName.trim() || 'friend';
  const goalPhrase = params.goal
    ? params.goal.replace(/\.$/, '').toLowerCase()
    : 'explore Scripture together';

  switch (params.guidanceStyle) {
    case 'gentle':
      return `${name}, we will move at a peaceful pace as you ${goalPhrase}—always with warmth, patience, and room to breathe.`;
    case 'direct':
      return `${name}, I will give you clear, honest biblical perspective as you ${goalPhrase}, helping you turn reflection into steady daily action.`;
    case 'teacher':
    default:
      return `${name}, I will explain Scripture clearly in its context and connect each passage to everyday life as you ${goalPhrase}.`;
  }
}

export function selectMentorActionForTurn(input: {
  isListening?: boolean;
  micActive?: boolean;
  text?: string;
  explicitAction?: string;
  studyMode?: StudyModeId;
}): MentorAction {
  // Never display listening animation unless microphone is genuinely capturing audio
  if (input.isListening && input.micActive) {
    return 'lean_in';
  }

  const validExplicit: MentorAction[] = [
    'hero',
    'speaking_base',
    'thoughtful',
    'compassionate',
    'teach',
    'lean_in',
    'approve',
    'open_hand',
    'pray',
    'rejoice',
  ];
  if (input.explicitAction && validExplicit.includes(input.explicitAction as MentorAction)) {
    // Guard against explicit lean_in if not listening and text implies another state
    if (input.explicitAction !== 'lean_in' || input.micActive) {
      return input.explicitAction as MentorAction;
    }
  }

  const lower = (input.text || '').toLowerCase();
  if (
    input.studyMode === 'prayer_together' ||
    /\b(let us pray|let's pray|heavenly father|lord,? we|amen\b|prayer)\b/.test(lower)
  ) {
    return 'pray';
  }
  if (/\b(grief|loss|mourn|hurting|broken heart|sorrow|tears|anxious|afraid|fear|struggling|heavy)\b/.test(lower)) {
    return 'compassionate';
  }
  if (/\b(thankful|grateful|gratitude|rejoice|joy|praise|celebrate|wonderful news|blessed)\b/.test(lower)) {
    return 'rejoice';
  }
  if (/\b(well done|proud|encouraging step|good question|progress|meaningful step|thoughtful)\b/.test(lower)) {
    return 'approve';
  }
  if (/\b(psalm|proverbs|romans|matthew|john|isaiah|chapter|verse|scripture|context|passage|gospel|means)\b/.test(lower)) {
    return 'teach';
  }
  if (/\b(peace|rest|welcome|here with you|not alone|take heart|courage|comfort)\b/.test(lower)) {
    return 'open_hand';
  }
  return 'thoughtful';
}

export interface AudioSmootherState {
  smoothed: number;
  speaking: boolean;
  silentFrames: number;
}

export function smoothAudioLevel(
  rms: number,
  prev: AudioSmootherState,
  options?: {
    noiseFloor?: number;
    attack?: number;
    release?: number;
    silenceHoldFrames?: number;
  }
): AudioSmootherState {
  const noiseFloor = options?.noiseFloor ?? 0.015;
  const attack = options?.attack ?? 0.45;
  const release = options?.release ?? 0.22;
  const silenceHoldFrames = options?.silenceHoldFrames ?? 6;

  const clamped = Math.max(0, Math.min(1, Number.isFinite(rms) ? rms : 0));
  const aboveFloor = clamped > noiseFloor ? Math.min(1, (clamped - noiseFloor) / (0.28 - noiseFloor)) : 0;

  const coeff = aboveFloor > prev.smoothed ? attack : release;
  const nextSmoothed = prev.smoothed + (aboveFloor - prev.smoothed) * coeff;

  if (aboveFloor > 0.02) {
    return {
      smoothed: nextSmoothed,
      speaking: true,
      silentFrames: 0,
    };
  }

  const nextSilentFrames = prev.silentFrames + 1;
  const stillSpeaking = prev.speaking && nextSilentFrames < silenceHoldFrames && nextSmoothed > 0.01;
  return {
    smoothed: stillSpeaking ? nextSmoothed : 0,
    speaking: stillSpeaking,
    silentFrames: nextSilentFrames,
  };
}
