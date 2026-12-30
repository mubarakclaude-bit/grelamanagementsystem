// Pricing rules shared by the server (which stores totals) and the browser (which previews them).
export const METHODS = {
  manual: { label: 'Type the amount', fields: [['amount', 'Amount']] },
  time: { label: 'Workers and days', fields: [['qty', 'Workers'], ['qty2', 'Days'], ['rate', 'Rate per worker per day']] },
  hourly: { label: 'Hours', fields: [['qty', 'Hours'], ['rate', 'Rate per hour']] },
  point: { label: 'Per point', fields: [['qty', 'Points'], ['rate', 'Rate per point']] },
  area: { label: 'Per area', fields: [['qty', 'Area'], ['rate', 'Rate per unit of area']] },
  percent: { label: 'Percentage of materials', fields: [['rate', 'Percent']] },
};
export const LABOUR_METHODS = ['manual', 'time', 'point', 'area', 'percent'];
export const CONSULT_METHODS = ['manual', 'hourly', 'area', 'percent'];

export const round = (n, d = 2) => {
  const f = 10 ** d, v = Number(n) || 0;
  return (Math.sign(v) * Math.round((Math.abs(v) + 1e-9) * f)) / f;
};
const n = v => Number(v) || 0;

export function ruleAmount(rule, materials, d = 2) {
  if (!rule?.on) return 0;
  switch (rule.method) {
    case 'manual': return round(n(rule.amount), d);
    case 'time': return round(n(rule.qty) * n(rule.qty2) * n(rule.rate), d);
    case 'hourly': case 'point': case 'area': return round(n(rule.qty) * n(rule.rate), d);
    case 'percent': return round(materials * n(rule.rate) / 100, d);
    default: return 0;
  }
}

export const ROUND_STEPS = [0, 1, 5, 10, 50, 100, 500, 1000];
export const ROUND_MODES = { nearest: 'Nearest', up: 'Up', down: 'Down' };
// The amount added or taken off so the total ends on a round figure. Never rounds a real total away to zero.
export function roundOff(total, step, mode = 'nearest', d = 2) {
  step = n(step); if (!step || total <= 0) return 0;
  const x = round(total / step, 8), to = (mode === 'up' ? Math.ceil(x) : mode === 'down' ? Math.floor(x) : Math.round(x)) * step;
  return to > 0 ? round(to - total, d) : 0;
}

// Grela's labour sheet: tasks (workers x days x daily rate) plus markup, then other charges (count x rate) plus a surcharge.
// `auto` lines fill themselves while their number is empty: 'days' adds the days of the other tasks, 'labour' takes all labour days.
export const DEFAULT_WORK = {
  tasks: [['Earth works', 1000], ['Plumbing', 1400], ['Motor', 1400], ['Construction', 1200], ['Header setup', 1200], ['Irrigation setting', 1200], ['Drip line', 1500], ['RWS', 1500], ['Adjustment', 1200]]
    .map(([name, rate]) => ({ name, rate, workers: 0, days: 0 })).concat({ name: 'Supervision', rate: 1200, workers: 1, days: null, auto: 'days' }),
  markup: 20,
  charges: [['Transportation', 500], ['Coimbatore', 500], ['Plumbing shipping', 1000], ['Motor', 500], ['Labour, per labour day', 250, 'labour'], ['Miscellaneous', 1000], ['Design and consultation', 25000, 'consult'], ['Maintenance', 5100]]
    .map(([name, rate, auto]) => auto === 'labour' ? { name, rate, count: null, auto } : { name, rate, count: 0, ...(auto && { auto }) }),
  surcharge: 5,
};
export function workTotals(w, d = 2) {
  const daySum = round(w.tasks.reduce((s, t) => s + (t.auto !== 'days' && n(t.workers) > 0 ? n(t.days) : 0), 0), 4);
  const tasks = w.tasks.map(t => { const days = t.auto === 'days' && t.days == null ? daySum : n(t.days), labour = round(n(t.workers) * days, 4); return { days, labour, amount: round(labour * n(t.rate), d) }; });
  const labourDays = round(tasks.reduce((s, t) => s + t.labour, 0), 4), base = round(tasks.reduce((s, t) => s + t.amount, 0), d), labour = round(base * (1 + n(w.markup) / 100), d);
  const charges = w.charges.map(c => { const count = c.auto === 'labour' && c.count == null ? labourDays : n(c.count); return { count, amount: round(count * n(c.rate), d) }; });
  const other = round(charges.reduce((s, c) => s + c.amount, 0), d), surcharge = round(other * n(w.surcharge) / 100, d);
  const consultation = round(charges.reduce((s, c, i) => s + (w.charges[i].auto === 'consult' ? c.amount : 0), 0), d);
  return { tasks, labourDays, base, labour, charges, other, surcharge, consultation, handling: round(other + surcharge - consultation, d), total: round(labour + other + surcharge, d) };
}

