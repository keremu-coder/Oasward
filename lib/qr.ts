// A small QR Code encoder (byte mode, error correction level M, versions 1 to 10), so the authenticator setup can show a scannable
// picture without sending the key to any outside service. It returns the square of dark (true) and light (false) modules.

const EC_M: Array<{ ec: number; groups: Array<[number, number]> }> = [
  { ec: 10, groups: [[1, 16]] },
  { ec: 16, groups: [[1, 28]] },
  { ec: 26, groups: [[1, 44]] },
  { ec: 18, groups: [[2, 32]] },
  { ec: 24, groups: [[2, 43]] },
  { ec: 16, groups: [[4, 27]] },
  { ec: 18, groups: [[4, 31]] },
  { ec: 22, groups: [[2, 38], [2, 39]] },
  { ec: 22, groups: [[3, 36], [2, 37]] },
  { ec: 26, groups: [[4, 43], [1, 44]] },
];
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const EXP = new Array<number>(512);
const LOG = new Array<number>(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();
const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function generator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= mul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function remainder(data: number[], degree: number): number[] {
  const gen = generator(degree);
  const out = new Array<number>(degree).fill(0);
  for (const byte of data) {
    const factor = byte ^ out[0];
    out.shift();
    out.push(0);
    for (let i = 0; i < degree; i++) out[i] ^= mul(gen[i + 1], factor);
  }
  return out;
}

function dataCapacity(version: number): number {
  const { groups } = EC_M[version - 1];
  return groups.reduce((sum, [blocks, size]) => sum + blocks * size, 0);
}

function bchFormat(data: number): number {
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}
function bchVersion(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

const MASKS: Array<(r: number, c: number) => boolean> = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penalty(m: boolean[][]): number {
  const n = m.length;
  let score = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let a = 0; a < n; a++) {
      let run = 1;
      for (let b = 1; b < n; b++) {
        const cur = pass ? m[b][a] : m[a][b];
        const prev = pass ? m[b - 1][a] : m[a][b - 1];
        if (cur === prev) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score += 1;
        } else run = 1;
      }
    }
  }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) score += 3;
  const pat = [true, false, true, true, true, false, true, false, false, false, false];
  const rev = [...pat].reverse();
  for (let pass = 0; pass < 2; pass++) {
    for (let a = 0; a < n; a++) {
      for (let b = 0; b + 11 <= n; b++) {
        let one = true, two = true;
        for (let k = 0; k < 11; k++) {
          const v = pass ? m[b + k][a] : m[a][b + k];
          if (v !== pat[k]) one = false;
          if (v !== rev[k]) two = false;
        }
        if (one) score += 40;
        if (two) score += 40;
      }
    }
  }
  let dark = 0;
  for (const row of m) for (const v of row) if (v) dark++;
  score += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return score;
}

/** The QR modules for the text, or throws if it is too long for version 10 (213 bytes). */
export function qrModules(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  let version = 1;
  while (version <= 10 && bytes.length > dataCapacity(version) - (version < 10 ? 2 : 3)) version++;
  if (version > 10) throw new Error("Too long for a QR code here.");
  const size = 17 + 4 * version;
  const capacity = dataCapacity(version);

  // Bits: mode 0100, length (8 bits up to version 9, else 16), bytes, terminator, padding.
  const bits: number[] = [];
  const push = (value: number, count: number) => { for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks, add error correction, interleave.
  const { ec, groups } = EC_M[version - 1];
  const blocks: number[][] = [];
  let at = 0;
  for (const [count, len] of groups) for (let i = 0; i < count; i++) { blocks.push(data.slice(at, at + len)); at += len; }
  const ecs = blocks.map((block) => remainder(block, ec));
  const final: number[] = [];
  const longest = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < longest; i++) for (const block of blocks) if (i < block.length) final.push(block[i]);
  for (let i = 0; i < ec; i++) for (const block of ecs) final.push(block[i]);
  const stream: number[] = [];
  for (const byte of final) push2(stream, byte);
  function push2(target: number[], value: number) { for (let i = 7; i >= 0; i--) target.push((value >>> i) & 1); }
  const remainderBits = version === 1 ? 0 : version <= 6 ? 7 : 0;
  for (let i = 0; i < remainderBits; i++) stream.push(0);

  // Function patterns.
  const grid: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (r: number, c: number, dark: boolean) => { if (r >= 0 && r < size && c >= 0 && c < size) { grid[r][c] = dark; reserved[r][c] = true; } };
  const finder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) {
      const inside = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
      const dark = inside && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
      set(r0 + dr, c0 + dc, dark);
    }
  };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const centres = ALIGN[version - 1];
  for (const r of centres) for (const c of centres) {
    if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  }
  for (let i = 0; i < 9; i++) { if (!reserved[8][i]) set(8, i, false); if (!reserved[i][8]) set(i, 8, false); }
  for (let i = 0; i < 8; i++) { set(8, size - 1 - i, false); set(size - 1 - i, 8, false); }
  set(size - 8, 8, true); // the always-dark module, after the format areas so it stays dark
  if (version >= 7) for (let i = 0; i < 18; i++) { set(Math.floor(i / 3), size - 11 + (i % 3), false); set(size - 11 + (i % 3), Math.floor(i / 3), false); }

  // Place data bits in the zig-zag.
  let bitIndex = 0;
  const cells: Array<[number, number]> = [];
  for (let right = size - 1, up = true; right >= 1; right -= 2, up = !up) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) if (!reserved[r][c]) cells.push([r, c]);
    }
  }
  for (const [r, c] of cells) grid[r][c] = (stream[bitIndex++] ?? 0) === 1;

  const draw = (mask: number): boolean[][] => {
    const m = grid.map((row) => row.slice());
    for (const [r, c] of cells) if (MASKS[mask](r, c)) m[r][c] = !m[r][c];
    const format = bchFormat((0 << 3) | mask); // level M is 00
    const bitOf = (i: number) => ((format >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) m[i][8] = bitOf(i);
    m[7][8] = bitOf(6);
    m[8][8] = bitOf(7);
    m[8][7] = bitOf(8);
    for (let i = 9; i < 15; i++) m[8][14 - i] = bitOf(i);
    for (let i = 0; i < 8; i++) m[8][size - 1 - i] = bitOf(i);
    for (let i = 8; i < 15; i++) m[size - 15 + i][8] = bitOf(i);
    if (version >= 7) {
      const info = bchVersion(version);
      for (let i = 0; i < 18; i++) {
        const bit = ((info >>> i) & 1) === 1;
        m[Math.floor(i / 3)][size - 11 + (i % 3)] = bit;
        m[size - 11 + (i % 3)][Math.floor(i / 3)] = bit;
      }
    }
    return m;
  };
  let best = draw(0), bestScore = penalty(best);
  for (let mask = 1; mask < 8; mask++) {
    const candidate = draw(mask);
    const score = penalty(candidate);
    if (score < bestScore) { best = candidate; bestScore = score; }
  }
  return best;
}

/** The otpauth address an authenticator app understands: time-based, SHA-1, six digits, 30 seconds. */
export function otpauthUri(secret: string, account: string, issuer = "Oasward"): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
