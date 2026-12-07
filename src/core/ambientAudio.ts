/**
 * Pure Web Audio API procedural ambient soundscape generator for Dream Atlas.
 * Generates 100% offline soundscapes without external audio assets and degrades
 * gracefully in environments where Web Audio (`AudioContext`) is unavailable.
 */

export type AmbientPresetId = 'rain' | 'ocean' | 'starlight' | 'hearth';

export interface AmbientPreset {
  id: AmbientPresetId;
  name: string;
  icon: string;
  description: string;
}

export interface AmbientAudioState {
  activePreset: AmbientPresetId | null;
  volume: number;
  isPlaying: boolean;
}

export const AMBIENT_PRESETS: AmbientPreset[] = [
  {
    id: 'rain',
    name: '细雨窗棂',
    icon: '🌧️',
    description: '轻柔雨丝敲打窗棂的沙沙声与零星雨滴清响',
  },
  {
    id: 'ocean',
    name: '深海暗涌',
    icon: '🌊',
    description: '深沉舒缓的海浪潮汐起伏与低频海洋律动',
  },
  {
    id: 'starlight',
    name: '星夜微鸣',
    icon: '✨',
    description: '空灵温暖的宇宙泛音铺底与微弱星芒共鸣',
  },
  {
    id: 'hearth',
    name: '壁炉轻语',
    icon: '🔥',
    description: '木柴噼啪轻响与壁炉暖意烘托的低沉微鸣',
  },
];

const DEFAULT_VOLUME = 0.5;
const FADE_IN_SECONDS = 0.35;
const FADE_OUT_SECONDS = 0.22;

type NoiseFlavor = 'white' | 'pink' | 'brown';
type AudioContextCtor = new () => AudioContext;

interface PlaybackSession {
  id: number;
  masterGain: GainNode;
  nodes: AudioNode[];
  sources: AudioScheduledSourceNode[];
  timers: Array<ReturnType<typeof globalThis.setInterval>>;
}

/**
 * Clamps a numeric volume value into the valid `[0, 1]` range.
 * Non-finite `NaN` values safely fall back to `0`.
 */
export function clampVolume(volume: number): number {
  if (Number.isNaN(volume)) return 0;
  return Math.min(1, Math.max(0, volume));
}

function getAudioContextCtor(): AudioContextCtor | null {
  const host = globalThis as typeof globalThis & {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return host.AudioContext ?? host.webkitAudioContext ?? null;
}

/**
 * Generates a seamless stereo noise buffer for procedural ambient synthesis.
 */
function createStereoNoiseBuffer(
  ctx: AudioContext,
  durationSeconds: number,
  flavor: NoiseFlavor,
): AudioBuffer {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(128, Math.floor(sampleRate * durationSeconds));
  const buffer = ctx.createBuffer(2, length, sampleRate);

  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let brownLast = 0;

    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      if (flavor === 'white') {
        data[i] = white * 0.5;
      } else if (flavor === 'pink') {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
        data[i] = Math.max(-1, Math.min(1, pink));
      } else {
        brownLast = (brownLast + 0.02 * white) / 1.02;
        data[i] = Math.max(-1, Math.min(1, brownLast * 3.2));
      }
    }

    // Crossfade loop boundaries to avoid click artifacts when looping.
    const seam = Math.min(64, Math.floor(length / 8));
    for (let i = 0; i < seam; i += 1) {
      const t = i / seam;
      const tailIdx = length - seam + i;
      const blended = data[tailIdx] * (1 - t) + data[i] * t;
      data[i] = blended;
      data[tailIdx] = blended;
    }
  }

  return buffer;
}

function createLoopingNoiseSource(
  ctx: AudioContext,
  buffer: AudioBuffer,
): AudioBufferSourceNode {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  return source;
}

function createFilter(
  ctx: AudioContext,
  type: BiquadFilterType,
  frequency: number,
  q = 0.7,
): BiquadFilterNode {
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = frequency;
  filter.Q.value = q;
  return filter;
}

function createGain(ctx: AudioContext, value: number): GainNode {
  const gain = ctx.createGain();
  gain.gain.value = value;
  return gain;
}

function createPanner(ctx: AudioContext, pan: number): StereoPannerNode | null {
  if (typeof ctx.createStereoPanner !== 'function') return null;
  const panner = ctx.createStereoPanner();
  panner.pan.value = pan;
  return panner;
}

function safeDisconnect(node: AudioNode): void {
  try {
    node.disconnect();
  } catch {
    // Ignore nodes already disconnected during teardown.
  }
}

function safeStopSource(source: AudioScheduledSourceNode): void {
  try {
    source.stop();
  } catch {
    // Ignore sources already stopped or not yet started.
  }
}