// Markup raises the price of products, not services. A service charged as a percentage uses materials before markup.
export function totals(p, lines, d = 2) {
  const cat = c => round(lines.filter(l => l.category === c).reduce((s, l) => s + round(n(l.qty) * n(l.sell), d), 0), d);
  const base0 = cat('irrigation'), base1 = cat('plumbing'), base = round(base0 + base1, d), up = v => round(v * (1 + n(p.markup) / 100), d);
  const irrigation = up(base0), plumbing = up(base1), materials = round(irrigation + plumbing, d), markup = round(materials - base, d);
  const w = p.work?.on ? workTotals(p.work, d) : null;
  const labour = w ? w.labour : ruleAmount(p.labour, base, d);
  const consultation = w ? w.consultation : ruleAmount(p.consultation, base, d);
  const handling = w ? w.handling : round(n(p.handling), d);
  const service = round(labour + consultation + handling, d);
  const subtotal = round(materials + service, d);
  const discount = Math.min(round(n(p.discount), d), subtotal);
  const tax = round((subtotal - discount) * n(p.tax_rate) / 100, d);
  const cost = round(lines.reduce((s, l) => s + n(l.qty) * n(l.cost), 0), d);
  const exact = round(subtotal - discount + tax, d), round_off = roundOff(exact, p.round_to, p.round_mode, d);
  return { irrigation, plumbing, materials, markup, labour, consultation, handling, service, subtotal, discount, tax,
    round_off, total: round(exact + round_off, d), cost, margin: round(subtotal - discount + round_off - cost, d) };
}

export const averageCost = (onHand, avg, qty, price) =>
  onHand <= 0 ? price : (onHand * avg + qty * price) / (onHand + qty);

