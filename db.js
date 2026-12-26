import { DatabaseSync } from 'node:sqlite';
import { prepareDb } from './schema.js';

export function openDb(file) {
  const db = new DatabaseSync(file); db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON');
  // The first version allowed only three roles. Rebuild that table once so new roles can be saved.
  if (/CHECK\(role/.test(db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get()?.sql || '')) {
    db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
    try {
      db.exec(`CREATE TABLE users_new(id INTEGER PRIMARY KEY, name TEXT NOT NULL, username TEXT NOT NULL UNIQUE COLLATE NOCASE, role TEXT NOT NULL, pass TEXT NOT NULL, salt TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
        INSERT INTO users_new SELECT id,name,username,role,pass,salt,active FROM users; DROP TABLE users; ALTER TABLE users_new RENAME TO users; COMMIT`);
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys=ON'); }
  }
  return prepareDb(db);
}
