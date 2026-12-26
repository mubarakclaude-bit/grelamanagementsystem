// Lays a document out as A4 pages, so the screen, the print and the PDF are the same.
// Parts in .flow move onto pages one by one. A long list continues on the next page under the same heading.
const WIDE = 794;
export function paginate(root) {
  const flow = root.querySelector('.flow'), tpl = root.querySelector('template'); if (!flow || !tpl) return;
  root.classList.add('a4');
  let bd; const full = () => bd.scrollHeight > bd.clientHeight + 1, page = () => { root.append(tpl.content.cloneNode(true)); bd = root.lastElementChild.querySelector('.bd'); };
  if (flow.children.length) page();
  for (const part of [...flow.children]) {
    const list = part.querySelector('[data-box]');
    if (!list) { bd.append(part); if (full() && bd.children.length > 1) { page(); bd.append(part); } continue; }
    const rows = [...list.children], end = [...part.querySelectorAll('.ct')]; let sec, box;
    const open = more => { sec = part.cloneNode(true); box = sec.querySelector('[data-box]'); box.replaceChildren(); sec.querySelectorAll('.ct').forEach(e => e.remove()); if (more) { sec.classList.add('more'); sec.querySelector('h2')?.insertAdjacentHTML('beforeend', '<span class="cont">, continued</span>'); } bd.append(sec); };
    const next = () => { if (box.children.length < 2 && bd.children.length > 1) { const s = sec; page(); bd.append(s); } else { page(); open(true); } };
    open(false);
    for (const r of rows) { box.append(r); if (full()) { r.remove(); next(); box.append(r); } }
    if (end.length) { sec.append(...end); if (full()) { end.forEach(e => e.remove()); const last = box.lastElementChild; if (box.children.length > 2) { last.remove(); page(); open(true); box.append(last); } else { const s = sec; page(); bd.append(s); } sec.append(...end); } }
  }
  flow.remove();
  const P = root.querySelectorAll('.pg'); P.forEach((p, i) => { const e = p.querySelector('.no'); if (e) e.textContent = `Page ${i + 1} of ${P.length}`; });
  root.classList.remove('a4'); fit(root);
}
// On a narrow window the pages shrink. On a phone the text flows instead, so it stays readable.
export function fit(root) { const w = root?.parentElement.clientWidth - 40; if (root) root.style.setProperty('--z', innerWidth <= 640 ? 1 : Math.min(1, Math.max(.3, w / WIDE)).toFixed(4)); }
