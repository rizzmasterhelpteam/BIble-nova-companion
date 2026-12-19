import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import {
  ActivityHandling,
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveConnectConfig,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocket, WebSocketServer } from 'ws';
import {
  selectMentorActionForTurn,
  type ChristianTradition,
  type GuidanceStyle,
  type ScriptureReference,
  type SupportedVoiceName,
} from '../../shared/types.js';
import { AI_MODELS, getGeminiV1BetaClient } from '../ai/geminiService.js';
import { resolveEntitlement, LIVE_SESSION_MAX_SECONDS } from '../billing/entitlement.js';
import { buildMentorSystemInstruction } from '../prompts/mentorPrompts.js';
import { lookupPassage, searchScripture } from '../scripture/scriptureService.js';
import type { StoreRepository } from '../storage/repository.js';

export const WS_CLOSE_SESSION_TIMEOUT = 4408;
export const WS_CLOSE_ENTITLEMENT_LOST = 4402;
export const WS_CLOSE_UNAUTHORIZED = 4401;
export const WS_CLOSE_CONCURRENT_SESSION = 4409;

export interface LiveTokenPayload {
  userId: string;
  purpose: 'talk_live';
  nonce: string;
  iat: number;
  exp: number;
  entitlementActive: boolean;
}

export class LiveTokenService {
  private readonly secret: Buffer;
  private readonly usedNonces = new Map<string, number>();

  constructor(secret?: string) {
    const configured = secret || process.env.SESSION_SECRET?.trim();
    this.secret = configured
      ? crypto.createHash('sha256').update(configured).digest()
      : crypto.randomBytes(32);
  }

  private pruneNonces(nowMs: number): void {
    for (const [nonce, expMs] of this.usedNonces.entries()) {
      if (expMs <= nowMs) {
        this.usedNonces.delete(nonce);
      }
    }
  }

  issueToken(userId: string, ttlSeconds: number = LIVE_SESSION_MAX_SECONDS): {
    token: string;
    expiresAt: string;
    maxSessionSeconds: number;
  } {
    const safeTtl = Math.max(10, Math.min(LIVE_SESSION_MAX_SECONDS, Math.floor(ttlSeconds)));
    const nowSec = Math.floor(Date.now() / 1000);
    const payload: LiveTokenPayload = {
      userId,
      purpose: 'talk_live',
      nonce: crypto.randomBytes(16).toString('base64url'),
      iat: nowSec,
      exp: nowSec + safeTtl,
      entitlementActive: true,
    };

    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.secret).update(encoded).digest('base64url');
    return {
      token: `${encoded}.${sig}`,
      expiresAt: new Date(payload.exp * 1000).toISOString(),
      maxSessionSeconds: LIVE_SESSION_MAX_SECONDS,
    };
  }

  verifyAndConsumeToken(rawToken: string, nowMs: number = Date.now()): LiveTokenPayload | null {
    this.pruneNonces(nowMs);
    const parts = rawToken.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;

    const expectedSig = crypto
      .createHmac('sha256', this.secret)
      .update(encoded)
      .digest('base64url');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    let payload: LiveTokenPayload;
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as LiveTokenPayload;
    } catch {
      return null;
    }

    if (
      !payload.userId ||
      payload.purpose !== 'talk_live' ||
      !payload.nonce ||
      !payload.entitlementActive
    ) {
      return null;
    }

    const nowSec = Math.floor(nowMs / 1000);
    if (payload.exp <= nowSec || payload.exp - payload.iat > LIVE_SESSION_MAX_SECONDS) {
      return null;
    }

    if (this.usedNonces.has(payload.nonce)) {
      return null; // Replay blocked
    }

    this.usedNonces.set(payload.nonce, payload.exp * 1000);
    return payload;
  }
}

export class LiveSessionManager {
  private readonly activeByUser = new Map<string, WebSocket>();

  hasActiveConnection(userId: string): boolean {
    const existing = this.activeByUser.get(userId);
    if (!existing) return false;
    if (existing.readyState === WebSocket.CLOSED || existing.readyState === WebSocket.CLOSING) {
      this.activeByUser.delete(userId);
      return false;
    }
    return true;
  }

