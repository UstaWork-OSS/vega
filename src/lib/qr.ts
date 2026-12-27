/**
 * Pure TypeScript QR Code SVG generator (Byte mode, Version 2-4, ECC Low)
 * Zero external dependencies. Produces crisp vector QR codes for table cards.
 */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
let x = 1;
for (let i = 0; i < 255; i++) {
  GF_EXP[i] = x;
  GF_LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) {
  GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

interface VersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecCodewords: number;
  alignPos: number[];
}

const SPECS: VersionSpec[] = [
  { version: 2, size: 25, dataCodewords: 34, ecCodewords: 10, alignPos: [6, 18] },
  { version: 3, size: 29, dataCodewords: 55, ecCodewords: 15, alignPos: [6, 22] },
  { version: 4, size: 33, dataCodewords: 80, ecCodewords: 20, alignPos: [6, 26] },
];

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = SPECS.find((s) => bytes.length + 3 <= s.dataCodewords) ?? SPECS[SPECS.length - 1];
  const { size, dataCodewords, ecCodewords, alignPos } = spec;

  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(Math.min(bytes.length, dataCodewords - 2), 8);
  for (let i = 0; i < Math.min(bytes.length, dataCodewords - 2); i++) {
    pushBits(bytes[i], 8);
  }
  pushBits(0, Math.min(4, dataCodewords * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(dataCodewords);
  for (let i = 0; i < bits.length / 8; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    data[i] = b;
  }
  let padIdx = bits.length / 8;
  let toggle = true;
  while (padIdx < dataCodewords) {
    data[padIdx++] = toggle ? 0xec : 0x11;
    toggle = !toggle;
  }

  const ec = rsEncode(data, ecCodewords);
  const fullCodewords = new Uint8Array(dataCodewords + ecCodewords);
  fullCodewords.set(data);
  fullCodewords.set(ec, dataCodewords);

  const grid: (boolean | null)[][] = Array.from({ length: size }, () => Array(size).fill(null));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const setModule = (r: number, c: number, val: boolean) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = val;
      reserved[r][c] = true;
    }
  };

  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setModule(r, c, inOuter && (onBorder || inCore));
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0);
    setModule(i, 6, i % 2 === 0);
  }

  for (const r of alignPos) {
    for (const c of alignPos) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const onEdge = Math.abs(dr) === 2 || Math.abs(dc) === 2;
          setModule(r + dr, c + dc, onEdge || (dr === 0 && dc === 0));
        }
      }
    }
  }

  // Reserve format info
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true;
    if (!reserved[i][8]) reserved[i][8] = true;
  }
  for (let i = size - 8; i < size; i++) {
    reserved[8][i] = true;
    reserved[i][8] = true;
  }
  setModule(size - 8, 8, true);

  // Place data bits
  let bitIndex = 0;
  const totalBits = fullCodewords.length * 8;
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [col, col - 1]) {
        if (!reserved[r][c]) {
          let bit = false;
          if (bitIndex < totalBits) {
            const byteVal = fullCodewords[bitIndex >> 3];
            bit = ((byteVal >> (7 - (bitIndex & 7))) & 1) === 1;
            bitIndex++;
          }
          // Mask pattern 0: (r + c) % 2 === 0
          grid[r][c] = (r + c) % 2 === 0 ? !bit : bit;
        }
      }
    }
    up = !up;
  }

  // Format info for ECC L (01) + Mask 0 (000) -> 111011111000100
  const fmt = 0b111011111000100;
  for (let i = 0; i < 15; i++) {
    const bit = ((fmt >> i) & 1) === 1;
    if (i < 6) grid[i][8] = bit;
    else if (i < 8) grid[i + 1][8] = bit;
    else grid[size - 15 + i][8] = bit;

    if (i < 8) grid[8][size - 1 - i] = bit;
    else if (i < 9) grid[8][15 - i] = bit;
    else grid[8][14 - i] = bit;
  }

  return grid.map((row) => row.map((cell) => Boolean(cell)));
}

export function qrToSvg(text: string, sizePx = 220): string {
  const matrix = generateQrMatrix(text);
  const n = matrix.length;
  const margin = 2;
  const viewBoxSize = n + margin * 2;
  const rects: string[] = [];

  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c]) {
        rects.push(`<rect x="${c + margin}" y="${r + margin}" width="1" height="1" />`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxSize} ${viewBoxSize}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges"><rect width="${viewBoxSize}" height="${viewBoxSize}" fill="#FFFDF9"/><g fill="#161412">${rects.join('')}</g></svg>`;
}
