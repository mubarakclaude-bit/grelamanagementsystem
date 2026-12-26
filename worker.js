// The online app on Cloudflare. One Durable Object holds the whole company's records in its own SQLite database.
import { DurableObject } from 'cloudflare:workers';
import { prepareDb } from './schema.js';
import { createApi } from './api.js';

// Gives Cloudflare's SQLite the same few calls the app uses on a computer.
function openDb(storage) {
  const sql = storage.sql, fit = a => a.map(v => v instanceof Uint8Array ? v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) : v);
  return { exec: s => { sql.exec(s); }, transact: fn => storage.transactionSync(fn),
    prepare: s => ({ all: (...a) => sql.exec(s, ...fit(a)).toArray(), get: (...a) => sql.exec(s, ...fit(a)).toArray()[0],
      run: (...a) => { sql.exec(s, ...fit(a)).toArray(); return { lastInsertRowid: /^\s*INSERT/i.test(s) ? sql.exec('SELECT last_insert_rowid() id').one().id : 0 }; } }) };
}
const reply = (status, error) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });

export class Company extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.api = createApi(prepareDb(openDb(ctx.storage)), { online: true, secure: true, zone: env.ZONE, loadKey: env.LOAD_KEY }); }
  async fetch(req) {
    const url = new URL(req.url), h = k => req.headers.get(k) || undefined, max = url.pathname === '/api/load' ? 6e7 : 5e6;
    if (Number(h('content-length')) > max) return reply(413, 'That file is too large.');
    let body; if (req.method === 'POST') { const t = await req.text(); if (t.length > max) return reply(413, 'That file is too large.'); try { body = JSON.parse(t || '{}'); } catch { return reply(400, 'The request could not be read.'); } }
    const a = await this.api.handle({ method: req.method, path: url.pathname, host: url.host, origin: h('origin'), type: h('content-type'), cookie: h('cookie'), ip: h('cf-connecting-ip'), key: h('x-load-key'), read: async () => body });
    const out = new Headers({ 'Content-Type': a.type || 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...a.headers }); for (const c of a.cookies || []) out.append('Set-Cookie', c);
    return new Response(a.bytes || JSON.stringify(a.body), { status: a.status, headers: out });
  }
}
export default {
  fetch(req, env) {
    const url = new URL(req.url); if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    return env.COMPANY.get(env.COMPANY.idFromName('grela'), { locationHint: 'apac' }).fetch(req);
  },
};
