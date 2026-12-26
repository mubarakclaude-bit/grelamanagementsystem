// Copies the records on this computer to the online app, once. Use: LOAD_KEY=... node move.js https://address
import { DatabaseSync } from 'node:sqlite'; import path from 'node:path';
const db = new DatabaseSync(path.join(process.env.DATA_DIR || path.join(import.meta.dirname, 'data'), 'app.db'), { readOnly: true }), skip = new Set(['sessions', 'devices', 'tries']), tables = {};
for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all()) if (!skip.has(name)) tables[name] = db.prepare(`SELECT * FROM ${name}`).all().map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v instanceof Uint8Array ? { b64: Buffer.from(v).toString('base64') } : v])));
const r = await fetch(new URL('/api/load', process.argv[2]), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Load-Key': process.env.LOAD_KEY || '' }, body: JSON.stringify({ tables }) }), j = await r.json();
if (!r.ok) { console.error('Not moved:', j.error); process.exit(1); }
const bad = Object.keys(tables).filter(t => tables[t].length !== j.loaded[t]); console.log(j.loaded, bad.length ? `DIFFERENT COUNTS: ${bad}` : 'Every table has the same number of records.'); process.exit(bad.length ? 1 : 0);
