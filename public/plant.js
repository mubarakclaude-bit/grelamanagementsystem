// A project drawn as a plant. Stage: -1 declined, 0 seed, 1 sprout, 2 approved, 3 and 4 growing, 5 in bloom.
import { raw } from './ui.js';
const FLOWER = ['#ffc93c', '#ff8fab', '#ffffff', '#ff9f5a', '#c9a2ff'];
const leaf = (x, y, l, a, side, c) => `<path fill="${c}" transform="translate(${x} ${y}) scale(${side} 1) rotate(${-a})" d="M0 0C${l * .25} ${-l * .5} ${l * .75} ${-l * .5} ${l} 0C${l * .75} ${l * .25} ${l * .25} ${l * .25} 0 0z"/>`;
const bloom = (x, y, r, c) => [0, 72, 144, 216, 288].map(a => { const t = (a - 90) * Math.PI / 180; return `<circle cx="${(x + Math.cos(t) * r).toFixed(1)}" cy="${(y + Math.sin(t) * r).toFixed(1)}" r="${r * .72}" fill="${c}"/>`; }).join('') + `<circle cx="${x}" cy="${y}" r="${r * .6}" fill="${c === '#ffc93c' ? '#b86a00' : '#f5a800'}"/>`;
export function plant(stage, id = 0) {
  const c = FLOWER[id % FLOWER.length], g = ['#3fae5a', '#2f9850', '#58b947'][id % 3], g2 = ['#6fd07f', '#5cc47a', '#8bd86a'][id % 3], mound = '<path d="M16 72c2-7 8-9 14-9s12 2 14 9z" fill="#8a5a3a"/>';
  let s = '';
  if (stage < 0) s = '<path d="M30 72c0-12-1-20 7-25" fill="none" stroke="#9b7b55" stroke-width="3" stroke-linecap="round"/>' + leaf(37, 48, 14, -60, 1, '#b59468') + leaf(31, 60, 12, -40, -1, '#a8875c') + mound;
  else if (stage === 0) s = `<path d="M30 66c0-4 0-6 1-9" stroke="${g}" stroke-width="3" stroke-linecap="round" fill="none"/>${leaf(31, 58, 9, 40, 1, g2)}${mound}`;
  else { const H = [0, 24, 36, 46, 52, 54][stage], n = [0, 1, 2, 3, 4, 4][stage], top = 72 - H; s = `<path d="M30 72C29 ${72 - H * .4} 31 ${72 - H * .7} 30 ${top}" stroke="#2b7f45" stroke-width="3.2" stroke-linecap="round" fill="none"/>`;
    for (let i = 0; i < n; i++) { const y = 72 - H * (n === 1 ? .95 : .28 + .66 * i / (n - 1)), l = n === 1 ? 17 : 24 - i * 3.2; s += leaf(30, y, l, 28 + i * 9, 1, i % 2 ? g2 : g) + leaf(30, y + 2, l, 28 + i * 9, -1, i % 2 ? g : g2); }
    if (stage === 4) s += [[30, top - 2], [14, top + 16], [46, top + 14]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="${c}"/>`).join('');
    if (stage === 5) s += bloom(12, top + 17, 5, c) + bloom(48, top + 15, 5, c) + bloom(30, top - 2, 7, c); }
  return raw(`<svg class="plant" viewBox="0 0 60 72" aria-hidden="true">${s}</svg>`);
}