// Payment stages: when each part of an approved total can be invoiced.
export const STAGE_WHEN = { approved: 'When approved', delivered: 'When materials are on site', done: 'After handover' };
export const DEFAULT_STAGES = [{ label: 'Advance', pct: 40, when: 'approved' }, { label: 'Materials delivered', pct: 40, when: 'delivered' }, { label: 'Completion', pct: 20, when: 'done' }];
// Each stage is covered once everything invoiced so far reaches its share. `amount` is what is still open in it.
export function stagePlan(stages, total, billed, d = 2) {
  let pct = 0, from = 0;
  return stages.map((s, i) => { pct += n(s.pct); const to = i === stages.length - 1 ? total : round(total * pct / 100, d), start = Math.max(from, Math.min(billed, to)), full = round(to - from, d); from = to; return { ...s, full, amount: round(to - start, d), billed: billed >= to - 1e-6 }; });
}
// Transport of a delivery, shared over its items by value (by count when nothing has a price). Returns the new price of one unit.
export function shareTransport(lines, transport) {
  const value = lines.reduce((s, l) => s + l.qty * l.price, 0), count = lines.reduce((s, l) => s + l.qty, 0);
  return lines.map(l => l.price + (value > 0 ? l.price / value : 1 / count) * n(transport));
}
export const addDays = (s, k) => { const t = new Date(s + 'T12:00Z'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
export const addMonths = (s, k) => { const [y, m, dd] = s.split('-').map(Number), last = new Date(Date.UTC(y, m + k, 0)).getUTCDate(); return new Date(Date.UTC(y, m - 1 + k, Math.min(dd, last))).toISOString().slice(0, 10); };
// Maintenance visits: free ones count from commissioning, yearly ones (AMC) from the start of the contract.
export const FREE_CARE = [{ weeks: 2 }, { months: 2 }, { months: 4 }, { months: 6 }], YEAR_CARE = [0, 2, 4, 6, 8, 10].map(months => ({ months }));
export const careDates = (from, plan) => plan.map(x => x.weeks ? addDays(from, x.weeks * 7) : addMonths(from, x.months));
export const careWhen = x => x.weeks ? `${x.weeks} weeks` : `${x.months} months`;
// What a projection says about maintenance. The yearly amount is an offer, and is not part of the total.
export const DEFAULT_CARE = { free: true, amc: true, amount: 0 };
// Materials that most projects need, by product code, with the usual count. No count: it changes with every site.
export const DEFAULT_LIST = [['IRR-01', 1], ['IRR-03', 1], ['IRR-04', 1], ['IRR-05', 1], ['IRR-06', 1], ['IRR-07'], ['IRR-10', 1], ['IRR-14'], ['PLU-02'], ['PLU-03'], ['PLU-04'], ['PLU-07'], ['PLU-08'], ['PLU-14'], ['PLU-15'], ['PLU-39'], ['PLU-22', 1], ['PLU-66', 1],
  ['ELE-04', 1], ['ELE-09', 1], ['ELE-10', 1], ['ELE-13', 1], ['ELE-14', 1], ['ELE-12'], ['ELE-16']];
// What a project line still needs, and where it comes from. `near` on a line is the count planned to be bought near the site.
export function need(l) {
  const left = Math.max(0, round(l.qty - n(l.issued) - n(l.bought) - n(l.spare), 4)), near = Math.max(0, Math.min(round(n(l.near) - n(l.bought), 4), left));
  return { left, near, store: round(left - near, 4), onSite: round(n(l.issued) + n(l.bought), 4) };
}
// Extra items: how many are still outside an approved bill, and what those cost Grela.
export const extraLeft = x => Math.max(0, round(x.qty - n(x.settled) - n(x.returned), 4));
export const extraCost = x => x.qty ? n(x.cost) / x.qty * extraLeft(x) : 0;
export const EXTRA_WHY = { client: 'Client asked for more', missed: 'We missed it', broken: 'Broken or wasted' };

// What a project has really earned. Materials not sent yet are counted at cost, so the figure does not start too high.
export function realProfit({ projections, lines, days, care = 0, extras = [], trips = 0 }, d = 2) {
  const value = round(projections.reduce((s, p) => s + p.totals.total - p.totals.tax, 0), d), materials = round(lines.reduce((s, l) => s + n(l.issued_cost) + n(l.bought_cost) + need(l).left * n(l.cost), 0), d), unbilled = round(extras.reduce((s, x) => s + extraCost(x), 0), d);
  const labour = round(days.reduce((s, x) => s + x.workers * x.rate, 0), d), extra = round(days.reduce((s, x) => s + x.extra, 0) + trips, d), income = round(value + care, d), profit = round(income - materials - unbilled - labour - extra, d);
  return { value, care, income, materials, unbilled, labour, extra, profit, pct: income ? Math.round(profit / income * 100) : 0 };
}

// Money that came in and went out. Each amount is counted once: cash given to site people is not an expense, what they spend is.
export const ENTRY_TYPES = { out: ['Office salaries', 'Rent', 'Fuel and vehicle', 'Phone and internet', 'Tools and repairs', 'Office and printing', 'Tax and fees', 'Other expense'], in: ['Material sold', 'Service or repair', 'Other income'] };
export const FLOW = { projects: 'Project payments', care: 'Maintenance payments', orders: 'Goods from suppliers', near: 'Bought near the site', wages: 'Wages on site', site: 'Other site costs' };
export function moneyItems(s) {
  const by = k => { const m = new Map(s[k].map(x => [x.id, x])); return id => m.get(id); }, inv = by('invoices'), pn = by('projections'), con = by('contracts'), prj = by('projects'), sup = by('suppliers'), sum = new Map();
  for (const [L, k, f] of [[s.buy_lines, 'buy_id', l => l.qty * l.price], [s.extras, 'buy_id', x => n(x.cost)]]) for (const x of L) if (x[k]) sum.set(x[k], (sum.get(x[k]) || 0) + f(x));
  return [
    ...s.payments.map(p => { const i = inv(p.invoice_id), c = i.contract_id && con(i.contract_id); return { kind: 'in', g: i.contract_id ? 'care' : 'projects', date: p.date, amount: p.amount, t: prj(c ? c.project_id : pn(i.projection_id)?.project_id)?.name || i.number, s: [i.number, p.method].filter(Boolean).join(', '), act: 'open', id: `invoice/${i.id}` }; }),
    ...s.received.map(x => ({ kind: 'out', g: 'orders', date: x.date, amount: x.amount, t: sup(x.supplier_id)?.name || 'Supplier', s: x.number, act: 'open', id: `order/${x.id}` })),
    ...s.buys.map(y => ({ kind: 'out', g: 'near', date: y.date, amount: (sum.get(y.id) || 0) + y.transport, t: y.shop, s: prj(y.project_id)?.name, act: 'buyOpen', id: y.id })),
    ...s.site_days.flatMap(d => [{ kind: 'out', g: 'wages', date: d.date, amount: d.workers * d.rate, t: prj(d.project_id)?.name, s: `${d.workers} worker${d.workers === 1 ? '' : 's'}`, act: 'site', id: d.id }, { kind: 'out', g: 'site', date: d.date, amount: d.extra, t: prj(d.project_id)?.name, s: d.extra_note, act: 'site', id: d.id }]),
    ...s.entries.map(e => ({ kind: e.kind, g: e.type, date: e.date, amount: e.amount, t: e.note || e.type, s: '', act: 'entry', id: e.id })),
  ].filter(x => x.amount > 0).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
}
export const flowSum = (items, kind, d = 2) => round(items.reduce((t, x) => t + (x.kind === kind ? x.amount : 0), 0), d);
// The year used for accounts: April to March in India, otherwise January to December.
export const yearStart = (day, currency) => { const [y, m] = day.split('-').map(Number); return currency === 'INR' ? `${m < 4 ? y - 1 : y}-04-01` : `${y}-01-01`; };
