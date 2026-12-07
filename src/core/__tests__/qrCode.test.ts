import { describe, expect, it } from 'vitest';
import { encodeQrMatrix, renderQrSvg, type QrMatrix } from '../qrCode';

function assertFinderPattern(matrix: QrMatrix, topRow: number, leftCol: number): void {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const isBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const isCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      const expected = isBorder || isCenter;
      expect(matrix.modules[topRow + dr][leftCol + dc]).toBe(expected);
    }
  }
}

function assertAlignmentPattern(matrix: QrMatrix, centerRow: number, centerCol: number): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const expected = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      expect(matrix.modules[centerRow + dr][centerCol + dc]).toBe(expected);
    }
  }
}

function readFormatBitsCopy1(matrix: QrMatrix): number {
  let bits = 0;
  for (let i = 0; i <= 5; i++) {
    bits = (bits << 1) | (matrix.modules[8][i] ? 1 : 0);
  }
  bits = (bits << 1) | (matrix.modules[8][7] ? 1 : 0);
  bits = (bits << 1) | (matrix.modules[8][8] ? 1 : 0);
  bits = (bits << 1) | (matrix.modules[7][8] ? 1 : 0);
  for (let i = 5; i >= 0; i--) {
    bits = (bits << 1) | (matrix.modules[i][8] ? 1 : 0);
  }
  return bits;
}

function readFormatBitsCopy2(matrix: QrMatrix): number {
  const s = matrix.size;
  let bits = 0;
  for (let i = 0; i <= 6; i++) {
    bits = (bits << 1) | (matrix.modules[s - 1 - i][8] ? 1 : 0);
  }
  for (let i = 0; i <= 7; i++) {
    bits = (bits << 1) | (matrix.modules[8][s - 8 + i] ? 1 : 0);
  }
  return bits;
}

