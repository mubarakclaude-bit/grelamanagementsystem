import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os'; import http from 'node:http'; import path from 'node:path';
import { openDb } from '../db.js'; import { createCore, setZone } from '../core.js'; import { createApi } from '../api.js'; import { createApp } from '../server.js'; import { loadSample } from '../sample.js';
import { find, rate } from '../public/search.js';
import { moneyItems, flowSum, yearStart, DEFAULT_WORK, workTotals, stagePlan, shareTransport, addMonths, careDates, FREE_CARE, YEAR_CARE, realProfit, need, totals, roundOff, ruleAmount, averageCost } from '../public/calc.js';

const off = { on: false, method: 'manual' };
function make(tax = 5) {
  const c = createCore(openDb(':memory:'));
  const u = c.setup({ company: { name: 'T', currency: 'USD', tax_rate: tax }, user: { name: 'O', username: 'o', password: 'test-pass-1' } });
  const go = (n, b, r) => c.run(n, b, r ? { ...u, role: r } : u);
  const p = (name, category, purchase_price, selling_price, on_hand, more) => go('product_save', { name, category, purchase_price, selling_price, on_hand, ...more }).id;
  return { c, u, go, p, st: r => c.state(r ? { ...u, role: r } : u) };
}
function approved(x, lines, more = {}) {
  const { projection_id: id } = x.go('project_create', { name: 'P', client: { name: 'C' } });
  x.go('projection_save', { id, labour: off, consultation: off, handling: 0, discount: 0, tax_rate: 5, lines, ...more });
  x.go('projection_send', { id }); x.go('projection_decide', { id, approve: true }); return id;
}
test('totals by category with service, discount and tax', () => {
  const t = totals({ labour: { on: true, method: 'time', qty: 2, qty2: 3, rate: 50 }, consultation: { on: true, method: 'percent', rate: 10 }, handling: 40, discount: 100, tax_rate: 5 },
    [{ category: 'irrigation', qty: 10, sell: 30, cost: 20 }, { category: 'plumbing', qty: 4, sell: 50, cost: 30 }]);
  assert.deepEqual([t.irrigation, t.plumbing, t.labour, t.consultation, t.service, t.subtotal, t.tax, t.total, t.cost, t.margin], [300, 200, 300, 50, 390, 890, 39.5, 829.5, 320, 470]);
  assert.equal(ruleAmount({ on: false, method: 'manual', amount: 99 }, 0), 0);
  assert.equal(totals({ handling: 1.0005 }, [], 3).total, 1.001);
});
test('weighted average cost', () => assert.equal(averageCost(50, 21, 200, 22), 21.8));
test('sent projection keeps its prices; draft follows new prices', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10), id = approved(x, [{ product_id: a, qty: 2 }]);
  x.go('product_save', { ...x.st().products[0], selling_price: 99 });
  assert.equal(x.st().projections.find(p => p.id === id).totals.total, 63);
  assert.throws(() => x.go('projection_save', { id, labour: off, consultation: off, lines: [] }), /Only a draft/);
});
test('approval reserves, shortage is suggested, receipt averages, issue and return', () => {
  const x = make(), s = x.go('supplier_save', { name: 'S' }).id, a = x.p('Head', 'irrigation', 20, 30, 10, { supplier_id: s, min_stock: 2 });
  const id = approved(x, [{ product_id: a, qty: 15 }]);
  let p = x.st().products[0]; assert.deepEqual([p.reserved, p.available, p.order], [15, -5, 7]);
  const po = x.go('po_suggest').ids[0]; assert.equal(x.st().products[0].order, 0);
  x.go('po_order', { id: po }); const l = x.st().po_lines[0];
  assert.throws(() => x.go('po_receive', { id: po, lines: [{ id: l.id, qty: 8 }] }), /more than was ordered/);
  x.go('po_receive', { id: po, lines: [{ id: l.id, qty: 7, price: 37 }] }); p = x.st().products[0]; assert.deepEqual([p.on_hand, p.purchase_price], [17, 27]);
  const pl = x.st().lines[0]; assert.throws(() => x.go('issue', { id, lines: [{ id: pl.id, qty: 16 }] }), /still to send/);
  x.go('issue', { id, lines: [{ id: pl.id, qty: 15 }] }); p = x.st().products[0]; assert.deepEqual([p.on_hand, p.reserved], [2, 0]);
  x.go('issue', { id, back: true, lines: [{ id: pl.id, qty: 5 }] }); assert.equal(x.st().products[0].on_hand, 7); assert.equal(x.st().lines[0].issued_cost, 270);
});
test('failed action changes nothing', () => {
  const x = make(), a = x.p('A', 'irrigation', 1, 2, 5), b = x.p('B', 'plumbing', 1, 2, 1), id = approved(x, [{ product_id: a, qty: 5 }, { product_id: b, qty: 3 }]);
  const [l1, l2] = x.st().lines; assert.throws(() => x.go('issue', { id, lines: [{ id: l1.id, qty: 5 }, { id: l2.id, qty: 3 }] }), /in stock/); assert.equal(x.st().products[0].on_hand, 5);
});
test('invoices never exceed the total, tax adds up, payments are capped, void rules', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 33.33, 10), id = approved(x, [{ product_id: a, qty: 3 }]); // 99.99 + 5.00
  const i = x.go('invoice_create', { projection_id: id, label: 'Deposit', amount: 31.5 }).id; x.go('invoice_create', { projection_id: id, label: 'Middle', amount: 20 });
  assert.throws(() => x.go('invoice_create', { projection_id: id, label: 'x', amount: 53.5 }), /left to invoice/);
  x.go('invoice_create', { projection_id: id, label: 'Final', amount: 53.49 }); const inv = x.st().invoices;
  assert.equal(Math.round(inv.reduce((s, v) => s + v.tax * 100, 0)), 500);
  x.go('payment_add', { invoice_id: i, amount: 30 }); assert.throws(() => x.go('payment_add', { invoice_id: i, amount: 2 }), /still to be paid/); assert.throws(() => x.go('invoice_void', { id: i }), /payments/);
});
test('revision replaces the old version', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10), { projection_id: id } = x.go('project_create', { name: 'P', client: { name: 'C' } });
  x.go('projection_save', { id, labour: off, consultation: off, lines: [{ product_id: a, qty: 2 }] }); x.go('projection_send', { id }); const r = x.go('projection_revise', { id }).id;
  const s = x.st().projections; assert.equal(s.find(p => p.id === id).status, 'replaced'); assert.equal(s.find(p => p.id === r).number, 'FP-0001-R2'); assert.throws(() => x.go('projection_decide', { id, approve: true }));
});
test('roles hide costs and block actions', () => {
  const x = make(); approved(x, [{ product_id: x.p('Head', 'irrigation', 20.77, 30, 10), qty: 2 }]);
  const s = JSON.stringify(x.st('sales')); assert.ok(!s.includes('purchase_price') && !s.includes('"cost"') && !s.includes('margin') && !s.includes('20.77'));
  const w = x.st('store'); assert.ok(!JSON.stringify(w.projections).includes('totals') && w.lines.every(l => l.sell === undefined) && !w.invoices.length);
  assert.throws(() => x.go('product_save', {}, 'sales'), /role/); assert.throws(() => x.go('invoice_create', {}, 'store'), /role/); assert.throws(() => x.go('user_save', {}, 'sales'), /role/);
});
test('import adds, updates, and rejects a bad file as a whole', () => {
  const x = make(); const r = x.go('products_import', { rows: [{ name: 'A', code: 'a1', category: 'Irrigation items', purchase_price: '2', selling_price: '3', on_hand: '4' }] }); assert.equal(r.added, 1);
  x.go('products_import', { rows: [{ name: 'A', code: 'A1', category: 'irrigation', selling_price: '5', on_hand: '9' }] }); const p = x.st().products[0]; assert.deepEqual([p.selling_price, p.on_hand, p.purchase_price], [5, 4, 2]);
  assert.throws(() => x.go('products_import', { rows: [{ name: 'B', category: 'plumbing' }, { name: 'C', category: '?' }] }), /Row 3/); assert.equal(x.st().products.length, 1);
});
const live = async (opt, dir = mkdtempSync(path.join(os.tmpdir(), 'irr-'))) => { const app = createApp(dir, opt); await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (u, b = {}, cookie) => { const r = await fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie && { cookie }) }, body: JSON.stringify(b) }); return { status: r.status, c: r.headers.getSetCookie().map(x => x.split(';')[0]).join('; '), ...(await r.json()) }; };
  return { ...app, dir, base, post, get: (u, cookie) => fetch(base + u, { headers: cookie ? { cookie } : {} }), down() { app.server.close(); app.server.closeAllConnections(); app.db.close(); } }; };
