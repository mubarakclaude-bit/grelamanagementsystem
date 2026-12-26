// A small QR code maker (byte mode, medium error correction, versions 1 to 10) so no outside service sees payment details.
const ECC = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26], BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5], ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const rawBits = v => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const a = Math.floor(v / 7) + 2; r -= (25 * a - 10) * a - 55; if (v >= 7) r -= 36; } return r; };
const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z; };
function divisor(deg) { const r = Array(deg).fill(0); r[deg - 1] = 1; let root = 1; for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { r[j] = mul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; } root = mul(root, 2); } return r; }
function remainder(data, div) { const r = div.map(() => 0); for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((c, i) => { r[i] ^= mul(c, f); }); } return r; }
const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)]; let v = 1, cap;
  for (; ; v++) { if (v > 10) throw new Error('Too long for a QR code.'); cap = Math.floor(rawBits(v) / 8) - ECC[v - 1] * BLOCKS[v - 1]; if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= cap * 8) break; }
  const bits = [], push = (x, len) => { for (let i = len - 1; i >= 0; i--) bits.push((x >>> i) & 1); };
  push(4, 4); push(bytes.length, v < 10 ? 8 : 16); bytes.forEach(b => push(b, 8)); push(0, Math.min(4, cap * 8 - bits.length)); push(0, (8 - bits.length % 8) % 8); for (let p = 0xec; bits.length < cap * 8; p ^= 0xec ^ 0x11) push(p, 8);
  const data = Array.from({ length: cap }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));
  const nb = BLOCKS[v - 1], ec = ECC[v - 1], total = Math.floor(rawBits(v) / 8), shorts = nb - total % nb, len = Math.floor(total / nb), div = divisor(ec), blocks = []; let k = 0;
  for (let i = 0; i < nb; i++) { const d = data.slice(k, k += len - ec + (i < shorts ? 0 : 1)), e = remainder(d, div); if (i < shorts) d.push(null); blocks.push([...d, ...e]); }
  const all = []; for (let i = 0; i < blocks[0].length; i++) for (const b of blocks) if (b[i] != null) all.push(b[i]);
  const size = v * 4 + 17, m = Array.from({ length: size }, () => Array(size).fill(0)), fixed = m.map(r => r.map(() => false)), set = (x, y, on) => { if (x < 0 || y < 0 || x >= size || y >= size) return; m[y][x] = on ? 1 : 0; fixed[y][x] = true; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const r = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, r !== 2 && r !== 4); }
  const A = ALIGN[v - 1], end = A.length - 1; A.forEach((cx, i) => A.forEach((cy, j) => { if ((!i && !j) || (!i && j === end) || (i === end && !j)) return; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }));
  const format = mask => { let r = mask; for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537); const f = ((mask << 10) | r) ^ 0x5412, b = i => (f >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, b(i)); set(8, 7, b(6)); set(8, 8, b(7)); set(7, 8, b(8)); for (let i = 9; i < 15; i++) set(14 - i, 8, b(i)); for (let i = 0; i < 8; i++) set(size - 1 - i, 8, b(i)); for (let i = 8; i < 15; i++) set(8, size - 15 + i, b(i)); set(8, size - 8, 1); };
  format(0); if (v >= 7) { let r = v; for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25); const f = (v << 12) | r; for (let i = 0; i < 18; i++) { const a = size - 11 + i % 3, b = Math.floor(i / 3), on = (f >>> i) & 1; set(a, b, on); set(b, a, on); } }
  let i = 0; for (let right = size - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let t = 0; t < size; t++) for (let j = 0; j < 2; j++) { const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - t : t; if (!fixed[y][x] && i < all.length * 8) { m[y][x] = (all[i >>> 3] >>> (7 - (i & 7))) & 1; i++; } } }
  const flip = k => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[k](x, y) === 0) m[y][x] ^= 1; };
  // Pick the pattern with the fewest long runs and solid squares.
  const score = () => { let s = 0; for (let a = 0; a < size; a++) for (const at of [b => m[a][b], b => m[b][a]]) { let run = 0, last = -1; for (let b = 0; b < size; b++) { if (at(b) === last) { run++; if (run === 5) s += 3; else if (run > 5) s++; } else { last = at(b); run = 1; } } } for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) s += 3; return s; };
  let best = 0, low = Infinity; for (let k = 0; k < 8; k++) { flip(k); format(k); const s = score(); if (s < low) { low = s; best = k; } flip(k); } flip(best); format(best); return m;
}
export const qrPath = m => m.flatMap((r, y) => r.map((on, x) => on ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('');
