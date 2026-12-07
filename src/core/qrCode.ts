/**
 * Pure TypeScript QR Code generator (ISO/IEC 18004).
 * Supports UTF-8 Byte mode, Error Correction Level M, Versions 1 through 10.
 */

export interface QrMatrix {
  size: number;
  modules: boolean[][];
  version: number;
}

export interface QrSvgOptions {
  size?: number;
  margin?: number;
  fg?: string;
  bg?: string;
}

interface VersionSpec {
  version: number;
  totalCodewords: number;
  ecCodewordsPerBlock: number;
  group1Blocks: number;
  group1DataCodewords: number;
  group2Blocks: number;
  group2DataCodewords: number;
  byteCapacity: number;
  alignmentCoords: readonly number[];
  remainderBits: number;
}

/** ISO/IEC 18004 Version 1-10 parameters for Error Correction Level M. */
const VERSION_SPECS: readonly VersionSpec[] = [
  {
    version: 1,
    totalCodewords: 26,
    ecCodewordsPerBlock: 10,
    group1Blocks: 1,
    group1DataCodewords: 16,
    group2Blocks: 0,
    group2DataCodewords: 0,
    byteCapacity: 14,
    alignmentCoords: [],
    remainderBits: 0,
  },
  {
    version: 2,
    totalCodewords: 44,
    ecCodewordsPerBlock: 16,
    group1Blocks: 1,
    group1DataCodewords: 28,
    group2Blocks: 0,
    group2DataCodewords: 0,
    byteCapacity: 26,
    alignmentCoords: [6, 18],
    remainderBits: 7,
  },
  {
    version: 3,
    totalCodewords: 70,
    ecCodewordsPerBlock: 26,
    group1Blocks: 1,
    group1DataCodewords: 44,
    group2Blocks: 0,
    group2DataCodewords: 0,
    byteCapacity: 42,
    alignmentCoords: [6, 22],
    remainderBits: 7,
  },
  {
    version: 4,
    totalCodewords: 100,
    ecCodewordsPerBlock: 18,
    group1Blocks: 2,
    group1DataCodewords: 32,
    group2Blocks: 0,
    group2DataCodewords: 0,
    byteCapacity: 62,
    alignmentCoords: [6, 26],
    remainderBits: 7,
  },
  {
    version: 5,
    totalCodewords: 134,
    ecCodewordsPerBlock: 24,
    group1Blocks: 2,
    group1DataCodewords: 43,
    group2Blocks: 0,
    group2DataCodewords: 0,
    byteCapacity: 84,
    alignmentCoords: [6, 30],
    remainderBits: 7,
  },
  {
    version: 6,
    totalCodewords: 172,
    ecCodewordsPerBlock: 16,
    group1Blocks: 4,
    group1DataCodewords: 27,
    group2Blocks: 0,
    group2DataCodewords: 0,
    byteCapacity: 106,
    alignmentCoords: [6, 34],
    remainderBits: 7,
  },
  {
    version: 7,
    totalCodewords: 196,
    ecCodewordsPerBlock: 18,
    group1Blocks: 4,
    group1DataCodewords: 31,
    group2Blocks: 0,
    group2DataCodewords: 0,
    byteCapacity: 122,
    alignmentCoords: [6, 22, 38],
    remainderBits: 0,
  },
  {
    version: 8,
    totalCodewords: 242,
    ecCodewordsPerBlock: 22,
    group1Blocks: 2,
    group1DataCodewords: 38,
    group2Blocks: 2,
    group2DataCodewords: 39,
    byteCapacity: 152,
    alignmentCoords: [6, 24, 42],
    remainderBits: 0,
  },
  {
    version: 9,
    totalCodewords: 292,
    ecCodewordsPerBlock: 22,
    group1Blocks: 3,
    group1DataCodewords: 36,
    group2Blocks: 2,
    group2DataCodewords: 37,
    byteCapacity: 180,
    alignmentCoords: [6, 26, 46],
    remainderBits: 0,
  },
  {
    version: 10,
    totalCodewords: 346,
    ecCodewordsPerBlock: 26,
    group1Blocks: 4,
    group1DataCodewords: 43,
    group2Blocks: 1,
    group2DataCodewords: 44,
    byteCapacity: 213,
    alignmentCoords: [6, 28, 50],
    remainderBits: 0,
  },
];