process.env.FIRST_PIN = '604913'; // only for these tests
const T = { company: { name: 'T', currency: 'USD' } };
test('web server: setup, the admin PIN, and no access without signing in', async () => {
  const a = await live();
  try {
    assert.deepEqual(await (await a.get('/api/state')).json(), { setup: true, login: true }); assert.equal((await a.post('/api/client_save', { name: 'x' })).status, 401);
    const r = await a.post('/api/setup', { ...T, sample: true }); assert.equal(r.status, 200); assert.equal(r.state.products.length, 15); assert.equal(r.state.firstPin, true); assert.ok(!/"(salt|pass)"/.test(JSON.stringify(r.state)));
    assert.equal((await a.post('/api/setup', T)).status, 409); assert.equal((await a.post('/api/login', { username: 'admin', password: '111111' })).status, 401); const c = (await a.post('/api/login', { username: 'admin', password: '604913' })).c; assert.ok(c);
    assert.equal((await a.post('/api/constructor', {}, c)).status, 404); assert.equal((await a.get('/..%2fcore.js')).status, 404); assert.match(await (await a.get('/team')).text(), /team\.webmanifest/); assert.equal((await a.post('/api/login', { username: 'admin', password: '604913', link: 'team' })).status, 401); assert.equal((await a.get('/api/backup')).status, 404);
    const b = await (await a.get('/api/backup', c)).text(); assert.ok(b.includes('Palm Villa') && !/"(salt|pass|token)"/.test(b));
    assert.equal((await a.post('/api/clear-sample', {}, c)).state.products.length, 0); await a.post('/api/logout', {}, c); assert.deepEqual(await (await a.get('/api/state', c)).json(), { setup: false, login: true });
  } finally { a.down(); }
});
test('PIN and passwords: own change, other phones are signed out, wrong tries are stopped', async () => {
  let a = await live();
  try {
    const c = (await a.post('/api/setup', T)).c, two = (await a.post('/api/login', { username: 'admin', password: '604913' })).c;
    assert.match((await a.post('/api/password', { old: '000000', next: '123123' }, c)).error, /current PIN/); assert.match((await a.post('/api/password', { old: '604913', next: '12345' }, c)).error, /6 numbers/);
    const ok = await a.post('/api/password', { old: '604913', next: '424242' }, c); assert.equal(ok.state.firstPin, false); assert.equal((await (await a.get('/api/state', two)).json()).user, undefined); assert.equal((await a.post('/api/login', { username: 'admin', password: '604913' })).status, 401);
    const u = await a.post('/api/user_save', { name: 'S', username: 'sam', role: 'sales', password: 'test-pass-2' }, c); assert.equal(u.status, 200); assert.match((await a.post('/api/user_save', { name: 'B', username: 'Admin', role: 'owner', password: 'test-pass-2' }, c)).error, /another username/);
    const main = u.state.users.find(v => v.username === 'admin'); for (const more of [{ active: false }, { role: 'sales' }, { username: 'boss' }, { password: 'test-pass-9' }]) assert.equal((await a.post('/api/user_save', { id: main.id, name: 'Admin', username: 'admin', role: 'owner', ...more }, c)).status, 400);
    const s = (await a.post('/api/login', { username: 'SAM', password: 'test-pass-2' })).c; assert.match((await a.post('/api/password', { old: 'test-pass-2', next: 'short' }, s)).error, /8 characters/); assert.equal((await a.post('/api/password', { old: 'test-pass-2', next: 'test-pass-3' }, s)).status, 200); assert.equal((await a.post('/api/login', { username: 'sam', password: 'test-pass-3' })).status, 200);
    assert.equal((await a.post('/api/user_save', { id: u.result.id, name: 'S', username: 'sam', role: 'sales', active: false }, c)).status, 200); assert.equal((await a.post('/api/client_save', { name: 'x' }, s)).status, 401);
    let last; for (let i = 0; i < 9; i++) last = await a.post('/api/login', { username: 'admin', password: '000000' }); assert.equal(last.status, 429); const dir = a.dir; a.down(); a = await live({}, dir); assert.equal((await a.post('/api/login', { username: 'admin', password: '424242' })).status, 429);
  } finally { a.down(); }
});
test('tries from many places together are stopped, but a phone that signed in before still works', async () => {
  const db = openDb(':memory:'), api = createApi(db), ask = (ip, password, cookie) => api.handle({ method: 'POST', path: '/api/login', host: 'x.example', type: 'application/json', ip, cookie, read: async () => ({ username: 'admin', password }) });
  await api.handle({ method: 'POST', path: '/api/setup', host: 'x.example', type: 'application/json', read: async () => T }); const mine = (await ask('1.1.1.1', '604913')).cookies.map(c => c.split(';')[0]).join('; ');
  for (let i = 0; i < 20; i++) assert.equal((await ask(`2.2.2.${i}`, '000000')).status, 401); assert.equal((await ask('3.3.3.3', '604913')).status, 429); assert.equal((await ask('1.1.1.1', '604913', mine)).status, 200); db.close();
});
test('open mode: no login, but other sites and host names are refused', async () => {
  const { server, db } = createApp(mkdtempSync(path.join(os.tmpdir(), 'irr-')), { login: false }); await new Promise(r => server.listen(0, '127.0.0.1', r)); const port = server.address().port;
  const ask = (method, url, headers = {}, body) => new Promise((ok, no) => { const r = http.request({ port, host: '127.0.0.1', method, path: url, headers: { 'Content-Type': 'application/json', ...headers } }, s => { let t = ''; s.on('data', d => t += d); s.on('end', () => ok([s.statusCode, t && t[0] === '{' ? JSON.parse(t) : t])); }); r.on('error', no); r.end(body && JSON.stringify(body)); });
  try {
    assert.equal((await ask('GET', '/api/state'))[1].setup, true); assert.equal((await ask('POST', '/api/client_save', {}, { name: 'x' }))[0], 401);
    assert.equal((await ask('POST', '/api/setup', {}, { company: { name: 'T', currency: 'USD' } }))[0], 200); assert.equal((await ask('POST', '/api/setup', {}, { company: { name: 'X', currency: 'USD' } }))[0], 409);
    assert.equal((await ask('GET', '/api/state'))[1].user.role, 'owner'); assert.equal((await ask('POST', '/api/client_save', {}, { name: 'x' }))[0], 200);
    assert.equal((await ask('GET', '/api/state', { Host: 'evil.example' }))[0], 403); assert.equal((await ask('POST', '/api/client_save', { Origin: 'https://evil.example' }, { name: 'x' }))[0], 403);
    assert.equal((await ask('GET', '/api/state', { Host: '192.168.1.20:4310' }))[0], 200);
  } finally { server.close(); server.closeAllConnections(); db.close(); }
});

