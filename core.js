// All business rules. Every change goes through run(), inside one database transaction.
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { ENTRY_TYPES, ROUND_STEPS, ROUND_MODES, totals, round, averageCost, LABOUR_METHODS, CONSULT_METHODS, DEFAULT_WORK, DEFAULT_STAGES, STAGE_WHEN, shareTransport, addDays, addMonths, FREE_CARE, YEAR_CARE, careDates, DEFAULT_CARE, DEFAULT_LIST, need, extraLeft, EXTRA_WHY } from './public/calc.js';

export class Oops extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const fail = (m, s) => { throw new Oops(m, s); };
const EPS = 1e-6;
const now = () => new Date().toISOString();
// Online servers run on world time, so the company's own time zone decides what "today" is.
let zone; export const setZone = z => { zone = z; };
const localDate = (add = 0) => addDays(new Date().toLocaleDateString('en-CA', { timeZone: zone }), add);
export const ADMIN = 'admin';
const DEMO_TABLES = ['products', 'clients', 'suppliers', 'projects', 'people', 'purchase_orders'];
// A new installation gets its own starting PIN, never one written in the code. Set FIRST_PIN to choose it.
const firstPin = () => { const set = process.env.FIRST_PIN; if (/^\d{6}$/.test(set || '')) return set; const pin = String(randomInt(1e6)).padStart(6, '0'); console.log(`Starting admin PIN: ${pin}`); return pin; };
const text = (v, label, { max = 300, need = true } = {}) => {
  const s = String(v ?? '').trim();
  if (need && !s) fail(`Enter ${label}.`);
  if (s.length > max) fail(`Shorten ${label} to ${max} characters.`);
  return s;
};
const num = (v, label, { min = 0, max = 1e10, above = false } = {}) => {
  const x = v === '' || v == null ? 0 : Number(v);
  if (!Number.isFinite(x)) fail(`Enter a number for ${label}.`);
  if (above ? x <= min : x < min) fail(`${label[0].toUpperCase() + label.slice(1)} must be ${above ? 'more than' : 'at least'} ${min}.`);
  if (x > max) fail(`${label[0].toUpperCase() + label.slice(1)} is too large.`);
  return x;
};
const date = (v, label, need = true) => {
  if (!v && !need) return null;
  if (!/^\d{4}-\d\d-\d\d$/.test(v || '') || Number.isNaN(Date.parse(v))) fail(`Enter a valid ${label}.`);
  return v;
};
const list = (v, m) => Array.isArray(v) && v.length && v.length <= 5000 ? v : fail(m);
const hash = (p, salt) => scryptSync(p, salt, 64).toString('hex');

