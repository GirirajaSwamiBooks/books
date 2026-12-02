/* A real SQLite database in memory, set up the way Cloudflare's is. */
import { DatabaseSync } from 'node:sqlite';
import { makeStore } from '../server/store.js';
import { answer } from '../server/app.js';
export function db() {
  const sql = new DatabaseSync(':memory:');
  const exec = (q, ...p) => { const st = sql.prepare(q); return /^\s*select/i.test(q) ? st.all(...p) : (st.run(...p), []); };
  const store = makeStore(exec);
  store.tx = f => { sql.exec('BEGIN'); try { const r = f(); sql.exec('COMMIT'); return r; } catch (e) { sql.exec('ROLLBACK'); throw e; } };
  return { exec, ask: body => answer(store, typeof body === 'string' ? body : JSON.stringify(body)) };
}
