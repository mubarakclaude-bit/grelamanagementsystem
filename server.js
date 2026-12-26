import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openDb } from './db.js';
import { createApi } from './api.js';
import { Oops } from './core.js';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const PUBLIC = path.join(import.meta.dirname, 'public');
const SAFE = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };

// login: false opens the app directly as the admin. Only for one computer.
export function createApp(dataDir, { login = true } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const db = openDb(path.join(dataDir, 'app.db')), api = createApi(db, { login, secure: !!process.env.HTTPS, backup: () => db.prepare('VACUUM INTO ?').run(path.join(dataDir, `before-clear-${Date.now()}.db`)) });
  const read = req => new Promise((ok, no) => { const parts = []; let size = 0; req.on('data', c => { size += c.length; if (size > 5e6) { no(new Oops('That file is too large.', 413)); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString() || '{}')); } catch { no(new Oops('The request could not be read.')); } }); req.on('error', no); });
  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SAFE)) res.setHeader(k, v);
    try {
      const url = new URL(req.url, 'http://x').pathname, h = req.headers;
      if (url.startsWith('/api/')) {
        const a = await api.handle({ method: req.method, path: url, host: h.host, origin: h.origin, type: h['content-type'], cookie: h.cookie, ip: req.socket.remoteAddress, read: () => read(req) });
        if (a.cookies?.length) res.setHeader('Set-Cookie', a.cookies);
        res.writeHead(a.status, { 'Content-Type': a.type || 'application/json', 'Cache-Control': 'no-store', ...a.headers }); return res.end(a.bytes || JSON.stringify(a.body));
      }
      const file = path.join(PUBLIC, url === '/' ? 'index.html' : url === '/team' ? 'team.html' : path.normalize(decodeURIComponent(url)));
      if (!file.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(file)] || !existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': 'no-cache' }); res.end(readFileSync(file));
    } catch (e) { if (!res.headersSent) { console.error(e); res.writeHead(400); } res.end(); }
  });
  return { server, core: api.core, db };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 4310, host = process.env.HOST || '127.0.0.1', login = process.env.LOGIN !== '0' || host !== '127.0.0.1';
  const { server } = createApp(process.env.DATA_DIR || path.join(import.meta.dirname, 'data'), { login });
  server.listen(port, host, () => { console.log(`Laptop: http://localhost:${port}`);
    if (host === '0.0.0.0') for (const n of Object.values(os.networkInterfaces()).flat()) if (n.family === 'IPv4' && !n.internal) console.log(`Phone on the same Wi-Fi: http://${n.address}:${port}`); });
}