describe('qrCode', () => {
  it('places valid 7x7 finder patterns and 1-module separators at three corners', () => {
    const matrix = encodeQrMatrix('hello');
    const s = matrix.size;

    assertFinderPattern(matrix, 0, 0);
    assertFinderPattern(matrix, 0, s - 7);
    assertFinderPattern(matrix, s - 7, 0);

    // Verify 1-module light separators around all three finder patterns
    for (let i = 0; i < 8; i++) {
      expect(matrix.modules[7][i]).toBe(false);
      expect(matrix.modules[i][7]).toBe(false);
      expect(matrix.modules[7][s - 8 + i]).toBe(false);
      expect(matrix.modules[i][s - 8]).toBe(false);
      expect(matrix.modules[s - 8][i]).toBe(false);
      expect(matrix.modules[s - 8 + i][7]).toBe(false);
    }
  });

  it('produces correct matrix size 21 + 4 * (version - 1) for short strings and LAN URLs', () => {
    const shortQr = encodeQrMatrix('hi');
    expect(shortQr.version).toBe(1);
    expect(shortQr.size).toBe(21);
    expect(shortQr.modules.length).toBe(21);
    expect(shortQr.modules.every((row) => row.length === 21)).toBe(true);

    const lanUrl1 = 'http://192.168.31.120:49152/?pin=839201'; // 42 bytes -> V3
    const qr1 = encodeQrMatrix(lanUrl1);
    expect(qr1.version).toBe(3);
    expect(qr1.size).toBe(21 + 4 * (qr1.version - 1));
    expect(qr1.size).toBe(29);

    const lanUrl2 = 'http://192.168.1.105:54321/?pin=482910'; // 41 bytes -> V3
    const qr2 = encodeQrMatrix(lanUrl2);
    expect(qr2.version).toBe(3);
    expect(qr2.size).toBe(29);
  });

  it('auto-selects minimum version across V1..V10 and handles UTF-8 multi-byte text', () => {
    // Empty string fits in V1
    expect(encodeQrMatrix('').version).toBe(1);
    // 14 bytes -> V1, 15 bytes -> V2
    expect(encodeQrMatrix('a'.repeat(14)).version).toBe(1);
    expect(encodeQrMatrix('a'.repeat(15)).version).toBe(2);
    // 5 Chinese characters = 15 UTF-8 bytes -> V2
    expect(encodeQrMatrix('梦境图谱测').version).toBe(2);
    // Max V10-M byte capacity = 213 bytes -> 57x57
    const v10 = encodeQrMatrix('x'.repeat(213));
    expect(v10.version).toBe(10);
    expect(v10.size).toBe(57);
    // Exceeding V10-M throws RangeError
    expect(() => encodeQrMatrix('x'.repeat(214))).toThrow(RangeError);
  });

  it('places timing patterns, dark module, alignment patterns, format BCH, and V7+ version info', () => {
    // V2 alignment at (18, 18)
    const v2 = encodeQrMatrix('a'.repeat(20));
    expect(v2.version).toBe(2);
    assertAlignmentPattern(v2, 18, 18);
    expect(v2.modules[4 * v2.version + 9][8]).toBe(true);

    // Timing patterns on row 6 and col 6
    for (let i = 8; i <= v2.size - 9; i++) {
      expect(v2.modules[6][i]).toBe(i % 2 === 0);
      expect(v2.modules[i][6]).toBe(i % 2 === 0);
    }

    // Format info copies match, decode to ECC Level M (00), and pass BCH(15,5) syndrome check
    const f1 = readFormatBitsCopy1(v2);
    const f2 = readFormatBitsCopy2(v2);
    expect(f1).toBe(f2);
    const unmasked = f1 ^ 0x5412;
    const data5 = unmasked >>> 10;
    expect(data5 >>> 3).toBe(0b00); // ECC Level M
    let rem = unmasked;
    for (let i = 4; i >= 0; i--) {
      if (rem & (1 << (10 + i))) {
        rem ^= 0x537 << i;
      }
    }
    expect(rem).toBe(0);

    // V7+ alignment grid and Golay(18,6) version info (V7 = 0x07c94)
    const v7 = encodeQrMatrix('a'.repeat(115));
    expect(v7.version).toBe(7);
    expect(v7.size).toBe(45);
    assertAlignmentPattern(v7, 22, 6);
    assertAlignmentPattern(v7, 6, 22);
    assertAlignmentPattern(v7, 22, 22);
    assertAlignmentPattern(v7, 38, 22);
    assertAlignmentPattern(v7, 22, 38);
    assertAlignmentPattern(v7, 38, 38);

    const expectedV7Code = 0x07c94;
    for (let i = 0; i < 18; i++) {
      const bit = ((expectedV7Code >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = v7.size - 11 + (i % 3);
      expect(v7.modules[a][b]).toBe(bit);
      expect(v7.modules[b][a]).toBe(bit);
    }
  });

  it('renderQrSvg outputs crisp deterministic SVG with viewBox and options', () => {
    const url = 'http://192.168.31.120:49152/?pin=839201';
    const svg1 = renderQrSvg(url);
    const svg2 = renderQrSvg(url);

    expect(svg1).toBe(svg2);
    // V3 = 29 + 2 * 4 (default quiet zone) = 37
    expect(svg1).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg1).toContain('viewBox="0 0 37 37"');
    expect(svg1).toContain('width="256" height="256"');
    expect(svg1).toContain('<rect width="37" height="37" fill="#ffffff"/>');
    expect(svg1).toContain('<path d="M');
    expect(svg1.endsWith('</svg>')).toBe(true);

    const custom = renderQrSvg('test', { size: 128, margin: 2, fg: '#112233', bg: '#fafafa' });
    // V1 = 21 + 2 * 2 = 25
    expect(custom).toContain('viewBox="0 0 25 25"');
    expect(custom).toContain('width="128" height="128"');
    expect(custom).toContain('fill="#fafafa"');
    expect(custom).toContain('fill="#112233"');
  });
});