test('markup raises products only; percentage services use materials before markup', () => {
  const t = totals({ markup: 10, labour: { on: true, method: 'percent', rate: 10 }, handling: 50, tax_rate: 5 }, [{ category: 'irrigation', qty: 10, sell: 30, cost: 20 }, { category: 'plumbing', qty: 4, sell: 50, cost: 30 }]);
  assert.deepEqual([t.irrigation, t.plumbing, t.markup, t.labour, t.service, t.subtotal, t.tax, t.total, t.cost, t.margin], [330, 220, 50, 50, 100, 650, 32.5, 682.5, 320, 330]);
});
test('round off: nearest, up, down, none, and never to zero', () => {
  assert.deepEqual([roundOff(1234.56, 10), roundOff(1235, 10), roundOff(1234.56, 100, 'up'), roundOff(1234.56, 100, 'down'), roundOff(1200, 100, 'up'), roundOff(1234.56, 0), roundOff(40, 100), roundOff(0.3, 1, 'down')], [-4.56, 5, 65.44, -34.56, 0, 0, 0, 0]);
  const t = totals({ handling: 1000.4, tax_rate: 18, round_to: 10 }, []); assert.deepEqual([t.tax, t.round_off, t.total, t.margin], [180.07, -0.47, 1180, 999.93]);
});
test('markup and round off are saved, locked, revised, and invoices reach the rounded total', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 33.33, 10), id = approved(x, [{ product_id: a, qty: 3 }], { markup: 12.5, round_to: 100, round_mode: 'up' }); // 112.49 + 5.62 tax
  let p = x.st().projections.find(v => v.id === id); assert.deepEqual([p.markup, p.round_to, p.round_mode, p.totals.round_off, p.totals.total], [12.5, 100, 'up', 81.89, 200]);
  x.go('invoice_create', { projection_id: id, label: 'Deposit', amount: 60 }); x.go('invoice_create', { projection_id: id, label: 'Final', amount: 140 });
  const inv = x.st().invoices; assert.equal(inv.reduce((s, v) => s + v.total, 0), 200); assert.equal(Math.round(inv.reduce((s, v) => s + v.tax * 100, 0)), 562);
  const { projection_id: r } = x.go('project_create', { name: 'R', client: { name: 'C' } }); x.go('projection_save', { id: r, labour: off, consultation: off, markup: 10, round_to: 10, lines: [{ product_id: a, qty: 1 }] }); x.go('projection_send', { id: r });
  const n = x.go('projection_revise', { id: r }).id; p = x.st().projections.find(v => v.id === n); assert.deepEqual([p.markup, p.round_to], [10, 10]);
  assert.throws(() => x.go('projection_save', { id: n, labour: off, consultation: off, round_to: 7, lines: [] }), /round off/); assert.throws(() => x.go('projection_save', { id: n, labour: off, consultation: off, markup: -5, lines: [] }), /Markup/);
});

// The figures in Grela's own sheet 261111.
const sheet = () => { const w = structuredClone({ ...DEFAULT_WORK, on: true }); [[6, 3], [2, 3], [2, 1], [0, 0], [2, 1], [3, 2], [0, 0], [0, 0], [2, 1]].forEach(([a, b], i) => Object.assign(w.tasks[i], { workers: a, days: b })); [1, 3, 2, 1, null, 3, 1, 1].forEach((n, i) => { w.charges[i].count = n; }); return w; };
test('labour sheet gives the same figures as the spreadsheet', () => {
  const w = sheet(), t = workTotals(w); assert.deepEqual([t.tasks[9].days, t.labourDays, t.base, t.labour, t.charges[4].amount, t.other, t.surcharge, t.total], [11, 47, 54400, 65280, 11750, 49350, 2467.5, 117097.5]);
  assert.deepEqual(t.tasks.map(x => x.amount), [18000, 8400, 2800, 0, 2400, 7200, 0, 0, 2400, 13200]);
  const p = totals({ work: w, handling: 999, labour: { on: true, method: 'manual', amount: 999 } }, []); assert.deepEqual([p.labour, p.consultation, p.handling, p.service, p.total], [65280, 25000, 26817.5, 117097.5, 117097.5]);
  assert.equal(totals({ work: { ...w, on: false }, handling: 999 }, []).total, 999); assert.equal(workTotals(DEFAULT_WORK).total, 0);
  w.tasks[9].days = 5; w.charges[4].count = 0; const o = workTotals(w); assert.deepEqual([o.tasks[9].days, o.labourDays, o.charges[4].amount], [5, 41, 0]);
});
test('labour sheet is saved, locked on issue, kept by a revision, and new rates reach only new projections', () => {
  const x = make(0), { projection_id: id } = x.go('project_create', { name: 'P', client: { name: 'C' } }), one = i => x.st().projections.find(p => p.id === i), save = (i, work) => x.go('projection_save', { id: i, labour: off, consultation: off, work, lines: [] });
  assert.equal(one(id).work.on, true); assert.equal(one(id).totals.total, 0); save(id, sheet()); assert.equal(one(id).totals.total, 117097.5); assert.equal(one(id).work.tasks[9].days, null);
  const r = structuredClone(x.st().rules.work); r.tasks[0].rate = 1100; r.tasks[0].workers = 7; x.go('work_save', r); assert.deepEqual([x.st().rules.work.tasks[0].rate, x.st().rules.work.tasks[0].workers], [1100, 0]);
  x.go('rules_save', { labour: { method: 'manual' }, consultation: { method: 'manual' } }); assert.equal(x.st().rules.work.tasks[0].rate, 1100); assert.equal(one(id).work.tasks[0].rate, 1000);
  assert.equal(one(x.go('project_create', { name: 'Q', client: { name: 'C' } }).projection_id).work.tasks[0].rate, 1100);
  x.go('projection_send', { id }); const n = x.go('projection_revise', { id }).id; assert.equal(one(n).totals.total, 117097.5);
  const bad = f => { const w = sheet(); f(w); return () => save(n, w); }; assert.throws(bad(w => { w.tasks[0].workers = -1; }), /at least/); assert.throws(bad(w => { w.charges[0].name = ''; }), /charge name/); assert.throws(() => x.go('work_save', r, 'sales'), /role/);
});