  register(userId: string, ws: WebSocket): boolean {
    if (this.hasActiveConnection(userId)) {
      return false;
    }
    this.activeByUser.set(userId, ws);
    return true;
  }

  unregister(userId: string, ws: WebSocket): void {
    if (this.activeByUser.get(userId) === ws) {
      this.activeByUser.delete(userId);
    }
  }
}

export const SCRIPTURE_LIVE_TOOLS: FunctionDeclaration[] = [
  {
    name: 'lookup_scripture',
    description:
      'Look up an exact verified Bible passage from the World English Bible (WEB) by book, chapter, and verse or verse range (e.g. "Psalm 23:1-3" or "Philippians 4:6-7"). Use this before quoting Scripture verbatim.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reference: {
          type: Type.STRING,
          description: 'Bible reference such as "Psalm 23:1-3", "Romans 8:28", or "John 14:27".',
        },
      },
      required: ['reference'],
    },
  },
  {
    name: 'search_scripture',
    description:
      'Search the verified local World English Bible (WEB) text for relevant verses by topic or keywords (e.g. "peace anxiety", "forgiveness", "shepherd").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Keywords describing the theme or topic to search.',
        },
      },
      required: ['query'],
    },
  },
];

export interface EphemeralLiveSessionResult {
  mode: 'ephemeral';
  token: string;
  model: string;
  apiVersion: string;
  expiresAt: string;
  maxSessionSeconds: number;
  voiceName: SupportedVoiceName;
}

/** Builds shared low-latency VAD, compression, and resumption config for Gemini Live sessions. */
export function buildLiveTuningConfig(model: string): Partial<LiveConnectConfig> {
  const tuning: Partial<LiveConnectConfig> = {
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: {},
    realtimeInputConfig: {
      activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
      automaticActivityDetection: {
        startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
        prefixPaddingMs: 140,
        silenceDurationMs: 750,
      },
    },
  };
  if (/3\.1/.test(model)) {
    tuning.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
  }
  return tuning;
}

export async function createEphemeralLiveSessionToken(params: {
  firstName: string;
  goal?: string;
  friction?: string;
  guidanceStyle: GuidanceStyle;
  tradition: ChristianTradition;
  voiceName?: SupportedVoiceName;
}): Promise<EphemeralLiveSessionResult> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('Gemini API key is not configured on the server.');
  }

  const apiVersion = process.env.GEMINI_LIVE_API_VERSION?.trim() || 'v1alpha';
  const voiceName: SupportedVoiceName = params.voiceName || 'Fenrir';
  const systemInstruction = buildMentorSystemInstruction({
    firstName: params.firstName,
    goal: params.goal,
    friction: params.friction,
    guidanceStyle: params.guidanceStyle,
    tradition: params.tradition,
  });

  const now = Date.now();
  const expireTime = new Date(now + (LIVE_SESSION_MAX_SECONDS + 60) * 1000).toISOString();
  const newSessionExpireTime = new Date(now + 60_000).toISOString();

  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      apiVersion,
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const authToken = await client.authTokens.create({
    config: {
      httpOptions: { apiVersion },
      uses: 1,
      expireTime,
      newSessionExpireTime,
      liveConnectConstraints: {
        model: AI_MODELS.live,
        config: {
          responseModalities: [Modality.AUDIO],
          ...buildLiveTuningConfig(AI_MODELS.live),
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: SCRIPTURE_LIVE_TOOLS }],
          systemInstruction,
        },
      },
    },
  });

  if (!authToken.name) {
    throw new Error('Gemini returned an empty ephemeral live token.');
  }

  return {
    mode: 'ephemeral',
    token: authToken.name,
    model: AI_MODELS.live,
    apiVersion,
    expiresAt: expireTime,
    maxSessionSeconds: LIVE_SESSION_MAX_SECONDS,
    voiceName,
  };
}

