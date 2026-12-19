export interface RecordedClip {
  audioBase64: string;
  mimeType: string;
  durationMs: number;
  previewUrl: string;
}

export class TurnAudioRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private dataArray: Float32Array<ArrayBuffer> | null = null;
  private recording = false;
  private requestVersion = 0;

  static pickSupportedMimeType(): string {
    if (typeof MediaRecorder === 'undefined') return 'audio/webm';
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
    ];
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return '';
  }

  isRecording(): boolean {
    return this.recording;
  }

  async start(): Promise<void> {
    if (this.recording) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('Voice recording is not supported in this browser.');
    }

    const version = ++this.requestVersion;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (version !== this.requestVersion || document.hidden) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    this.stream = stream;
    try {
      this.beginRecording(stream);
    } catch (error) {
      this.cleanupResources();
      throw error;
    }
  }

  private beginRecording(stream: MediaStream): void {
    this.chunks = [];
    this.startedAt = Date.now();

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.audioCtx = new AudioCtx();
    const src = this.audioCtx.createMediaStreamSource(stream);
    this.analyser = this.audioCtx.createAnalyser();
    this.analyser.fftSize = 256;
    this.dataArray = new Float32Array(new ArrayBuffer(this.analyser.fftSize * 4));
    src.connect(this.analyser);

    const mimeType = TurnAudioRecorder.pickSupportedMimeType();
    this.mediaRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };
    this.mediaRecorder.start(200);
    this.recording = true;
  }

  getInputLevel(): number {
    if (!this.recording || !this.analyser || !this.dataArray) return 0;
    this.analyser.getFloatTimeDomainData(this.dataArray);
    let sum = 0;
    for (let i = 0; i < this.dataArray.length; i++) {
      sum += this.dataArray[i] * this.dataArray[i];
    }
    return Math.sqrt(sum / this.dataArray.length);
  }

  async stop(): Promise<RecordedClip | null> {
    if (!this.recording || !this.mediaRecorder) return null;
    const recorder = this.mediaRecorder;
    const durationMs = Math.max(0, Date.now() - this.startedAt);

    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        resolve(new Blob(this.chunks, { type: recorder.mimeType || 'audio/webm' }));
      };
      recorder.stop();
    });

    this.cleanupResources();
    if (blob.size === 0) return null;

    const audioBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(new Error('Failed to encode audio clip.'));
      reader.readAsDataURL(blob);
    });

    return {
      audioBase64,
      mimeType: blob.type || 'audio/webm',
      durationMs,
      previewUrl: URL.createObjectURL(blob),
    };
  }

  discard(): void {
    this.requestVersion++;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.onstop = null;
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.chunks = [];
    this.cleanupResources();
  }

  private cleanupResources(): void {
    this.recording = false;
    this.mediaRecorder = null;
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      void this.audioCtx.close();
    }
    this.audioCtx = null;
    this.analyser = null;
    this.dataArray = null;
  }
}