const near = k => { const d = new Date(); d.setDate(d.getDate() + k); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
test('payment stages follow what was invoiced and always reach the total', () => {
  const st = [{ label: 'A', pct: 33.33, when: 'approved' }, { label: 'B', pct: 33.33, when: 'delivered' }, { label: 'C', pct: 33.34, when: 'done' }];
  assert.deepEqual(stagePlan(st, 100.01, 0).map(x => x.amount), [33.33, 33.34, 33.34]); assert.deepEqual(stagePlan(st, 100.01, 50).map(x => [x.amount, x.billed]), [[0, true], [16.67, false], [33.34, false]]); assert.ok(stagePlan(st, 100.01, 100.01).every(x => x.billed));
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10), bad = s => () => x.go('stages_save', { stages: s }); assert.throws(bad([{ label: 'A', pct: 50, when: 'approved' }]), /100%/); assert.throws(bad([{ label: 'A', pct: 100, when: 'x' }]), /when/); assert.throws(bad([]), /at least one/);
  x.go('stages_save', { stages: [{ label: 'All', pct: 100, when: 'approved' }] }); const id = approved(x, [{ product_id: a, qty: 1 }]); assert.equal(x.st().projections.find(p => p.id === id).stages[0].label, 'All');
});
test('transport is shared by value into the average cost, supplier prices stay as billed', () => {
  assert.deepEqual(shareTransport([{ qty: 10, price: 30 }, { qty: 5, price: 20 }], 100), [37.5, 25]); assert.deepEqual(shareTransport([{ qty: 3, price: 0 }, { qty: 1, price: 0 }], 8), [2, 2]);
  const x = make(), s = x.go('supplier_save', { name: 'S' }).id, a = x.p('A', 'irrigation', 0, 60, 0), b = x.p('B', 'plumbing', 0, 40, 0), po = x.go('po_save', { supplier_id: s, lines: [{ product_id: a, qty: 10, price: 30 }, { product_id: b, qty: 5, price: 20 }] }).id; x.go('po_order', { id: po });
  const L = x.st().po_lines; assert.throws(() => x.go('po_receive', { id: po, lines: [{ id: L[0].id, qty: 1 }, { id: L[0].id, qty: 1 }] }), /twice/); x.go('po_receive', { id: po, transport: 100, lines: L.map(l => ({ id: l.id, qty: l.qty, price: l.price })) });
  const st = x.st(); assert.deepEqual(st.products.map(p => p.purchase_price), [37.5, 25]); assert.deepEqual(st.po_lines.map(l => l.price), [30, 20]); assert.equal(st.orders[0].transport, 100);
});
test('site work, photos and team bookings', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10), pid = id => x.st().projections.find(p => p.id === id).project_id, p1 = pid(approved(x, [{ product_id: a, qty: 2 }])), p2 = pid(approved(x, [{ product_id: a, qty: 2 }]));
  const id = x.go('site_save', { project_id: p1, date: near(-1), workers: 5, rate: 1000, extra: 300 }).id; x.go('site_save', { id, project_id: p1, date: near(-1), workers: 4, rate: 1000, extra: 300 }); assert.equal(x.st().site_days[0].workers, 4);
  assert.throws(() => x.go('site_save', { id, project_id: p2, workers: 1 }), /another project/); assert.throws(() => x.go('site_save', { project_id: p1 }), /workers/); assert.throws(() => x.go('site_save', { project_id: p1, workers: 1, date: near(9) }), /future/);
  const draft = x.go('project_create', { name: 'D', client: { name: 'C' } }).id; assert.throws(() => x.go('site_save', { project_id: draft, workers: 1 }), /approve/);
  x.go('booking_save', { project_id: p1, team: 'Team A', start: near(1), end: near(3) }); const again = { project_id: p2, team: 'team a', start: near(3), end: near(4) }; assert.throws(() => x.go('booking_save', again), /already at P/); x.go('booking_save', { ...again, start: near(4) }); x.go('booking_save', { ...again, overlap: 'on' }); assert.equal(x.st().bookings.length, 3);
  assert.throws(() => x.go('photo_add', { project_id: p1, data: Buffer.alloc(200).toString('base64') }), /could not be read/); const ph = x.go('photo_add', { project_id: p1, data: Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200)]).toString('base64') }).id; assert.equal(x.c.photo(ph, x.u).length, 202); assert.equal(x.st().photos[0].data, undefined); x.go('photo_delete', { id: ph }); assert.equal(x.st().photos.length, 0);
});
test('handover, warranty visits, maintenance contract and its invoice', () => {
  assert.equal(addMonths('2024-01-31', 1), '2024-02-29'); assert.equal(addMonths('2026-12-31', 2), '2027-02-28'); assert.deepEqual(careDates('2026-08-31', FREE_CARE), ['2026-09-14', '2026-10-31', '2026-12-31', '2027-02-28']); assert.deepEqual(careDates('2027-01-10', YEAR_CARE), ['2027-01-10', '2027-03-10', '2027-05-10', '2027-07-10', '2027-09-10', '2027-11-10']);
  const x = make(5), a = x.p('Head', 'irrigation', 20, 30, 10), id = approved(x, [{ product_id: a, qty: 2 }]), pid = x.st().projections[0].project_id; x.go('handover', { project_id: pid, date: '2026-01-10', warranty: 12, free: false }); assert.equal(x.st().visits.length, 0); x.go('handover', { project_id: pid, date: '2026-01-10', warranty: 12, free: true });
  let s = x.st(); assert.deepEqual([s.projects[0].handover, s.projects[0].warranty_until, s.visits.map(v => [v.step, v.due])], ['2026-01-10', '2027-01-09', [[1, '2026-01-24'], [2, '2026-03-10'], [3, '2026-05-10'], [4, '2026-07-10']]]); x.go('visit_done', { id: s.visits[0].id, note: 'Cleaned filter' });
  const c = x.go('contract_save', { project_id: pid, start: '2027-01-10', amount: 1000 }).id; assert.throws(() => x.go('contract_save', { project_id: pid, start: '2027-06-01', amount: 1 }), /already has/); assert.throws(() => x.go('handover_undo', { id: pid }), /contract/); assert.throws(() => x.go('projection_cancel', { id }), /handed over/);
  const inv = x.go('contract_invoice', { id: c }).id; assert.throws(() => x.go('contract_invoice', { id: c }), /already invoiced/); s = x.st(); assert.deepEqual([s.invoices[0].total, s.invoices[0].tax, s.contracts[0].end, s.visits.length], [1050, 50, '2028-01-09', 10]);
  x.go('invoice_create', { projection_id: id, label: 'All', amount: 63 }); x.go('payment_add', { invoice_id: inv, amount: 1050 }); x.go('contract_stop', { id: c }); assert.equal(x.st().visits.length, 4); assert.equal(x.st('sales').contracts.length, 0);
});
test('real profit counts materials, wages, site costs and maintenance', () => {
  const p = realProfit({ projections: [{ totals: { total: 1050, tax: 50 } }], lines: [{ qty: 10, issued: 4, issued_cost: 100, cost: 20 }], days: [{ workers: 2, rate: 100, extra: 30 }], care: 200 }); assert.deepEqual([p.value, p.income, p.materials, p.labour, p.extra, p.profit, p.pct], [1000, 1200, 220, 200, 30, 750, 63]);
});
test('approval details, follow-up and UPI ID', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10), { projection_id: id } = x.go('project_create', { name: 'P', client: { name: 'C' } }), one = () => x.st().projections[0]; x.go('projection_save', { id, labour: off, consultation: off, lines: [{ product_id: a, qty: 1 }] }); x.go('projection_send', { id }); assert.equal(one().followup, near(3));
  x.go('projection_followup', { id, date: near(7) }); assert.equal(one().followup, near(7)); x.go('projection_decide', { id, approve: true, by: 'Ravi', how: 'WhatsApp' }); assert.deepEqual([one().decided_by, one().decided_how], ['Ravi', 'WhatsApp']);
  const c = x.st().company; assert.throws(() => x.go('company_save', { ...c, upi: 'nope' }), /UPI/); x.go('company_save', { ...c, upi: 'grela.test@okbank' }); assert.equal(x.st().company.upi, 'grela.test@okbank');
});
test('new usual stages leave older approved projections as they were', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10), id = approved(x, [{ product_id: a, qty: 1 }]); x.go('stages_save', { stages: [{ label: 'All', pct: 100, when: 'approved' }] });
  const p = x.st().projections.find(v => v.id === id); assert.equal(p.stages.length, 3); assert.equal(p.stages[0].pct, 40);
});

const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(200)]).toString('base64');
function planned() { const x = make(5), pipe = x.p('Pipe', 'plumbing', 9, 15, 20, { source: 'near' }), head = x.p('Head', 'irrigation', 20, 30, 60), ctl = x.p('Controller', 'irrigation', 300, 460, 0), id = approved(x, [{ product_id: pipe, qty: 90 }, { product_id: head, qty: 60 }, { product_id: ctl, qty: 1 }]);
  const prod = i => x.st().products.find(p => p.id === i), line = i => x.st().lines.find(l => l.projection_id === id && l.product_id === i), pid = x.st().projections.find(p => p.id === id).project_id; return { x, pipe, head, ctl, id, prod, line, pid }; }
