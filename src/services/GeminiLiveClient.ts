import {
  GoogleGenAI,
  Modality,
  type LiveServerMessage,
  type Session as GeminiLiveSession,
} from '@google/genai';
import {
  selectMentorActionForTurn,
  type MentorAction,
  type ScriptureReference,
} from '../../shared/types';
import { api, type LiveTokenResponse } from './api';
import { MentorAudioPlayer } from './MentorAudioPlayer';

export interface LiveClientCallbacks {
  onReady: (info: { maxSessionSeconds: number; voiceName: string }) => void;
  onInputTranscript: (text: string) => void;
  onOutputTranscript: (text: string, action?: MentorAction) => void;
  onScripture: (references: ScriptureReference[]) => void;
  onTurnComplete: () => void;
  onInterrupted: () => void;
  onMicStateChange: (capturing: boolean) => void;
  onMicLevel: (rms: number) => void;
  onSessionTimeout: (message: string) => void;
  onEntitlementLost: (message: string) => void;
  onGoAway?: (timeLeft?: string) => void;
  onError: (message: string, code?: string) => void;
  onClose: (code: number, reason: string) => void;
}

function downsampleTo16kPcmBase64(input: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  let output: Float32Array;
  if (inputSampleRate === targetRate) {
    output = input;
  } else {
    const ratio = inputSampleRate / targetRate;
    const newLength = Math.max(1, Math.round(input.length / ratio));
    output = new Float32Array(newLength);
    for (let i = 0; i < newLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j++) {
        sum += input[j];
        count++;
      }
      output[i] = count > 0 ? sum / count : 0;
    }
  }

  const buffer = new ArrayBuffer(output.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < output.length; i++) {
    const s = Math.max(-1, Math.min(1, output[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export class GeminiLiveClient {
  private ws: WebSocket | null = null;
  private liveSession: GeminiLiveSession | null = null;
  private sessionTimeoutTimer: number | null = null;
  private outputTranscriptBuffer = '';
  private micStream: MediaStream | null = null;
  private inputCtx: AudioContext | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private micMuted = false;
  private micCapturing = false;
  private micRequest = 0;
  private disposed = false;
  private resumptionHandle: string | null = null;

  constructor(
    private readonly player: MentorAudioPlayer,
    private readonly callbacks: LiveClientCallbacks
  ) {}

  async connect(target: LiveTokenResponse | string): Promise<void> {
    this.disposed = false;
    this.player.finishStreamTurn();
    this.outputTranscriptBuffer = '';
    this.resumptionHandle = null;

    const normalized: LiveTokenResponse =
      typeof target === 'string'
        ? { mode: 'ws_proxy', token: target, expiresAt: '', maxSessionSeconds: 300 }
        : target;

    if (normalized.mode === 'ephemeral') {
      await this.connectEphemeral(normalized);
    } else {
      await this.connectWsProxy(normalized.token);
    }

  }

  private async connectEphemeral(
    sessionInfo: Extract<LiveTokenResponse, { mode: 'ephemeral' }>
  ): Promise<void> {
    const ai = new GoogleGenAI({
      apiKey: sessionInfo.token,
      httpOptions: { apiVersion: sessionInfo.apiVersion || 'v1alpha' },
    });

    const maxMs = Math.max(10, sessionInfo.maxSessionSeconds || 300) * 1000;

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      const clearSessionTimer = () => {
        if (this.sessionTimeoutTimer !== null) {
          window.clearTimeout(this.sessionTimeoutTimer);
          this.sessionTimeoutTimer = null;
        }
      };

      void ai.live
        .connect({
          model: sessionInfo.model,
          config: {
            responseModalities: [Modality.AUDIO],
          },
          callbacks: {
            onopen: () => {
              if (!settled) {
                settled = true;
                this.callbacks.onReady({
                  maxSessionSeconds: sessionInfo.maxSessionSeconds || 300,
                  voiceName: sessionInfo.voiceName || 'Fenrir',
                });
                this.sessionTimeoutTimer = window.setTimeout(() => {
                  this.stopMicrophone();
                  this.player.interrupt();
                  try {
                    this.liveSession?.close();
                  } catch {
                    // ignore
                  }
                  this.callbacks.onSessionTimeout(
                    'Your 5-minute conversation has finished. Preparing your reflection.'
                  );
                }, maxMs);
                resolve();
              }
            },
            onmessage: (message: LiveServerMessage) => {
              if (this.disposed) return;
              void this.handleEphemeralMessage(message);
            },
            onerror: (errEvent) => {
              const msg =
                (errEvent as { message?: string } | undefined)?.message ||
                'Unable to establish live voice connection.';
              if (!settled) {
                settled = true;
                reject(new Error(msg));
              } else {
                this.callbacks.onError(msg, 'LIVE_UPSTREAM_ERROR');
              }
            },
            onclose: (ev) => {
              clearSessionTimer();
              this.stopMicrophone();
              this.player.interrupt();
              this.liveSession = null;
              const code = (ev as { code?: number } | undefined)?.code ?? 1000;
              const reason = (ev as { reason?: string } | undefined)?.reason ?? '';
              if (!settled) {
                settled = true;
                reject(new Error(reason || 'Live voice connection closed before opening.'));
              } else {
                this.callbacks.onClose(code, reason);
              }
            },
          },
        })
        .then((session) => {
          if (this.disposed) {
            try {
              session.close();
            } catch {
              // ignore
            }
            return;
          }
          this.liveSession = session;
        })
        .catch((err) => {
          clearSessionTimer();
          if (!settled) {
            settled = true;
            reject(err instanceof Error ? err : new Error('Unable to connect to live voice.'));
          }
        });
    });
  }

  getLastResumptionHandle(): string | null {
    return this.resumptionHandle;
  }

  private async handleEphemeralMessage(message: LiveServerMessage): Promise<void> {
    if (message.sessionResumptionUpdate?.newHandle) {
      this.resumptionHandle = message.sessionResumptionUpdate.newHandle;
    }
    if (message.goAway) {
      this.callbacks.onGoAway?.(message.goAway.timeLeft);
    }

    const content = message.serverContent;
    if (content?.inputTranscription?.text) {
      this.callbacks.onInputTranscript(content.inputTranscription.text);
    }

    if (content?.outputTranscription?.text) {
      this.outputTranscriptBuffer += content.outputTranscription.text;
      const action = selectMentorActionForTurn({ text: this.outputTranscriptBuffer });
      this.callbacks.onOutputTranscript(content.outputTranscription.text, action);
    }

    for (const part of content?.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) {
        this.player.enqueuePcm24kBase64(part.inlineData.data);
      }
    }

    if (content?.interrupted) {
      this.player.finishStreamTurn();
      this.outputTranscriptBuffer = '';
      this.player.interrupt();
      this.callbacks.onInterrupted();
    }

    if (content?.turnComplete) {
      this.player.finishStreamTurn();
      this.outputTranscriptBuffer = '';
      this.callbacks.onTurnComplete();
    }

    if (message.toolCall?.functionCalls?.length && this.liveSession) {
      const responses: Array<{
        id?: string;
        name?: string;
        response: Record<string, unknown>;
      }> = [];
      const foundRefs: ScriptureReference[] = [];

      for (const call of message.toolCall.functionCalls) {
        const args = (call.args || {}) as Record<string, unknown>;
        if (call.name === 'lookup_scripture') {
          const refStr = String(args.reference || '');
          try {
            const { passage } = await api.lookupScripture(refStr);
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
          } catch {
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
          try {
            const { results } = await api.searchScripture(q, 3);
            for (const h of results) foundRefs.push(h);
            responses.push({
              id: call.id,
              name: call.name,
              response: {
                matches: results.map((h) => ({
                  reference: h.reference,
                  translation: h.translation,
                  text: h.text,
                })),
              },
            });
          } catch {
            responses.push({
              id: call.id,
              name: call.name,
              response: { matches: [] },
            });
          }
        }
      }

      if (foundRefs.length > 0) {
        this.callbacks.onScripture(foundRefs);
      }

      if (responses.length > 0 && this.liveSession && !this.disposed) {
        this.liveSession.sendToolResponse({ functionResponses: responses });
      }
    }
  }

  private async connectWsProxy(token: string): Promise<void> {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws/live?token=${encodeURIComponent(token)}`;

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let settled = false;

      ws.onopen = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error('Unable to establish live voice connection.'));
        }
      };

      ws.onmessage = (event) => {
        if (this.disposed) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'ready':
            this.callbacks.onReady({
              maxSessionSeconds: Number(msg.maxSessionSeconds || 300),
              voiceName: String(msg.voiceName || 'Fenrir'),
            });
            break;
          case 'audio':
            if (typeof msg.data === 'string') {
              this.player.enqueuePcm24kBase64(msg.data);
            }
            break;
          case 'input_transcript':
            if (typeof msg.text === 'string') {
              this.callbacks.onInputTranscript(msg.text);
            }
            break;
          case 'output_transcript':
            if (typeof msg.text === 'string') {
              this.callbacks.onOutputTranscript(
                msg.text,
                msg.mentorAction as MentorAction | undefined
              );
            }
            break;
          case 'scripture':
            if (Array.isArray(msg.references)) {
              this.callbacks.onScripture(msg.references as ScriptureReference[]);
            }
            break;
          case 'interrupted':
            this.player.finishStreamTurn();
            this.player.interrupt();
            this.callbacks.onInterrupted();
            break;
          case 'turn_complete':
            this.player.finishStreamTurn();
            this.callbacks.onTurnComplete();
            break;
          case 'session_ended':
            this.stopMicrophone();
            this.player.interrupt();
            this.callbacks.onSessionTimeout(
              String(msg.message || 'Your 5-minute session has ended.')
            );
            break;
          case 'error':
            if (msg.code === 'SUBSCRIPTION_REQUIRED') {
              this.callbacks.onEntitlementLost(String(msg.message || 'Subscription required.'));
            } else {
              this.callbacks.onError(
                String(msg.message || 'Voice connection error.'),
                typeof msg.code === 'string' ? msg.code : undefined
              );
            }
            break;
        }
      };

      ws.onclose = (ev) => {
        this.stopMicrophone();
        this.player.interrupt();
        if (ev.code === 4408) {
          this.callbacks.onSessionTimeout('Your 5-minute conversation has finished.');
        } else if (ev.code === 4402) {
          this.callbacks.onEntitlementLost('Your subscription is no longer active.');
        }
        this.callbacks.onClose(ev.code, ev.reason || '');
      };
    });
  }

  async startMicrophone(): Promise<void> {
    if (this.micCapturing || this.disposed || document.hidden) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }

    const request = ++this.micRequest;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    if (request !== this.micRequest || this.disposed || document.hidden) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    this.micStream = stream;
    try {
      this.attachMicrophone(stream);
    } catch (error) {
      this.stopMicrophone();
      throw error;
    }
  }

  private attachMicrophone(stream: MediaStream): void {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.inputCtx = ctx;
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(4096, 1, 1);

    this.sourceNode = source;
    this.processor = processor;
    this.micCapturing = true;
    this.micMuted = false;
    this.callbacks.onMicStateChange(true);

    processor.onaudioprocess = (ev) => {
      if (this.disposed || !this.micCapturing || this.micMuted) {
        this.callbacks.onMicLevel(0);
        return;
      }
      const channel = ev.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < channel.length; i++) {
        sumSq += channel[i] * channel[i];
      }
      const rms = Math.sqrt(sumSq / channel.length);
      this.callbacks.onMicLevel(rms);

      const base64 = downsampleTo16kPcmBase64(channel, ctx.sampleRate);
      if (this.liveSession) {
        this.liveSession.sendRealtimeInput({
          audio: {
            data: base64,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } else if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'audio', data: base64 }));
      }
    };

    source.connect(processor);
    processor.connect(ctx.destination);
  }

  setMicMuted(muted: boolean): void {
    if (muted) this.micRequest++;
    this.micMuted = muted;
    if (this.micStream) {
      for (const track of this.micStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
    this.callbacks.onMicStateChange(this.micCapturing && !muted);
    if (muted) {
      this.callbacks.onMicLevel(0);
      if (this.liveSession) {
        this.liveSession.sendRealtimeInput({ audioStreamEnd: true });
      } else if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'audio_stream_end' }));
      }
    }
  }

  isMicActive(): boolean {
    return this.micCapturing && !this.micMuted;
  }

  sendTextTurn(text: string): boolean {
    if (this.liveSession) {
      this.player.interrupt();
      this.liveSession.sendClientContent({
        turns: [{ role: 'user', parts: [{ text }] }],
        turnComplete: true,
      });
      return true;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.player.interrupt();
    this.ws.send(JSON.stringify({ type: 'text', text }));
    return true;
  }

  stopMicrophone(): void {
    this.micRequest++;
    this.micCapturing = false;
    this.callbacks.onMicStateChange(false);
    this.callbacks.onMicLevel(0);
    if (this.processor) {
      try {
        this.processor.onaudioprocess = null;
        this.processor.disconnect();
      } catch {
        // ignore
      }
      this.processor = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // ignore
      }
      this.sourceNode = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }
    if (this.inputCtx && this.inputCtx.state !== 'closed') {
      void this.inputCtx.close();
      this.inputCtx = null;
    }
  }

  disconnect(): void {
    this.disposed = true;
    if (this.sessionTimeoutTimer !== null) {
      window.clearTimeout(this.sessionTimeoutTimer);
      this.sessionTimeoutTimer = null;
    }
    this.stopMicrophone();
    this.player.interrupt();
    if (this.liveSession) {
      try {
        this.liveSession.close();
      } catch {
        // ignore
      }
      this.liveSession = null;
    }
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, 'User ended session');
        }
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
