import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import path from 'node:path';
const dir = process.env.DATA_DIR || path.join(import.meta.dirname, 'data');
const src = path.join(dir, 'app.db');
if (!existsSync(src)) { console.error('No database found at ' + src); process.exit(1); }
const out = path.join(dir, `backup-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
const db = new DatabaseSync(src);
db.prepare('VACUUM INTO ?').run(out);
console.log('Backup saved: ' + out);
