/* node test/google.cjs — google/Code.gs against a stand-in for Google, fed by the real app rules. */
const vm = require('vm'), fs = require('fs'), path = require('path');
(async () => {
  const { db } = await import('./testdb.js');
  const g = db(); const ask = b => g.ask(b);
  const tok = ask({ action: 'firstPerson', idToken: await g.google('g@gmail.com', 'G') }).token;
  ask({ action: 'saveBook', token: tok, book: { title: '=Odd title', lang: 'English', price: 100 } });
  const code = ask({ action: 'sheetInfo', token: tok }).linkCode;
  const sheets = new Map(), props = {}; let fetches = 0;
  const Sheet = name => { const s = { name, grid: [], maxR: 1000, maxC: 26, clearContents() { s.grid = []; }, getMaxColumns: () => s.maxC, getMaxRows: () => s.maxR,
    insertColumnsAfter(a, n) { s.maxC += n; }, insertRowsAfter(a, n) { s.maxR += n; }, setFrozenRows() {}, getColumnWidth: () => 100, setRowHeightsForced() {},
    getRange: (r, c, nr, nc) => ({ setValues(v) { if (nc > s.maxC || nr > s.maxR) throw new Error('too big'); s.grid = v; return this; }, setFontWeight() { return this; }, setBackground() { return this; }, setFontColor() { return this; }, clearFormat() { return this; }, setWrapStrategy() { return this; }, breakApart() { return this; }, merge() { return this; }, setWrap() { return this; }, setVerticalAlignment() { return this; } }) }; return s; };
  const ss = { getUrl: () => 'https://docs.google.com/spreadsheets/d/x', setSpreadsheetTimeZone() {}, getSheetByName: n => sheets.get(n) || null,
    insertSheet: n => { const s = Sheet(n); sheets.set(n, s); return s; }, getSheets: () => [...sheets.values()], deleteSheet: s => sheets.delete(s.name) };
  ss.insertSheet('Sheet1');
  const ctx = { Logger: { log() {} }, SpreadsheetApp: { getActiveSpreadsheet: () => ss, WrapStrategy: { OVERFLOW: 'OVERFLOW' } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => k in props ? props[k] : null, setProperty: (k, v) => props[k] = String(v), deleteProperty: k => delete props[k] }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => ({ timeBased: () => ({ everyMinutes: () => ({ create() {} }) }) }) },
    UrlFetchApp: { fetch: (url, o) => { fetches++; return { getContentText: () => JSON.stringify(ask(o.payload)) }; } } };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'google', 'Code.gs'), 'utf8').replace("'PASTE_THE_LINK_CODE_HERE'", JSON.stringify(code)), ctx);
  const t = [];
  ctx.start();
  t.push(['start draws every tab and removes Sheet1', sheets.size === 9 && !sheets.has('Sheet1')]);
  t.push(['a title starting with = stays text', JSON.stringify(sheets.get('Books').grid).includes("'=Odd title")]);
  t.push(['every tab starts with the read-only message, headings underneath', [...sheets.values()].every(s => /^This is a read-only spreadsheet\./.test(s.grid[0][0]) && s.grid[0].length === s.grid[1].length) && sheets.get('Books').grid[1][0] === 'Title']);
  const before = fetches; ctx.update();
  t.push(['nothing changed: nothing redrawn', fetches === before + 1 && props.ver]);
  t.push(['the app learns the spreadsheet', ask({ action: 'state', token: tok }).state.sheetUrl === 'https://docs.google.com/spreadsheets/d/x']);
  t.forEach(([n, k]) => console.log((k ? 'PASS ' : 'FAIL ') + n));
  if (t.some(x => !x[1])) process.exitCode = 1;
})();