function safeSend(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function attachLiveWebSocketServer(params: {
  httpServer: HttpServer;
  repo: StoreRepository;
  tokenService: LiveTokenService;
  sessionManager: LiveSessionManager;
  entitlementCheckIntervalMs?: number;
  maxSessionMs?: number;
}): WebSocketServer {
  const {
    httpServer,
    repo,
    tokenService,
    sessionManager,
    entitlementCheckIntervalMs = 5_000,
    maxSessionMs = LIVE_SESSION_MAX_SECONDS * 1000,
  } = params;

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (reqUrl.pathname !== '/ws/live') {
      // Let other upgrade handlers (if any) handle non-live routes
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', async (clientWs: WebSocket, req: IncomingMessage) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const rawToken = reqUrl.searchParams.get('token') || '';
    const payload = tokenService.verifyAndConsumeToken(rawToken);

    if (!payload) {
      safeSend(clientWs, {
        type: 'error',
        code: 'INVALID_LIVE_TOKEN',
        message: 'Live voice session token is invalid, expired, or already used.',
      });
      clientWs.close(WS_CLOSE_UNAUTHORIZED, 'Invalid live session token');
      return;
    }

    const user = await repo.findUserById(payload.userId);
    if (!user) {
      clientWs.close(WS_CLOSE_UNAUTHORIZED, 'Account not found');
      return;
    }

    if (!(await resolveEntitlement(repo, user)).active) {
      safeSend(clientWs, {
        type: 'error',
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'An active subscription is required for live voice conversations.',
      });
      clientWs.close(WS_CLOSE_ENTITLEMENT_LOST, 'Subscription required');
      return;
    }

    if (!sessionManager.register(user.id, clientWs)) {
      safeSend(clientWs, {
        type: 'error',
        code: 'CONCURRENT_LIVE_SESSION',
        message: 'Another live voice conversation is already active on your account.',
      });
      clientWs.close(WS_CLOSE_CONCURRENT_SESSION, 'Duplicate live connection');
      return;
    }

    let liveSession: Awaited<ReturnType<ReturnType<typeof getGeminiV1BetaClient>['live']['connect']>> | null =
      null;
    let closed = false;
    let outputTranscriptBuffer = '';

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(maxDurationTimer);
      clearInterval(entitlementTimer);
      sessionManager.unregister(user.id, clientWs);
      try {
        liveSession?.close();
      } catch {
        // Ignore upstream close error
      }
      liveSession = null;
    };

    const maxDurationTimer = setTimeout(() => {
      safeSend(clientWs, {
        type: 'session_ended',
        reason: 'timeout',
        message: 'Your 5-minute conversation has finished. Preparing your reflection.',
      });
      cleanup();
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(WS_CLOSE_SESSION_TIMEOUT, 'Maximum 5-minute session duration reached');
      }
    }, maxSessionMs);

    const entitlementTimer = setInterval(() => {
      void (async () => {
        const freshUser = await repo.findUserById(user.id);
        if (!freshUser || !(await resolveEntitlement(repo, freshUser)).active) {
          safeSend(clientWs, {
            type: 'error',
            code: 'SUBSCRIPTION_REQUIRED',
            message: 'Your subscription is no longer active.',
          });
          cleanup();
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close(WS_CLOSE_ENTITLEMENT_LOST, 'Entitlement lost');
          }
        }
      })();
    }, entitlementCheckIntervalMs);

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    try {
      const liveAi = getGeminiV1BetaClient();
      const firstName = user.name.trim().split(/\s+/)[0] || 'friend';
      const systemInstruction = buildMentorSystemInstruction({
        firstName,
        goal: user.onboarding.goal,
        friction: user.onboarding.friction,
        guidanceStyle: user.preferences.guidanceStyle,
        tradition: user.preferences.tradition,
      });

      const voiceName = user.preferences.voiceName || 'Fenrir';

      liveSession = await liveAi.live.connect({
        model: AI_MODELS.live,
        config: {
          responseModalities: [Modality.AUDIO],
          ...buildLiveTuningConfig(AI_MODELS.live),
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          tools: [{ functionDeclarations: SCRIPTURE_LIVE_TOOLS }],
          systemInstruction,
        },
        callbacks: {
          onopen: () => {
            safeSend(clientWs, {
              type: 'ready',
              maxSessionSeconds: LIVE_SESSION_MAX_SECONDS,
              voiceName,
            });
          },
          onmessage: (message: LiveServerMessage) => {
            if (closed) return;

            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              safeSend(clientWs, {
                type: 'input_transcript',
                text: content.inputTranscription.text,
              });
            }

            if (content?.outputTranscription?.text) {
              outputTranscriptBuffer += content.outputTranscription.text;
              const action = selectMentorActionForTurn({ text: outputTranscriptBuffer });
              safeSend(clientWs, {
                type: 'output_transcript',
                text: content.outputTranscription.text,
                mentorAction: action,
              });
            }

            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                safeSend(clientWs, {
                  type: 'audio',
                  data: part.inlineData.data,
                  mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                });
              }
            }

            if (content?.interrupted) {
              outputTranscriptBuffer = '';
              safeSend(clientWs, { type: 'interrupted' });
            }

            if (content?.turnComplete) {
              outputTranscriptBuffer = '';
              safeSend(clientWs, { type: 'turn_complete' });
            }

            // Server-side grounded Scripture lookup tool calls during live voice
            if (message.toolCall?.functionCalls?.length) {
              const responses = [];
              const foundRefs: ScriptureReference[] = [];

              for (const call of message.toolCall.functionCalls) {
                const args = (call.args || {}) as Record<string, unknown>;
                if (call.name === 'lookup_scripture') {
                  const refStr = String(args.reference || '');
                  const passage = lookupPassage(refStr);
                  if (passage) {
                    foundRefs.push(passage);
                    responses.push({
                      id: call.id,
                      name: call.name,
                      response: {
                        found: true,
                        reference: passage.reference,
                        translation: passage.translation,
                        text: passage.text,
                        context: passage.context,
                      },
                    });
                  } else {
                    responses.push({
                      id: call.id,
                      name: call.name,
                      response: {
                        found: false,
                        note: 'Passage not in bundled local World English Bible dataset. Summarize gently as a paraphrase without inventing an exact quotation.',
                      },
                    });
                  }
                } else if (call.name === 'search_scripture') {
                  const q = String(args.query || '');
                  const hits = searchScripture(q, 3);
                  for (const h of hits) foundRefs.push(h);
                  responses.push({
                    id: call.id,
                    name: call.name,
                    response: {
                      matches: hits.map((h) => ({
                        reference: h.reference,
                        translation: h.translation,
                        text: h.text,
                      })),
                    },
                  });
                }
              }

              if (foundRefs.length > 0) {
                safeSend(clientWs, {
                  type: 'scripture',
                  references: foundRefs,
                });
              }

              if (responses.length > 0 && liveSession) {
                liveSession.sendToolResponse({ functionResponses: responses });
              }
            }
          },
          onerror: (event) => {
            safeSend(clientWs, {
              type: 'error',
              code: 'LIVE_UPSTREAM_ERROR',
              message: event?.message || 'Live voice connection encountered an interruption.',
            });
          },
          onclose: () => {
            if (!closed) {
              safeSend(clientWs, { type: 'closed' });
              cleanup();
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.close(1000, 'Live session closed');
              }
            }
          },
        },
      });
    } catch (err) {
      safeSend(clientWs, {
        type: 'error',
        code: 'LIVE_CONNECT_FAILED',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to establish live voice session right now.',
      });
      cleanup();
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(1011, 'Unable to connect to live voice provider');
      }
      return;
    }

    clientWs.on('message', (raw) => {
      if (closed || !liveSession) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'audio' && typeof msg.data === 'string') {
        liveSession.sendRealtimeInput({
          audio: {
            data: msg.data,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        liveSession.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: msg.text.trim() }] }],
          turnComplete: true,
        });
      } else if (msg.type === 'audio_stream_end') {
        liveSession.sendRealtimeInput({ audioStreamEnd: true });
      }
    });
  });

  return wss;
}