test('approval suggests the source: store, near the site, or order', () => {
  const { x, pipe, head, ctl, id, prod, line } = planned(); assert.deepEqual([line(pipe).near, line(head).near, line(ctl).near], [70, 0, 0]); assert.deepEqual([prod(pipe).reserved, prod(pipe).order, prod(ctl).order], [20, 0, 1]);
  assert.throws(() => x.go('plan_save', { id, lines: [{ id: line(pipe).id, near: 91 }] }), /Only 90/); x.go('plan_save', { id, remember: true, lines: [{ id: line(ctl).id, near: 1, short: true }, { id: line(pipe).id, near: 0, short: true }, { id: line(head).id, near: 0 }] });
  assert.deepEqual([prod(ctl).source, prod(pipe).source, prod(ctl).order, prod(pipe).order], ['near', 'order', 0, 70]); assert.equal(x.st().projections.find(p => p.id === id).planned, 1);
});
test('a purchase near the site goes to the project, not the store, and can be undone', () => {
  const { x, pipe, id, prod, line, pid } = planned(), L = line(pipe).id, buy = m => x.go('buy_save', { project_id: pid, shop: 'Corner Hardware', lines: [{ id: L, qty: 72, price: 11 }], ...m });
  assert.throws(() => buy({ shop: '' }), /shop/); assert.throws(() => buy({ lines: [] }), /at least one/); assert.throws(() => buy({ lines: [{ id: L, qty: 1, price: 0 }] }), /price of Pipe/i); assert.throws(() => buy({ bill: 'eA==' }), /photo/); assert.equal(line(pipe).bought, 0);
  const b = buy({ bill: jpg, transport: 50 }).id; assert.deepEqual([prod(pipe).on_hand, line(pipe).bought, line(pipe).bought_cost, need(line(pipe)).left, prod(pipe).reserved, x.st().photos[0].buy_id], [20, 72, 792, 18, 18, b]);
  assert.throws(() => x.go('issue', { id, lines: [{ id: L, qty: 19 }] }), /Only 18/); x.go('issue', { id, lines: [{ id: L, qty: 18 }] }); assert.equal(need(line(pipe)).left, 0); assert.throws(() => x.go('projection_cancel', { id }), /Return/);
  x.go('buy_delete', { id: b }); assert.deepEqual([line(pipe).bought, line(pipe).bought_cost, need(line(pipe)).near, x.st().photos.length, x.st().buys.length], [0, 0, 70, 0, 0]);
});
test('extra items: the client pays after approving, our own mistakes come off the profit', () => {
  const { x, pipe, head, pid, prod } = planned(), pr = () => x.st().projections; x.go('product_save', { ...prod(head), on_hand: undefined, min_stock: 0 }); x.go('stock_adjust', { id: head, qty: 70 });
  x.go('buy_save', { project_id: pid, shop: 'S', extras: [{ product_id: pipe, qty: 10, price: 12, reason: 'client' }, { name: 'Cement bag', category: 'plumbing', unit: 'bag', sell: 0, qty: 2, price: 400, reason: 'missed' }] }); x.go('extra_store', { project_id: pid, product_id: head, qty: 4, reason: 'client' });
  assert.equal(prod(head).on_hand, 66); assert.equal(x.st().products.find(p => p.name === 'Cement bag').source, 'near'); assert.throws(() => x.go('extra_store', { project_id: pid, product_id: head, qty: 1, reason: 'x' }), /why/);
  const cost = () => { const s = x.st(), ok = s.projections.filter(p => p.status === 'approved'); return realProfit({ projections: ok, lines: s.lines.filter(l => ok.some(p => p.id === l.projection_id)), days: [], extras: s.extras }); }; assert.equal(cost().unbilled, 120 + 800 + 80); const before = cost();
  const e = x.go('extra_bill', { project_id: pid }).id; assert.throws(() => x.go('extra_bill', { project_id: pid }), /no extra/); let p = pr().find(v => v.id === e); assert.deepEqual([p.extra, p.totals.total, p.stages.length], [1, 283.5, 1]); assert.throws(() => x.go('extra_reason', { id: x.st().extras[0].id, reason: 'missed' }), /already/);
  x.go('projection_delete', { id: e }); assert.ok(x.st().extras.every(v => !v.projection_id)); const e2 = x.go('extra_bill', { project_id: pid }).id; x.go('projection_send', { id: e2 }); const e3 = x.go('projection_revise', { id: e2 }).id; x.go('projection_send', { id: e3 }); const hand = prod(head).available;
  x.go('projection_decide', { id: e3, approve: true }); assert.equal(prod(head).available, hand); assert.ok(x.st().lines.filter(l => l.projection_id === e3).every(l => need(l).left === 0)); const c = cost(); assert.equal(c.unbilled, 800); assert.equal(c.profit, before.profit + 270);
});
test('leftovers return to the store at the price paid and are not needed again', () => {
  const { x, pipe, head, id, pid, prod, line } = planned(); x.go('buy_save', { project_id: pid, shop: 'S', lines: [{ id: line(pipe).id, qty: 75, price: 12 }], extras: [{ product_id: head, qty: 5, price: 22, reason: 'missed' }] }); x.go('issue', { id, lines: [{ id: line(pipe).id, qty: 15 }] }); assert.equal(prod(pipe).on_hand, 5);
  x.go('site_return', { project_id: pid, lines: [{ id: line(pipe).id, qty: 20 }], extras: [{ id: x.st().extras[0].id, qty: 2 }] }); const l = line(pipe); assert.deepEqual([l.issued, l.bought, need(l).left, prod(pipe).on_hand, prod(pipe).reserved], [0, 70, 0, 25, 0]); assert.equal(Math.round(prod(pipe).purchase_price * 1000), 9600); assert.equal(prod(head).on_hand, 62);
  assert.throws(() => x.go('site_return', { project_id: pid, lines: [{ id: l.id, qty: 71 }] }), /Only 70/); x.go('site_return', { project_id: pid, later: true, lines: [{ id: l.id, qty: 10 }] }); assert.deepEqual([need(line(pipe)).left, need(line(pipe)).store], [10, 10]);
  assert.throws(() => x.go('buy_delete', { id: x.st().buys[0].id }), /already returned/); assert.equal(x.st('sales').buy_lines.length, 0);
});

test('site cash: given, spent, left and returned stay in step with purchases and site days', () => {
  const { x, pipe, head, pid, line } = planned(), L = line(pipe).id, who = () => x.st().people[0], bal = () => [who().given, who().spent, who().back, who().left];
  const id = x.go('cash_save', { person: 'new', person_name: 'Site One', amount: 5000 }).person_id; assert.deepEqual(bal(), [5000, 0, 0, 5000]); assert.equal(x.go('cash_save', { person: 'new', person_name: ' site one ', amount: 100 }).person_id, id); x.go('cash_delete', { id: x.st().cash[0].id });
  const b = x.go('buy_save', { project_id: pid, shop: 'S', person: id, transport: 50, lines: [{ id: L, qty: 10, price: 12 }], extras: [{ product_id: pipe, qty: 2, price: 10, reason: 'missed' }] }).id; assert.deepEqual(bal(), [5000, 190, 0, 4810]);
  const d = x.go('site_save', { project_id: pid, workers: 2, rate: 1000, extra: 300, person: id }).id; assert.equal(who().left, 4510); x.go('site_save', { id: d, project_id: pid, workers: 2, rate: 1000, extra: 300, person: id, wages_cash: true }); assert.equal(who().left, 2510); x.go('site_save', { id: d, project_id: pid, workers: 2, rate: 1000, extra: 300, wages_cash: true }); assert.equal(who().left, 4810); assert.equal(x.st().site_days[0].wages_cash, 0);
  assert.throws(() => x.go('cash_save', { person: id, amount: 4811, back: true }), /only 4810 left/); const r = x.go('cash_save', { person: id, amount: 4810, back: true }).id; assert.equal(who().left, 0); assert.throws(() => x.go('cash_save', { id: r, amount: 4811, back: true }), /only 4810/); x.go('cash_save', { id: r, amount: 4000, back: true }); assert.equal(who().left, 810);
  x.go('site_return', { project_id: pid, lines: [{ id: L, qty: 5 }] }); assert.equal(who().left, 810); x.go('buy_paid', { id: b, person: '' }); assert.equal(who().left, 1000); x.go('buy_paid', { id: b, person: id }); assert.equal(who().left, 810);
  assert.throws(() => x.go('cash_save', { amount: 5 }), /Choose the person/); assert.throws(() => x.go('cash_save', { person: id, amount: 0 }), /amount/i); assert.throws(() => x.go('cash_save', { person: 'new', person_name: '', amount: 5 }), /name/);
  assert.throws(() => x.go('person_delete', { id }), /cash records/); x.go('person_save', { id, name: 'Site Two', phone: '1' }); assert.equal(who().name, 'Site Two'); assert.equal(who().left, 810); assert.equal(x.st('sales').people.length, 0); assert.equal(x.st('sales').cash.length, 0);
  const other = x.go('buy_save', { project_id: pid, shop: 'S', person: 'new', person_name: 'Zed', lines: [{ id: line(head).id, qty: 1, price: 12.5 }] }); assert.equal(x.st().people[1].left, -12.5); x.go('buy_delete', other); assert.equal(x.st().people[1].left, 0); x.go('person_delete', { id: x.st().people[1].id }); assert.equal(x.st().people.length, 1);
});

