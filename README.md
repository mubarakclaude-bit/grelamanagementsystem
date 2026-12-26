# Grela: irrigation company system

Needs Node 24 or newer. Nothing else to install.

- Start: `npm start`, then open http://localhost:4310
- Sign in: the main address is only for the admin, with a PIN of 6 numbers. Everyone else uses the address ending in `/team`, with a user name and password. A new installation prints its starting PIN once in the terminal. Each person changes their own under More. The admin adds users under More, Users.
- If the admin PIN is lost: `LOGIN=0 npm start` opens the app on this computer without signing in. It does not reset the PIN.
- Use from a phone on the same Wi-Fi: `npm run phone`, then open the address it prints. Use this only on a Wi-Fi network you trust, because the connection is not encrypted.
- Back up: `npm run backup`. A copy of the records without photos is under Settings.
- Run the checks: `npm test`

Roles: admin does everything. Sales makes projections and handles clients, without costs, invoices or profit. A project manager sees only the projects given to them, records site work, purchases and photos, and uses their own site cash.

Files: `core.js` business rules, `public/calc.js` pricing, `schema.js` tables, `api.js` sign-in and requests, `server.js` runs it on a computer (data in `data/app.db`), `worker.js` and `wrangler.jsonc` run it on Cloudflare.

## Online, on Cloudflare
- Publish a change: push it to the `main` branch. Cloudflare publishes it by itself, and the records online are kept. Run `npm test` first.
- The online app has its own records. `move.js` copies the records of this computer there once, while the online app is still empty. After that, use only the online app, because the two do not sync.
- `LOAD_KEY` is a secret used only for that copy. Delete it afterwards with `npx wrangler secret delete LOAD_KEY`.
