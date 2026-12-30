// Small helpers: escaped templates, icons, formatting.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Safe(s);
const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const put = v => v == null || v === false || v === true ? '' : v instanceof Safe ? v.s : Array.isArray(v) ? v.map(put).join('') : esc(v);
export const h = (s, ...v) => new Safe(s.reduce((a, x, i) => a + x + (i < v.length ? put(v[i]) : ''), ''));
const I = {
  photo: 'M4 8.500a1.500 1.500 0 0 1 1.500-1.500H8l1.500-2h5L16 7h2.500A1.500 1.500 0 0 1 20 8.500v9a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 17.500zM15 13a3 3 0 1 1-6 0a3 3 0 0 1 6 0z',
  home: 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z', projects: 'M4 7a2 2 0 0 1 2-2h3.500l2 2H18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z', stock: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8', buying: 'M3 5h2.500l2 10h10l2-7.500H6.200M9 19h.01M16.500 19h.01', invoices: 'M7 3.500h7l4 4V20a.5.5 0 0 1-.5.500h-11A.5.5 0 0 1 6 20V4.500a1 1 0 0 1 1-1zM9 11h6M9 14.500h6',
  users: 'M9 11a3.200 3.200 0 1 0 0-6.400A3.200 3.200 0 0 0 9 11zM3 19c0-3.200 2.600-5 6-5s6 1.800 6 5M16 5a3 3 0 0 1 0 5.800M17.500 14.300c2.200.500 3.500 2.200 3.500 4.700', cash: 'M4 8.5a2 2 0 0 1 2-2h11.500v3M4 8.500v9a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5a1 1 0 0 1-1-1M16.500 14.500h.01', calendar: 'M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM4 10.500h16M8.500 3.500v4M15.500 3.500v4', profit: 'M4 19h16M6 15l4-5 3.500 3L19 6M19 6h-4M19 6v4', leaf: 'M5 19c0-9 5-13 14-14 0 9-4 14-11 14-1 0-2-.3-3-1M5 19l7-7',
  flow: 'M7.500 20V5M3.500 9l4-4 4 4M16.500 4v15M12.500 15l4 4 4-4',
  suppliers: 'M5 4h14l1.500 5H3.500zM3.500 9a2.800 2.800 0 0 0 5.600 0 2.900 2.900 0 0 0 5.800 0 2.800 2.800 0 0 0 5.600 0M5 12.500V20h14v-7.500M10 20v-4.500h4V20',
  clients: 'M12 11.500a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zM5 20c0-3.500 3-5.500 7-5.500s7 2 7 5.500', settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4', search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.500 15.500L20 20', plus: 'M12 5v14M5 12h14', close: 'M7 7l10 10M17 7L7 17', more: 'M6 12h.01M12 12h.01M18 12h.01', next: 'M9.500 6l6 6-6 6', back: 'M14.500 5l-7 7 7 7', share: 'M12 15V4M8.500 7L12 3.500 15.500 7M7 11H6v9h12v-9h-1', clock: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 8v4.500l3 1.500', check: 'M6.500 12.500l3.500 3.500 7.500-8.500', edit: 'M5 19l1-4L16 5l3 3L9 18z', alert: 'M12 7v6M12 16.500h.01', money: 'M4 7h16v10H4zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z', truck: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7.500 18.500h.01M17 18.500h.01',
};
export const icon = (n, s = 20) => raw(`<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${n === 'more' ? 3 : 1.8}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${I[n]}"/></svg>`);
// Symbols in the style of irrigation plan legends.
const SYM = [
  [/valve box|\bbox\b/i, '<rect x="4" y="6" width="16" height="12" rx="1"/><path d="M8 10l8 4v-4l-8 4z"/>'], [/filter/i, '<rect x="5" y="5" width="14" height="14"/><path d="M5 19L19 5M5 12l7-7M12 19l7-7"/>'], [/backflow/i, '<path d="M3 12h4M17 12h4M7 7l10 5-10 5zM17 7v10"/>'],
  [/valve/i, '<path d="M4 7l16 10V7L4 17z"/><path d="M12 12V5M9 5h6"/>'], [/controller|timer/i, '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 8v4l3 2"/>'], [/sensor/i, '<path d="M12 4c4 5 5 7 5 9a5 5 0 0 1-10 0c0-2 1-4 5-9z"/>'],
  [/pump/i, '<circle cx="11" cy="13" r="6"/><path d="M11 7h9M9 10l5 3-5 3z"/>'], [/drip|emitter/i, '<path d="M3 7h18M7 7v4M12 7v4M17 7v4M7 15v1M12 15v1M17 15v1"/>'], [/elbow|fitting|tee|coupling/i, '<path d="M4 8h8v12M4 4h12v16"/>'], [/pipe|tube|hose/i, '<path d="M3 9h18M3 15h18M7 9v6M17 9v6"/>'], [/sprink|rotor|head|nozzle|spray/i, '<circle cx="12" cy="17" r="2.500"/><path d="M3 14a10 10 0 0 1 18 0M7 15a5.500 5.500 0 0 1 10 0"/>'],
];
// level: how full the tile is drawn, 0 to 100. state: low or short.
export const symbol = (p, level, state = '') => { const d = (SYM.find(([re]) => re.test(p.name)) || [0, '<circle cx="12" cy="12" r="7"/><path d="M12 5v14M5 12h14"/>'])[1];
  return h`<span class="sym ${level == null ? '' : 'tank ' + state}" style="--l:${level ?? 0}%">${raw(`<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${d}</svg>`)}</span>`; };