test('sales makes projections and sees no costs, stock changes or money received', () => {
  const { x, id, pid } = planned(), s = x.st('sales'), t = JSON.stringify(s); assert.ok(!/"(purchase_price|cost|margin|issued_cost|bought_cost)"/.test(t)); assert.ok(s.projections[0].totals.total > 0); assert.deepEqual([s.invoices, s.payments, s.orders, s.suppliers, s.buys, s.people, s.cash, s.site_days, s.contracts, s.users].map(v => v.length), Array(10).fill(0));
  const p = x.go('project_create', { name: 'New', client: { name: 'N' } }, 'sales'); x.go('projection_save', { id: p.projection_id, labour: off, consultation: off, handling: 50, lines: [] }, 'sales'); x.go('projection_send', { id: p.projection_id }, 'sales'); x.go('projection_decide', { id: p.projection_id, approve: true }, 'sales');
  for (const n of ['invoice_create', 'payment_add', 'product_save', 'stock_adjust', 'po_save', 'buy_save', 'site_save', 'issue', 'cash_save', 'extra_bill', 'handover', 'user_save', 'company_save', 'project_manager', 'projection_cancel']) assert.throws(() => x.go(n, { id, project_id: pid }, 'sales'), /role does not allow/, n);
});
test('a project manager sees and changes only the projects they handle', () => {
  const { x, pipe, id, pid, line } = planned(), uid = x.go('user_save', { name: 'Ravi', username: 'ravi', password: 'test-pass-2', role: 'manager' }).id, u = { id: uid, name: 'Ravi', username: 'ravi', role: 'manager' }, st = () => x.c.state(u), go = (n, b) => x.c.run(n, b, u);
  assert.throws(() => x.go('user_save', { name: 'a', username: 'a', password: 'test-pass-2', role: 'boss' }), /role/); const other = approved(x, [{ product_id: pipe, qty: 1 }]), oid = x.st().projections.find(p => p.id === other).project_id;
  let s = st(); assert.deepEqual([s.projects, s.projections, s.lines, s.clients, s.buys, s.photos].map(v => v.length), [0, 0, 0, 0, 0, 0]); assert.throws(() => go('site_save', { project_id: pid, workers: 1 }), /not one of yours/);
  x.go('project_manager', { id: pid, manager_id: uid }); s = st(); assert.deepEqual([s.projects.map(p => p.id), s.clients.length, s.projections.length], [[pid], 1, 1]); assert.ok(!/"(purchase_price|selling_price|sell|totals|issued_cost|bought_cost|cost)"/.test(JSON.stringify(s))); assert.deepEqual([s.invoices, s.payments, s.orders, s.suppliers, s.movements, s.contracts, s.users].map(v => v.length), Array(7).fill(0));
  const me = s.user.person; assert.ok(me); x.go('cash_save', { person: me, amount: 1000 }); go('site_save', { project_id: pid, workers: 2, rate: 100, wages_cash: true, person: me }); const b = go('buy_save', { project_id: pid, shop: 'S', person: me, lines: [{ id: line(pipe).id, qty: 1, price: 11 }] }).id; assert.equal(st().people[0].left, 789); assert.equal(st().people.length, 1);
  const boss = x.go('cash_save', { person: 'new', person_name: 'Someone', amount: 5 }).person_id; assert.throws(() => go('site_save', { project_id: pid, workers: 1, person: boss }), /own site cash/); assert.throws(() => go('site_save', { project_id: pid, workers: 1, person: 'new', person_name: 'Z' }), /own site cash/); assert.equal(st().cash.length, 1);
  const theirs = x.go('site_save', { project_id: oid, workers: 1 }).id; for (const [n, v] of [['site_save', { id: theirs, project_id: pid, workers: 9 }], ['site_delete', { id: theirs }], ['issue', { id: other, lines: [] }], ['plan_save', { id: other, lines: [] }], ['photo_add', { project_id: oid }], ['booking_save', { project_id: oid }], ['handover', { project_id: oid }], ['buy_delete', { id: 999 }], ['visit_done', {}]]) assert.throws(() => go(n, v), /not one of yours/, n);
  assert.throws(() => go('buy_save', { project_id: pid, shop: 'S', lines: [{ id: x.st().lines.find(l => l.projection_id === other).id, qty: 1, price: 1 }] })); for (const n of ['invoice_create', 'projection_save', 'client_save', 'stock_adjust', 'cash_save', 'project_save', 'project_manager', 'user_save', 'extra_bill']) assert.throws(() => go(n, { id: pid, project_id: pid }), /role does not allow/, n);
  go('issue', { id, lines: [{ id: line(pipe).id, qty: 1 }] }); go('buy_delete', { id: b }); x.go('project_manager', { id: pid, manager_id: '' }); assert.equal(st().projects.length, 0); assert.equal(st().people[0].left, 800);
  const old = x.c.state({ ...u, id: 9999, role: 'store' }); assert.equal(old.projects.length, 0); assert.equal(old.products[0].purchase_price, undefined);
});
test('an old users table accepts the new roles after an upgrade and keeps its people', async () => {
  const { DatabaseSync } = await import('node:sqlite'), f = path.join(mkdtempSync(path.join(os.tmpdir(), 'irr-')), 'a.db'), old = new DatabaseSync(f);
  old.exec("CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL CHECK(role IN('owner','sales','store')), pass TEXT NOT NULL, salt TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1); CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL); INSERT INTO users VALUES(4,'A','a','owner','p','s',1); INSERT INTO sessions VALUES('t',4,1)"); old.close();
  for (let i = 0; i < 2; i++) { const db = openDb(f); assert.equal(db.prepare('SELECT name FROM users WHERE id=4').get().name, 'A'); assert.equal(db.prepare('SELECT COUNT(*) c FROM sessions').get().c, 1); assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1); assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0); db.prepare("INSERT INTO users(name,username,role,pass,salt) VALUES('B',?,'manager','p','s')").run('b' + i); db.close(); }
});
test('online: records move once with the key, the first PIN works, setup stays closed', async () => {
  const from = openDb(':memory:'), a = createApi(from), J = { host: 'g.example', type: 'application/json', ip: '1.1.1.1' }; await a.handle({ ...J, method: 'POST', path: '/api/setup', read: async () => ({ ...T, sample: true }) });
  const db = openDb(':memory:'), b = createApi(db, { online: true, secure: true, zone: 'Asia/Kolkata', loadKey: 'k'.repeat(40) }), post = (p, body, more) => b.handle({ ...J, method: 'POST', path: p, read: async () => body, ...more });
  assert.deepEqual((await b.handle({ ...J, method: 'GET', path: '/api/state' })).body, { setup: false, login: true }); assert.equal((await post('/api/setup', T)).status, 401);
  const tables = Object.fromEntries(from.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => [t.name, from.prepare(`SELECT * FROM ${t.name}`).all()])); assert.equal((await post('/api/load', { tables }, { key: 'no' })).status, 404); assert.equal((await post('/api/load', { tables })).status, 404);
  const r = await post('/api/load', { tables }, { key: 'k'.repeat(40) }); assert.equal(r.body.loaded.products, 15); assert.equal((await post('/api/load', { tables }, { key: 'k'.repeat(40) })).status, 409); assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  const l = await post('/api/login', { username: 'admin', password: '604913' }); assert.equal(l.status, 200); assert.ok(l.cookies.every(c => /; Secure/.test(c) && /HttpOnly/.test(c))); assert.equal(l.body.state.projections.length, 4); from.close(); db.close(); setZone();
});
test('a new installation gets a random starting PIN, not one from the code', async () => {
  const keep = process.env.FIRST_PIN, log = console.log, seen = []; delete process.env.FIRST_PIN; console.log = m => seen.push(m); const db = openDb(':memory:'), api = createApi(db);
  try { await api.handle({ method: 'POST', path: '/api/setup', host: 'x.example', type: 'application/json', read: async () => T }); } finally { console.log = log; process.env.FIRST_PIN = keep; }
  const pin = /PIN: (\d{6})$/.exec(seen[0])[1]; assert.ok(api.core.login('admin', pin)); assert.equal(seen.length, 1); db.close();
});
test('removing demo data keeps real products, clients and projects, and puts their stock right', () => {
  const db = openDb(':memory:'), c = createCore(db); c.setup({ company: { name: 'T', currency: 'INR' }, sample: true }, loadSample); const u = c.admin(), go = (n, b = {}) => c.run(n, b, u), st = () => c.state(u);
  assert.deepEqual(go('products_import', { rows: [{ code: 'E1', name: 'Pump', category: 'electrical', purchase_price: 100, selling_price: 125 }, { code: 'P1', name: 'Pipe', category: 'plumbing', purchase_price: 10, selling_price: 13, on_hand: 20 }] }), { added: 2, updated: 0 });
  go('products_import', { rows: [{ code: 'E1', selling_price: 130 }] }); const by = k => st().products.find(p => p.code === k); assert.equal(by('E1').section, 'electrical'); assert.equal(by('E1').category, 'plumbing'); assert.equal(by('E1').selling_price, 130); assert.equal(by('P1').section, '');
  const off = { on: false, method: 'manual' }, make = (name, client) => { const r = go('project_create', { name, ...client }); go('projection_save', { id: r.projection_id, labour: off, consultation: off, handling: 0, discount: 0, tax_rate: 0, lines: [{ product_id: by('P1').id, qty: 5 }, { product_id: by('E1').id, qty: 1 }] }); return r; };
  const real = make('Real', { client: { name: 'Real client' } }), demo = make('Demo', { client_id: st().clients.find(x => x.name === 'Sample Client A').id }); assert.equal(st().projections.find(p => p.id === real.projection_id).totals.plumbing, 195);
  db.prepare('UPDATE projects SET sample=1 WHERE id=?').run(demo.id); go('projection_send', { id: demo.projection_id }); go('projection_decide', { id: demo.projection_id, approve: true });
  go('issue', { id: demo.projection_id, lines: st().lines.filter(l => l.projection_id === demo.projection_id && l.product_id === by('P1').id).map(l => ({ id: l.id, qty: 5 })) }); assert.equal(by('P1').on_hand, 15);
  c.clearSample(); const s = st(); assert.deepEqual(s.projects.map(p => p.name), ['Real']); assert.deepEqual(s.clients.map(x => x.name), ['Real client']); assert.deepEqual(s.products.map(p => p.code), ['P1', 'E1']); assert.equal(by('P1').on_hand, 20); assert.equal(s.invoices.length, 0); assert.equal(s.lines.length, 2); assert.equal(s.sample, false);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0); assert.throws(() => c.clearSample(), /no demo data/); db.close();
});
test('a description follows the product in a draft, can differ per projection, and is locked when issued', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10, { description: 'Usual words' }), b = x.p('Pipe', 'plumbing', 5, 8, 10), { projection_id: id } = x.go('project_create', { name: 'P', client: { name: 'C' } });
  const save = (pid, lines) => x.go('projection_save', { id: pid, labour: off, consultation: off, handling: 0, discount: 0, tax_rate: 0, lines }), said = pid => x.st().lines.filter(l => l.projection_id === pid).map(l => l.description);
  save(id, [{ product_id: a, qty: 1, description: null }, { product_id: b, qty: 1, description: ' For this garden ' }]); assert.deepEqual(said(id), [null, 'For this garden']);
  save(id, [{ product_id: a, qty: 2 }, { product_id: b, qty: 2 }]); assert.deepEqual(said(id), [null, 'For this garden']);
  x.go('product_describe', { id: a, description: 'Better words' }); x.go('projection_send', { id }); assert.deepEqual(said(id), ['Better words', 'For this garden']);
  x.go('product_describe', { id: a, description: 'Newest words' }); assert.deepEqual(said(id), ['Better words', 'For this garden']);
  const p = x.st().products.find(y => y.id === a), { description, ...old } = p; x.go('product_save', { ...old, name: 'Head 2' }); assert.equal(x.st().products.find(y => y.id === a).description, 'Newest words');
  assert.deepEqual(said(x.go('projection_revise', { id }).id), ['Better words', 'For this garden']);
  assert.throws(() => x.go('product_describe', { id: a, description: 'a'.repeat(601) }), /600/); assert.throws(() => x.go('product_describe', { id: a, description: 'x' }, 'sales'));
  x.go('products_import', { rows: [{ name: 'Pipe', category: 'plumbing', description: 'From the list' }] }); assert.equal(x.st().products.find(y => y.id === b).description, 'From the list');
});
test('a list with only code and description changes nothing else and adds no products', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10, { code: 'IRR-01', description: 'Old words' }), get = () => x.st().products.find(p => p.id === a), { description, ...before } = get();
  assert.deepEqual(x.go('products_import', { update: true, rows: [{ code: 'irr-01', description: 'New words' }, { code: 'GONE-1', description: 'Nothing' }] }), { added: 0, updated: 1, skipped: 1 });
  const { description: now, ...after } = get(); assert.equal(now, 'New words'); assert.deepEqual(after, before); assert.equal(x.st().products.length, 1);
  x.go('products_import', { update: true, rows: [{ code: 'IRR-01', description: '' }] }); assert.equal(get().description, 'New words');
  assert.throws(() => x.go('products_import', { update: true, rows: [{ code: 'GONE-1', description: 'x' }] }), /None of these/);
});
test('changing the commissioning date moves only planned free visits', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10); approved(x, [{ product_id: a, qty: 2 }]); const pid = x.st().projects[0].id, go = date => x.go('handover', { project_id: pid, date, warranty: 0, free: true }), V = () => x.st().visits.map(v => [v.step, v.due]);
  go('2026-01-10'); x.go('visit_save', { project_id: pid, due: '2026-04-01', note: 'By hand' }); const [one, two] = x.st().visits; x.go('visit_done', { id: one.id, date: '2026-01-25' }); x.go('visit_save', { id: two.id, due: '2026-03-15' });
  go('2026-01-10'); assert.deepEqual(V(), [[1, '2026-01-24'], [2, '2026-03-15'], [null, '2026-04-01'], [3, '2026-05-10'], [4, '2026-07-10']]);
  go('2026-02-10'); assert.deepEqual(V(), [[1, '2026-01-24'], [null, '2026-04-01'], [2, '2026-04-10'], [3, '2026-06-10'], [4, '2026-08-10']]);
});
test('the default list starts with the built-in one, and Grela can change it', () => {
  const x = make(), a = x.p('Header', 'irrigation', 20, 30, 10, { code: 'IRR-01' }), b = x.p('Pipe', 'plumbing', 5, 8, 10, { code: 'PLU-02' }), c = x.p('Other', 'plumbing', 5, 8, 10), L = r => x.st(r).rules.list;
  assert.deepEqual(L(), [{ id: a, qty: 1 }, { id: b, qty: null }]); assert.deepEqual(L('sales'), L()); assert.equal(L('manager'), undefined);
  x.go('list_save', { lines: [{ id: c, qty: '2.5' }, { id: a, qty: '' }] }); assert.deepEqual(L(), [{ id: c, qty: 2.5 }, { id: a, qty: null }]);
  assert.throws(() => x.go('list_save', { lines: [{ id: c }, { id: c }] }), /twice/); assert.throws(() => x.go('list_save', { lines: [] }, 'sales'), /role/); x.go('list_save', { lines: [] }); assert.deepEqual(L(), []);
});
test('maintenance on a projection is kept when issued and revised, and never changes the total', () => {
  const x = make(), a = x.p('Head', 'irrigation', 20, 30, 10), { projection_id: id } = x.go('project_create', { name: 'P', client: { name: 'C' } }), get = i => x.st().projections.find(p => p.id === i), save = more => x.go('projection_save', { id, labour: off, consultation: off, handling: 0, discount: 0, tax_rate: 0, lines: [{ product_id: a, qty: 1 }], ...more });
  save(); assert.equal(get(id).care, null); const total = get(id).totals.total; save({ care: { free: true, amc: true, amount: '12000' } }); assert.equal(get(id).totals.total, total); save(); assert.equal(get(id).care.amount, 12000);
  x.go('projection_send', { id }); assert.deepEqual(get(id).care, { free: true, amc: true, amount: 12000 }); assert.deepEqual(get(x.go('projection_revise', { id }).id).care, { free: true, amc: true, amount: 12000 });
});