// ECC Level M format indicator bits: 00
const ECC_LEVEL_M_BITS = 0b00;
const FORMAT_MASK = 0x5412;
const FORMAT_GENERATOR = 0x537;
const VERSION_GENERATOR = 0x1f25;

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_EXP[i + 255] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function buildRsGenerator(ecCount: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecCount; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function computeRsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = buildRsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function selectVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    if (byteLength <= spec.byteCapacity) {
      return spec;
    }
  }
  const maxCap = VERSION_SPECS[VERSION_SPECS.length - 1].byteCapacity;
  throw new RangeError(
    `Input exceeds QR Version 10 Level M byte capacity (${byteLength} > ${maxCap} bytes)`
  );
}

class BitBuffer {
  private readonly bits: number[] = [];

  get length(): number {
    return this.bits.length;
  }

  pushBits(value: number, bitCount: number): void {
    for (let i = bitCount - 1; i >= 0; i--) {
      this.bits.push((value >>> i) & 1);
    }
  }

  toBytes(): Uint8Array {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    for (let i = 0; i < this.bits.length; i++) {
      if (this.bits[i]) {
        out[i >>> 3] |= 1 << (7 - (i & 7));
      }
    }
    return out;
  }
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const totalDataCodewords =
    spec.group1Blocks * spec.group1DataCodewords +
    spec.group2Blocks * spec.group2DataCodewords;
  const totalDataBits = totalDataCodewords * 8;

  const buf = new BitBuffer();
  // Byte mode indicator: 0100
  buf.pushBits(0b0100, 4);
  // Character count indicator: 8 bits for V1-9, 16 bits for V10+
  const countBits = spec.version <= 9 ? 8 : 16;
  buf.pushBits(bytes.length, countBits);

  for (let i = 0; i < bytes.length; i++) {
    buf.pushBits(bytes[i], 8);
  }

  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, totalDataBits - buf.length);
  buf.pushBits(0, terminatorLen);

  // Align to 8-bit boundary
  const remBits = buf.length % 8;
  if (remBits !== 0) {
    buf.pushBits(0, 8 - remBits);
  }

  const raw = buf.toBytes();
  const data = new Uint8Array(totalDataCodewords);
  data.set(raw);

  // Pad remaining codewords alternating 0xEC and 0x11
  let padIndex = 0;
  for (let i = raw.length; i < totalDataCodewords; i++) {
    data[i] = padIndex % 2 === 0 ? 0xec : 0x11;
    padIndex++;
  }

  return data;
}

function buildCodewordBitStream(data: Uint8Array, spec: VersionSpec): number[] {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];

  let offset = 0;
  for (let i = 0; i < spec.group1Blocks; i++) {
    const block = data.subarray(offset, offset + spec.group1DataCodewords);
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, spec.ecCodewordsPerBlock));
    offset += spec.group1DataCodewords;
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    const block = data.subarray(offset, offset + spec.group2DataCodewords);
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, spec.ecCodewordsPerBlock));
    offset += spec.group2DataCodewords;
  }

  const interleaved: number[] = [];
  const maxDataLen = Math.max(spec.group1DataCodewords, spec.group2DataCodewords);
  for (let col = 0; col < maxDataLen; col++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (col < dataBlocks[b].length) {
        interleaved.push(dataBlocks[b][col]);
      }
    }
  }

  for (let col = 0; col < spec.ecCodewordsPerBlock; col++) {
    for (let b = 0; b < ecBlocks.length; b++) {
      interleaved.push(ecBlocks[b][col]);
    }
  }

  const bits: number[] = [];
  for (let i = 0; i < interleaved.length; i++) {
    const cw = interleaved[i];
    for (let bit = 7; bit >= 0; bit--) {
      bits.push((cw >>> bit) & 1);
    }
  }
  for (let i = 0; i < spec.remainderBits; i++) {
    bits.push(0);
  }

  return bits;
}

function createMatrix(size: number): boolean[][] {
  return Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
}

function setFunctionModule(
  modules: boolean[][],
  isFunction: boolean[][],
  row: number,
  col: number,
  dark: boolean
): void {
  modules[row][col] = dark;
  isFunction[row][col] = true;
}

function drawFinderWithSeparator(
  modules: boolean[][],
  isFunction: boolean[][],
  topRow: number,
  leftCol: number
): void {
  const size = modules.length;
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = topRow + dr;
      const c = leftCol + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inOuter =
        dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 &&
        (dr === 0 || dr === 6 || dc === 0 || dc === 6);
      const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      setFunctionModule(modules, isFunction, r, c, inOuter || inCenter);
    }
  }
}

function drawAlignmentPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  centerRow: number,
  centerCol: number
): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dark =
        Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
      setFunctionModule(modules, isFunction, centerRow + dr, centerCol + dc, dark);
    }
  }
}

