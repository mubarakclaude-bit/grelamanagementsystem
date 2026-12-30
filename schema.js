// The tables. Used by the app on a computer (db.js) and online (worker.js).
export function prepareDb(db) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    role TEXT NOT NULL, pass TEXT NOT NULL, salt TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
  CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS suppliers(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, note TEXT);
  CREATE TABLE IF NOT EXISTS clients(id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT, email TEXT, address TEXT);
  CREATE TABLE IF NOT EXISTS products(id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT, details TEXT, unit TEXT NOT NULL DEFAULT 'pcs',
    category TEXT NOT NULL CHECK(category IN('irrigation','plumbing')), purchase_price REAL NOT NULL DEFAULT 0, selling_price REAL NOT NULL DEFAULT 0,
    on_hand REAL NOT NULL DEFAULT 0, min_stock REAL NOT NULL DEFAULT 0, supplier_id INTEGER REFERENCES suppliers(id), archived INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS movements(id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id), type TEXT NOT NULL,
    qty REAL NOT NULL, unit_cost REAL NOT NULL, ref TEXT, note TEXT, user TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS projects(id INTEGER PRIMARY KEY, name TEXT NOT NULL, client_id INTEGER NOT NULL REFERENCES clients(id), site TEXT, created TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS projections(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), number TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'draft', labour TEXT NOT NULL, consultation TEXT NOT NULL, handling REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0,
    tax_rate REAL NOT NULL DEFAULT 0, notes TEXT, valid_until TEXT, totals TEXT NOT NULL, created TEXT NOT NULL, sent_at TEXT, decided_at TEXT);
  CREATE TABLE IF NOT EXISTS projection_lines(id INTEGER PRIMARY KEY, projection_id INTEGER NOT NULL REFERENCES projections(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id), name TEXT NOT NULL, details TEXT, unit TEXT NOT NULL, category TEXT NOT NULL,
    qty REAL NOT NULL, sell REAL NOT NULL, cost REAL NOT NULL, issued REAL NOT NULL DEFAULT 0, issued_cost REAL NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS purchase_orders(id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, supplier_id INTEGER REFERENCES suppliers(id),
    status TEXT NOT NULL DEFAULT 'draft', expected TEXT, note TEXT, created TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS po_lines(id INTEGER PRIMARY KEY, po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id), qty REAL NOT NULL, price REAL NOT NULL, received REAL NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS invoices(id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, projection_id INTEGER NOT NULL REFERENCES projections(id),
    label TEXT NOT NULL, total REAL NOT NULL, tax REAL NOT NULL, billed_before REAL NOT NULL, issued TEXT NOT NULL, due TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'issued');
  CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY, invoice_id INTEGER NOT NULL REFERENCES invoices(id), amount REAL NOT NULL, date TEXT NOT NULL, method TEXT, note TEXT);
  `);
  db.exec(`
  CREATE TABLE IF NOT EXISTS site_days(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), date TEXT NOT NULL, workers REAL NOT NULL DEFAULT 0,
    rate REAL NOT NULL DEFAULT 0, extra REAL NOT NULL DEFAULT 0, extra_note TEXT, note TEXT, user TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), at TEXT NOT NULL, data BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS bookings(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), team TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, note TEXT);
  CREATE TABLE IF NOT EXISTS contracts(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), start TEXT NOT NULL, end TEXT NOT NULL, amount REAL NOT NULL,
    tax_rate REAL NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', created TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS visits(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), contract_id INTEGER REFERENCES contracts(id), due TEXT NOT NULL, done TEXT, note TEXT);
  `);
  db.exec(`
  CREATE TABLE IF NOT EXISTS buys(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), shop TEXT NOT NULL, date TEXT NOT NULL, transport REAL NOT NULL DEFAULT 0, user TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS buy_lines(id INTEGER PRIMARY KEY, buy_id INTEGER NOT NULL REFERENCES buys(id), line_id INTEGER NOT NULL REFERENCES projection_lines(id), product_id INTEGER NOT NULL REFERENCES products(id), qty REAL NOT NULL, price REAL NOT NULL);
  CREATE TABLE IF NOT EXISTS extras(id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id), product_id INTEGER NOT NULL REFERENCES products(id), qty REAL NOT NULL, cost REAL NOT NULL, reason TEXT NOT NULL,
    buy_id INTEGER REFERENCES buys(id), projection_id INTEGER REFERENCES projections(id), settled REAL NOT NULL DEFAULT 0, returned REAL NOT NULL DEFAULT 0, user TEXT NOT NULL, at TEXT NOT NULL);
  `);
  db.exec(`
  CREATE TABLE IF NOT EXISTS entries(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN('in','out')), type TEXT NOT NULL, date TEXT NOT NULL, amount REAL NOT NULL, note TEXT NOT NULL DEFAULT '', user TEXT NOT NULL, at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS cash(id INTEGER PRIMARY KEY, person_id INTEGER NOT NULL REFERENCES people(id), date TEXT NOT NULL, amount REAL NOT NULL, note TEXT NOT NULL DEFAULT '', user TEXT NOT NULL, at TEXT NOT NULL);
  `);
  db.exec(`
  CREATE TABLE IF NOT EXISTS tries(key TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS devices(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), at INTEGER NOT NULL);
  `);
  // Columns added after the first version.
  const DEMO = ['sample', 'INTEGER NOT NULL DEFAULT 0'];
  const COLUMNS = { projections: [['markup', 'REAL NOT NULL DEFAULT 0'], ['round_to', 'REAL NOT NULL DEFAULT 0'], ['round_mode', "TEXT NOT NULL DEFAULT 'nearest'"], ['work', 'TEXT'], ['stages', 'TEXT'], ['followup', 'TEXT'], ['decided_by', 'TEXT'], ['decided_how', 'TEXT'], ['planned', 'INTEGER NOT NULL DEFAULT 0'], ['extra', 'INTEGER NOT NULL DEFAULT 0'], ['care', 'TEXT']],
    // Which visit of the maintenance schedule it is. 0: planned before there was a schedule. Empty: added by hand.
    visits: [['step', 'INTEGER', 'UPDATE visits SET step=0']],
    projection_lines: [...['near', 'bought', 'bought_cost', 'spare'].map(c => [c, 'REAL NOT NULL DEFAULT 0']),
      // Empty means: use the description of the product. Projections that were already issued stay as the client saw them.
      ['description', 'TEXT', "UPDATE projection_lines SET description='' WHERE projection_id IN(SELECT id FROM projections WHERE status<>'draft')"]], products: [['source', "TEXT NOT NULL DEFAULT 'order'"], ['section', "TEXT NOT NULL DEFAULT ''"], ['description', "TEXT NOT NULL DEFAULT ''"], DEMO], clients: [DEMO], suppliers: [DEMO, ['archived', 'INTEGER NOT NULL DEFAULT 0']], buys: [['person_id', 'INTEGER REFERENCES people(id)']], site_days: [['person_id', 'INTEGER REFERENCES people(id)'], ['wages_cash', 'INTEGER NOT NULL DEFAULT 0']], photos: [['buy_id', 'INTEGER REFERENCES buys(id)']],
    projects: [['handover', 'TEXT'], ['warranty_until', 'TEXT'], ['manager_id', 'INTEGER REFERENCES users(id)'], DEMO], people: [['user_id', 'INTEGER REFERENCES users(id)'], DEMO], purchase_orders: [['transport', 'REAL NOT NULL DEFAULT 0'], DEMO], invoices: [['contract_id', 'INTEGER REFERENCES contracts(id)']] };
  for (const [table, cols] of Object.entries(COLUMNS)) { const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name)); for (const [c, t, then] of cols) if (!have.has(c)) { db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} ${t}`); if (then) db.exec(then); } }
  return db;
}