test('a supplier can be added, changed, removed and brought back', () => {
  const x = make(), a = x.go('supplier_save', { name: 'Pipe shop', phone: '1' }).id, st = () => x.st().suppliers.find(s => s.id === a);
  x.go('supplier_save', { id: a, name: 'Pipe shop', phone: '2' }); assert.equal(st().phone, '2'); assert.throws(() => x.go('supplier_save', { name: 'pipe SHOP' }), /already/);
  const p = x.p('Pipe', 'plumbing', 10, 20, 0, { supplier_id: a, min_stock: 5 }), po = x.go('po_save', { supplier_id: a, lines: [{ product_id: p, qty: 5, price: 10 }] }).id; x.go('po_order', { id: po });
  assert.throws(() => x.go('supplier_remove', { id: a }), /on the way/); x.go('po_receive', { id: po, lines: x.st().po_lines.filter(l => l.po_id === po).map(l => ({ id: l.id, qty: 5 })) });
  x.go('supplier_remove', { id: a }); assert.equal(st().archived, 1); assert.equal(x.st().orders[0].supplier_id, a); assert.throws(() => x.go('supplier_save', { name: 'Pipe shop' }), /Bring it back/);
  const d = x.go('po_save', { supplier_id: a, lines: [{ product_id: p, qty: 1, price: 10 }] }).id; assert.throws(() => x.go('po_order', { id: d }), /removed/);
  x.go('supplier_back', { id: a }); assert.equal(st().archived, 0); x.go('po_order', { id: d });
});