function drawTimingPatterns(modules: boolean[][], isFunction: boolean[][]): void {
  const size = modules.length;
  for (let i = 8; i <= size - 9; i++) {
    const dark = i % 2 === 0;
    if (!isFunction[6][i]) {
      setFunctionModule(modules, isFunction, 6, i, dark);
    }
    if (!isFunction[i][6]) {
      setFunctionModule(modules, isFunction, i, 6, dark);
    }
  }
}

function reserveFormatModules(modules: boolean[][], isFunction: boolean[][]): void {
  const size = modules.length;
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunction[8][i] = true;
      isFunction[i][8] = true;
    }
  }
  for (let i = size - 8; i < size; i++) {
    isFunction[8][i] = true;
  }
  for (let i = size - 7; i < size; i++) {
    isFunction[i][8] = true;
  }
  // Dark module at (4 * version + 9, 8) === (size - 8, 8)
  setFunctionModule(modules, isFunction, size - 8, 8, true);
}

function computeBchRemainder(value: number, dataBits: number, generator: number, polyDegree: number): number {
  let rem = value << polyDegree;
  const topBit = 1 << polyDegree;
  for (let i = dataBits - 1; i >= 0; i--) {
    if (rem & (topBit << i)) {
      rem ^= generator << i;
    }
  }
  return rem;
}

function drawVersionInfo(modules: boolean[][], isFunction: boolean[][], version: number): void {
  if (version < 7) return;
  const size = modules.length;
  const rem = computeBchRemainder(version, 6, VERSION_GENERATOR, 12);
  const code = (version << 12) | rem;

  for (let i = 0; i < 18; i++) {
    const dark = ((code >>> i) & 1) === 1;
    const a = Math.floor(i / 3);
    const b = size - 11 + (i % 3);
    setFunctionModule(modules, isFunction, a, b, dark);
    setFunctionModule(modules, isFunction, b, a, dark);
  }
}

function drawFormatInfo(modules: boolean[][], maskPattern: number): void {
  const size = modules.length;
  const data = (ECC_LEVEL_M_BITS << 3) | maskPattern;
  const rem = computeBchRemainder(data, 5, FORMAT_GENERATOR, 10);
  const code = ((data << 10) | rem) ^ FORMAT_MASK;

  // Bit 14 (MSB) down to bit 0 (LSB)
  const getBit = (idx: number): boolean => ((code >>> idx) & 1) === 1;

  // Copy 1: around top-left finder
  for (let i = 0; i <= 5; i++) {
    modules[8][i] = getBit(14 - i);
  }
  modules[8][7] = getBit(8);
  modules[8][8] = getBit(7);
  modules[7][8] = getBit(6);
  for (let i = 0; i <= 5; i++) {
    modules[5 - i][8] = getBit(5 - i);
  }

  // Copy 2: bottom-left vertical & top-right horizontal
  for (let i = 0; i <= 6; i++) {
    modules[size - 1 - i][8] = getBit(14 - i);
  }
  for (let i = 0; i <= 7; i++) {
    modules[8][size - 8 + i] = getBit(7 - i);
  }
}

function placeDataBits(
  modules: boolean[][],
  isFunction: boolean[][],
  bits: readonly number[]
): void {
  const size = modules.length;
  let bitIdx = 0;
  let dir = -1; // -1 = upward, +1 = downward

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }
    for (let step = 0; step < size; step++) {
      const row = dir === -1 ? size - 1 - step : step;
      for (let dx = 0; dx <= 1; dx++) {
        const col = right - dx;
        if (!isFunction[row][col]) {
          modules[row][col] = bitIdx < bits.length && bits[bitIdx] === 1;
          bitIdx++;
        }
      }
    }
    dir = -dir;
  }
}

function shouldFlipMask(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(
  base: boolean[][],
  isFunction: boolean[][],
  maskPattern: number
): boolean[][] {
  const size = base.length;
  const masked = createMatrix(size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const flip = !isFunction[r][c] && shouldFlipMask(maskPattern, r, c);
      masked[r][c] = flip ? !base[r][c] : base[r][c];
    }
  }
  drawFormatInfo(masked, maskPattern);
  return masked;
}

