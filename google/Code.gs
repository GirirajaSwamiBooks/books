/* ==================================================================
   Book Sales — the Google spreadsheet copy
   ------------------------------------------------------------------
   The records live on Cloudflare. This script fetches them every
   minute and redraws this spreadsheet when something has changed,
   just like the original app's spreadsheets.

   The spreadsheet is a COPY to read, filter and download: anything
   typed into it is replaced on the next update.

   Setting it up (once):
     1. Fill in the two lines below (from the app: Settings › Google Spreadsheet).
     2. Save, choose "start" in the list of functions above, press ▶ Run,
        and allow access when Google asks.
   ================================================================== */

var APP_ADDRESS = 'PASTE_THE_APP_ADDRESS_HERE';   // for example https://book-sales.yourname.workers.dev
var LINK_CODE   = 'PASTE_THE_LINK_CODE_HERE';

/* Run once: copies everything now and then every minute. */
function start() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'update') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('update').timeBased().everyMinutes(1).create();
  PropertiesService.getScriptProperties().deleteProperty('ver');
  update();
  Logger.log('Done. The spreadsheet now updates itself every minute.');
}

/* Run any time to stop the updates. */
function stop() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  Logger.log('Stopped. Run "start" to begin again.');
}

/* Fetches the records and redraws the tabs if anything changed. */
function update() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), props = PropertiesService.getScriptProperties();
    var since = props.getProperty('ver');
    var res = UrlFetchApp.fetch(String(APP_ADDRESS).replace(/\/+$/, '') + '/api', {
      method: 'post', contentType: 'text/plain', muteHttpExceptions: true,
      payload: JSON.stringify({ action: 'sheetExport', code: LINK_CODE, since: since === null ? -1 : Number(since), sheetUrl: ss.getUrl() })
    });
    var j = JSON.parse(res.getContentText());
    if (!j.ok) throw new Error(j.error || 'The app said no.');
    if (j.same) return;
    ss.setSpreadsheetTimeZone('Asia/Kolkata');
    j.tables.forEach(function (t, i) { draw_(ss, t.name, t.rows, i); });
    var first = ss.getSheetByName('Sheet1');
    if (first && ss.getSheets().length > 1) ss.deleteSheet(first);
    props.setProperty('ver', String(j.ver));
  } finally {
    lock.releaseLock();
  }
}

var NOTE = 'This is a read-only spreadsheet. The app overwrites this data once per minute. If you would like to work with the data, please make a copy. Understand that any changes you make in your copy will not reflect in the live app.';

function draw_(ss, name, rows, position) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name, position);
  sh.clearContents();
  var width = rows.reduce(function (w, r) { return Math.max(w, r.length); }, 1);
  var grid = rows.map(function (r) {
    var out = r.map(function (v) { return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v; });
    while (out.length < width) out.push('');
    return out;
  });
  // Row 1: the read-only message. Row 2: the headings. Then the records.
  var top = [NOTE]; while (top.length < width) top.push('');
  grid.unshift(top);
  if (sh.getMaxColumns() < width) sh.insertColumnsAfter(sh.getMaxColumns(), width - sh.getMaxColumns());
  if (sh.getMaxRows() < grid.length + 1) sh.insertRowsAfter(sh.getMaxRows(), grid.length + 1 - sh.getMaxRows());
  sh.getRange(1, 1, grid.length, width).setValues(grid);
  sh.getRange(1, 1, 1, sh.getMaxColumns()).breakApart();
  sh.getRange(1, 1, 2, sh.getMaxColumns()).clearFormat();
  // The message spans exactly the columns with data, breaking onto more lines when it needs to.
  var px = 0;
  for (var c = 1; c <= width; c++) px += sh.getColumnWidth(c);
  var lines = Math.max(1, Math.ceil(NOTE.length * 7.5 / Math.max(px - 8, 50)));
  sh.getRange(1, 1, 1, width).merge().setFontWeight('bold').setWrap(true).setVerticalAlignment('middle');
  sh.setRowHeightsForced(1, 1, lines * 17 + 8);
  sh.getRange(2, 1, 1, width).setFontWeight('bold').setBackground('#f6e7cc');
  sh.setFrozenRows(2);
}
