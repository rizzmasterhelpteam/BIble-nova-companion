import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  selectMentorActionForTurn,
  type ChristianTradition,
  type ConversationMessage,
  type CustomStudyConfig,
  type GuidanceStyle,
  type MentorTurnResponse,
  type ScriptureReference,
  type SessionRecapResponse,
  type StudyFeedbackResponse,
  type StudyModeId,
  type SupportedVoiceName,
} from '../../shared/types.js';
import { buildMentorSystemInstruction, buildStudyModePrompt } from '../prompts/mentorPrompts.js';
import {
  lookupPassage,
  searchScripture,
  validateScriptureReferences,
} from '../scripture/scriptureService.js';

export const AI_MODELS = {
  live: process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live',
  structured: process.env.GEMINI_STRUCTURED_MODEL || 'gemini-4-hydrogen',
  fallback: process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.1-flash-lite',
  transcribe: process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe',
  tts: process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
} as const;

const STRUCTURED_TIMEOUT_MS = 12_000;
const TTS_TIMEOUT_MS = 4_500;

let sharedAi: GoogleGenAI | null = null;
let sharedV1BetaAi: GoogleGenAI | null = null;

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new AiServiceError(
      'AI_NOT_CONFIGURED',
      'Gemini API key is not configured on the server.',
      503,
      false
    );
  }
  return key;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = requireApiKey();
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedAi;
}

export function getGeminiV1BetaClient(): GoogleGenAI {
  const apiKey = requireApiKey();
  if (!sharedV1BetaAi) {
    sharedV1BetaAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedV1BetaAi;
}

export class AiServiceError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode: number = 502,
    public readonly isAuthError: boolean = false
  ) {
    super(message);
    this.name = 'AiServiceError';
  }
}

function isAuthFailure(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  const status = (err as { status?: number })?.status;
  return (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthorized') ||
    msg.includes('invalid api key')
  );
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function buildGroundedScriptureContext(userText: string, explicitPassage?: string): string {
  const grounded: ScriptureReference[] = [];
  if (explicitPassage) {
    const exact = lookupPassage(explicitPassage);
    if (exact) grounded.push(exact);
  }

  // Detect any verse references inside the user's message
  const refMatches = userText.match(/(?:[1-3]\s*)?[A-Za-z]+\s+\d+(?::\d+(?:-\d+)?)?/g) || [];
  for (const raw of refMatches) {
    const exact = lookupPassage(raw);
    if (exact && !grounded.some((g) => g.reference === exact.reference)) {
      grounded.push(exact);
    }
  }

  // Keyword search for helpful relevant verses
  const searchHits = searchScripture(userText, 4);
  for (const hit of searchHits) {
    if (!grounded.some((g) => g.reference === hit.reference)) {
      grounded.push(hit);
    }
  }

  if (grounded.length === 0) {
    return 'No specific local verses pre-matched. Only cite a reference if you are certain it exists, and paraphrase gently rather than fabricating quotes.';
  }

  return [
    'Verified World English Bible (WEB) passages available for accurate quotation (quote verbatim only from these or clearly paraphrase):',
    ...grounded.slice(0, 6).map((g) => `- ${g.reference} (${g.translation}): "${g.text}"`),
  ].join('\n');
}

export function validateMentorTurnOutput(
  raw: Record<string, unknown>,
  fallbackUserText: string,
  studyMode?: StudyModeId
): MentorTurnResponse {
  const spokenReply =
    typeof raw.spokenReply === 'string' && raw.spokenReply.trim().length > 0
      ? raw.spokenReply.trim()
      : 'Thank you for sharing what is on your heart. Let us pause together and reflect on how Scripture speaks to this moment.';

  const caption =
    typeof raw.caption === 'string' && raw.caption.trim().length > 0
      ? raw.caption.trim()
      : spokenReply;

  const rawRefs = Array.isArray(raw.scriptureReferences)
    ? (raw.scriptureReferences as Array<{ reference?: string; text?: string; isExactQuote?: boolean }>)
    : [];
  const scriptureReferences = validateScriptureReferences(rawRefs);

  const reflectionQuestion =
    typeof raw.reflectionQuestion === 'string' ? raw.reflectionQuestion.trim() : '';

  const practicalApplication =
    typeof raw.practicalApplication === 'string' ? raw.practicalApplication.trim() : '';

  const sessionTopic =
    typeof raw.sessionTopic === 'string' && raw.sessionTopic.trim().length > 0
      ? raw.sessionTopic.trim()
      : 'Scripture Reflection';

  const explicitAction = typeof raw.mentorAction === 'string' ? raw.mentorAction : undefined;
  const mentorAction = selectMentorActionForTurn({
    text: `${spokenReply} ${fallbackUserText}`,
    explicitAction,
    studyMode,
  });

  return {
    spokenReply,
    caption,
    scriptureReferences,
    reflectionQuestion,
    practicalApplication,
    mentorAction,
    sessionTopic,
  };
}

async function generateStructuredJson<T>(params: {
  systemInstruction: string;
  contents: string;
  schema: Record<string, unknown>;
}): Promise<T> {
  const ai = getGeminiClient();

  const callModel = async (model: string, useLowThinking: boolean): Promise<T> => {
    const config: Record<string, unknown> = {
      systemInstruction: params.systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: params.schema,
    };
    if (useLowThinking) {
      config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
    }
    const response = await withTimeout(
      ai.models.generateContent({
        model,
        contents: params.contents,
        config,
      }),
      STRUCTURED_TIMEOUT_MS,
      `Structured generation (${model})`
    );
    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error(`Empty JSON response from ${model}`);
    }
    return JSON.parse(rawText) as T;
  };

  try {
    return await callModel(AI_MODELS.structured, true);
  } catch (err) {
    if (isAuthFailure(err)) {
      throw new AiServiceError(
        'AI_AUTH_ERROR',
        'AI service authentication failed. Please check the configured server API key.',
        403,
        true
      );
    }
    // Transient error -> fallback to configured lightweight model
    try {
      return await callModel(AI_MODELS.fallback, false);
    } catch (fallbackErr) {
      if (isAuthFailure(fallbackErr)) {
        throw new AiServiceError(
          'AI_AUTH_ERROR',
          'AI service authentication failed. Please check the configured server API key.',
          403,
          true
        );
      }
      throw new AiServiceError(
        'AI_GENERATION_FAILED',
        fallbackErr instanceof Error ? fallbackErr.message : 'Unable to generate guidance right now.',
        502,
        false
      );
    }
  }
}