function evaluatePenalty(modules: boolean[][]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1 (runs >= 5 in rows/cols) and Rule 3 (finder-like 1:1:3:1:1 + 4 light)
  const evalLine = (getCell: (i: number) => boolean): void => {
    let runColor = getCell(0);
    let runLen = 1;
    for (let i = 1; i < size; i++) {
      const cell = getCell(i);
      if (cell === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = cell;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);

    for (let i = 0; i <= size - 11; i++) {
      const p1 =
        getCell(i) &&
        !getCell(i + 1) &&
        getCell(i + 2) &&
        getCell(i + 3) &&
        getCell(i + 4) &&
        !getCell(i + 5) &&
        getCell(i + 6) &&
        !getCell(i + 7) &&
        !getCell(i + 8) &&
        !getCell(i + 9) &&
        !getCell(i + 10);
      const p2 =
        !getCell(i) &&
        !getCell(i + 1) &&
        !getCell(i + 2) &&
        !getCell(i + 3) &&
        getCell(i + 4) &&
        !getCell(i + 5) &&
        getCell(i + 6) &&
        getCell(i + 7) &&
        getCell(i + 8) &&
        !getCell(i + 9) &&
        getCell(i + 10);
      if (p1 || p2) {
        penalty += 40;
      }
    }
  };

  for (let r = 0; r < size; r++) {
    evalLine((c) => modules[r][c]);
  }
  for (let c = 0; c < size; c++) {
    evalLine((r) => modules[r][c]);
  }

  // Rule 2: 2x2 blocks of identical color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const color = modules[r][c];
      if (
        modules[r][c + 1] === color &&
        modules[r + 1][c] === color &&
        modules[r + 1][c + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 4: proportion of dark modules deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) darkCount++;
    }
  }
  const percent = (darkCount * 100) / (size * size);
  const prev5 = Math.floor(percent / 5) * 5;
  const next5 = Math.ceil(percent / 5) * 5;
  penalty += Math.min(Math.abs(prev5 - 50) / 5, Math.abs(next5 - 50) / 5) * 10;

  return penalty;
}

/**
 * Encode a UTF-8 string into a QR Code boolean matrix (ECC Level M, Versions 1-10).
 */
export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const dataCodewords = encodeDataCodewords(bytes, spec);
  const bitStream = buildCodewordBitStream(dataCodewords, spec);

  const size = 21 + 4 * (spec.version - 1);
  const base = createMatrix(size);
  const isFunction = createMatrix(size);

  // Finder patterns + 1-module separators
  drawFinderWithSeparator(base, isFunction, 0, 0);
  drawFinderWithSeparator(base, isFunction, 0, size - 7);
  drawFinderWithSeparator(base, isFunction, size - 7, 0);

  // Alignment patterns (V2+)
  for (const cy of spec.alignmentCoords) {
    for (const cx of spec.alignmentCoords) {
      const overlapsTopLeft = cy <= 8 && cx <= 8;
      const overlapsTopRight = cy <= 8 && cx >= size - 9;
      const overlapsBottomLeft = cy >= size - 9 && cx <= 8;
      if (!overlapsTopLeft && !overlapsTopRight && !overlapsBottomLeft) {
        drawAlignmentPattern(base, isFunction, cy, cx);
      }
    }
  }

  drawTimingPatterns(base, isFunction);
  reserveFormatModules(base, isFunction);
  drawVersionInfo(base, isFunction, spec.version);
  placeDataBits(base, isFunction, bitStream);

  let bestModules = applyMask(base, isFunction, 0);
  let bestPenalty = evaluatePenalty(bestModules);

  for (let mask = 1; mask < 8; mask++) {
    const candidate = applyMask(base, isFunction, mask);
    const penalty = evaluatePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestModules = candidate;
    }
  }

  return {
    size,
    modules: bestModules,
    version: spec.version,
  };
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Render a UTF-8 string as a crisp, deterministic SVG QR Code with quiet zone.
 */
export function renderQrSvg(text: string, options?: QrSvgOptions): string {
  const matrix = encodeQrMatrix(text);
  const margin = Math.max(0, Math.floor(options?.margin ?? 4));
  const pxSize = Math.max(1, Math.floor(options?.size ?? 256));
  const fg = escapeXmlAttr(options?.fg ?? '#000000');
  const bg = escapeXmlAttr(options?.bg ?? '#ffffff');

  const total = matrix.size + margin * 2;
  const pathParts: string[] = [];

  for (let r = 0; r < matrix.size; r++) {
    const row = matrix.modules[r];
    let c = 0;
    while (c < matrix.size) {
      if (!row[c]) {
        c++;
        continue;
      }
      let run = 1;
      while (c + run < matrix.size && row[c + run]) {
        run++;
      }
      pathParts.push(`M${c + margin},${r + margin}h${run}v1h-${run}z`);
      c += run;
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
    `width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges" role="img">` +
    `<rect width="${total}" height="${total}" fill="${bg}"/>` +
    `<path d="${pathParts.join('')}" fill="${fg}"/>` +
    `</svg>`
  );
}