/**
 * Procedural Web Audio ambient soundscape engine supporting preset switching,
 * smooth gain transitions, and safe fallback in headless/SSR environments.
 */
export class AmbientSoundEngine {
  private ctx: AudioContext | null = null;
  private activePreset: AmbientPresetId | null = null;
  private volume: number;
  private isPlaying = false;
  private sessionCounter = 0;
  private currentSession: PlaybackSession | null = null;
  private closeTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  constructor(initialVolume = DEFAULT_VOLUME) {
    this.volume = clampVolume(initialVolume);
  }

  /**
   * Starts or switches playback to the specified ambient preset.
   */
  play(presetId: AmbientPresetId, volume?: number): void {
    if (volume !== undefined) {
      this.volume = clampVolume(volume);
    }

    if (this.closeTimer !== null) {
      globalThis.clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }

    if (this.isPlaying && this.activePreset === presetId && this.currentSession) {
      this.setVolume(this.volume);
      return;
    }

    const previousSession = this.currentSession;
    this.currentSession = null;
    this.activePreset = presetId;
    this.isPlaying = true;

    const ctx = this.ensureAudioContext();
    if (!ctx) {
      // Gracefully keep state transitions intact when AudioContext is unavailable.
      if (previousSession) {
        this.teardownSessionImmediate(previousSession);
      }
      return;
    }

    if (previousSession) {
      this.fadeOutAndTeardownSession(ctx, previousSession);
    }

    const sessionId = ++this.sessionCounter;
    const masterGain = createGain(ctx, 0.0001);
    masterGain.connect(ctx.destination);

    const session: PlaybackSession = {
      id: sessionId,
      masterGain,
      nodes: [masterGain],
      sources: [],
      timers: [],
    };

    this.buildPresetGraph(ctx, session, presetId);
    this.currentSession = session;

    const now = ctx.currentTime;
    masterGain.gain.setValueAtTime(0.0001, now);
    masterGain.gain.linearRampToValueAtTime(Math.max(0.0001, this.volume), now + FADE_IN_SECONDS);

    for (const source of session.sources) {
      source.start(now);
    }

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx.resume().catch(() => {
        // Ignore autoplay resume rejections in restricted contexts.
      });
    }
  }

  /**
   * Updates the master playback volume (clamped to `[0, 1]`).
   */
  setVolume(volume: number): void {
    this.volume = clampVolume(volume);
    if (!this.isPlaying || !this.ctx || !this.currentSession) {
      return;
    }
    const now = this.ctx.currentTime;
    const gain = this.currentSession.masterGain.gain;
    if (typeof gain.cancelScheduledValues === 'function') {
      gain.cancelScheduledValues(now);
    }
    gain.setTargetAtTime(this.volume, now, 0.05);
  }

  /**
   * Smoothly fades out active audio, disconnects nodes, and closes AudioContext.
   */
  stop(): void {
    this.isPlaying = false;
    this.activePreset = null;

    const session = this.currentSession;
    this.currentSession = null;

    if (!this.ctx) {
      if (session) {
        this.teardownSessionImmediate(session);
      }
      return;
    }

    const ctx = this.ctx;
    if (session) {
      this.fadeOutAndTeardownSession(ctx, session);
    }

    if (this.closeTimer !== null) {
      globalThis.clearTimeout(this.closeTimer);
    }
    this.closeTimer = globalThis.setTimeout(() => {
      this.closeTimer = null;
      if (!this.isPlaying && this.ctx === ctx) {
        this.ctx = null;
        if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
          void ctx.close().catch(() => {
            // Ignore close errors if context was already disposed.
          });
        }
      }
    }, Math.ceil((FADE_OUT_SECONDS + 0.04) * 1000));
  }

  /**
   * Returns a snapshot of the engine's current playback state.
   */
  getState(): AmbientAudioState {
    return {
      activePreset: this.activePreset,
      volume: this.volume,
      isPlaying: this.isPlaying,
    };
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed') {
      return this.ctx;
    }
    const Ctor = getAudioContextCtor();
    if (!Ctor) {
      return null;
    }
    try {
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      this.ctx = null;
      return null;
    }
  }

  private fadeOutAndTeardownSession(ctx: AudioContext, session: PlaybackSession): void {
    for (const timer of session.timers) {
      globalThis.clearInterval(timer);
    }
    session.timers = [];

    const now = ctx.currentTime;
    const gain = session.masterGain.gain;
    if (typeof gain.cancelScheduledValues === 'function') {
      gain.cancelScheduledValues(now);
    }
    gain.setValueAtTime(Math.max(0.0001, gain.value), now);
    gain.linearRampToValueAtTime(0.0001, now + FADE_OUT_SECONDS);

    globalThis.setTimeout(() => {
      this.teardownSessionImmediate(session);
    }, Math.ceil((FADE_OUT_SECONDS + 0.03) * 1000));
  }

  private teardownSessionImmediate(session: PlaybackSession): void {
    for (const timer of session.timers) {
      globalThis.clearInterval(timer);
    }
    session.timers = [];

    for (const source of session.sources) {
      safeStopSource(source);
    }
    for (const node of session.nodes) {
      safeDisconnect(node);
    }
    session.sources = [];
    session.nodes = [];
  }

  private buildPresetGraph(
    ctx: AudioContext,
    session: PlaybackSession,
    presetId: AmbientPresetId,
  ): void {
    switch (presetId) {
      case 'rain':
        this.buildRainGraph(ctx, session);
        break;
      case 'ocean':
        this.buildOceanGraph(ctx, session);
        break;
      case 'starlight':
        this.buildStarlightGraph(ctx, session);
        break;
      case 'hearth':
        this.buildHearthGraph(ctx, session);
        break;
    }
  }

  /**
   * Rain: stereo bandpass pink noise + warm low patter + subtle raindrop pings.
   */
  private buildRainGraph(ctx: AudioContext, session: PlaybackSession): void {
    const pinkBuffer = createStereoNoiseBuffer(ctx, 4.5, 'pink');

    const hissSource = createLoopingNoiseSource(ctx, pinkBuffer);
    const hissFilter = createFilter(ctx, 'bandpass', 1150, 0.55);
    const hissGain = createGain(ctx, 0.36);

    hissSource.connect(hissFilter);
    hissFilter.connect(hissGain);
    hissGain.connect(session.masterGain);

    const patterSource = createLoopingNoiseSource(ctx, pinkBuffer);
    const patterFilter = createFilter(ctx, 'lowpass', 420, 0.7);
    const patterGain = createGain(ctx, 0.26);

    patterSource.connect(patterFilter);
    patterFilter.connect(patterGain);
    patterGain.connect(session.masterGain);

    session.sources.push(hissSource, patterSource);
    session.nodes.push(
      hissSource,
      hissFilter,
      hissGain,
      patterSource,
      patterFilter,
      patterGain,
    );

    const dropletTimer = globalThis.setInterval(() => {
      if (!this.isPlaying || this.currentSession?.id !== session.id) return;
      if (Math.random() > 0.58) return;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const env = createGain(ctx, 0.0001);
      const baseFreq = 780 + Math.random() * 1100;

      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.7, now + 0.055);

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.028 + Math.random() * 0.02, now + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

      const panner = createPanner(ctx, Math.random() * 1.4 - 0.7);
      osc.connect(env);
      if (panner) {
        env.connect(panner);
        panner.connect(session.masterGain);
      } else {
        env.connect(session.masterGain);
      }

      osc.onended = () => {
        safeDisconnect(osc);
        safeDisconnect(env);
        if (panner) safeDisconnect(panner);
      };

      osc.start(now);
      osc.stop(now + 0.12);
    }, 280);

    session.timers.push(dropletTimer);
  }

  /**
   * Ocean: filtered brown/pink noise swells modulated by a slow wave LFO.
   */
  private buildOceanGraph(ctx: AudioContext, session: PlaybackSession): void {
    const brownBuffer = createStereoNoiseBuffer(ctx, 6, 'brown');
    const pinkBuffer = createStereoNoiseBuffer(ctx, 5, 'pink');

    const swellSource = createLoopingNoiseSource(ctx, brownBuffer);
    const swellFilter = createFilter(ctx, 'lowpass', 240, 0.8);
    const swellGain = createGain(ctx, 0.44);

    swellSource.connect(swellFilter);
    swellFilter.connect(swellGain);
    swellGain.connect(session.masterGain);

    const surfSource = createLoopingNoiseSource(ctx, pinkBuffer);
    const surfFilter = createFilter(ctx, 'bandpass', 500, 0.6);
    const surfGain = createGain(ctx, 0.15);

    surfSource.connect(surfFilter);
    surfFilter.connect(surfGain);
    surfGain.connect(session.masterGain);

    const waveLfo = ctx.createOscillator();
    waveLfo.type = 'sine';
    waveLfo.frequency.value = 0.11;

    const swellFilterDepth = createGain(ctx, 150);
    const surfFilterDepth = createGain(ctx, 240);
    const surfGainDepth = createGain(ctx, 0.11);

    waveLfo.connect(swellFilterDepth);
    swellFilterDepth.connect(swellFilter.frequency);

    waveLfo.connect(surfFilterDepth);
    surfFilterDepth.connect(surfFilter.frequency);

    waveLfo.connect(surfGainDepth);
    surfGainDepth.connect(surfGain.gain);

    session.sources.push(swellSource, surfSource, waveLfo);
    session.nodes.push(
      swellSource,
      swellFilter,
      swellGain,
      surfSource,
      surfFilter,
      surfGain,
      waveLfo,
      swellFilterDepth,
      surfFilterDepth,
      surfGainDepth,
    );
  }

  /**
   * Starlight: warm detuned sine drone pad at gentle, non-fatiguing volume.
   */
  private buildStarlightGraph(ctx: AudioContext, session: PlaybackSession): void {
    const padFilter = createFilter(ctx, 'lowpass', 620, 0.65);
    const padGain = createGain(ctx, 0.22);
    padFilter.connect(padGain);
    padGain.connect(session.masterGain);

    session.nodes.push(padFilter, padGain);

    const voices: Array<{ freq: number; detune: number; level: number; pan: number }> = [
      { freq: 110, detune: -3, level: 0.28, pan: -0.2 },
      { freq: 110, detune: 3, level: 0.28, pan: 0.2 },
      { freq: 164.81, detune: -4, level: 0.18, pan: -0.45 },
      { freq: 220, detune: 4, level: 0.14, pan: 0.45 },
      { freq: 329.63, detune: -2.5, level: 0.08, pan: 0 },
    ];

    const shimmerBus = createGain(ctx, 1);
    shimmerBus.connect(padFilter);
    session.nodes.push(shimmerBus);

    for (const voice of voices) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = voice.freq;
      osc.detune.value = voice.detune;

      const voiceGain = createGain(ctx, voice.level);
      const panner = createPanner(ctx, voice.pan);

      osc.connect(voiceGain);
      if (panner) {
        voiceGain.connect(panner);
        panner.connect(shimmerBus);
        session.nodes.push(panner);
      } else {
        voiceGain.connect(shimmerBus);
      }

      session.sources.push(osc);
      session.nodes.push(osc, voiceGain);
    }

    const shimmerLfo = ctx.createOscillator();
    shimmerLfo.type = 'sine';
    shimmerLfo.frequency.value = 0.08;

    const shimmerDepth = createGain(ctx, 0.12);
    shimmerLfo.connect(shimmerDepth);
    shimmerDepth.connect(shimmerBus.gain);

    session.sources.push(shimmerLfo);
    session.nodes.push(shimmerLfo, shimmerDepth);
  }

  /**
   * Hearth: warm low hearth hum + randomized low-pass ember crackles.
   */
  private buildHearthGraph(ctx: AudioContext, session: PlaybackSession): void {
    const brownBuffer = createStereoNoiseBuffer(ctx, 5, 'brown');
    const crackleBuffer = createStereoNoiseBuffer(ctx, 0.08, 'white');

    const humSource = createLoopingNoiseSource(ctx, brownBuffer);
    const humFilter = createFilter(ctx, 'lowpass', 195, 0.9);
    const humGain = createGain(ctx, 0.48);

    humSource.connect(humFilter);
    humFilter.connect(humGain);
    humGain.connect(session.masterGain);

    const flameLfo = ctx.createOscillator();
    flameLfo.type = 'sine';
    flameLfo.frequency.value = 0.24;
    const flameDepth = createGain(ctx, 45);
    flameLfo.connect(flameDepth);
    flameDepth.connect(humFilter.frequency);

    session.sources.push(humSource, flameLfo);
    session.nodes.push(humSource, humFilter, humGain, flameLfo, flameDepth);

    const crackleTimer = globalThis.setInterval(() => {
      if (!this.isPlaying || this.currentSession?.id !== session.id) return;
      if (Math.random() > 0.62) return;

      const now = ctx.currentTime;
      const burst = ctx.createBufferSource();
      burst.buffer = crackleBuffer;

      const bp = createFilter(ctx, 'bandpass', 1200 + Math.random() * 1400, 1.2);
      const lp = createFilter(ctx, 'lowpass', 2400, 0.7);
      const env = createGain(ctx, 0.0001);
      const peak = 0.06 + Math.random() * 0.09;
      const duration = 0.018 + Math.random() * 0.025;

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      const panner = createPanner(ctx, Math.random() * 1.0 - 0.5);
      burst.connect(bp);
      bp.connect(lp);
      lp.connect(env);
      if (panner) {
        env.connect(panner);
        panner.connect(session.masterGain);
      } else {
        env.connect(session.masterGain);
      }

      burst.onended = () => {
        safeDisconnect(burst);
        safeDisconnect(bp);
        safeDisconnect(lp);
        safeDisconnect(env);
        if (panner) safeDisconnect(panner);
      };

      burst.start(now, 0, duration + 0.01);
    }, 170);

    session.timers.push(crackleTimer);
  }
}

/**
 * Factory helper returning a new `AmbientSoundEngine` instance.
 */
export function createAmbientEngine(initialVolume = DEFAULT_VOLUME): AmbientSoundEngine {
  return new AmbientSoundEngine(initialVolume);
}
