import { describe, expect, it } from 'vitest';
import { encodePcm16kWavBase64, mergeFloat32Chunks } from '../wavEncoder';

describe('wavEncoder', () => {
  it('encodes 48kHz PCM samples to valid 16kHz mono RIFF WAV Base64', () => {
    const c1 = new Float32Array(2400).fill(0.25);
    const c2 = new Float32Array(2400).fill(-0.25);
    const merged = mergeFloat32Chunks([c1, c2]);
    const b64 = encodePcm16kWavBase64(merged, 48000);

    const binary = atob(b64);
    expect(binary.slice(0, 4)).toBe('RIFF');
    expect(binary.slice(8, 12)).toBe('WAVE');
    expect(binary.slice(12, 16)).toBe('fmt ');
    expect(binary.slice(36, 40)).toBe('data');
    // 4800 samples at 48kHz = 0.1s -> 1600 samples at 16kHz -> 3200 bytes + 44 header
    expect(binary.length).toBe(44 + 3200);
  });
});
