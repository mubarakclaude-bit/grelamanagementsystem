// Every request the app makes, in one place. server.js runs it on a computer, worker.js runs it on Cloudflare.
import { randomBytes, createHash } from 'node:crypto';
import { createCore, setZone, Oops, ADMIN } from './core.js';
import { loadSample } from './sample.js';

const DAYS = 30, sha = t => createHash('sha256').update(t).digest('hex'), token = () => randomBytes(32).toString('hex');
const privateHost = h => { const n = (h || '').replace(/:\d+$/, ''); return n === 'localhost' || n === '[::1]' || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|169\.254)\.[\d.]+$/.test(n); };
const SKIP = new Set(['sessions', 'devices', 'tries']);

// login: false opens the app directly as the admin, for one computer only. online: company setup is closed, and data is loaded once with loadKey.
export function createApi(db, { login = true, secure = false, online = false, zone, loadKey, backup = () => {} } = {}) {
  setZone(zone); const core = createCore(db); core.ready();
  const q = (s, ...a) => db.prepare(s).all(...a), one = (s, ...a) => db.prepare(s).get(...a), ex = (s, ...a) => db.prepare(s).run(...a);
  const full = u => ({ ...core.state(u), login });
  // Wrong tries are counted in the database, so a restart does not clear them.
  const blocked = (key, max) => { const t = one('SELECT * FROM tries WHERE key=?', key); return !!t && t.n >= max && t.until > Date.now(); };
  const missed = (key, minutes) => { const t = one('SELECT * FROM tries WHERE key=?', key), on = t && t.until > Date.now(); ex('INSERT INTO tries VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET n=excluded.n,until=excluded.until', key, on ? t.n + 1 : 1, Date.now() + minutes * 6e4); ex('DELETE FROM tries WHERE until<?', Date.now()); };

  async function handle(r) {
    const cookies = [], cookie = (k, v, age) => cookies.push(`${k}=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`), read = k => new RegExp(`(?:^|;\\s*)${k}=([a-f0-9]{64})`).exec(r.cookie || '')?.[1];
    const ok = (body, more) => ({ status: 200, body, cookies, ...more }), sid = read('sid'), url = r.path;
    const who = () => !login ? (core.hasCompany() ? core.owner : null) : sid ? one('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.active=1', sha(sid), Date.now()) : null;
    const begin = u => { const t = token(), d = token(); ex('DELETE FROM sessions WHERE expires<?', Date.now()); ex('DELETE FROM devices WHERE at<?', Date.now() - 400 * 864e5); ex('INSERT INTO sessions VALUES(?,?,?)', sha(t), u.id, Date.now() + DAYS * 864e5); ex('INSERT INTO devices VALUES(?,?,?)', sha(d), u.id, Date.now()); cookie('sid', t, DAYS * 86400); cookie('dev', d, 400 * 86400); };
    try {
      if ((!login && !privateHost(r.host)) || (r.origin && r.origin !== 'null' && new URL(r.origin).host !== r.host)) throw new Oops('Open the app from its own address.', 403);
      if (r.method === 'GET') {
        const u = who();
        if (url === '/api/state') return ok(u ? full(u) : { setup: !online && core.needsSetup(), login });
        const ph = /^\/api\/photo\/(\d+)$/.exec(url), data = ph && u && core.photo(ph[1], u); if (data) return { status: 200, bytes: data, type: 'image/jpeg', headers: { 'Cache-Control': 'private, max-age=86400' } };
        // A copy of the records for safe keeping. Photos and passwords are left out.
        if (url === '/api/backup' && u?.role === 'owner') { const out = {}; for (const { name } of q("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\'")) if (!SKIP.has(name) && name !== 'photos') out[name] = q(`SELECT * FROM ${name}`).map(({ pass, salt, ...x }) => x);
          return ok({ app: 'Grela', saved: new Date().toISOString(), tables: out }, { headers: { 'Content-Disposition': `attachment; filename="grela-backup-${new Date().toISOString().slice(0, 10)}.json"` } }); }
        throw new Oops('Not found.', 404);
      }
      if (r.method !== 'POST' || !(r.type || '').startsWith('application/json')) throw new Oops('Not found.', 404);
      const body = await r.read();
      // Moves the records from the computer to the online app. Works once, only with the key, only while the online app is empty.
      if (url === '/api/load' && online) {
        if (!loadKey || blocked('load', 5) || sha(String(r.key || '')) !== sha(loadKey)) { missed('load', 60); throw new Oops('Not found.', 404); } if (core.hasCompany()) throw new Oops('The online app already has data.', 409);
        core.tx(() => { ex('PRAGMA defer_foreign_keys=ON'); for (const [t, rows] of Object.entries(body.tables)) { if (!/^[a-z_]+$/.test(t) || SKIP.has(t)) continue; for (const x of rows) { const k = Object.keys(x).filter(c => /^[a-z_0-9]+$/.test(c)); ex(`INSERT INTO ${t}(${k.join(',')}) VALUES(${k.map(() => '?').join(',')})`, ...k.map(c => x[c]?.b64 ? Buffer.from(x[c].b64, 'base64') : x[c])); } } });
        core.ready(); return ok({ loaded: Object.fromEntries(Object.keys(body.tables).filter(t => !SKIP.has(t)).map(t => [t, one(`SELECT COUNT(*) c FROM ${t}`).c])) });
      }
      if (url === '/api/setup' && !online) { const u = core.setup(body, loadSample); if (login) begin(u); return ok({ state: full(login ? u : core.owner) }); }
      if (!login && ['/api/login', '/api/logout', '/api/password'].includes(url)) throw new Oops('Not found.', 404);
      const ip = `ip:${r.ip || ''}`, wait = 'Too many tries. Wait a few minutes, then try again.';
      if (url === '/api/login') {
        const name = String(body.username || '').trim().toLowerCase(), key = `user:${name.slice(0, 60)}`, dev = read('dev'), known = dev && one('SELECT u.username n FROM devices d JOIN users u ON u.id=d.user_id WHERE d.token=?', sha(dev))?.n?.toLowerCase() === name;
        // The second limit counts tries from everywhere together, because a PIN has only 6 numbers. A phone that signed in before is not held back by it.
        if (blocked(ip, 8) || (!known && blocked(key, 20))) throw new Oops(wait, 429);
        // The admin signs in only with the PIN page. The team page never accepts the admin.
        const team = body.link === 'team', u = team && name === ADMIN ? null : core.login(name, body.password); if (!u) { missed(ip, 5); missed(key, 60); throw new Oops(name === ADMIN && !team ? 'That PIN is not right.' : 'The user name or password is not right.', 401); }
        ex('DELETE FROM tries WHERE key IN(?,?)', ip, key); begin(u); return ok({ state: full(u) });
      }
      const u = who(); if (!u) throw new Oops(login ? 'Please sign in again.' : 'Set up the company first.', 401);
      if (url === '/api/logout') { ex('DELETE FROM sessions WHERE token=?', sha(sid)); cookie('sid', '', 0); return ok({}); }
      if (url === '/api/password') { if (blocked(ip, 8)) throw new Oops(wait, 429); try { core.password(u, body.old, body.next); } catch (e) { if (/not right/.test(e.message)) missed(ip, 5); throw e; } ex('DELETE FROM sessions WHERE user_id=? AND token<>?', u.id, sha(sid)); return ok({ state: full(u) }); }
      if (url === '/api/clear-sample') { if (u.role !== 'owner') throw new Oops('Your role does not allow this.', 403); backup(); core.clearSample(); return ok({ state: full(u) }); }
      const result = core.run(url.slice(5), body, u); return ok({ result, state: full(u) });
    } catch (e) { if (e instanceof Oops) return { status: e.status, body: { error: e.message }, cookies }; console.error(e); return { status: 500, body: { error: 'Something went wrong. Nothing was saved.' }, cookies }; }
  }
  return { core, handle };
}