const MENTOR_TURN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    spokenReply: {
      type: Type.STRING,
      description: 'Warm, natural spoken response from the Bible mentor (2-5 sentences).',
    },
    caption: {
      type: Type.STRING,
      description: 'Clean readable caption matching the spoken reply.',
    },
    scriptureReferences: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          reference: { type: Type.STRING, description: 'Canonical book chapter:verse, e.g. Psalm 23:1-3' },
          text: { type: Type.STRING, description: 'Exact WEB wording if provided, or clear paraphrase.' },
          isExactQuote: { type: Type.BOOLEAN },
        },
        required: ['reference', 'text', 'isExactQuote'],
      },
    },
    reflectionQuestion: {
      type: Type.STRING,
      description: 'One gentle, natural follow-up reflection question.',
    },
    practicalApplication: {
      type: Type.STRING,
      description: 'One grounded, practical spiritual step for everyday life.',
    },
    mentorAction: {
      type: Type.STRING,
      description: 'One of: teach, open_hand, compassionate, pray, approve, rejoice, thoughtful.',
    },
    sessionTopic: {
      type: Type.STRING,
      description: 'Short 3-6 word topic summarizing this turn.',
    },
  },
  required: [
    'spokenReply',
    'caption',
    'scriptureReferences',
    'reflectionQuestion',
    'practicalApplication',
    'mentorAction',
    'sessionTopic',
  ],
};

