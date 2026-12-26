// Invented products, prices and clients, only for trying the app.
export function loadSample(run) {
  const until = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
  const s1 = run('supplier_save', { name: 'Sample Irrigation Supply' }).id, s2 = run('supplier_save', { name: 'Sample Pipe Trading' }).id;
  const rows = [
    ['Pop-up sprinkler head', 'IR-101', '4 inch, adjustable arc', 'pcs', 'irrigation', 20, 32, 180, 40, s1], ['Rotor sprinkler', 'IR-102', '3/4 inch inlet', 'pcs', 'irrigation', 55, 85, 46, 12, s1],
    ['Drip emitter', 'IR-110', '4 litres per hour', 'pcs', 'irrigation', 1.2, 2.5, 900, 200, s1], ['Drip tube', 'IR-111', '16 mm', 'm', 'irrigation', 2, 3.8, 600, 150, s1],
    ['Control valve', 'IR-120', '1 inch, 24 VAC', 'pcs', 'irrigation', 75, 118, 14, 8, s1], ['Irrigation controller', 'IR-130', '8 stations', 'pcs', 'irrigation', 300, 460, 5, 2, s1],
    ['Rain sensor', 'IR-140', 'Wired', 'pcs', 'irrigation', 60, 98, 6, 2, s1], ['Disc filter', 'IR-150', '1 inch, 120 mesh', 'pcs', 'irrigation', 48, 79, 9, 3, s1],
    ['PVC mainline pipe', 'PL-201', '50 mm, class 16', 'm', 'plumbing', 9, 15, 320, 100, s2], ['PVC lateral pipe', 'PL-202', '32 mm', 'm', 'plumbing', 5, 8.5, 410, 120, s2],
    ['Elbow fitting', 'PL-210', '50 mm, 90 degrees', 'pcs', 'plumbing', 3, 6, 130, 40, s2], ['Isolation valve', 'PL-220', '50 mm', 'pcs', 'plumbing', 32, 52, 11, 5, s2],
    ['Valve box', 'PL-230', '10 inch, round', 'pcs', 'plumbing', 28, 46, 10, 6, s2], ['Booster pump', 'PL-240', '1.5 HP', 'pcs', 'plumbing', 720, 1050, 1, 1, s2],
    ['Backflow preventer', 'PL-250', '1 inch', 'pcs', 'plumbing', 140, 215, 4, 2, s2],
  ];
  const id = {};
  for (const [name, code, details, unit, category, purchase_price, selling_price, on_hand, min_stock, supplier_id] of rows) id[code] = run('product_save', { name, code, details, unit, category, purchase_price, selling_price, on_hand, min_stock, supplier_id }).id;
  const job = (name, client, items, more = {}) => {
    const r = run('project_create', { name, client: { name: client }, site: 'Sample site' });
    const off = { on: false, method: 'manual' };
    run('projection_save', { id: r.projection_id, labour: off, consultation: off, handling: 0, discount: 0, tax_rate: 5, notes: '', valid_until: until, ...more, lines: Object.entries(items).map(([k, qty]) => ({ product_id: id[k], qty })) });
    return r.projection_id;
  };
  const a = job('Palm Villa garden', 'Sample Client A', { 'IR-101': 60, 'IR-120': 6, 'IR-130': 1, 'PL-201': 90, 'PL-202': 140, 'PL-230': 6 }, { labour: { on: true, method: 'time', qty: 3, qty2: 5, rate: 90 }, handling: 250 });
  run('projection_send', { id: a }); run('projection_decide', { id: a, approve: true });
  const inv = run('invoice_create', { projection_id: a, label: 'Deposit', amount: 2000 }).id; run('payment_add', { invoice_id: inv, amount: 2000, method: 'Bank transfer' });
  const b = job('Community park, phase 1', 'Sample Client B', { 'IR-102': 40, 'IR-120': 12, 'IR-130': 1, 'PL-201': 200, 'PL-230': 12, 'PL-240': 1 }, { labour: { on: true, method: 'manual', amount: 3200 }, handling: 600 });
  run('projection_send', { id: b }); run('projection_decide', { id: b, approve: true });
  const c = job('Courtyard drip system', 'Sample Client C', { 'IR-110': 220, 'IR-111': 180, 'IR-150': 1, 'IR-120': 2, 'PL-230': 2 }, { consultation: { on: true, method: 'manual', amount: 300 } });
  run('projection_send', { id: c });
  job('Hotel entrance', 'Sample Client A', { 'IR-101': 24, 'IR-120': 3 });
}
