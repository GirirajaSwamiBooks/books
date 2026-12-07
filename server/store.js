/* The database: one SQLite table of records (one row per record, as JSON)
   and one of settings ("props"). `exec(sql, ...params)` returns an array of rows. */
export function makeStore(exec) {
  exec('CREATE TABLE IF NOT EXISTS rec (n INTEGER PRIMARY KEY AUTOINCREMENT, tab TEXT NOT NULL, data TEXT NOT NULL)');
  exec('CREATE INDEX IF NOT EXISTS rec_tab ON rec (tab, n)');
  exec('CREATE TABLE IF NOT EXISTS prop (k TEXT PRIMARY KEY, v TEXT)');
  return {
    rows: tab => exec('SELECT n, data FROM rec WHERE tab = ? ORDER BY n', tab),
    add: (tab, data) => { exec('INSERT INTO rec (tab, data) VALUES (?, ?)', tab, data); },
    put: (n, data) => { exec('UPDATE rec SET data = ? WHERE n = ?', data, n); },
    del: n => { exec('DELETE FROM rec WHERE n = ?', n); },
    getProp: k => { const r = exec('SELECT v FROM prop WHERE k = ?', k); return r.length ? r[0].v : null; },
    setProp: (k, v) => { exec('INSERT INTO prop (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', k, String(v)); },
    delProp: k => { exec('DELETE FROM prop WHERE k = ?', k); },
    /* The practice space (spaces.js): every record and setting, and putting a copy back. */
    dump: () => ({ rec: exec('SELECT n, tab, data FROM rec ORDER BY n'), prop: exec('SELECT k, v FROM prop') }),
    allRecs: () => exec('SELECT n, tab, data FROM rec'),
    addAt: (n, tab, data) => { exec('INSERT INTO rec (n, tab, data) VALUES (?, ?, ?)', n, tab, data); },
    allProps: () => exec('SELECT k, v FROM prop'),
    props: prefix => { const o = {}; exec('SELECT k, v FROM prop WHERE k LIKE ?', prefix + '%').forEach(r => { o[r.k] = r.v; }); return o; }
  };
}