test('income and expense: every amount once, only for the admin', () => {
  const x = make(0), a = x.p('Pipe', 'plumbing', 10, 100, 0), id = approved(x, [{ product_id: a, qty: 10 }], { tax_rate: 0 }), pid = x.st().projections[0].project_id, s = x.go('supplier_save', { name: 'S' }).id;
  const inv = x.go('invoice_create', { projection_id: id, label: 'Advance', amount: 400 }).id; x.go('payment_add', { invoice_id: inv, amount: 300, date: '2026-05-02' });
  const po = x.go('po_save', { supplier_id: s, lines: [{ product_id: a, qty: 5, price: 10 }] }).id; x.go('po_order', { id: po }); x.go('po_receive', { id: po, transport: 7, lines: x.st().po_lines.map(l => ({ id: l.id, qty: 5, price: 12 })) });
  x.go('buy_save', { project_id: pid, shop: 'Near', date: '2026-05-03', transport: 5, lines: [{ id: x.st().lines[0].id, qty: 2, price: 15 }] }); x.go('site_save', { project_id: pid, date: '2026-05-04', workers: 2, rate: 50, extra: 20 });
  x.go('cash_save', { person: 'new', person_name: 'Ravi', amount: 999, date: '2026-05-04' });
  const e = x.go('entry_save', { kind: 'out', type: 'Rent', amount: 80, date: '2026-05-05' }).id; x.go('entry_save', { kind: 'in', type: 'Material sold', amount: 40, date: '2026-05-05' });
  let L = moneyItems(x.st()); const g = Object.fromEntries(L.map(i => [i.g, i.amount])); assert.deepEqual(g, { projects: 300, orders: 67, near: 35, wages: 100, site: 20, Rent: 80, 'Material sold': 40 }); assert.deepEqual([flowSum(L, 'in'), flowSum(L, 'out')], [340, 302]);
  x.go('entry_save', { id: e, type: 'Rent', amount: 90, date: '2026-05-05' }); assert.equal(flowSum(moneyItems(x.st()), 'out'), 312); x.go('entry_delete', { id: e }); assert.equal(flowSum(moneyItems(x.st()), 'out'), 222);
  assert.throws(() => x.go('entry_save', { kind: 'out', type: 'Bribe', amount: 1 }), /what it is for/); assert.throws(() => x.go('entry_save', { kind: 'out', type: 'Rent', amount: 1, date: '2099-01-01' }), /future/); assert.throws(() => x.go('entry_save', { kind: 'out', type: 'Rent', amount: 1 }, 'sales'), /role/);
  for (const r of ['sales', 'manager']) assert.deepEqual([x.st(r).entries.length, x.st(r).received.length], [0, 0]);
  assert.deepEqual([yearStart('2026-03-31', 'INR'), yearStart('2026-04-01', 'INR'), yearStart('2026-03-31', 'USD')], ['2025-04-01', '2026-04-01', '2026-01-01']);
});

test('smart search: sizes, other names, any order and typing mistakes', () => {
  const P = ['Ball valve 1 1/2" (P)', 'PVC ball valve 1" (P)', 'PVC elbow 32 mm PN10', '16 mm elbow', '16 mm tee', '2.5 mm dual core wire', 'HVF 1" Solenoid Valve', 'Pump 1.0 HP, SH099', 'PVC tee 40 x 32 mm PN10', 'R-VAN 14 Nozzle', '20 mm endcap'].map((name, i) => ({ name, code: `PLU-${i + 10}` })), q = t => find(P, t, p => p).map(p => p.name);
  for (const t of ['1.5 inch ball', 'ball 1 1/2', '1 1/2" valve']) assert.deepEqual(q(t), ['Ball valve 1 1/2" (P)'], t);
  assert.equal(q('32 elbow')[0], 'PVC elbow 32 mm PN10'); assert.deepEqual(q('16mm tee'), ['16 mm tee']); assert.deepEqual(q('selenoid'), ['HVF 1" Solenoid Valve']); assert.deepEqual(q('cable'), ['2.5 mm dual core wire']);
  assert.deepEqual(q('pump 1 hp'), ['Pump 1.0 HP, SH099']); assert.deepEqual(q('40x32'), ['PVC tee 40 x 32 mm PN10']); assert.deepEqual(q('rvan'), ['R-VAN 14 Nozzle']); assert.deepEqual(q('end cap'), ['20 mm endcap']); assert.deepEqual(q('plu-13'), ['16 mm elbow']); assert.deepEqual(q('zzz'), []); assert.equal(q('').length, P.length);
  assert.equal(rate('ravi', { name: 'Chitra Villas' }).level, 0); assert.equal(find([{ name: 'PVC tee 32 x 25 mm PN10' }, { name: 'PVC tee 32 mm PN10' }], 'tee 32', p => p)[0].name, 'PVC tee 32 mm PN10');
  assert.equal(rate('ravi', { name: 'Mr. Ravi Kumar' }).level, 3); assert.equal(rate('15', { name: 'Pipe 16 mm' }).level, 0);
});