export async function generateMentorTurn(params: {
  firstName: string;
  goal?: string;
  friction?: string;
  guidanceStyle: GuidanceStyle;
  tradition: ChristianTradition;
  history: ConversationMessage[];
  userMessage: string;
  studyMode?: StudyModeId;
  passage?: string;
  prayerTopic?: string;
  livingTopic?: string;
  roleplayEnabled?: boolean;
  customStudy?: CustomStudyConfig;
}): Promise<MentorTurnResponse> {
  const systemBase = buildMentorSystemInstruction({
    firstName: params.firstName,
    goal: params.goal,
    friction: params.friction,
    guidanceStyle: params.guidanceStyle,
    tradition: params.tradition,
    detailedStudy: Boolean(params.studyMode),
  });

  const modeBlock = params.studyMode
    ? buildStudyModePrompt({
        mode: params.studyMode,
        passage: params.passage,
        prayerTopic: params.prayerTopic,
        livingTopic: params.livingTopic,
        roleplayEnabled: params.roleplayEnabled,
        customStudy: params.customStudy,
      })
    : '';

  const groundedContext = buildGroundedScriptureContext(params.userMessage, params.passage);

  const historyLines = params.history
    .slice(-10)
    .map((m) => `${m.role === 'user' ? params.firstName : 'Bible Nova Voice'}: ${m.text}`)
    .join('\n');

  const prompt = [
    modeBlock,
    groundedContext,
    historyLines ? `Recent conversation:\n${historyLines}` : '',
    `${params.firstName}: ${params.userMessage}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const raw = await generateStructuredJson<Record<string, unknown>>({
    systemInstruction: systemBase,
    contents: prompt,
    schema: MENTOR_TURN_SCHEMA,
  });

  return validateMentorTurnOutput(raw, params.userMessage, params.studyMode);
}

const STUDY_FEEDBACK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    suggestedTitle: { type: Type.STRING },
    keyTeaching: { type: Type.STRING },
    whatYouUnderstood: { type: Type.STRING },
    relevantScripture: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          reference: { type: Type.STRING },
          text: { type: Type.STRING },
          isExactQuote: { type: Type.BOOLEAN },
        },
        required: ['reference', 'text', 'isExactQuote'],
      },
    },
    practicalApplication: { type: Type.STRING },
    reflectionPrompt: { type: Type.STRING },
  },
  required: [
    'suggestedTitle',
    'keyTeaching',
    'whatYouUnderstood',
    'relevantScripture',
    'practicalApplication',
    'reflectionPrompt',
  ],
};

export async function generateStudyFeedback(params: {
  firstName: string;
  guidanceStyle: GuidanceStyle;
  tradition: ChristianTradition;
  studyMode: StudyModeId;
  studyTitle: string;
  history: ConversationMessage[];
}): Promise<StudyFeedbackResponse> {
  const transcript = params.history
    .map((m) => `${m.role === 'user' ? params.firstName : 'Mentor'}: ${m.text}`)
    .join('\n');

  const grounded = buildGroundedScriptureContext(transcript);
  const systemInstruction = `${buildMentorSystemInstruction({
    firstName: params.firstName,
    guidanceStyle: params.guidanceStyle,
    tradition: params.tradition,
    detailedStudy: true,
  })}

Summarize this Bible study session faithfully based ONLY on what was actually discussed. Do not assign faith scores, grades, or spiritual ratings. Do not invent insights unrelated to the transcript.`;

  const raw = await generateStructuredJson<Record<string, unknown>>({
    systemInstruction,
    contents: `Study mode: ${params.studyMode} (${params.studyTitle})\n\n${grounded}\n\nTranscript:\n${transcript}`,
    schema: STUDY_FEEDBACK_SCHEMA,
  });

  const refs = validateScriptureReferences(
    Array.isArray(raw.relevantScripture)
      ? (raw.relevantScripture as Array<{ reference?: string; text?: string }>)
      : []
  );

  return {
    suggestedTitle:
      typeof raw.suggestedTitle === 'string' && raw.suggestedTitle.trim()
        ? raw.suggestedTitle.trim()
        : params.studyTitle,
    keyTeaching:
      typeof raw.keyTeaching === 'string' && raw.keyTeaching.trim()
        ? raw.keyTeaching.trim()
        : 'We reflected on how Scripture speaks clearly and gently into everyday life.',
    whatYouUnderstood:
      typeof raw.whatYouUnderstood === 'string' && raw.whatYouUnderstood.trim()
        ? raw.whatYouUnderstood.trim()
        : 'You brought honest questions and engaged thoughtfully with the passage.',
    relevantScripture: refs,
    practicalApplication:
      typeof raw.practicalApplication === 'string' && raw.practicalApplication.trim()
        ? raw.practicalApplication.trim()
        : 'Set aside a quiet moment today to revisit the passage and pray through one verse slowly.',
    reflectionPrompt:
      typeof raw.reflectionPrompt === 'string' && raw.reflectionPrompt.trim()
        ? raw.reflectionPrompt.trim()
        : 'Which single phrase from today’s study would you like to carry with you this week?',
  };
}

const SESSION_RECAP_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    whatWeExplored: { type: Type.STRING },
    scriptureToRemember: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          reference: { type: Type.STRING },
          text: { type: Type.STRING },
          isExactQuote: { type: Type.BOOLEAN },
        },
        required: ['reference', 'text', 'isExactQuote'],
      },
    },
    todaysTakeaway: { type: Type.STRING },
    momentToReflect: { type: Type.STRING },
  },
  required: ['title', 'whatWeExplored', 'scriptureToRemember', 'todaysTakeaway', 'momentToReflect'],
};

export async function generateSessionRecap(params: {
  firstName: string;
  guidanceStyle: GuidanceStyle;
  tradition: ChristianTradition;
  history: ConversationMessage[];
}): Promise<SessionRecapResponse> {
  const transcript = params.history
    .map((m) => `${m.role === 'user' ? params.firstName : 'Mentor'}: ${m.text}`)
    .join('\n');

  if (!transcript.trim()) {
    return {
      title: 'A quiet pause together',
      whatWeExplored: 'You opened a quiet session without recording a conversation yet.',
      scriptureToRemember: validateScriptureReferences([{ reference: 'Psalm 46:10' }]),
      todaysTakeaway: 'Even a brief pause of stillness is a meaningful place to begin.',
      momentToReflect: 'What is one thing on your heart that you would like to bring into your next conversation?',
    };
  }

  const grounded = buildGroundedScriptureContext(transcript);
  const systemInstruction = `${buildMentorSystemInstruction({
    firstName: params.firstName,
    guidanceStyle: params.guidanceStyle,
    tradition: params.tradition,
  })}

Create a concise, accurate Session Reflection grounded strictly in the actual conversation transcript. Never invent details that were not discussed.`;

  const raw = await generateStructuredJson<Record<string, unknown>>({
    systemInstruction,
    contents: `${grounded}\n\nConversation transcript:\n${transcript}`,
    schema: SESSION_RECAP_SCHEMA,
  });

  const refs = validateScriptureReferences(
    Array.isArray(raw.scriptureToRemember)
      ? (raw.scriptureToRemember as Array<{ reference?: string; text?: string }>)
      : []
  );

  return {
    title:
      typeof raw.title === 'string' && raw.title.trim()
        ? raw.title.trim()
        : 'Time in Scripture and reflection',
    whatWeExplored:
      typeof raw.whatWeExplored === 'string' && raw.whatWeExplored.trim()
        ? raw.whatWeExplored.trim()
        : 'We reflected together on what was on your heart and how Scripture speaks into it.',
    scriptureToRemember: refs,
    todaysTakeaway:
      typeof raw.todaysTakeaway === 'string' && raw.todaysTakeaway.trim()
        ? raw.todaysTakeaway.trim()
        : 'Carry one simple promise from today’s conversation into your day.',
    momentToReflect:
      typeof raw.momentToReflect === 'string' && raw.momentToReflect.trim()
        ? raw.momentToReflect.trim()
        : 'Lord, grant me clarity, steadiness, and peace as I walk through today.',
  };
}

export async function transcribeTurnAudio(params: {
  audioBase64: string;
  mimeType: string;
}): Promise<string> {
  const ai = getGeminiClient();
  const safeMime =
    params.mimeType && /^audio\/[a-z0-9.+-]+(?:;\s*codecs=[a-z0-9.,\s-]+)?$/i.test(params.mimeType)
      ? params.mimeType.split(';')[0]
      : 'audio/webm';

  try {
    const response = await withTimeout(
      ai.models.generateContent({
        model: AI_MODELS.transcribe,
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: params.audioBase64,
              },
            },
            {
              text: 'Transcribe the spoken words accurately in the speaker’s language. Return only the transcript text without commentary or guesses about emotion.',
            },
          ],
        },
      }),
      STRUCTURED_TIMEOUT_MS,
      'Audio transcription'
    );
    return (response.text ?? '').trim();
  } catch (err) {
    if (isAuthFailure(err)) {
      throw new AiServiceError('AI_AUTH_ERROR', 'Transcription authentication failed.', 403, true);
    }
    throw new AiServiceError(
      'TRANSCRIPTION_FAILED',
      err instanceof Error ? err.message : 'Unable to transcribe audio recording.',
      502,
      false
    );
  }
}

export async function synthesizeMentorSpeech(params: {
  text: string;
  voiceName?: SupportedVoiceName;
}): Promise<{ audioBase64: string | null; mimeType: string | null; error: string | null }> {
  const cleanText = params.text.trim();
  if (!cleanText) {
    return { audioBase64: null, mimeType: null, error: null };
  }

  try {
    const ttsAi = getGeminiV1BetaClient();
    const voice = params.voiceName || 'Fenrir';

    const response = await withTimeout(
      ttsAi.models.generateContent({
        model: AI_MODELS.tts,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style:
                    'Warm, calm, fatherly, patient spiritual mentor speaking naturally at an unhurried, reassuring pace.',
                },
              } as Record<string, unknown>,
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: voice,
              },
            },
          },
        },
      }),
      TTS_TIMEOUT_MS,
      'Mentor TTS'
    );

    const part = response.candidates?.[0]?.content?.parts?.[0];
    const base64Audio = part?.inlineData?.data ?? null;
    const mimeType = part?.inlineData?.mimeType || 'audio/wav';
    if (!base64Audio) {
      return {
        audioBase64: null,
        mimeType: null,
        error: 'Voice playback was unavailable for this reply.',
      };
    }

    return { audioBase64: base64Audio, mimeType, error: null };
  } catch (err) {
    // TTS failure is explicitly non-fatal — client shows text immediately with retry option
    return {
      audioBase64: null,
      mimeType: null,
      error: err instanceof Error ? err.message : 'Speech synthesis unavailable.',
    };
  }
}
