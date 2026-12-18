export class MentorAudioPlayer {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private timeDomainData: Float32Array<ArrayBuffer> | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextStartTime = 0;
  private decodeGeneration = 0;
  private streamState: 'idle' | 'playing' | 'stopped' = 'idle';
  private replyStartTime: number | null = null;
  private muted = false;
  private volume = 0.9;
  private playingCount = 0;
  private onPlaybackStateChange?: (playing: boolean) => void;

  constructor(onPlaybackStateChange?: (playing: boolean) => void) {
    this.onPlaybackStateChange = onPlaybackStateChange;
  }

  private ensureContext(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtx({ sampleRate: 24000 });
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.smoothingTimeConstant = 0.4;
      this.timeDomainData = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));

      this.gainNode = this.audioCtx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;

      this.analyser.connect(this.gainNode);
      this.gainNode.connect(this.audioCtx.destination);
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.gainNode && !this.muted) {
      this.gainNode.gain.value = this.volume;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = muted ? 0 : this.volume;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  isPlaying(): boolean {
    return this.playingCount > 0;
  }

  async playWavBase64(base64: string, _mimeType = 'audio/wav'): Promise<void> {
    this.interrupt();
    const generation = this.decodeGeneration;
    const ctx = this.ensureContext();
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0));
    if (generation === this.decodeGeneration) this.scheduleBuffer(ctx, audioBuffer, false);
  }

  // An interrupt clears audio already queued on the device. Also ignore
  // packets still in flight for this reply, until the server ends the turn.
  stopReply(): void {
    if (this.streamState === 'playing') this.streamState = 'stopped';
    this.interrupt();
  }

  finishStreamTurn(): void {
    this.streamState = 'idle';
  }

  enqueuePcm24kBase64(base64: string): void {
    if (this.streamState === 'stopped') return;
    this.streamState = 'playing';
    const ctx = this.ensureContext();
    const binary = atob(base64);
    const byteLen = binary.length;
    const sampleCount = Math.floor(byteLen / 2);
    if (sampleCount <= 0) return;

    const bytes = new Uint8Array(byteLen);
    for (let i = 0; i < byteLen; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const view = new DataView(bytes.buffer);
    const audioBuffer = ctx.createBuffer(1, sampleCount, 24000);
    const channel = audioBuffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      channel[i] = view.getInt16(i * 2, true) / 32768;
    }
    this.scheduleBuffer(ctx, audioBuffer, true);
  }

  private scheduleBuffer(ctx: AudioContext, buffer: AudioBuffer, streamMode: boolean): void {
    if (!this.analyser) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.analyser);

    const now = ctx.currentTime;
    const startAt = streamMode ? Math.max(now + 0.015, this.nextStartTime) : now + 0.01;
    this.nextStartTime = startAt + buffer.duration;
    this.replyStartTime = streamMode ? null : startAt;

    this.activeSources.add(source);
    this.playingCount++;
    if (this.playingCount === 1) {
      this.onPlaybackStateChange?.(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      this.playingCount = Math.max(0, this.playingCount - 1);
      if (this.playingCount === 0) {
        this.nextStartTime = 0;
        this.onPlaybackStateChange?.(false);
      }
    };

    source.start(startAt);
  }

  // Only complete audio files have a known duration. Live PCM follows the
  // incoming transcript instead of guessing when the reply will end.
  getReplyProgress(): number | null {
    if (!this.audioCtx || !this.isPlaying() || this.replyStartTime === null) return null;
    const duration = this.nextStartTime - this.replyStartTime;
    if (duration <= 0) return null;
    return Math.max(0, Math.min(1, (this.audioCtx.currentTime - this.replyStartTime) / duration));
  }

  interrupt(): void {
    this.decodeGeneration++;
    this.replyStartTime = null;
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    if (this.playingCount > 0) {
      this.playingCount = 0;
      this.onPlaybackStateChange?.(false);
    }
  }

  getRmsEnergy(): number {
    // Strictly zero when muted, idle, or interrupted — never animate lip-sync on silence
    if (this.muted || this.volume === 0 || this.playingCount === 0 || !this.analyser || !this.timeDomainData) {
      return 0;
    }
    this.analyser.getFloatTimeDomainData(this.timeDomainData);
    let sumSq = 0;
    for (let i = 0; i < this.timeDomainData.length; i++) {
      const s = this.timeDomainData[i];
      sumSq += s * s;
    }
    return Math.sqrt(sumSq / this.timeDomainData.length);
  }

  dispose(): void {
    this.finishStreamTurn();
    this.interrupt();
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      void this.audioCtx.close();
    }
    this.audioCtx = null;
    this.analyser = null;
    this.gainNode = null;
    this.timeDomainData = null;
  }
}

export class AmbientSanctuaryAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private running = false;
  private ducked = false;

  start(): void {
    if (this.running) return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.035;
      this.masterGain.connect(this.ctx.destination);

      // Soft warm harmonic drone + filtered gentle breeze
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 320;

      osc1.type = 'sine';
      osc1.frequency.value = 174.61; // F3 warm peaceful tone
      osc2.type = 'triangle';
      osc2.frequency.value = 261.63; // C4 soft fifth

      const g2 = this.ctx.createGain();
      g2.gain.value = 0.28;

      osc1.connect(filter);
      osc2.connect(g2);
      g2.connect(filter);
      filter.connect(this.masterGain);

      osc1.start();
      osc2.start();
      this.running = true;
    } catch {
      this.running = false;
    }
  }

  setDucked(ducked: boolean): void {
    this.ducked = ducked;
    if (!this.ctx || !this.masterGain) return;
    const target = ducked ? 0.006 : 0.035;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
  }

  stop(): void {
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.masterGain = null;
    this.running = false;
    this.ducked = false;
  }
}