export const qty = n => new Intl.NumberFormat('en', { maximumFractionDigits: 3 }).format(n || 0).replace('-', '−');
export const today = (add = 0) => { const d = new Date(); d.setDate(d.getDate() + add); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const day = s => s ? new Date(s.length === 10 ? s + 'T12:00' : s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const daysTo = s => Math.round((new Date(s + 'T12:00') - new Date(today() + 'T12:00')) / 864e5);
export function csvParse(t) { const rows = []; let row = [], cell = '', q = false; t = t.replace(/^\uFEFF/, '');
  const sep = (t.split('\n')[0].match(/;/g) || []).length > (t.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
  for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; } else if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c; }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); } return rows.filter(r => r.some(c => c.trim())); }

// Grela's logo, traced from the brand artwork. Takes the text colour.
export const logo = w => raw(`<svg class="logo" role="img" aria-label="Grela" viewBox="580 465 840 195" width="${w}" height="${Math.round(w * 195 / 840)}" fill="none" stroke="currentColor" stroke-width="31.5"><path d="M764.500 482H643A46.500 46.500 0 0 0 596.500 528.500V596A46.500 46.500 0 0 0 643 642.500H717A32 32 0 0 0 749 610.500V562.500H638M895 482H854A46.500 46.500 0 0 0 807.500 528.500V658.500M1092 642.500H970A46.500 46.500 0 0 1 923.500 596V528.500A46.500 46.500 0 0 1 970 482H1044A32 32 0 0 1 1076 514V562.500H965M1134.500 466V596A46.500 46.500 0 0 0 1181 642.500H1222M1235 482H1357A46.500 46.500 0 0 1 1403.500 528.500V596A46.500 46.500 0 0 1 1357 642.500H1283A32 32 0 0 1 1251 610.500V562.500H1362"/></svg>`);

// Kinds of product, so that a long section can be scanned. The first match counts.
const KIND = {
  irrigation: [['Sprinklers and nozzles', /sprinkler|rotor|nozzle|maxi|spray|bubbler/i], ['Drip lines and emitters', /emitter|turbo|lateral|takeoff|drip|^(16|20) mm/i], ['Valves and covers', /valve/i], ['Controllers', /controller|zone/i], ['Header, filters and joints', /./]],
  plumbing: [['Valves', /valve/i], ['Pipes', /pipe/i], ['Elbows and bends', /elbow|bend/i], ['Tees', /\btee\b/i], ['Reducers and bushes', /reducer|bush/i], ['Adaptors, unions and caps', /./]],
  electrical: [['Pumps and motor', /pump|motor|float|rope|hose|clamp/i], ['Wiring and panel', /./]],
};
export const KINDS = Object.fromEntries(Object.entries(KIND).map(([k, L]) => [k, L.map(x => x[0])])), kindOf = (p, k) => KIND[k].find(x => x[1].test(p.name))[0];
