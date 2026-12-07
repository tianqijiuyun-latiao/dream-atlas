import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AMBIENT_PRESETS,
  AmbientSoundEngine,
  clampVolume,
  createAmbientEngine,
  type AmbientPresetId,
} from '../ambientAudio';

interface MockAudioParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
  setTargetAtTime: ReturnType<typeof vi.fn>;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
}

function createMockParam(initial = 0): MockAudioParam {
  return {
    value: initial,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  };
}

class MockAudioNode {
  connect = vi.fn((destination: unknown) => destination);
  disconnect = vi.fn();
}

class MockGainNode extends MockAudioNode {
  gain = createMockParam(1);
}

class MockBiquadFilterNode extends MockAudioNode {
  type: BiquadFilterType = 'lowpass';
  frequency = createMockParam(350);
  Q = createMockParam(1);
}

class MockStereoPannerNode extends MockAudioNode {
  pan = createMockParam(0);
}

class MockBufferSourceNode extends MockAudioNode {
  buffer: AudioBuffer | null = null;
  loop = false;
  onended: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
}

class MockOscillatorNode extends MockAudioNode {
  type: OscillatorType = 'sine';
  frequency = createMockParam(440);
  detune = createMockParam(0);
  onended: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
}

class MockAudioContext {
  sampleRate = 44100;
  currentTime = 0;
  state: AudioContextState = 'running';
  destination = new MockAudioNode();

  createdGains: MockGainNode[] = [];
  createdFilters: MockBiquadFilterNode[] = [];
  createdBufferSources: MockBufferSourceNode[] = [];
  createdOscillators: MockOscillatorNode[] = [];

  createBuffer = vi.fn((channels: number, length: number, sampleRate: number) => {
    const channelArrays = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: (idx: number) => channelArrays[idx],
    } as unknown as AudioBuffer;
  });

  createGain = vi.fn(() => {
    const node = new MockGainNode();
    this.createdGains.push(node);
    return node as unknown as GainNode;
  });

  createBiquadFilter = vi.fn(() => {
    const node = new MockBiquadFilterNode();
    this.createdFilters.push(node);
    return node as unknown as BiquadFilterNode;
  });

  createStereoPanner = vi.fn(() => new MockStereoPannerNode() as unknown as StereoPannerNode);

  createBufferSource = vi.fn(() => {
    const node = new MockBufferSourceNode();
    this.createdBufferSources.push(node);
    return node as unknown as AudioBufferSourceNode;
  });

  createOscillator = vi.fn(() => {
    const node = new MockOscillatorNode();
    this.createdOscillators.push(node);
    return node as unknown as OscillatorNode;
  });

  resume = vi.fn(async () => {
    this.state = 'running';
  });

  close = vi.fn(async () => {
    this.state = 'closed';
  });
}

describe('ambientAudio', () => {
  const originalAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;

  afterEach(() => {
    vi.useRealTimers();
    if (originalAudioContext === undefined) {
      delete (globalThis as { AudioContext?: unknown }).AudioContext;
    } else {
      (globalThis as { AudioContext?: unknown }).AudioContext = originalAudioContext;
    }
  });

  it('defines all 4 unique ambient presets with complete metadata', () => {
    expect(AMBIENT_PRESETS).toHaveLength(4);
    const ids = AMBIENT_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(4);
    expect(ids).toEqual(['rain', 'ocean', 'starlight', 'hearth']);

    expect(AMBIENT_PRESETS.map((p) => `${p.icon} ${p.name}`)).toEqual([
      '🌧️ 细雨窗棂',
      '🌊 深海暗涌',
      '✨ 星夜微鸣',
      '🔥 壁炉轻语',
    ]);

    for (const preset of AMBIENT_PRESETS) {
      expect(preset.name.trim().length).toBeGreaterThan(0);
      expect(preset.icon.trim().length).toBeGreaterThan(0);
      expect(preset.description.trim().length).toBeGreaterThan(0);
    }
  });

  it('clamps volume cleanly to [0, 1]', () => {
    expect(clampVolume(-0.5)).toBe(0);
    expect(clampVolume(-Infinity)).toBe(0);
    expect(clampVolume(0)).toBe(0);
    expect(clampVolume(0.42)).toBe(0.42);
    expect(clampVolume(1)).toBe(1);
    expect(clampVolume(1.8)).toBe(1);
    expect(clampVolume(Infinity)).toBe(1);
    expect(clampVolume(Number.NaN)).toBe(0);
  });

  it('starts in idle state and transitions gracefully without AudioContext', () => {
    delete (globalThis as { AudioContext?: unknown }).AudioContext;

    const engine = createAmbientEngine();
    expect(engine).toBeInstanceOf(AmbientSoundEngine);
    expect(engine.getState()).toEqual({
      activePreset: null,
      volume: 0.5,
      isPlaying: false,
    });

    expect(() => engine.play('rain', 1.4)).not.toThrow();
    expect(engine.getState()).toEqual({
      activePreset: 'rain',
      volume: 1,
      isPlaying: true,
    });

    expect(() => engine.setVolume(-0.25)).not.toThrow();
    expect(engine.getState()).toEqual({
      activePreset: 'rain',
      volume: 0,
      isPlaying: true,
    });

    expect(() => engine.play('starlight', 0.35)).not.toThrow();
    expect(engine.getState()).toEqual({
      activePreset: 'starlight',
      volume: 0.35,
      isPlaying: true,
    });

    expect(() => engine.stop()).not.toThrow();
    expect(engine.getState()).toEqual({
      activePreset: null,
      volume: 0.35,
      isPlaying: false,
    });
  });

  it('builds Web Audio graphs for every preset and cleans up on stop', () => {
    vi.useFakeTimers();
    const instances: MockAudioContext[] = [];
    (globalThis as { AudioContext?: unknown }).AudioContext = vi.fn(() => {
      const ctx = new MockAudioContext();
      instances.push(ctx);
      return ctx;
    });

    const engine = new AmbientSoundEngine(0.6);
    const presets: AmbientPresetId[] = ['rain', 'ocean', 'starlight', 'hearth'];

    for (const preset of presets) {
      engine.play(preset);
      expect(engine.getState()).toEqual({
        activePreset: preset,
        volume: 0.6,
        isPlaying: true,
      });
    }

    const ctx = instances[0];
    expect(ctx).toBeDefined();
    expect(ctx.createdBufferSources.length).toBeGreaterThan(0);
    expect(ctx.createdOscillators.length).toBeGreaterThan(0);
    expect(ctx.createdFilters.length).toBeGreaterThan(0);

    engine.setVolume(0.8);
    expect(engine.getState().volume).toBe(0.8);
    const activeMasterGain = ctx.createdGains.find((g) =>
      g.gain.setTargetAtTime.mock.calls.some((call) => call[0] === 0.8),
    );
    expect(activeMasterGain).toBeDefined();

    // Advance timers to verify scheduled droplet/crackle emitters do not throw.
    vi.advanceTimersByTime(600);

    engine.stop();
    expect(engine.getState()).toEqual({
      activePreset: null,
      volume: 0.8,
      isPlaying: false,
    });

    // Advance past fade-out to ensure nodes are stopped/disconnected and AudioContext closed.
    vi.advanceTimersByTime(400);
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(ctx.state).toBe('closed');
  });
});
