// Smart search: words in any order, sizes written in any way (1 1/2", 1.5 inch, 16mm), other names for the same thing, and small typing mistakes.
const SAME = {
  tap: ['valve'], cable: ['wire'], motor: ['pump'], timer: ['controller', 'zone'], controller: ['zone'], tube: ['pipe'], hose: ['pipe'], bend: ['elbow'], elbow: ['bend'], joint: ['coupling', 'connector', 'union'], joiner: ['coupling', 'connector', 'union'], coupler: ['coupling', 'connector'], coupling: ['connector', 'union'], connector: ['coupling'],
  dripper: ['emitter'], emitter: ['turbo'], popup: ['sprinkler'], head: ['sprinkler'], spray: ['nozzle', 'sprinkler'], box: ['cover'], chamber: ['cover'], male: ['mta'], female: ['fta'], adaptor: ['mta', 'fta'], adapter: ['mta', 'fta'], nrv: ['return'], check: ['return'], mcb: ['breaker'], starter: ['contactor'], bush: ['reducer'], reducer: ['bush'], cap: ['endcap'], plug: ['endcap'], meter: ['gauge'], clip: ['clamp'], jointer: ['connector'], wall: ['bracket'],
};
const PART = { '1/2': .5, '1/4': .25, '3/4': .75 };
export const words = t => String(t ?? '').toLowerCase().replace(/[″”“]|''/g, '"').replace(/\bhalf\b/g, '1/2').replace(/(\d)\s*-?\s*(?:inches|inch|in)(?![\p{L}])/gu, '$1"')
  .replace(/(\d+)\s+(1\/2|1\/4|3\/4)/g, (_, a, b) => Number(a) + PART[b]).replace(/(1\/2|1\/4|3\/4)/g, m => PART[m]).replace(/(^|[^\d])\.(\d)/g, '$10.$2').replace(/(\d)\.0+(?!\d)/g, '$1')
  .replace(/(\d"?)\s*x\s*(?=\d)/g, '$1 ').replace(/(\d)\s+(mm|kg|hp|lph|amp)\b/g, '$1$2').split(/[^\p{L}\p{M}\p{N}."]+/u).map(w => w.replace(/^[."]+|\.+$/g, '')).filter(Boolean);
const memo = new Map(), index = t => { let x = memo.get(t); if (!x) { const w = words(t).map(a => a.replace(/"/g, '')); x = { w, joined: w.map((_, i) => w.slice(i).join('')) }; if (memo.size > 6000) memo.clear(); memo.set(t, x); } return x; };
// How many letters must change to turn a into b. Two letters swapped count once.
function apart(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return 9; let p2, p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const r = [i]; for (let j = 1; j <= b.length; j++) { r[j] = Math.min(p[j] + 1, r[j - 1] + 1, p[j - 1] + (a[i - 1] !== b[j - 1])); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) r[j] = Math.min(r[j], p2[j - 2] + 1); } p2 = p; p = r; }
  return p[b.length];
}
const direct = (q, { w, joined }) => {
  if (/^\d/.test(q)) { const size = q.endsWith('"'), n = q.replace(/"/g, ''); let s = 0; for (const x of w) s = Math.max(s, x === n ? 100 : size || !x.startsWith(n) ? 0 : /^[a-z]/.test(x.slice(n.length)) ? 100 : 45); return s; }
  let s = 0; for (const x of w) s = Math.max(s, x === q ? 100 : x.startsWith(q) ? 85 : q.length > 2 && x.includes(q) ? 50 : 0); return s || (q.length > 2 && joined.some(j => j.startsWith(q)) ? 45 : 0);
};
const one = q => q.length > 3 && /s$/.test(q) ? q.slice(0, -1) : q;
function word(q, x) {
  const s = direct(q, x) || (one(q) !== q && direct(one(q), x)); if (s) return [3, s];
  if (/^\d/.test(q)) return [0, 0]; const also = SAME[one(q)]; if (also) { const k = also.findIndex(a => direct(a, x) > 45); if (k >= 0) return [2, 34 - k]; }
  const max = q.length > 7 ? 2 : q.length > 3 ? 1 : 0; if (max) for (const b of x.w) if (/^\p{L}/u.test(b) && b[0] === q[0] && Math.min(apart(q, b, max), b.length > q.length ? apart(q, b.slice(0, q.length), max) : 9) <= max) return [1, 20];
  return [0, 0];
}
// Level 3: the words themselves. 2: another name, or the make. 1: a typing mistake, or only in the description.
const tight = t => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function rate(q, { name, more = '', low = '', code = '' }) {
  const Q = words(q); if (!Q.length) return { level: 3, score: 0 }; if (code && /[a-z]/i.test(q) && tight(q).length > 2 && tight(code).startsWith(tight(q))) return { level: 3, score: tight(code) === tight(q) ? 130 : 60 }; const n = index(name), m = index(more), l = index(low); let level = 3, score = 0;
  for (const t of Q) { let [v, s] = word(t, n); if (v < 3) { const d = direct(t, m); if (d > 45) [v, s] = [2, d * .6]; } if (!v && t.length > 3 && direct(t, l) > 80) [v, s] = [1, 10]; if (!v) return { level: 0, score: 0 }; level = Math.min(level, v); score += s; }
  score /= Q.length; const at = n.w.findIndex(w => w.startsWith(Q[0].replace(/"/g, ''))); return { level, score: score + (at === 0 ? 8 : at > 0 ? 3 : 0) - Math.min(4, n.w.length / 3) };
}
// The best first. Guesses are shown only when nothing fits better.
export function find(items, q, text, more = () => 0) {
  const L = items.map((x, i) => ({ x, i, ...rate(q, text(x)) })).filter(r => r.level), sure = L.some(r => r.level > 1);
  return L.filter(r => !sure || r.level > 1).map(r => ({ ...r, score: r.score + more(r.x) + (r.level > 2 ? 100 : 0) })).sort((a, b) => b.score - a.score || a.i - b.i).map(r => r.x);
}