export function createCore(db) {
  const q = (s, ...a) => db.prepare(s).all(...a);
  const one = (s, ...a) => db.prepare(s).get(...a);
  const ex = (s, ...a) => db.prepare(s).run(...a);
  const get = (table, id, label) => one(`SELECT * FROM ${table} WHERE id=?`, Number(id) || 0) || fail(`That ${label} no longer exists.`, 404);
  const setting = (k, dflt) => { const r = one('SELECT value FROM settings WHERE key=?', k); return r ? JSON.parse(r.value) : dflt; };
  const setSetting = (k, v) => ex('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v));
  const company = () => setting('company', {});
  const dec = () => company().decimals ?? 2;
  const next = p => { const k = 'seq_' + p, v = setting(k, 0) + 1; setSetting(k, v); return `${p}-${String(v).padStart(4, '0')}`; };
  const parse = p => ({ ...p, labour: JSON.parse(p.labour), consultation: JSON.parse(p.consultation), work: p.work ? JSON.parse(p.work) : null, stages: p.stages ? JSON.parse(p.stages) : null, care: p.care ? JSON.parse(p.care) : null, totals: JSON.parse(p.totals) });
  const linesOf = id => q('SELECT * FROM projection_lines WHERE projection_id=? ORDER BY id', id);
  const billed = id => round(one("SELECT COALESCE(SUM(total),0) t FROM invoices WHERE projection_id=? AND contract_id IS NULL AND status='issued'", id).t, dec());

  function move(product, type, qty, unitCost, user, ref = null, note = null) {
    const p = get('products', product, 'product');
    const after = round(p.on_hand + qty, 4);
    if (after < -EPS) fail(`Only ${p.on_hand} ${p.unit} of ${p.name} in stock.`);
    const avg = qty > 0 && ['received', 'opening', 'returned'].includes(type) ? averageCost(p.on_hand, p.purchase_price, qty, unitCost) : p.purchase_price;
    ex('UPDATE products SET on_hand=?, purchase_price=? WHERE id=?', after, round(avg, 6), p.id);
    ex('INSERT INTO movements(product_id,type,qty,unit_cost,ref,note,user,at) VALUES(?,?,?,?,?,?,?,?)', p.id, type, qty, unitCost, ref, note, user.name, now());
  }
  const rule = (r, methods, label) => {
    if (!methods.includes(r?.method)) fail(`Choose how to calculate ${label}.`);
    return { on: !!r.on, method: r.method, ...Object.fromEntries(['amount', 'rate', 'qty', 'qty2'].map(k => [k, num(r[k], `${label} ${k}`)])) };
  };
  // Checks a labour sheet. An empty number on an automatic line stays empty, so it keeps filling itself.
  const cleanWork = (w, on) => {
    const rows = (v, label) => Array.isArray(v) && v.length <= 60 ? v : fail(`Check the ${label}.`), kind = (v, ok) => ok.includes(v) ? { auto: v } : {};
    const own = (v, auto, label) => auto && (v == null || v === '') ? null : num(v, label);
    return { on: !!on, markup: num(w.markup, 'labour markup', { max: 1000 }), surcharge: num(w.surcharge, 'surcharge', { max: 1000 }),
      tasks: rows(w.tasks, 'labour tasks').map(t => { const name = text(t.name, 'a task name', { max: 80 }), k = kind(t.auto, ['days']); return { name, rate: num(t.rate, `rate of ${name}`), workers: num(t.workers, `workers for ${name}`), days: own(t.days, k.auto, `days for ${name}`), ...k }; }),
      charges: rows(w.charges, 'other charges').map(c => { const name = text(c.name, 'a charge name', { max: 80 }), k = kind(c.auto, ['labour', 'consult']); return { name, rate: num(c.rate, `rate of ${name}`), count: own(c.count, k.auto === 'labour', `count of ${name}`), ...k }; }) };
  };
  const cleanStages = v => {
    const s = list(v, 'Add at least one payment stage.'); if (s.length > 12) fail('Use 12 payment stages or fewer.');
    const out = s.map(x => ({ label: text(x.label, 'a name for each payment stage', { max: 80 }), pct: num(x.pct, 'percentage', { above: true, max: 100 }), when: Object.hasOwn(STAGE_WHEN, x.when) ? x.when : fail('Choose when each stage is due.') }));
    const sum = round(out.reduce((t, x) => t + x.pct, 0), 4); if (sum !== 100) fail(`Payment stages add up to ${sum}%. They must reach 100%.`); return out;
  };
  const startStages = () => setting('stages', DEFAULT_STAGES);
  const approved = id => one("SELECT * FROM projections WHERE project_id=? AND status='approved' ORDER BY id LIMIT 1", id);
  const running = id => { const p = get('projects', id, 'project'); if (!approved(p.id)) fail('The client has to approve a projection first.', 409); return p; };
  const startWork = () => setting('work', DEFAULT_WORK);
  const cleanCare = c => ({ free: !!c.free, amc: !!c.amc, amount: num(c.amount, 'yearly maintenance price') });
  // The default material list. Until Grela saves its own, it is the built-in one.
  const startList = () => { const own = setting('list', null), L = own || DEFAULT_LIST.map(([code, qty]) => ({ id: one('SELECT id FROM products WHERE code=? COLLATE NOCASE', code)?.id, qty: qty || null })), ok = new Set(q('SELECT id FROM products WHERE archived=0').map(p => p.id)); return L.filter(x => ok.has(x.id)); };
  const describe = v => text(v, 'description', { max: 600, need: false }) || '';
  function writeProjection(id, b) {
    const pr = get('projections', id, 'projection');
    if (pr.status !== 'draft') fail('Only a draft can be changed. Create a revision instead.', 409);
    const labour = rule(b.labour, LABOUR_METHODS, 'labour'), consultation = rule(b.consultation, CONSULT_METHODS, 'consultation');
    const seen = new Set(), said = new Map(linesOf(pr.id).map(l => [l.product_id, l.description]));
    const lines = (Array.isArray(b.lines) ? b.lines : []).slice(0, 2000).map(l => {
      const p = get('products', l.product_id, 'product');
      if (seen.has(p.id)) fail(`${p.name} is listed twice.`);
      seen.add(p.id);
      const own = l.description === undefined ? said.get(p.id) : l.description;
      return { product_id: p.id, name: p.name, details: p.details, unit: p.unit, category: p.category, description: own == null ? null : describe(own),
        qty: num(l.qty, `count of ${p.name}`, { above: true }), sell: p.selling_price, cost: p.purchase_price };
    });
    const work = b.work ? cleanWork(b.work, b.work.on) : null, stages = b.stages ? cleanStages(b.stages) : pr.stages && JSON.parse(pr.stages), care = b.care ? JSON.stringify(cleanCare(b.care)) : pr.care;
    const head = { work, labour, consultation, handling: num(b.handling, 'handling'), discount: num(b.discount, 'discount'), tax_rate: num(b.tax_rate, 'tax rate', { max: 100 }),
      markup: num(b.markup, 'markup', { max: 1000 }), round_to: num(b.round_to, 'round off'), round_mode: b.round_mode || 'nearest' };
    if (!ROUND_STEPS.includes(head.round_to) || !Object.hasOwn(ROUND_MODES, head.round_mode)) fail('Choose a round off from the list.');
    const t = totals(head, lines, dec());
    ex('DELETE FROM projection_lines WHERE projection_id=?', pr.id);
    for (const l of lines) ex('INSERT INTO projection_lines(projection_id,product_id,name,details,unit,category,qty,sell,cost,description) VALUES(?,?,?,?,?,?,?,?,?,?)',
      pr.id, l.product_id, l.name, l.details, l.unit, l.category, l.qty, l.sell, l.cost, l.description);
    ex('UPDATE projections SET labour=?,consultation=?,handling=?,discount=?,tax_rate=?,markup=?,round_to=?,round_mode=?,notes=?,valid_until=?,totals=?,work=?,stages=?,care=? WHERE id=?',
      JSON.stringify(labour), JSON.stringify(consultation), head.handling, head.discount, head.tax_rate, head.markup, head.round_to, head.round_mode, text(b.notes, 'notes', { max: 3000, need: false }),
      date(b.valid_until, 'expiry date', false), JSON.stringify(t), work && JSON.stringify(work), stages && JSON.stringify(stages), care, pr.id);
    return { id: pr.id, totals: t };
  }
  const newProjection = (project_id, number) => {
    const r = setting('rules', {});
    const start = d => JSON.stringify({ on: false, method: d?.method || 'manual', amount: 0, rate: d?.rate || 0, qty: 0, qty2: 0 });
    return Number(ex(`INSERT INTO projections(project_id,number,labour,consultation,tax_rate,valid_until,totals,created,work,stages) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      project_id, number, start(r.labour), start(r.consultation), company().tax_rate || 0, localDate(company().valid_days || 30), JSON.stringify(totals({}, [])), now(), JSON.stringify({ ...startWork(), on: true }), JSON.stringify(startStages())).lastInsertRowid);
  };
  const saveClient = b => {
    const v = [text(b.name, 'the client name'), text(b.phone, 'phone', { need: false }), text(b.email, 'email', { need: false }), text(b.address, 'address', { need: false })];
    if (b.id) { get('clients', b.id, 'client'); ex('UPDATE clients SET name=?,phone=?,email=?,address=? WHERE id=?', ...v, Number(b.id)); return Number(b.id); }
    return Number(ex('INSERT INTO clients(name,phone,email,address) VALUES(?,?,?,?)', ...v).lastInsertRowid);
  };
  const poLines = b => {
    const seen = new Set();
    return list(b.lines, 'Add at least one item.').map(l => {
      const p = get('products', l.product_id, 'product');
      if (seen.has(p.id)) fail(`${p.name} is listed twice.`); seen.add(p.id);
      return [p.id, num(l.qty, `count of ${p.name}`, { above: true }), num(l.price, `price of ${p.name}`)];
    });
  };
  const putPoLines = (id, rows) => rows.forEach(r => ex('INSERT INTO po_lines(po_id,product_id,qty,price) VALUES(?,?,?,?)', id, ...r));
  const saveUser = b => {
    const name = text(b.name, 'a name'), username = text(b.username, 'a username', { max: 60 });
    if (!ALL.includes(b.role)) fail('Choose a role.');
    const was = b.id ? get('users', b.id, 'user') : null, main = was?.username === ADMIN;
    if (main ? username !== ADMIN || b.role !== 'owner' || b.active === false : username.toLowerCase() === ADMIN) fail(main ? 'The main admin stays as it is. Change the PIN under More.' : 'Choose another username.');
    if (main && b.password) fail('Change the admin PIN under More.');
    if (b.password || !b.id) goodPass(b.password, main);
    const dup = one('SELECT id FROM users WHERE username=?', username);
    if (dup && dup.id !== Number(b.id)) fail('That username is already used.');
    const salt = randomBytes(16).toString('hex');
    if (!b.id) return linkPerson(Number(ex('INSERT INTO users(name,username,role,pass,salt) VALUES(?,?,?,?,?)', name, username, b.role, hash(b.password, salt), salt).lastInsertRowid), name, b.role);
    const u = get('users', b.id, 'user'), active = b.active === false ? 0 : 1;
    if (u.role === 'owner' && (b.role !== 'owner' || !active) && one("SELECT COUNT(*) c FROM users WHERE role='owner' AND active=1 AND id<>?", u.id).c === 0) fail('Keep at least one active owner.');
    ex('UPDATE users SET name=?,username=?,role=?,active=? WHERE id=?', name, username, b.role, active, u.id);
    if (b.password) ex('UPDATE users SET pass=?,salt=? WHERE id=?', hash(b.password, salt), salt, u.id);
    if (b.password || !active) for (const t of ['sessions', 'devices']) ex(`DELETE FROM ${t} WHERE user_id=?`, u.id);
    return linkPerson(u.id, name, b.role);
  };
  const goodPass = (p, pin) => { const s = String(p || ''); if (pin ? !/^\d{6}$/.test(s) : s.length < 8) fail(pin ? 'Use 6 numbers for the PIN.' : 'Use a password with at least 8 characters.'); if (s.length > 200) fail('That password is too long.'); };
  // A project manager holds site cash under their own name.
  const linkPerson = (id, name, role) => { if (role !== 'manager' || one('SELECT 1 x FROM people WHERE user_id=?', id)) return id; const p = one('SELECT * FROM people WHERE name=? COLLATE NOCASE AND user_id IS NULL', name);
    if (p) ex('UPDATE people SET user_id=? WHERE id=?', id, p.id); else ex('INSERT INTO people(name,user_id) VALUES(?,?)', one('SELECT 1 x FROM people WHERE name=? COLLATE NOCASE', name) ? `${name} (${id})` : name, id); return id; };
  const managerOf = (b, u, old = null) => u.role !== 'owner' || b.manager_id === undefined ? old : b.manager_id ? (x => x.active && x.role !== 'sales' ? x.id : fail('Choose an active project manager.'))(get('users', b.manager_id, 'user')) : null;
  const upi = v => { const s = text(v, 'UPI ID', { max: 100, need: false }); if (s && !/^[\w.-]{2,}@[A-Za-z][A-Za-z0-9.-]+$/.test(s)) fail('Enter a UPI ID such as name@bank.'); return s; };
  const saveCompany = b => {
    let decimals;
    const currency = text(b.currency, 'a currency', { max: 3 }).toUpperCase();
    try { decimals = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits; } catch { fail('Enter a 3-letter currency code, such as USD.'); }
    const old = company();
    if (old.currency && old.currency !== currency && one("SELECT COUNT(*) c FROM projections WHERE status<>'draft'").c) fail('The currency cannot change after a projection has been sent.');
    setSetting('company', { name: text(b.name, 'the company name'), phone: text(b.phone, 'phone', { need: false }), email: text(b.email, 'email', { need: false }),
      address: text(b.address, 'address', { need: false }), tax_number: text(b.tax_number, 'tax number', { need: false }), currency, decimals,
      tax_rate: num(b.tax_rate, 'tax rate', { max: 100 }), valid_days: num(b.valid_days || 30, 'days valid', { min: 1, max: 365 }),
      due_days: num(b.due_days || 14, 'days to pay', { max: 365 }), show_service: !!b.show_service, upi: upi(b.upi) });
  };

  // Who paid: nobody named means Grela paid directly.
  const payer = b => { if (!b.person) return null; if (b.mine && Number(b.person) !== b.mine) fail('You can only use your own site cash.', 403); if (b.person !== 'new') return get('people', b.person, 'person').id; const name = text(b.person_name, 'the name of the person', { max: 80 }); return one('SELECT id FROM people WHERE name=? COLLATE NOCASE', name)?.id || Number(ex('INSERT INTO people(name) VALUES(?)', name).lastInsertRowid); };
  const purse = id => {
    const p = get('people', id, 'person'), s = (sql, r = 0) => q(sql, id).reduce((t, x) => t + round(x.n || 0, dec()), r);
    const given = s('SELECT amount n FROM cash WHERE person_id=? AND amount>0'), back = -s('SELECT amount n FROM cash WHERE person_id=? AND amount<0');
    const spent = s('SELECT y.transport+(SELECT COALESCE(SUM(qty*price),0) FROM buy_lines WHERE buy_id=y.id)+(SELECT COALESCE(SUM(cost),0) FROM extras WHERE buy_id=y.id) n FROM buys y WHERE y.person_id=?') + s('SELECT extra+wages_cash*workers*rate n FROM site_days WHERE person_id=?');
    return { ...p, given: round(given, dec()), back: round(back, dec()), spent: round(spent, dec()), left: round(given - back - spent, dec()) };
  };
  const src = (v, old) => ['order', 'near'].includes(v) ? v : old;
  const why = v => Object.hasOwn(EXTRA_WHY, v) ? v : fail('Choose why it is extra.');
  const savePhoto = (project, b64, buy = null) => { const data = Buffer.from(String(b64 || ''), 'base64');
    if (data.length < 100 || data[0] !== 0xff || data[1] !== 0xd8) fail('That photo could not be read.'); if (data.length > 1.9e6) fail('That photo is too large.');
    return Number(ex('INSERT INTO photos(project_id,at,data,buy_id) VALUES(?,?,?,?)', project, now(), data, buy).lastInsertRowid); };
  const addExtra = (project, product, qty, cost, reason, user, buy = null) => Number(ex('INSERT INTO extras(project_id,product_id,qty,cost,reason,buy_id,user,at) VALUES(?,?,?,?,?,?,?,?)', project, product, qty, round(cost, 6), why(reason), buy, user.name, now()).lastInsertRowid);
  // An extra item that is not in the price list yet is added to it.
  const extraProduct = (x, price, user) => { if (user.role !== 'owner') x = { ...x, sell: 0 }; if (x.product_id) return get('products', x.product_id, 'product'); const name = text(x.name, 'the name of the extra item');
    return one('SELECT * FROM products WHERE name=? COLLATE NOCASE', name) || get('products', A.product_save[1]({ name, category: x.category, unit: x.unit, purchase_price: price, selling_price: x.sell, source: 'near' }, user).id, 'product'); };
  // When the client approves an extra bill, what is already on site moves onto its lines, with its real cost.
  const settleExtras = id => { for (const x of q('SELECT * FROM extras WHERE projection_id=?', id)) {
    const l = one('SELECT * FROM projection_lines WHERE projection_id=? AND product_id=?', id, x.product_id), n = l ? Math.min(extraLeft(x), need(l).left) : 0; if (n <= EPS) continue; const cost = x.cost / x.qty * n;
    ex(x.buy_id ? 'UPDATE projection_lines SET bought=bought+?,bought_cost=bought_cost+? WHERE id=?' : 'UPDATE projection_lines SET issued=issued+?,issued_cost=issued_cost+? WHERE id=?', n, cost, l.id); ex('UPDATE extras SET settled=? WHERE id=?', round(x.settled + n, 4), x.id); } };
  // First suggestion: products usually bought near the site go on the buy list for whatever the store does not have.
  const planNear = id => { const st = new Map(stock().map(p => [p.id, p])); for (const l of linesOf(id)) { const p = st.get(l.product_id), miss = p.source === 'near' ? round(need(l).left - Math.max(0, p.available), 4) : 0; if (miss > EPS) ex('UPDATE projection_lines SET near=? WHERE id=?', round(l.bought + miss, 4), l.id); } };

  // owner is the admin and does everything. sales makes projections. manager works only on the projects they handle.
  const ALL = ['owner', 'manager', 'sales'], SALES = ['owner', 'sales'], SITE = ['owner', 'manager'], OWNER = ['owner'];
  const A = {
    client_save: [SALES, b => ({ id: saveClient(b) })],
    project_create: [SALES, (b, u) => {
      const name = text(b.name, 'the project name');
      const client = b.client_id ? get('clients', b.client_id, 'client').id : saveClient(b.client || {});
      const id = Number(ex('INSERT INTO projects(name,client_id,site,manager_id,created) VALUES(?,?,?,?,?)', name, client, text(b.site, 'site', { need: false }), managerOf(b, u), now()).lastInsertRowid);
      return { id, projection_id: newProjection(id, next('FP')) };
    }],
    project_save: [SALES, (b, u) => { const p = get('projects', b.id, 'project');
      ex('UPDATE projects SET name=?,site=?,client_id=?,manager_id=? WHERE id=?', text(b.name, 'the project name'), text(b.site, 'site', { need: false }), get('clients', b.client_id, 'client').id, managerOf(b, u, p.manager_id), p.id); }],
    project_manager: [OWNER, (b, u) => { const p = get('projects', b.id, 'project'); ex('UPDATE projects SET manager_id=? WHERE id=?', managerOf({ manager_id: b.manager_id || null }, u), p.id); }],
    projection_create: [SALES, b => ({ id: newProjection(get('projects', b.project_id, 'project').id, next('FP')) })],
    projection_save: [SALES, b => writeProjection(b.id, b)],
    projection_delete: [SALES, b => { const p = get('projections', b.id, 'projection'); if (p.status !== 'draft') fail('Only a draft can be deleted.'); ex('UPDATE extras SET projection_id=NULL WHERE projection_id=?', p.id); ex('DELETE FROM projections WHERE id=?', p.id); }],
    projection_send: [SALES, b => {
      const p = parse(get('projections', b.id, 'projection'));
      if (p.status !== 'draft') fail('This projection was already issued.', 409);
      writeProjection(p.id, { ...p, stages: p.stages || startStages(), care: p.extra ? null : p.care || DEFAULT_CARE, lines: linesOf(p.id) });
      if (parse(get('projections', p.id, 'projection')).totals.total <= 0) fail('Add items or a service charge first.');
      ex('UPDATE projection_lines SET description=(SELECT description FROM products WHERE id=product_id) WHERE projection_id=? AND description IS NULL', p.id);
      ex("UPDATE projections SET status='sent',sent_at=?,followup=? WHERE id=?", now(), localDate(3), p.id);
    }],
    projection_revise: [SALES, b => {
      const p = parse(get('projections', b.id, 'projection'));
      if (!['sent', 'rejected'].includes(p.status)) fail('Only an issued or declined projection can be revised.', 409);
      const [base, r] = p.number.split('-R');
      let v = Number(r || 1) + 1; while (one('SELECT 1 x FROM projections WHERE number=?', `${base}-R${v}`)) v++;
      const id = newProjection(p.project_id, `${base}-R${v}`);
      const keep = linesOf(p.id).map(l => ({ ...l, description: l.description || null }));
      writeProjection(id, { ...p, lines: keep, valid_until: localDate(company().valid_days || 30) });
      ex('UPDATE projections SET extra=? WHERE id=?', p.extra, id); ex('UPDATE extras SET projection_id=? WHERE projection_id=? AND settled=0', id, p.id);
      ex("UPDATE projections SET status='replaced' WHERE id=?", p.id);
      return { id };
    }],
    projection_decide: [SALES, b => {
      const p = get('projections', b.id, 'projection');
      if (p.status !== 'sent') fail('Only an issued projection can be approved or declined.', 409);
      if (b.approve) { settleExtras(p.id); planNear(p.id); }
      ex('UPDATE projections SET status=?,decided_at=?,decided_by=?,decided_how=? WHERE id=?', b.approve ? 'approved' : 'rejected', now(), text(b.by, 'the name', { need: false }), text(b.how, 'how they answered', { need: false }), p.id);
    }],
    projection_followup: [SALES, b => { const p = get('projections', b.id, 'projection'); if (p.status !== 'sent') fail('This projection is not waiting for an answer.', 409); ex('UPDATE projections SET followup=? WHERE id=?', date(b.date, 'reminder date'), p.id); }],
    // Site work.
    site_save: [SITE, (b, u) => {
      const pr = running(b.project_id), v = [date(b.date || localDate(), 'date'), num(b.workers, 'workers', { max: 10000 }), num(b.rate, 'rate per worker'), num(b.extra, 'other costs'), text(b.extra_note, 'what the cost was for', { need: false }), text(b.note, 'the work note', { max: 2000, need: false }), payer(b), 0]; v[7] = v[6] && b.wages_cash ? 1 : 0;
      if (v[0] > localDate(1)) fail('Site work cannot be recorded for a future date.');
      if (!v[1] && !v[3] && !v[5]) fail('Enter the workers, a cost or a note.');
      if (b.id) { const d = get('site_days', b.id, 'entry'); if (d.project_id !== pr.id) fail('That entry belongs to another project.'); ex('UPDATE site_days SET date=?,workers=?,rate=?,extra=?,extra_note=?,note=?,person_id=?,wages_cash=? WHERE id=?', ...v, d.id); return { id: d.id }; }
      return { id: Number(ex('INSERT INTO site_days(date,workers,rate,extra,extra_note,note,person_id,wages_cash,project_id,user,at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', ...v, pr.id, u.name, now()).lastInsertRowid) };
    }],
    site_delete: [SITE, b => { ex('DELETE FROM site_days WHERE id=?', get('site_days', b.id, 'entry').id); }],
    photo_add: [SITE, b => ({ id: savePhoto(get('projects', b.project_id, 'project').id, b.data) })],
    photo_delete: [SITE, b => { ex('DELETE FROM photos WHERE id=?', get('photos', b.id, 'photo').id); }],
    booking_save: [SITE, b => {
      const pr = running(b.project_id), team = text(b.team, 'the team', { max: 80 }), start = date(b.start, 'start date'), end = date(b.end || b.start, 'end date'); if (end < start) fail('The last day must be on or after the first day.');
      const clash = one('SELECT b.*, p.name project FROM bookings b JOIN projects p ON p.id=b.project_id WHERE b.team=? COLLATE NOCASE AND b.start<=? AND b.end>=? AND b.id<>?', team, end, start, Number(b.id) || 0);
      if (clash && !b.overlap) fail(`${team} is already at ${clash.project} on some of these days. Turn on “Book anyway” if that is right.`, 409);
      const v = [team, start, end, text(b.note, 'note', { need: false })];
      if (b.id) { ex('UPDATE bookings SET team=?,start=?,end=?,note=? WHERE id=?', ...v, get('bookings', b.id, 'booking').id); return { id: Number(b.id) }; }
      return { id: Number(ex('INSERT INTO bookings(team,start,end,note,project_id) VALUES(?,?,?,?,?)', ...v, pr.id).lastInsertRowid) };
    }],
    booking_delete: [SITE, b => { ex('DELETE FROM bookings WHERE id=?', get('bookings', b.id, 'booking').id); }],
    // After the work is finished.
    handover: [SITE, b => {
      const pr = running(b.project_id), day = date(b.date || localDate(), 'handover date'), months = num(b.warranty, 'warranty months', { max: 240 }), free = b.free === undefined ? Number(b.visits) > 0 : !!b.free; if (months % 1) fail('Use a whole number of months.');
      const until = months ? addDays(addMonths(day, months), -1) : null; ex('UPDATE projects SET handover=?,warranty_until=? WHERE id=?', day, until, pr.id);
      // Visits that were moved by hand keep their dates, unless the commissioning date changes. Finished ones always stay.
      if (free && pr.handover === day && one('SELECT 1 x FROM visits WHERE project_id=? AND contract_id IS NULL AND step>0', pr.id)) return;
      ex('DELETE FROM visits WHERE project_id=? AND contract_id IS NULL AND done IS NULL AND step IS NOT NULL', pr.id); if (!free) return;
      const been = new Set(q('SELECT step FROM visits WHERE project_id=? AND contract_id IS NULL AND step>0', pr.id).map(v => v.step));
      careDates(day, FREE_CARE).forEach((d, i) => { if (!been.has(i + 1)) ex('INSERT INTO visits(project_id,due,step) VALUES(?,?,?)', pr.id, d, i + 1); });
    }],
    handover_undo: [OWNER, b => { const pr = get('projects', b.id, 'project'); if (!pr.handover) fail('This project was not handed over.'); if (one("SELECT COUNT(*) c FROM contracts WHERE project_id=? AND status='active'", pr.id).c) fail('Stop its maintenance contract first.');
      ex('DELETE FROM visits WHERE project_id=? AND contract_id IS NULL AND done IS NULL', pr.id); ex('UPDATE projects SET handover=NULL,warranty_until=NULL WHERE id=?', pr.id); }],
    visit_save: [SITE, b => { const v = [date(b.due, 'visit date'), text(b.note, 'note', { max: 1000, need: false })];
      if (b.id) { const x = get('visits', b.id, 'visit'); ex('UPDATE visits SET due=?,note=? WHERE id=?', ...v, x.id); return { id: x.id }; } return { id: Number(ex('INSERT INTO visits(due,note,project_id) VALUES(?,?,?)', ...v, running(b.project_id).id).lastInsertRowid) }; }],
    visit_done: [SITE, b => { const x = get('visits', b.id, 'visit'); ex('UPDATE visits SET done=?,note=? WHERE id=?', date(b.date || localDate(), 'visit date'), text(b.note, 'note', { max: 1000, need: false }), x.id); }],
    visit_delete: [SITE, b => { ex('DELETE FROM visits WHERE id=?', get('visits', b.id, 'visit').id); }],
    contract_save: [OWNER, b => {
      const pr = running(b.project_id), start = date(b.start, 'start date'), end = addDays(addMonths(start, 12), -1), amount = round(num(b.amount, 'yearly amount', { above: true }), dec());
      if (one("SELECT 1 x FROM contracts WHERE project_id=? AND status='active' AND start<=? AND end>=?", pr.id, end, start)) fail('This project already has a maintenance contract in that time.');
      const id = Number(ex('INSERT INTO contracts(project_id,start,end,amount,tax_rate,created) VALUES(?,?,?,?,?,?)', pr.id, start, end, amount, company().tax_rate || 0, now()).lastInsertRowid);
      careDates(start, YEAR_CARE).forEach((d, i) => ex('INSERT INTO visits(project_id,contract_id,due,step) VALUES(?,?,?,?)', pr.id, id, d, i + 1)); return { id };
    }],
    contract_invoice: [OWNER, b => {
      const c = get('contracts', b.id, 'contract'); if (c.status !== 'active') fail('This contract was stopped.'); if (one("SELECT 1 x FROM invoices WHERE contract_id=? AND status='issued'", c.id)) fail('This contract is already invoiced.', 409);
      const p = approved(c.project_id), tax = round(c.amount * c.tax_rate / 100, dec()), issued = localDate();
      return { id: Number(ex('INSERT INTO invoices(number,projection_id,contract_id,label,total,tax,billed_before,issued,due) VALUES(?,?,?,?,?,?,0,?,?)', next('INV'), p.id, c.id, 'Yearly maintenance (AMC)', round(c.amount + tax, dec()), tax, issued, localDate(company().due_days ?? 14)).lastInsertRowid) };
    }],
    contract_stop: [OWNER, b => { const c = get('contracts', b.id, 'contract'); if (c.status !== 'active') fail('This contract was already stopped.', 409); ex("UPDATE contracts SET status='stopped' WHERE id=?", c.id); ex('DELETE FROM visits WHERE contract_id=? AND done IS NULL', c.id); }],
    projection_cancel: [OWNER, b => {
      const p = get('projections', b.id, 'projection');
      if (p.status !== 'approved') fail('Only an approved projection can be cancelled.', 409);
      if (linesOf(p.id).some(l => l.issued > EPS || l.bought > EPS)) fail('Return the materials from site first.');
      if (one("SELECT 1 x FROM invoices WHERE projection_id=? AND status='issued'", p.id)) fail('Void its invoices first.');
      const only = one("SELECT COUNT(*) c FROM projections WHERE project_id=? AND status='approved'", p.project_id).c === 1;
      if (only && (get('projects', p.project_id, 'project').handover || one("SELECT 1 x FROM contracts WHERE project_id=? AND status='active'", p.project_id))) fail('This project was handed over. Undo the handover and stop its maintenance first.');
      ex("UPDATE projections SET status='rejected' WHERE id=?", p.id);
    }],
    issue: [SITE, (b, u) => {
      const p = get('projections', b.id, 'projection');
      if (p.status !== 'approved') fail('Materials can only move for an approved projection.');
      const back = !!b.back;
      for (const x of list(b.lines, 'Enter a count for at least one item.')) {
        const l = get('projection_lines', x.id, 'item'); if (l.projection_id !== p.id) fail('That item belongs to another projection.');
        const qty = num(x.qty, `count of ${l.name}`, { above: true });
        if (back) {
          if (qty > l.issued + EPS) fail(`Only ${l.issued} ${l.unit} of ${l.name} went to site.`);
          const unit = l.issued_cost / l.issued;
          move(l.product_id, 'returned', qty, unit, u, p.number);
          ex('UPDATE projection_lines SET issued=?,issued_cost=? WHERE id=?', round(l.issued - qty, 4), round(l.issued_cost - unit * qty, 6), l.id);
        } else {
          const left = need(l).left; if (qty > left + EPS) fail(`Only ${left} ${l.unit} of ${l.name} still to send.`);
          const cost = get('products', l.product_id, 'product').purchase_price;
          move(l.product_id, 'issued', -qty, cost, u, p.number);
          ex('UPDATE projection_lines SET issued=?,issued_cost=? WHERE id=?', round(l.issued + qty, 4), round(l.issued_cost + cost * qty, 6), l.id);
        }
      }
    }],
    // Where the materials of an approved projection come from. What is not bought near the site comes from the store, or joins the suggested order.
    plan_save: [SITE, b => {
      const p = get('projections', b.id, 'projection'); if (p.status !== 'approved') fail('Only an approved projection has a materials plan.', 409);
      for (const x of list(b.lines, 'There is nothing left to plan.')) {
        const l = get('projection_lines', x.id, 'item'); if (l.projection_id !== p.id) fail('That item belongs to another projection.');
        const qty = num(x.near, `count of ${l.name}`), left = need(l).left; if (qty > left + EPS) fail(`Only ${left} ${l.unit} of ${l.name} still needed.`);
        ex('UPDATE projection_lines SET near=? WHERE id=?', round(l.bought + qty, 4), l.id);
        if (b.remember && (qty > 0 || x.short)) ex('UPDATE products SET source=? WHERE id=?', qty > 0 ? 'near' : 'order', l.product_id);
      }
      ex('UPDATE projections SET planned=1 WHERE id=?', p.id);
    }],
    // A purchase near the site goes straight to the project. The store count does not change.
    buy_save: [SITE, (b, u) => {
      const pr = running(b.project_id), day = date(b.date || localDate(), 'date'), lines = Array.isArray(b.lines) ? b.lines : [], more = Array.isArray(b.extras) ? b.extras : [];
      if (day > localDate(1)) fail('A purchase cannot have a future date.'); if (!lines.length && !more.length) fail('Enter a count for at least one item.'); if (lines.length + more.length > 500) fail('That is too many items for one purchase.');
      const id = Number(ex('INSERT INTO buys(project_id,shop,date,transport,person_id,user,at) VALUES(?,?,?,?,?,?,?)', pr.id, text(b.shop, 'the shop name', { max: 120 }), day, num(b.transport, 'transport'), payer(b), u.name, now()).lastInsertRowid), seen = new Set();
      for (const x of lines) {
        const l = get('projection_lines', x.id, 'item'), p = get('projections', l.projection_id, 'projection'); if (p.project_id !== pr.id || p.status !== 'approved') fail('That item belongs to another project.'); if (seen.has(l.id)) fail(`${l.name} is listed twice.`); seen.add(l.id);
        const qty = num(x.qty, `count of ${l.name}`, { above: true }), price = num(x.price, `price of ${l.name}`, { above: true });
        ex('UPDATE projection_lines SET bought=?,bought_cost=? WHERE id=?', round(l.bought + qty, 4), round(l.bought_cost + qty * price, 6), l.id); ex('INSERT INTO buy_lines(buy_id,line_id,product_id,qty,price) VALUES(?,?,?,?,?)', id, l.id, l.product_id, qty, price);
      }
      for (const x of more) { const price = num(x.price, 'price of the extra item', { above: true }), p = extraProduct(x, price, u), qty = num(x.qty, `count of ${p.name}`, { above: true }); addExtra(pr.id, p.id, qty, qty * price, x.reason, u, id); }
      if (b.bill) savePhoto(pr.id, b.bill, id);
      return { id };
    }],
    buy_paid: [SITE, b => { const y = get('buys', b.id, 'purchase'); ex('UPDATE buys SET person_id=? WHERE id=?', payer(b), y.id); }],
    // Cash held by the people on site: given is positive, returned is negative. What they spend comes from purchases and site days.
    cash_save: [OWNER, (b, u) => {
      const old = b.id ? get('cash', b.id, 'entry') : null, person = old ? old.person_id : payer(b) || fail('Choose the person.'), amount = round(num(b.amount, 'amount', { above: true }), dec()), day = date(b.date || localDate(), 'date'), back = !!b.back;
      if (day > localDate(1)) fail('Cash cannot be recorded for a future date.');
      const x = purse(person), left = round(x.left - (old?.amount || 0), dec()); if (back && amount > left + EPS) fail(left > 0 ? `${x.name} has only ${left} left.` : `${x.name} has no cash left to return.`);
      const v = [day, back ? -amount : amount, text(b.note, 'note', { need: false })];
      if (old) { ex('UPDATE cash SET date=?,amount=?,note=? WHERE id=?', ...v, old.id); return { id: old.id, person_id: person }; }
      return { id: Number(ex('INSERT INTO cash(date,amount,note,person_id,user,at) VALUES(?,?,?,?,?,?)', ...v, person, u.name, now()).lastInsertRowid), person_id: person };
    }],
    cash_delete: [OWNER, b => { ex('DELETE FROM cash WHERE id=?', get('cash', b.id, 'entry').id); }],
    // Income and expenses that belong to no project, like rent and office salaries.
    entry_save: [OWNER, (b, u) => {
      const old = b.id ? get('entries', b.id, 'entry') : null, kind = old ? old.kind : b.kind === 'in' ? 'in' : 'out', day = date(b.date || localDate(), 'date'), amount = round(num(b.amount, 'amount', { above: true }), dec()); if (!ENTRY_TYPES[kind].includes(b.type)) fail('Choose what it is for.');
      if (day > localDate(1)) fail('The date cannot be in the future.'); if (amount <= 0) fail('Enter an amount.'); const v = [b.type, day, amount, text(b.note, 'note', { need: false })];
      if (old) { ex('UPDATE entries SET type=?,date=?,amount=?,note=? WHERE id=?', ...v, old.id); return { id: old.id }; }
      return { id: Number(ex('INSERT INTO entries(type,date,amount,note,kind,user,at) VALUES(?,?,?,?,?,?,?)', ...v, kind, u.name, now()).lastInsertRowid) };
    }],
    entry_delete: [OWNER, b => { ex('DELETE FROM entries WHERE id=?', get('entries', b.id, 'entry').id); }],
    person_save: [OWNER, b => { const p = get('people', b.id, 'person'), name = text(b.name, 'the name', { max: 80 }), same = one('SELECT id FROM people WHERE name=? COLLATE NOCASE', name); if (same && same.id !== p.id) fail(`${name} is already on the list.`); ex('UPDATE people SET name=?,phone=? WHERE id=?', name, text(b.phone, 'phone', { need: false, max: 40 }), p.id); }],
    person_delete: [OWNER, b => { const p = get('people', b.id, 'person'); if (['cash', 'buys', 'site_days'].some(t => one(`SELECT id FROM ${t} WHERE person_id=?`, p.id))) fail(`${p.name} has cash records, so this name cannot be deleted.`); ex('DELETE FROM people WHERE id=?', p.id); }],
    buy_delete: [SITE, b => {
      const y = get('buys', b.id, 'purchase'), L = q('SELECT b.qty q, b.price, l.* FROM buy_lines b JOIN projection_lines l ON l.id=b.line_id WHERE b.buy_id=?', y.id);
      if (L.some(l => l.spare > EPS || l.bought < l.q - EPS) || q('SELECT * FROM extras WHERE buy_id=?', y.id).some(x => x.settled || x.returned || x.projection_id)) fail('Some of these items were already returned or billed, so this purchase cannot be deleted.');
      for (const l of L) ex('UPDATE projection_lines SET bought=?,bought_cost=? WHERE id=?', round(l.bought - l.q, 4), Math.max(0, round(l.bought_cost - l.q * l.price, 6)), l.id);
      for (const t of ['photos', 'extras', 'buy_lines']) ex(`DELETE FROM ${t} WHERE buy_id=?`, y.id); ex('DELETE FROM buys WHERE id=?', y.id);
    }],
    extra_store: [SITE, (b, u) => { const pr = running(b.project_id), p = get('products', b.product_id, 'product'), qty = num(b.qty, `count of ${p.name}`, { above: true });
      move(p.id, 'issued', -qty, p.purchase_price, u, pr.name, 'Extra item'); return { id: addExtra(pr.id, p.id, qty, qty * p.purchase_price, b.reason, u) }; }],
    extra_reason: [SITE, b => { const x = get('extras', b.id, 'extra item'); if (x.projection_id) fail('This item is already on an extra bill.', 409); ex('UPDATE extras SET reason=? WHERE id=?', why(b.reason), x.id); }],
    // Items the client asked for become their own projection, so the client approves them before they are invoiced.
    extra_bill: [OWNER, b => {
      const pr = running(b.project_id), X = q("SELECT * FROM extras WHERE project_id=? AND reason='client' AND projection_id IS NULL", pr.id).filter(x => extraLeft(x) > 0); if (!X.length) fail('There are no extra items to bill.');
      const sum = new Map(); for (const x of X) sum.set(x.product_id, round((sum.get(x.product_id) || 0) + extraLeft(x), 4));
      for (const k of sum.keys()) { const p = get('products', k, 'product'); if (!(p.selling_price > 0)) fail(`Add a selling price for ${p.name} in Inventory first.`); }
      const id = newProjection(pr.id, next('FP')), p = parse(get('projections', id, 'projection'));
      writeProjection(id, { ...p, tax_rate: approved(pr.id).tax_rate, stages: [{ label: 'Extra items', pct: 100, when: 'approved' }], lines: [...sum].map(([product_id, qty]) => ({ product_id, qty })) });
      ex('UPDATE projections SET extra=1 WHERE id=?', id); for (const x of X) ex('UPDATE extras SET projection_id=? WHERE id=?', id, x.id); return { id };
    }],
    // Materials coming back from the site. `later` means the project still needs them; otherwise they are leftovers.
    site_return: [SITE, (b, u) => {
      const pr = running(b.project_id), lines = Array.isArray(b.lines) ? b.lines : [], more = Array.isArray(b.extras) ? b.extras : []; if (!lines.length && !more.length) fail('Enter a count for at least one item.');
      for (const x of lines) {
        const l = get('projection_lines', x.id, 'item'); if (get('projections', l.projection_id, 'projection').project_id !== pr.id) fail('That item belongs to another project.');
        const qty = num(x.qty, `count of ${l.name}`, { above: true }), was = need(l); if (qty > was.onSite + EPS) fail(`Only ${was.onSite} ${l.unit} of ${l.name} went to site.`);
        const a = Math.min(qty, l.issued), c = round(qty - a, 4), ua = l.issued ? l.issued_cost / l.issued : 0, uc = l.bought ? l.bought_cost / l.bought : 0;
        if (a > EPS) move(l.product_id, 'returned', a, ua, u, pr.name); if (c > EPS) move(l.product_id, 'returned', c, uc, u, pr.name);
        const issued = round(l.issued - a, 4), bought = round(l.bought - c, 4);
        ex('UPDATE projection_lines SET issued=?,issued_cost=?,bought=?,bought_cost=?,near=?,spare=? WHERE id=?', issued, round(l.issued_cost - ua * a, 6), bought, round(l.bought_cost - uc * c, 6), Math.max(0, round(l.near - c, 4)), b.later ? l.spare : Math.max(0, round(l.qty - issued - bought - was.left, 4)), l.id);
      }
      for (const y of more) { const x = get('extras', y.id, 'extra item'), p = get('products', x.product_id, 'product'); if (x.project_id !== pr.id) fail('That item belongs to another project.'); if (x.projection_id && get('projections', x.projection_id, 'projection').status !== 'rejected') fail(`${p.name} is on an extra bill. Change or delete that bill first.`);
        const qty = num(y.qty, `count of ${p.name}`, { above: true }); if (qty > extraLeft(x) + EPS) fail(`Only ${extraLeft(x)} ${p.unit} of extra ${p.name} went to site.`); move(p.id, 'returned', qty, x.cost / x.qty, u, pr.name); ex('UPDATE extras SET returned=? WHERE id=?', round(x.returned + qty, 4), x.id); }
    }],
    product_save: [OWNER, (b, u) => {
      // Electrical items have their own section in the app. On the projection they count under plumbing and structure.
      const section = b.category === 'electrical' ? 'electrical' : ''; if (section) b = { ...b, category: 'plumbing' };
      if (!['irrigation', 'plumbing'].includes(b.category)) fail('Choose a category.');
      const sup = b.supplier_id ? get('suppliers', b.supplier_id, 'supplier').id : null;
      const v = [text(b.name, 'the product name'), text(b.code, 'code', { need: false }), text(b.details, 'details', { need: false }), text(b.unit || 'pcs', 'unit', { max: 20 }),
        b.category, num(b.selling_price, 'selling price'), num(b.min_stock, 'low stock level'), sup];
      const code = v[1], dup = code && one('SELECT id FROM products WHERE code=? COLLATE NOCASE', code);
      if (dup && dup.id !== Number(b.id)) fail(`Code ${code} is already used.`);
      const cost = num(b.purchase_price, 'purchase price');
      if (b.id) {
        const p = get('products', b.id, 'product');
        ex('UPDATE products SET name=?,code=?,details=?,unit=?,category=?,selling_price=?,min_stock=?,supplier_id=?,purchase_price=?,archived=?,source=?,section=?,description=? WHERE id=?', ...v, cost, b.archived ? 1 : 0, src(b.source, p.source), section, b.description === undefined ? p.description : describe(b.description), p.id);
        return { id: p.id };
      }
      const id = Number(ex('INSERT INTO products(name,code,details,unit,category,selling_price,min_stock,supplier_id,purchase_price,source,section,description) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', ...v, cost, src(b.source, 'order'), section, describe(b.description)).lastInsertRowid);
      const open = num(b.on_hand, 'stock count'); if (open) move(id, 'opening', open, cost, u);
      return { id };
    }],
    product_describe: [OWNER, b => { ex('UPDATE products SET description=? WHERE id=?', describe(b.description), get('products', b.id, 'product').id); }],
    products_import: [OWNER, (b, u) => {
      let added = 0, updated = 0, skipped = 0;
      for (const [i, r] of list(b.rows, 'The file has no products.').entries()) {
        try {
          const cat = String(r.category || '').toLowerCase();
          const row = { ...r, category: cat.startsWith('irr') ? 'irrigation' : cat.startsWith('plu') ? 'plumbing' : cat.startsWith('ele') ? 'electrical' : '' };
          const old = (r.code && one('SELECT * FROM products WHERE code=? COLLATE NOCASE', String(r.code))) || one('SELECT * FROM products WHERE name=? COLLATE NOCASE', String(r.name || ''));
          if (old) { const given = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== '' && v != null)); A.product_save[1]({ ...old, category: old.section || old.category, ...given, ...(b.update && r.code && { code: old.code }), id: old.id, supplier_id: old.supplier_id }, u); updated++; }
          else if (b.update) skipped++;
          else { A.product_save[1]({ ...row, id: null, supplier_id: null }, u); added++; }
        } catch (e) { if (e instanceof Oops) fail(`Row ${i + 2}: ${e.message} Nothing was imported.`); throw e; }
      }
      if (b.update && !updated) fail('None of these products are in your inventory. Nothing was imported.');
      return b.update ? { added, updated, skipped } : { added, updated };
    }],
    stock_adjust: [OWNER, (b, u) => {
      const p = get('products', b.id, 'product'), qty = num(b.qty, 'count');
      if (b.kind === 'damaged') { if (!qty) fail('Enter how many were damaged.'); move(p.id, 'damaged', -qty, p.purchase_price, u, null, text(b.note, 'note', { need: false })); }
      else { const d = round(qty - p.on_hand, 4); if (!d) fail('That is already the stock count.'); move(p.id, 'counted', d, p.purchase_price, u, null, text(b.note, 'note', { need: false })); }
    }],
    // A removed supplier is only hidden, so old orders and prices keep the name and it can come back.
    supplier_remove: [OWNER, b => {
      const s = get('suppliers', b.id, 'supplier'), o = one("SELECT number FROM purchase_orders WHERE supplier_id=? AND status IN('ordered','partial')", s.id);
      if (o) fail(`${o.number} from ${s.name} is still on the way. Receive or cancel it first.`); ex('UPDATE suppliers SET archived=1 WHERE id=?', s.id);
    }],
    supplier_back: [OWNER, b => { ex('UPDATE suppliers SET archived=0 WHERE id=?', get('suppliers', b.id, 'supplier').id); }],
    supplier_save: [OWNER, b => {
      const v = [text(b.name, 'the supplier name'), text(b.phone, 'phone', { need: false }), text(b.email, 'email', { need: false }), text(b.note, 'note', { need: false })];
      const same = one('SELECT * FROM suppliers WHERE name=? COLLATE NOCASE AND id<>?', v[0], Number(b.id) || 0);
      if (same && !(b.id && get('suppliers', b.id, 'supplier').name === v[0])) fail(same.archived ? `${same.name} was removed before. Bring it back from the Removed list.` : `${same.name} is already in your suppliers.`);
      if (b.id) { get('suppliers', b.id, 'supplier'); ex('UPDATE suppliers SET name=?,phone=?,email=?,note=? WHERE id=?', ...v, Number(b.id)); return { id: Number(b.id) }; }
      return { id: Number(ex('INSERT INTO suppliers(name,phone,email,note) VALUES(?,?,?,?)', ...v).lastInsertRowid) };
    }],
    po_save: [OWNER, b => {
      const rows = poLines(b), sup = b.supplier_id ? get('suppliers', b.supplier_id, 'supplier').id : null, exp = date(b.expected, 'delivery date', false), note = text(b.note, 'note', { max: 1000, need: false });
      let id = Number(b.id);
      if (id) {
        if (get('purchase_orders', id, 'purchase order').status !== 'draft') fail('Only a draft order can be changed.', 409);
        ex('UPDATE purchase_orders SET supplier_id=?,expected=?,note=? WHERE id=?', sup, exp, note, id); ex('DELETE FROM po_lines WHERE po_id=?', id);
      } else id = Number(ex('INSERT INTO purchase_orders(number,supplier_id,expected,note,created) VALUES(?,?,?,?,?)', next('PO'), sup, exp, note, now()).lastInsertRowid);
      putPoLines(id, rows); return { id };
    }],
    po_suggest: [OWNER, () => {
      const groups = new Map();
      for (const p of suggestions()) { const k = p.supplier_id && !get('suppliers', p.supplier_id, 'supplier').archived ? p.supplier_id : 0; groups.set(k, [...(groups.get(k) || []), { product_id: p.id, qty: p.order, price: p.purchase_price }]); }
      if (!groups.size) fail('Nothing needs ordering right now.');
      return { ids: [...groups].map(([supplier_id, lines]) => A.po_save[1]({ supplier_id: supplier_id || null, lines }).id) };
    }],
    po_order: [OWNER, b => { const o = get('purchase_orders', b.id, 'purchase order'); if (o.status !== 'draft') fail('This order was already placed.', 409);
      if (!o.supplier_id) fail('Choose a supplier first.'); if (get('suppliers', o.supplier_id, 'supplier').archived) fail('This supplier was removed. Choose another one, or bring it back.'); ex("UPDATE purchase_orders SET status='ordered' WHERE id=?", o.id); }],
    po_receive: [OWNER, (b, u) => {
      const o = get('purchase_orders', b.id, 'purchase order'); if (!['ordered', 'partial'].includes(o.status)) fail('Place the order before receiving goods.', 409);
      const transport = num(b.transport, 'transport');
      const come = list(b.lines, 'Enter a count for at least one item.').map(x => {
        const l = get('po_lines', x.id, 'item'); if (l.po_id !== o.id) fail('That item belongs to another order.');
        const qty = num(x.qty, 'count received', { above: true }), price = num(x.price ?? l.price, 'price');
        if (qty > l.qty - l.received + EPS) fail('You cannot receive more than was ordered.');
        return { l, qty, price };
      });
      if (new Set(come.map(x => x.l.id)).size !== come.length) fail('An item is listed twice.');
      const landed = shareTransport(come, transport);
      come.forEach(({ l, qty, price }, i) => { move(l.product_id, 'received', qty, landed[i], u, o.number); ex('UPDATE po_lines SET received=?,price=? WHERE id=?', round(l.received + qty, 4), price, l.id); });
      ex('UPDATE purchase_orders SET transport=transport+? WHERE id=?', transport, o.id);
      const left = one('SELECT COUNT(*) c FROM po_lines WHERE po_id=? AND qty-received>1e-6', o.id).c;
      ex('UPDATE purchase_orders SET status=? WHERE id=?', left ? 'partial' : 'received', o.id);
    }],
    po_close: [OWNER, b => { const o = get('purchase_orders', b.id, 'purchase order'); if (['received', 'closed', 'cancelled'].includes(o.status)) fail('This order is already finished.', 409);
      ex('UPDATE purchase_orders SET status=? WHERE id=?', o.status === 'partial' ? 'closed' : 'cancelled', o.id); }],
    invoice_create: [OWNER, b => {
      const p = parse(get('projections', b.projection_id, 'projection')); if (p.status !== 'approved') fail('Only an approved projection can be invoiced.');
      const before = billed(p.id), left = round(p.totals.total - before, dec()), total = round(num(b.amount, 'invoice amount', { above: true }), dec());
      if (total <= 0) fail('Enter an amount.'); if (total > left + EPS) fail(`Only ${left} is left to invoice.`);
      const taxed = one("SELECT COALESCE(SUM(tax),0) t FROM invoices WHERE projection_id=? AND contract_id IS NULL AND status='issued'", p.id).t;
      const tax = Math.abs(total - left) < EPS ? round(p.totals.tax - taxed, dec()) : round(p.totals.total ? total * p.totals.tax / p.totals.total : 0, dec());
      const issued = date(b.issued || localDate(), 'invoice date'), due = date(b.due || localDate(company().due_days ?? 14), 'due date'); if (due < issued) fail('The due date must be on or after the invoice date.');
      return { id: Number(ex('INSERT INTO invoices(number,projection_id,label,total,tax,billed_before,issued,due) VALUES(?,?,?,?,?,?,?,?)', next('INV'), p.id, text(b.label, 'what the invoice is for'), total, tax, before, issued, due).lastInsertRowid) };
    }],
    invoice_void: [OWNER, b => { const i = get('invoices', b.id, 'invoice'); if (i.status !== 'issued') fail('This invoice is already void.', 409);
      if (one('SELECT COUNT(*) c FROM payments WHERE invoice_id=?', i.id).c) fail('This invoice has payments, so it cannot be voided.'); ex("UPDATE invoices SET status='void' WHERE id=?", i.id); }],
    payment_add: [OWNER, b => { const i = get('invoices', b.invoice_id, 'invoice'); if (i.status !== 'issued') fail('This invoice is void.');
      const paid = one('SELECT COALESCE(SUM(amount),0) t FROM payments WHERE invoice_id=?', i.id).t, left = round(i.total - paid, dec()), amount = round(num(b.amount, 'payment', { above: true }), dec());
      if (amount <= 0) fail('Enter an amount.'); if (amount > left + EPS) fail(`Only ${left} is still to be paid.`);
      ex('INSERT INTO payments(invoice_id,amount,date,method,note) VALUES(?,?,?,?,?)', i.id, amount, date(b.date || localDate(), 'payment date'), text(b.method, 'method', { need: false }), text(b.note, 'note', { need: false })); }],
    company_save: [OWNER, saveCompany],
    rules_save: [OWNER, b => { const f = (r, m, l) => ({ method: m.includes(r?.method) ? r.method : fail(`Choose how to calculate ${l}.`), rate: num(r.rate, `${l} rate`) });
      setSetting('rules', { labour: f(b.labour, LABOUR_METHODS, 'labour'), consultation: f(b.consultation, CONSULT_METHODS, 'consultation') }); }],
    // The starting rates. Counts always start empty, except one supervisor.
    work_save: [OWNER, b => { const { on, ...w } = cleanWork(b, true);
      setSetting('work', { ...w, tasks: w.tasks.map(t => ({ ...t, workers: t.auto ? 1 : 0, days: t.auto ? null : 0 })), charges: w.charges.map(c => ({ ...c, count: c.auto === 'labour' ? null : 0 })) }); }],
    stages_save: [OWNER, b => { const s = cleanStages(b.stages);
      // Older projections without their own stages keep the ones in use until now. They stay off the document the client already has.
      ex("UPDATE projections SET stages=? WHERE stages IS NULL AND status<>'draft'", JSON.stringify(startStages().map(x => ({ ...x, quiet: true })))); setSetting('stages', s); }],
    // An empty list is fine: then projections start without one.
    list_save: [OWNER, b => { const L = (Array.isArray(b.lines) ? b.lines : fail('Check the default list.')).slice(0, 500).map(l => { const p = get('products', l.id, 'product'); return { id: p.id, qty: num(l.qty, `count of ${p.name}`) || null }; }); if (new Set(L.map(l => l.id)).size < L.length) fail('A product is on the list twice.'); setSetting('list', L); }],
    user_save: [OWNER, b => ({ id: saveUser(b) })],
  };

  function stock() {
    const res = new Map(); for (const l of q("SELECT l.* FROM projection_lines l JOIN projections p ON p.id=l.projection_id WHERE p.status='approved'")) res.set(l.product_id, (res.get(l.product_id) || 0) + need(l).store);
    const ord = new Map(q("SELECT product_id id, SUM(l.qty-l.received) n FROM po_lines l JOIN purchase_orders o ON o.id=l.po_id WHERE o.status IN('ordered','partial') GROUP BY 1").map(r => [r.id, r.n]));
    const dr = new Map(q("SELECT product_id id, SUM(l.qty) n FROM po_lines l JOIN purchase_orders o ON o.id=l.po_id WHERE o.status='draft' GROUP BY 1").map(r => [r.id, r.n]));
    return q('SELECT * FROM products ORDER BY name COLLATE NOCASE').map(p => { const reserved = round(res.get(p.id) || 0, 4), on_order = round(ord.get(p.id) || 0, 4), drafted = round(dr.get(p.id) || 0, 4);
      const available = round(p.on_hand - reserved, 4);
      return { ...p, reserved, on_order, drafted, available, order: Math.max(0, round(p.min_stock - available - on_order - drafted, 4)) }; });
  }
  // What arrived from suppliers, for each order and day, with its transport.
  const arrivals = () => { const m = new Map(); for (const x of q("SELECT o.id,o.number,o.supplier_id,m.at,m.qty*m.unit_cost c FROM movements m JOIN purchase_orders o ON o.number=m.ref WHERE m.type='received' ORDER BY m.id DESC")) { const day = new Date(x.at).toLocaleDateString('en-CA', { timeZone: zone }), k = x.id + day, a = m.get(k) || { id: x.id, number: x.number, supplier_id: x.supplier_id, date: day, amount: 0 }; a.amount += x.c; m.set(k, a); } return [...m.values()].map(a => ({ ...a, amount: round(a.amount, dec()) })); };
  const suggestions = () => stock().filter(p => !p.archived && p.order > 0);

  // Each role receives only its own records, so nothing hidden ever reaches the phone.
  const ownProjects = user => new Set(q('SELECT id FROM projects WHERE manager_id=?', user.id).map(p => p.id));
  const purseOf = user => one('SELECT id FROM people WHERE user_id=?', user.id)?.id;
  function state(user) {
    const admin = user.role === 'owner', sales = user.role === 'sales', money = admin || sales, mine = money ? null : ownProjects(user), me = mine && purseOf(user);
    const seen = (rows, key = 'project_id') => mine ? rows.filter(r => mine.has(r[key])) : rows, work = (rows, key) => sales ? [] : seen(rows, key), only = rows => admin ? rows : [];
    const products = stock(); if (!admin) for (const p of products) { delete p.purchase_price; if (!money) delete p.selling_price; }
    const projects = seen(q('SELECT * FROM projects ORDER BY id DESC'), 'id'), raw = seen(q('SELECT * FROM projections ORDER BY id DESC')), ids = new Set(raw.map(p => p.id)), clients = new Set(projects.map(p => p.client_id));
    const lines = q('SELECT * FROM projection_lines ORDER BY id').filter(l => ids.has(l.projection_id)).map(l => { if (!admin) { delete l.cost; delete l.issued_cost; delete l.bought_cost; } if (!money) delete l.sell; return l; });
    const projections = raw.map(parse).map(p => { if (!admin) { delete p.totals.cost; delete p.totals.margin; } return money ? p : { id: p.id, project_id: p.project_id, number: p.number, status: p.status, created: p.created, extra: p.extra, planned: p.planned }; });
    const buys = sales ? [] : q('SELECT * FROM buys ORDER BY date DESC, id DESC').filter(y => !mine || mine.has(y.project_id) || (me && y.person_id === me)), bought = new Set(buys.map(y => y.id)), dates = 'ORDER BY date DESC, id DESC';
    return { user: { id: user.id, name: user.name, role: user.role, main: user.username === ADMIN, person: me || null }, company: money ? company() : { name: company().name, currency: company().currency, decimals: company().decimals }, rules: money ? { ...setting('rules', {}), work: startWork(), stages: startStages(), list: startList() } : {}, sample: admin && setting('sample', false), firstPin: admin && setting('first_pin', false),
      products, lines, projections, projects, clients: q('SELECT * FROM clients ORDER BY name COLLATE NOCASE').filter(c => !mine || clients.has(c.id)),
      suppliers: only(q('SELECT * FROM suppliers ORDER BY name COLLATE NOCASE')), orders: only(q('SELECT * FROM purchase_orders ORDER BY id DESC')), po_lines: only(q('SELECT * FROM po_lines ORDER BY id')), movements: only(q('SELECT * FROM movements ORDER BY id DESC LIMIT 1000')),
      entries: only(q('SELECT * FROM entries ORDER BY date DESC, id DESC')), received: admin ? arrivals() : [],
      invoices: only(q('SELECT * FROM invoices ORDER BY id DESC')), payments: only(q('SELECT * FROM payments ORDER BY id DESC')), contracts: only(q('SELECT * FROM contracts ORDER BY start DESC, id DESC')),
      site_days: sales ? [] : q(`SELECT * FROM site_days ${dates}`).filter(d => !mine || mine.has(d.project_id) || (me && d.person_id === me)), photos: work(q('SELECT id,project_id,at,buy_id FROM photos ORDER BY id DESC')), bookings: work(q('SELECT * FROM bookings ORDER BY start, id')), visits: work(q('SELECT * FROM visits ORDER BY due, id')),
      people: admin ? q('SELECT id FROM people ORDER BY name COLLATE NOCASE').map(x => purse(x.id)) : me ? [purse(me)] : [], cash: sales ? [] : q(`SELECT * FROM cash ${dates}`).filter(c => admin || c.person_id === me),
      buys, buy_lines: q('SELECT * FROM buy_lines ORDER BY id').filter(l => bought.has(l.buy_id)), extras: work(q('SELECT * FROM extras ORDER BY id DESC')).map(x => { if (!admin && !x.buy_id) delete x.cost; return x; }),
      users: admin ? q('SELECT id,name,username,role,active FROM users ORDER BY id') : [] };
  }
  // A project manager may only change records of the projects they handle.
  const RECORD = { site_save: 'site_days', site_delete: 'site_days', photo_delete: 'photos', booking_save: 'bookings', booking_delete: 'bookings', visit_save: 'visits', visit_done: 'visits', visit_delete: 'visits', plan_save: 'projections', issue: 'projections', buy_paid: 'buys', buy_delete: 'buys', extra_reason: 'extras' };
  const guard = (name, b, user) => { const own = ownProjects(user), of = []; if (b.project_id) of.push(Number(b.project_id)); if (b.id && RECORD[name]) of.push(one(`SELECT project_id p FROM ${RECORD[name]} WHERE id=?`, Number(b.id) || 0)?.p); if (!of.length || of.some(p => !own.has(p))) fail('This project is not one of yours.', 403); return { ...b, mine: purseOf(user) || -1 }; };
  function tx(fn) { if (db.transact) return db.transact(fn); db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }
  const run = (name, body, user) => {
    const a = Object.hasOwn(A, name) ? A[name] : fail('Unknown action.', 404);
    if (!a[0].includes(user.role)) fail('Your role does not allow this.', 403);
    return tx(() => a[1](!['owner', 'sales'].includes(user.role) ? guard(name, body || {}, user) : { ...body, mine: undefined }, user)) || {};
  };
  const makeAdmin = () => { if (one('SELECT 1 x FROM users WHERE username=?', ADMIN)) return; const salt = randomBytes(16).toString('hex'); ex('INSERT INTO users(name,username,role,pass,salt) VALUES(?,?,?,?,?)', 'Admin', ADMIN, 'owner', hash(firstPin(), salt), salt); setSetting('first_pin', true); };
  const needsSetup = () => !company().currency;
  return {
    photo: (id, user) => { const p = one('SELECT data,project_id FROM photos WHERE id=?', Number(id) || 0); return p && (user.role === 'owner' || (user.role === 'manager' && ownProjects(user).has(p.project_id))) ? p.data : null; },
    run, state, needsSetup, tx, setSetting, setting,
    // Without a login there is one built-in owner and no user account.
    owner: { id: 0, name: 'Admin', role: 'owner' }, hasCompany: () => !!company().currency,
    setup(b, sample) { return tx(() => { if (company().currency) fail('Setup is already finished.', 409); saveCompany(b.company || {});
      if (b.sample && sample) { sample((n, x) => A[n][1](x, this.owner) || {}); this.markSample(); } makeAdmin(); return this.admin(); }); },
    ready() { if (company().currency) tx(makeAdmin); },
    admin: () => one('SELECT * FROM users WHERE username=?', ADMIN),
    login(username, password) { const u = one('SELECT * FROM users WHERE username=? AND active=1', String(username || '').trim());
      const got = Buffer.from(hash(String(password || '').slice(0, 200), u?.salt || 'x'), 'hex'), want = u ? Buffer.from(u.pass, 'hex') : Buffer.alloc(64);
      return got.length === want.length && timingSafeEqual(got, want) && u ? u : null; },
    // Everyone can change their own password. The main admin has a PIN of 6 numbers.
    password(user, old, next) { if (!user.id) fail('Sign in first.'); if (!this.login(user.username, old)) fail(user.username === ADMIN ? 'The current PIN is not right.' : 'The current password is not right.');
      goodPass(next, user.username === ADMIN); if (String(next) === String(old)) fail('Choose a new one that is different.'); const salt = randomBytes(16).toString('hex'); tx(() => { ex('UPDATE users SET pass=?,salt=? WHERE id=?', hash(String(next), salt), salt, user.id); if (user.username === ADMIN) setSetting('first_pin', false); }); },
    // Marks every record so far as demo data. clearSample removes those, and nothing else.
    markSample() { for (const t of DEMO_TABLES) ex(`UPDATE ${t} SET sample=1`); setSetting('sample', true); },
    clearSample() { tx(() => { if (!setting('sample', false)) fail('There is no demo data.');
      const P = 'SELECT id FROM projects WHERE sample=1', PJ = `SELECT id FROM projections WHERE project_id IN(${P})`, B = `SELECT id FROM buys WHERE project_id IN(${P})`, O = 'SELECT id FROM purchase_orders WHERE sample=1';
      // Stock that demo orders and demo projects moved is taken back, so the count of a real product is right again.
      const refs = `SELECT number FROM projections WHERE project_id IN(${P}) UNION SELECT number FROM purchase_orders WHERE sample=1 UNION SELECT name FROM projects WHERE sample=1 AND name NOT IN(SELECT name FROM projects WHERE sample=0)`;
      for (const m of q(`SELECT product_id id, SUM(qty) n FROM movements WHERE ref IN(${refs}) GROUP BY 1`)) ex('UPDATE products SET on_hand=? WHERE id=?', round(one('SELECT on_hand n FROM products WHERE id=?', m.id).n - m.n, 4), m.id);
      ex(`DELETE FROM movements WHERE ref IN(${refs})`);
      ex(`DELETE FROM payments WHERE invoice_id IN(SELECT id FROM invoices WHERE projection_id IN(${PJ}))`); ex(`DELETE FROM invoices WHERE projection_id IN(${PJ})`);
      ex(`DELETE FROM photos WHERE project_id IN(${P})`); ex(`DELETE FROM extras WHERE project_id IN(${P})`); ex(`DELETE FROM buy_lines WHERE buy_id IN(${B})`);
      for (const t of ['buys', 'site_days', 'bookings', 'visits', 'contracts']) ex(`DELETE FROM ${t} WHERE project_id IN(${P})`);
      ex(`DELETE FROM projection_lines WHERE projection_id IN(${PJ})`); ex(`DELETE FROM projections WHERE project_id IN(${P})`); ex(`DELETE FROM projects WHERE sample=1`);
      ex(`DELETE FROM po_lines WHERE po_id IN(${O})`); ex('DELETE FROM purchase_orders WHERE sample=1');
      // Demo names that a real record uses by now stay, as ordinary records.
      const free = (t, uses) => { const used = uses.map(([u, c]) => `id IN(SELECT ${c} FROM ${u} WHERE ${c} IS NOT NULL)`).join(' OR '); return `${t} WHERE sample=1 AND NOT(${used})`; };
      const F = free('products', [['projection_lines', 'product_id'], ['po_lines', 'product_id'], ['buy_lines', 'product_id'], ['extras', 'product_id']]);
      ex(`DELETE FROM movements WHERE product_id IN(SELECT id FROM ${F})`); ex(`DELETE FROM ${F}`); ex('UPDATE products SET archived=1 WHERE sample=1');
      ex(`DELETE FROM ${free('clients', [['projects', 'client_id']])}`); ex(`DELETE FROM ${free('suppliers', [['products', 'supplier_id'], ['purchase_orders', 'supplier_id']])}`);
      const W = `${free('people', [['buys', 'person_id'], ['site_days', 'person_id']])} AND user_id IS NULL`; ex(`DELETE FROM cash WHERE person_id IN(SELECT id FROM ${W})`); ex(`DELETE FROM ${W}`);
      for (const t of DEMO_TABLES) ex(`UPDATE ${t} SET sample=0`);
      for (const [t, k] of [['projections', 'FP'], ['invoices', 'INV'], ['purchase_orders', 'PO']]) if (!one(`SELECT 1 x FROM ${t}`)) ex('DELETE FROM settings WHERE key=?', `seq_${k}`);
      ex("DELETE FROM settings WHERE key='sample'"); }); },
  };
}
