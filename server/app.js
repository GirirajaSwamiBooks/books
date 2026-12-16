/* ==================================================================
   Book Sales — the app's rules (runs on Cloudflare)
   ------------------------------------------------------------------
   Every request from the web page comes here as { action, token, ... }.
   ACTIONS below lists every thing the app can do: to add a feature,
   add an action here and a button in public/index.html that calls it.

   Records live in one SQLite database (a Cloudflare Durable Object).
   Each kind of record is a "tab" (TABS below), kept as rows of JSON,
   so adding a new kind of record or a new field needs no database
   changes: just name it in TABS.
   ================================================================== */

var TIME_ZONE_MINUTES = 330;               // IST (UTC+5:30): all dates and times are kept in IST
var SESSION_DAYS = 60;                     // how long a sign-in lasts on a device

/* Each tab: [key used by the app, column heading in the Sheet] */
export var TABS = {
  'People':      [['name','Name'],['login','Google account (email)'],['added','Added'],['active','Active'],['access','Access']],   // access: '' / universal, or readonly
  'Books':       [['id','Book ID'],['title','Title'],['lang','Language'],['price','Price (₹)'],['active','Active'],['added','Added'],['deleted','Deleted']],
  'Regions':     [['id','Region ID'],['name','Name'],['closed','Closed'],['added','Added']],
  'Events':      [['id','Event ID'],['region','Region ID'],['name','Name'],['start','Start'],['end','End'],['closed','Closed'],['added','Added']],
  'Stock Moves': [['id','Move ID'],['when','When'],['book','Book ID'],['title','Title'],['from','From ID'],['fromName','From'],
                  ['to','To ID'],['toName','To'],['qty','Copies'],['kind','Kind'],['note','Note'],['by','By'],['deleted','Deleted']],
  'Sales':       [['id','Sale ID'],['when','When'],['place','Place ID'],['placeName','Place'],['book','Book ID'],['title','Title'],
                  ['qty','Copies'],['price','Price (₹)'],['amount','Amount (₹)'],['pay','Payment'],['status','Status'],
                  ['buyer','Buyer'],['note','Note'],['by','By'],['paidOn','Paid on'],['deleted','Deleted'],
                  // Invoice (kept on a sale's first row only): its number per region, the code its QR shows,
                  // who it is billed to, the discount (%) and any courier charge (₹, on top of the books).
                  ['inv','Invoice'],['invReg','Invoice region'],['invN','Invoice no.'],['vk','Check code'],
                  ['billAddr','Bill-to address'],['billGst','Bill-to GST'],['billContact','Bill-to contact person'],['billPhone','Bill-to phone'],['billEmail','Bill-to email'],
                  ['disc','Discount %'],['ship','Courier (₹)'],
                  // Whose invoice details it prints (a region id, or 'all' for the default) and the signature.
                  ['invFrom','Invoice details from'],['invSig','Signed by'],
                  // What the invoice prints, fixed when first made (JSON: seller, bank, signature, day signed).
                  ['invSnap','Invoice as made'],
                  // Earlier versions of this invoice, frozen (JSON list): a transaction update makes 3-A, 3-B…
                  ['invHist','Earlier invoice versions'],
                  // "I need to add expenses" (first row): ship is what it does to the invoice (+ the buyer pays it,
                  // - the buyer paid it for us, 0 we paid it); shipBy buyer | me (buyer paid for us) | mine;
                  // shipX the linked expense (kept even when the expense is taken off, so it can come back).
                  ['shipDesc','Expense description'],['shipBy','Expense paid by'],['shipX','Expense ID']],
  'Expenses':    [['id','Expense ID'],['date','Date'],['place','Place ID'],['placeName','Place'],['cat','Category'],['desc','Description'],
                  ['amount','Amount (₹)'],['paidBy','Paid by'],['note','Note'],['by','Recorded by'],['when','Recorded'],['deleted','Deleted'],
                  ['sale','Sale ID'],['photos','Photos']],   // photos: ids in the photo table, comma separated   // an expense added from a sale: changed only from that sale
  'Activity Log':[['id','Entry ID'],['when','When'],['by','By'],['what','What happened'],['key','Record'],['undo','How to undo'],
                  ['undone','Undone'],['undoneBy','Undone by'],['undoneAt','Undone at']],
  'Settings':    [['key','Setting'],['value','Value']]
};

var DEFAULT_SETTINGS = {
  appName: 'Book Sales',
  subtitle: '',
  payTypes: 'Cash\nUPI\nCard\nBank Transfer',
  expenseCats: 'Printing\nShipping\nTravel\nFood\nVenue\nSupplies\nOther'
};
/* Invoice settings: shown with their defaults but only stored once someone saves them
   (so they cost no writes until then). */
var INVOICE_SETTINGS = { invSeller: '', invBank: '', invSigner: '' };
/* Invoices: on in the live app since 13 Dec 2026 (INVOICES_LIVE, with INVOICES in
   public/config.js). Setting both to false would show them in the practice space only. */
var INVOICES_LIVE = true;
function invoicesOn_() { return PRACTICE_ || INVOICES_LIVE || DB.getProp('invoicesLive') === '1'; }

/* ---------------- request router ---------------- */

var PUBLIC = { hello: 1, firstPerson: 1, signIn: 1, sheetExport: 1, verifyInvoice: 1 };

var PRACTICE_ = false;                     // true for the practice space (worker.js sets it, never the page)
var SHEET_ACTIONS = { sheetExport: 1, sheetInfo: 1, newLinkCode: 1 };

function handle_(req) {
  var a = String(req.action || '');
  PRACTICE_ = !!req.practice;
  // The practice space gets its copy of the live records the first time it is used (spaces.js).
  if (PRACTICE_ && !DB.getProp('practiceCopiedAt')) return { ok: false, needCopy: true, error: 'The practice space is still being set up. Please try again.' };
  if (PRACTICE_ && SHEET_ACTIONS[a]) return { ok: false, error: 'The practice space has no Google spreadsheet. The real spreadsheet is untouched.' };
  if (!ACTIONS[a]) throw new Error('Unknown request: ' + a);
  if (!PUBLIC[a]) {
    // Practice uses the live sign-in: spaces.js checks it with the live records and passes the login.
    var me = PRACTICE_ ? (req.asLogin ? person_(norm_(req.asLogin)) : null) : who_(req.token);
    if (!me) return { ok: false, signedOut: true, error: 'Please sign in again.' };
    req.me = me;
    // Read only: can look at everything, change nothing.
    if (readOnly_(me) && !READ_OK[a]) return { ok: false, readOnly: true, error: 'You have read-only access, so you can look at everything but not change anything.' };
  }
  if (a === 'state' || a === 'hello' || a === 'log' || a === 'ver' || a === 'sheetExport' || a === 'verifyInvoice' || a === 'photo') return ACTIONS[a](req);
  ensure_();
  var res = ACTIONS[a](req) || {};
  if (res.ok === undefined) res.ok = true;
  if (res.ok && !res.noBump) bump_();
  if (res.ok && req.me) res.state = state_(req.me);
  return res;
}

// What someone with read-only access may still ask for (nothing here writes a record).
var READ_OK = { hello: 1, ver: 1, signIn: 1, signOut: 1, state: 1, log: 1, sheetExport: 1, sheetInfo: 1, verifyInvoice: 1, photo: 1 };
function readOnly_(p) { return !!p && p.access === 'readonly'; }
var ACTIONS = {
  hello: function (r) {
    ensure_();
    var st = settings_();
    return { ok: true, needsFirstPerson: people_().length === 0, appName: st.appName, subtitle: st.subtitle, googleClientId: r.googleClientId || '' };
  },
  ver: function () { return { ok: true, ver: ver_() }; },

  /* --- signing in (with Google) ---
     worker.js checks the Google sign-in and passes the result in as r.verified
     ({ email, name }). Nothing else can set it. */
  firstPerson: function (r) {
    if (!r.verified) throw new Error('Please sign in with Google.');
    if (people_().length) throw new Error('The app is already set up. Please sign in.');
    var p = newPerson_(r.verified.name || r.verified.email.split('@')[0], r.verified.email);
    logIt_(p.name, 'Set up the app with ' + p.login);
    return { token: newSession_(p.login), name: p.name };
  },
  signIn: function (r) {
    if (!r.verified) throw new Error('Please sign in with Google.');
    var p = person_(norm_(r.verified.email));
    if (!p) return { ok: false, notListed: true, error: 'The Google account ' + r.verified.email + ' isn\u2019t on the list of people for this app. Ask someone who uses it to add you on the People page, then try again.' };
    return { token: newSession_(p.login), name: p.name, noBump: true };
  },
  signOut: function (r) { DB.delProp('S:' + r.token); return { noBump: true }; },

  state: function (r) { return { ok: true, state: state_(r.me) }; },
  // Practice: start over from a fresh copy of the live records (spaces.js does the copying).
  practiceReset: function () {
    if (!PRACTICE_) throw new Error('This is the live app, not the practice space.');
    return { wantCopy: true, noBump: true };
  },
  log: function () {
    // Entries from before Delete existed get an id now, so they can have a Delete button too.
    rows_('Activity Log').filter(function (x) { return !x.id; }).forEach(function (x) { x.id = nextId_('Activity Log', 'A'); put_('Activity Log', x); });
    var all = rows_('Activity Log'), out = [];
    var flips = lastFlips_();
    for (var i = all.length - 1; i >= Math.max(0, all.length - 3000); i--) out.push(logView_(all[i], flips));
    return { ok: true, log: out };
  },
  // Delete on an Activity Log entry: undoes what it did (or one line of a stock change).
  undoLog: function (r) {
    var e = find_('Activity Log', r.id);
    if (!e) throw new Error('That entry is gone.');
    var x = entryUndo_(e), u = x && x.u, k = x && x.k;
    if (!k) throw new Error('This entry can\u2019t be undone.');
    if (r.part) {
      if (u.t !== 'moves' || u.ids.indexOf(String(r.part)) < 0) throw new Error('That line is gone.');
      undoMoves_([String(r.part)], r.me.name);
      return;
    }
    if (k.kind !== 'edit') {
      if (isDone_(e, x, lastFlips_())) throw new Error('This was already undone.');
      k.run(u, r.me.name, e);
      return;
    }
    // An edit is put back as it was, unless the same thing was changed again since.
    if (e.undone === 'yes') throw new Error('This was already undone.');
    var all = rows_('Activity Log'), later = null;
    for (var i = all.length - 1; i >= 0 && all[i].id !== e.id && !later; i--) {
      var xu = undoOf_(all[i]);
      // (an undo of a later change doesn't count: it only took that change away)
      if (all[i].key === e.key && all[i].undone !== 'yes' && xu && !xu.of && UNDO_[xu.t] && UNDO_[xu.t].kind === 'edit') later = all[i];
    }
    if (later) throw new Error('This was changed again later (' + later.what + '). Delete that change first.');
    k.run(u, r.me.name, e);
    e = find_('Activity Log', r.id);
    e.undone = 'yes'; e.undoneBy = r.me.name; e.undoneAt = now_(); put_('Activity Log', e);
    if (u.of) { var o = find_('Activity Log', u.of); if (o) { o.undone = ''; o.undoneBy = ''; o.undoneAt = ''; put_('Activity Log', o); } }
  },

  // Delete on an entry with nothing left to undo (already undone, the app's set-up, a new link
  // code, or an old entry the app can't trace): the line is taken out of the Activity Log.
  removeLog: function (r) {
    var e = find_('Activity Log', r.id);
    if (!e) throw new Error('That entry is gone.');
    var x = entryUndo_(e);
    if (x && !isDone_(e, x, lastFlips_())) throw new Error('This entry can still be undone: use its Delete button for that.');
    del_('Activity Log', e._row);
  },

  /* --- people --- */
  addPerson: function (r) {
    var acc = r.access === 'readonly' ? 'readonly' : 'universal';
    var p = newPerson_(r.name, r.email, acc);
    logIt_(r.me.name, 'Added ' + p.name + ' (' + p.login + ')' + (acc === 'readonly' ? ', read only' : ', universal access'), 'P:' + p.login, { t: 'person-add', login: p.login });
  },
  /* Access (People page, Universal people only): 'universal' (everything, and who may do what) or 'readonly'. */
  setAccess: function (r) {
    var p = person_(norm_(r.login)), acc = r.access === 'readonly' ? 'readonly' : 'universal';
    if (!p) throw new Error('No such login.');
    if ((p.access === 'readonly' ? 'readonly' : 'universal') === acc) return { noBump: true };
    if (acc === 'readonly' && !people_().some(function (x) { return x.login !== p.login && !readOnly_(x); })) throw new Error('Someone must keep Universal access.');
    p.access = acc; put_('People', p);
    logIt_(r.me.name, (acc === 'readonly' ? 'Made ' + p.name + ' read only' : 'Gave ' + p.name + ' universal access'), 'P:' + p.login);
  },
  removePerson: function (r) { removePerson_(norm_(r.login), r.me); },

  /* --- the Google spreadsheet copy ---
     Google's script (google/Code.gs) asks for this every minute with the link
     code, and redraws the spreadsheet whenever something has changed. */
  sheetExport: function (r) {
    ensure_();
    var code = DB.getProp('linkCode');
    if (!code || String(r.code || '') !== code) return { ok: false, error: 'The link code is not right. Copy it again from the app: Settings › Google Spreadsheet.' };
    if (r.sheetUrl && /^https:\/\/docs\.google\.com\//.test(String(r.sheetUrl)) && DB.getProp('sheetUrl') !== String(r.sheetUrl)) DB.setProp('sheetUrl', String(r.sheetUrl));
    // Google asks every minute: keep "last checked" in memory, and save it at most every 6 hours (fewer Cloudflare writes).
    SHEET_SEEN_ = now_();
    var saved = DB.getProp('sheetSeen');
    if (!saved || Date.parse(SHEET_SEEN_.replace(' ', 'T') + 'Z') - Date.parse(saved.replace(' ', 'T') + 'Z') >= 6 * 36e5) DB.setProp('sheetSeen', SHEET_SEEN_);
    var v = ver_();
    if (Number(r.since) === v) return { ok: true, same: true, ver: v };
    return { ok: true, ver: v, tables: sheetTables_() };
  },
  sheetInfo: function () {
    if (!DB.getProp('linkCode')) DB.setProp('linkCode', uuid_().replace(/-/g, '').slice(0, 24));
    return { ok: true, noBump: true, linkCode: DB.getProp('linkCode'), sheetUrl: DB.getProp('sheetUrl') || '', sheetSeen: SHEET_SEEN_ || DB.getProp('sheetSeen') || '' };
  },
  newLinkCode: function (r) {
    DB.setProp('linkCode', uuid_().replace(/-/g, '').slice(0, 24));
    logIt_(r.me.name, 'Made a new Google link code (the spreadsheet needs the new code)');
    return { noBump: true, linkCode: DB.getProp('linkCode') };
  },

  /* --- settings --- */
  saveSettings: function (r) {
    var have = rows_('Settings'), changed = [], before = {}, now = settings_();
    Object.keys(DEFAULT_SETTINGS).concat(Object.keys(INVOICE_SETTINGS)).forEach(function (k) {
      if (r.settings[k] === undefined) return;
      var v = String(r.settings[k]).trim(), row = have.filter(function (x) { return x.key === k; })[0];
      if (row) { if (String(row.value) !== v) { before[k] = String(row.value); row.value = v; put_('Settings', row); changed.push(k); } }
      else if (v !== now[k]) { before[k] = now[k]; add_('Settings', { key: k, value: v }); changed.push(k); }
    });
    // "Save for everyone" on the invoice details also puts this person back on everyone's details.
    var mk = myInvKey_(r.me), mine = have.filter(function (x) { return x.key === mk; })[0];
    if (r.clearMyInvoice && mine && String(mine.value)) { before[mk] = String(mine.value); mine.value = ''; put_('Settings', mine); changed.push('their own invoice details (now everyone\u2019s)'); }
    if (changed.length) logIt_(r.me.name, 'Changed settings: ' + changed.map(function (k) { return SETTING_NAMES[k] || k; }).join(', '), 'settings', { t: 'settings', before: before });
  },

  /* Invoice details for one person only (Settings › Invoices › Save for me only): one Settings
     row per person, 'inv:<login>' = { invSeller, invBank, invSigner } as JSON ('' = use everyone's). */
  saveMyInvoice: function (r) {
    var k = myInvKey_(r.me);
    var row = rows_('Settings').filter(function (x) { return x.key === k; })[0];
    var m = r.mine || {}, v = r.clear ? '' : JSON.stringify({ invSeller: String(m.invSeller || '').trim().slice(0, 1000),
      invBank: String(m.invBank || '').trim().slice(0, 1000), invSigner: clip_(m.invSigner, 80) });
    var was = row ? String(row.value) : '';
    if (was === v) return { noBump: true };
    if (row) { row.value = v; put_('Settings', row); } else add_('Settings', { key: k, value: v });
    logIt_(r.me.name, v ? 'Changed their own invoice details' : 'Went back to everyone\u2019s invoice details', 'settings', { t: 'settings', before: (function () { var o = {}; o[k] = was; return o; })() });
  },

  /* Invoice details by region (Settings › Invoices › Region). For everyone: the default is the
     invSeller/invBank rows, a region is one row 'invr:<region id>' (JSON, '' = use the default).
     For me only: kept in my own row (see myInv_). details null = use everyone's again. */
  saveInvoiceDetails: function (r) {
    var reg = String(r.region || 'all');
    var d = r.details ? { invSeller: String(r.details.invSeller || '').trim().slice(0, 1000), invBank: String(r.details.invBank || '').trim().slice(0, 1000) } : null;
    if (/^C/.test(reg)) {   // one of my own custom settings: only ever mine
      var mk0 = myInvKey_(r.me), mine0 = myInv_(settings_raw_()[mk0]), b0 = {};
      if (!mine0.c[reg]) throw new Error('Those settings are gone.');
      if (!d) throw new Error('Nothing to save.');
      mine0.c[reg] = Object.assign({ name: mine0.c[reg].name }, d);
      if (!setRow_(mk0, myInvStr_(mine0), b0)) return { noBump: true };
      logIt_(r.me.name, 'Changed their custom invoice settings \u201c' + mine0.c[reg].name + '\u201d', 'settings', { t: 'settings', before: b0 });
      return;
    }
    if (reg !== 'all' && !invWhere_(reg)) throw new Error('That region is gone.');
    var before = {}, words = [], where = invWhere_(reg);
    var mk = myInvKey_(r.me), mine = myInv_(settings_raw_()[mk]), hadMine = reg === 'all' ? !!mine.d : !!mine.r[reg];
    if (r.forAll && d) {
      // Who changed everyone's details and when (people with their own details for it are asked to review).
      var mark = { by: r.me.name, login: String(r.me.login || '').toLowerCase(), at: now_() }, changedAll = false;
      if (reg === 'all') {
        Object.keys(d).forEach(function (k) { if (setRow_(k, d[k], before)) changedAll = true; });
        if (changedAll) setRow_('invch:all', JSON.stringify(mark), before);
      } else {
        var cur = null; try { cur = JSON.parse(settings_raw_()['invr:' + reg] || 'null'); } catch (x) {}
        cur = cur || {};
        if ((cur.invSeller || '') !== d.invSeller || (cur.invBank || '') !== d.invBank)
          changedAll = setRow_('invr:' + reg, d.invSeller || d.invBank ? JSON.stringify(Object.assign({}, d, mark)) : '', before);
      }
      if (changedAll) words.push('everyone’s invoice details (' + where + ')');
    }
    if (r.forAll || !d) { if (reg === 'all') delete mine.d; else delete mine.r[reg]; }
    else if (reg === 'all') mine.d = d; else mine.r[reg] = d;
    if (d && !r.forAll) { var ch = invChange_(reg); if (ch) mine.seen[reg] = ch.at; }   // saving my own: I have seen the latest change
    if (setRow_(mk, myInvStr_(mine), before)) words.push(r.forAll || !d ? (hadMine ? 'went back to everyone’s invoice details (' + where + ')' : '') : 'their own invoice details (' + where + ')');
    words = words.filter(function (w, i) { return w && words.indexOf(w) === i; });
    if (!Object.keys(before).length) return { noBump: true };
    logIt_(r.me.name, 'Changed ' + words.join(', and '), 'settings', { t: 'settings', before: before });
  },
  /* A person's own named custom settings (Settings › Invoices › Add custom settings): seller and
     bank details under a name, offered in that person's drop-downs only. Kept in their own row (c). */
  addCustomInvoice: function (r) {
    var name = clip_(r.name, 60), mk = myInvKey_(r.me), mine = myInv_(settings_raw_()[mk]), before = {};
    if (!name) throw new Error('Please give these settings a name.');
    if (Object.keys(mine.c).some(function (k) { return mine.c[k].name.toLowerCase() === name.toLowerCase(); })) throw new Error('You already have settings with that name.');
    var id = 'C' + Date.now().toString(36), d = r.details || {};
    mine.c[id] = { name: name, invSeller: String(d.invSeller || '').trim().slice(0, 1000), invBank: String(d.invBank || '').trim().slice(0, 1000) };
    setRow_(mk, myInvStr_(mine), before);
    logIt_(r.me.name, 'Added their custom invoice settings \u201c' + name + '\u201d', 'settings', { t: 'settings', before: before });
    return { id: id };
  },
  deleteCustomInvoice: function (r) {
    var id = String(r.id || ''), mk = myInvKey_(r.me), mine = myInv_(settings_raw_()[mk]), before = {};
    if (!mine.c[id]) return { noBump: true };
    var name = mine.c[id].name; delete mine.c[id];
    setRow_(mk, myInvStr_(mine), before);
    logIt_(r.me.name, 'Deleted their custom invoice settings \u201c' + name + '\u201d', 'settings', { t: 'settings', before: before });
  },
  /* "<name> has changed the default settings for this region": Keep my custom settings (only notes
     that I've seen it) or Accept the changes (back on everyone's). One write to my own row. */
  reviewInvoiceChange: function (r) {
    var reg = String(r.region || 'all'), ch = invChange_(reg);
    if (!ch) return { noBump: true };
    var mk = myInvKey_(r.me), mine = myInv_(settings_raw_()[mk]), before = {}, where = invWhere_(reg);
    mine.seen[reg] = ch.at;
    if (r.accept) { if (reg === 'all') delete mine.d; else delete mine.r[reg]; }
    if (!setRow_(mk, myInvStr_(mine), before)) return { noBump: true };
    if (r.accept) logIt_(r.me.name, 'Accepted ' + ch.by + '’s invoice details (' + where + ')', 'settings', { t: 'settings', before: before });
  },
  /* My signature names (Settings › Invoices › My signatures), one of them primary. In my own row. */
  saveMySignatures: function (r) {
    var mk = myInvKey_(r.me), mine = myInv_(settings_raw_()[mk]), seen = {};
    // Each signature: its name, and the seller's mobile and email printed with it ({ n, m, e }, or just a name).
    var list = (r.signers || []).map(function (x) { return typeof x === 'object' && x ? { n: clip_(x.n, 80), m: clip_(x.m, 30), e: clip_(x.e, 80) } : { n: clip_(x, 80), m: '', e: '' }; })
      .filter(function (x) { var k = x.n.toLowerCase(); if (!x.n || seen[k]) return false; return (seen[k] = true); }).slice(0, 10);
    mine.sig = list.map(function (x) { return x.n; });
    mine.sc = {}; list.forEach(function (x) { if (x.m || x.e) mine.sc[x.n.toLowerCase()] = { m: x.m, e: x.e }; });
    mine.p = Math.max(0, Math.min(mine.sig.length - 1, Number(r.primary) || 0));
    var before = {};
    if (!setRow_(mk, myInvStr_(mine), before)) return { noBump: true };
    logIt_(r.me.name, 'Changed their invoice signatures', 'settings', { t: 'settings', before: before });
  },

  /* --- books --- */
  saveBook: function (r) {
    var b = r.book || {}, title = clip_(b.title, 120);
    if (!title) throw new Error('Please give the book a title.');
    var price = num_(b.price);
    if (price < 0) throw new Error('The price can’t be below zero.');
    var row = b.id ? find_('Books', b.id) : null;
    if (b.id && (!row || row.deleted === 'yes')) throw new Error('That book has been deleted.');
    var clash = rows_('Books').filter(function (x) { return x.id !== b.id && x.active !== 'no' && x.deleted !== 'yes' &&
      x.title.toLowerCase() === title.toLowerCase() && String(x.lang).toLowerCase() === String(b.lang || '').trim().toLowerCase(); })[0];
    if (clash) throw new Error('"' + title + '" in ' + (b.lang || 'that language') + ' is already in the list.');
    if (row) {
      var before = pick_(row, BOOK_FIELDS), wasHidden = row.active === 'no';
      row.title = title; row.lang = clip_(b.lang, 40); row.price = price;
      if (b.active !== undefined) row.active = b.active ? 'yes' : 'no';
      put_('Books', row);
      var hid = row.active === 'no';
      logIt_(r.me.name, (hid !== wasHidden ? (hid ? 'Hid the book ' : 'Showed the book ') : 'Edited the book ') + title + (row.lang ? ' (' + row.lang + ')' : '') + ' at ₹' + price,
        row.id, { t: 'book-edit', id: row.id, before: before });
      return { id: row.id };
    }
    var id = nextId_('Books', 'B');
    add_('Books', { id: id, title: title, lang: clip_(b.lang, 40), price: price, active: 'yes', added: now_() });
    logIt_(r.me.name, 'Added the book ' + title + (b.lang ? ' (' + b.lang + ')' : '') + ' at ₹' + price, id, { t: 'book-add', id: id });
    return { id: id };
  },
  deleteBook: function (r) { deleteBook_(String(r.id || ''), r.me.name); },

  /* --- regions and events --- */
  saveRegion: function (r) {
    var name = clip_(r.name, 80);
    if (!name) throw new Error('Please give the region a name.');
    if (r.id) {
      var row = find_('Regions', r.id); if (!row) throw new Error('That region is gone.');
      var was = row.name, before = pick_(row, PLACE_FIELDS.Regions); row.name = name; if (r.closed !== undefined) row.closed = r.closed ? 'yes' : '';
      put_('Regions', row);
      logIt_(r.me.name, r.closed !== undefined ? (r.closed ? 'Closed' : 'Reopened') + ' the region ' + name : 'Renamed the region ' + was + ' to ' + name,
        row.id, { t: 'place-edit', id: row.id, before: before });
      return { id: row.id };
    }
    if (rows_('Regions').some(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })) throw new Error('There is already a region called ' + name + '.');
    var id = nextId_('Regions', 'R');
    add_('Regions', { id: id, name: name, closed: '', added: now_() });
    logIt_(r.me.name, 'Added the region ' + name, id, { t: 'place-add', id: id });
    return { id: id };
  },
  saveEvent: function (r) {
    var name = clip_(r.name, 80);
    if (!name) throw new Error('Please give the event a name.');
    var reg = find_('Regions', r.region);
    if (!reg) throw new Error('Please choose the region this event belongs to.');
    if (r.id) {
      var row = find_('Events', r.id); if (!row) throw new Error('That event is gone.');
      var before = pick_(row, PLACE_FIELDS.Events);
      row.name = name; row.region = reg.id; row.start = cleanDate_(r.start); row.end = cleanDate_(r.end);
      if (r.closed !== undefined) row.closed = r.closed ? 'yes' : '';
      put_('Events', row);
      logIt_(r.me.name, r.closed !== undefined ? (r.closed ? 'Closed' : 'Reopened') + ' the event ' + name : 'Edited the event ' + name,
        row.id, { t: 'place-edit', id: row.id, before: before });
      return { id: row.id };
    }
    var id = nextId_('Events', 'E');
    add_('Events', { id: id, region: reg.id, name: name, start: cleanDate_(r.start), end: cleanDate_(r.end), closed: '', added: now_() });
    logIt_(r.me.name, 'Added the event ' + name + ' in ' + reg.name, id, { t: 'place-add', id: id });
    return { id: id };
  },
  deletePlace: function (r) { deletePlace_(String(r.id || ''), r.me.name); },

  /* --- stock --- */
  moveStock: function (r) {
    var kind = r.kind; // add | transfer | remove
    if (['add', 'transfer', 'remove'].indexOf(kind) < 0) throw new Error('Unknown kind of stock change.');
    var from = kind === 'add' ? '' : String(r.from || ''), to = kind === 'remove' ? '' : String(r.to || '');
    var places = placeMap_(), books = bookMap_();
    if (from && !places[from]) throw new Error('Please choose where the books come from.');
    if (to && !places[to]) throw new Error('Please choose where the books go.');
    if (from && to && from === to) throw new Error('The books are already there.');
    if (to && places[to].closed) throw new Error(places[to].name + ' is closed. Reopen it first.');
    var items = (r.items || []).map(function (i) { return { book: String(i.book), qty: Math.round(num_(i.qty)) }; })
      .filter(function (i) { return i.qty > 0; });
    if (!items.length) throw new Error('Please type how many copies.');
    if (from) {
      var have = stockAt_(from);
      items.forEach(function (i) {
        if ((have[i.book] || 0) < i.qty) throw new Error('Only ' + (have[i.book] || 0) + ' of ' + (books[i.book] || {}).title + ' at ' + places[from].name + '.');
      });
    }
    var id = nextId_('Stock Moves', 'M', true), when = now_(), note = clip_(r.note, 200), total = 0, ids = [];
    items.forEach(function (i, n) {
      ids.push(id + '-' + (n + 1));
      if (!books[i.book]) throw new Error('Unknown book.');
      total += i.qty;
      add_('Stock Moves', { id: id + '-' + (n + 1), when: when, book: i.book, title: books[i.book].title, from: from, fromName: from ? places[from].name : '',
        to: to, toName: to ? places[to].name : '', qty: i.qty, kind: kind, note: note, by: r.me.name, deleted: '' });
    });
    var words = kind === 'add' ? 'Added ' + total + ' books to ' + places[to].name
      : kind === 'remove' ? 'Took ' + total + ' books out of ' + places[from].name
      : 'Moved ' + total + ' books from ' + places[from].name + ' to ' + places[to].name;
    logIt_(r.me.name, words + (note ? ' (' + note + ')' : ''), id, { t: 'moves', ids: ids });
    return { id: id };
  },
  undoMove: function (r) {
    var id = String(r.id || '');
    undoMoves_(rows_('Stock Moves').filter(function (m) { return m.id.split('-')[0] === id && m.deleted !== 'yes'; }).map(function (m) { return m.id; }), r.me.name);
  },

  /* --- sales --- */
  sell: function (r) {
    var places = placeMap_(), books = bookMap_(), place = places[r.place];
    if (!place) throw new Error('Please choose where the sale happened.');
    var old = r.id ? rows_('Sales').filter(function (s) { return s.id === r.id && s.deleted !== 'yes'; }) : [];
    if (r.id && !old.length) throw new Error('That sale is gone.');
    if (place.closed && !r.id) throw new Error(place.name + ' is closed. Reopen it to record sales.');
    var lines = (r.lines || []).map(function (l) {
      return { book: String(l.book), qty: Math.round(num_(l.qty)), price: num_(l.price) };
    }).filter(function (l) { return l.book === 'DONATION' ? l.price > 0 : l.qty > 0; });
    if (!lines.length) throw new Error('Please choose at least one book (or an amount).');
    var pay = clip_(r.pay, 40);
    if (!pay) throw new Error('Please choose how it was paid.');
    var status = r.status === 'pending' ? 'pending' : 'paid';
    var disc = num_(r.disc), xAmt = num_(r.ship);
    if (disc < 0 || disc > 100) throw new Error('The discount must be between 0 and 100%.');
    if (xAmt < 0) throw new Error('The expense amount can\u2019t be below zero.');
    // "I need to add expenses": who is responsible (an older page sends only a courier amount: the buyer's).
    var shipBy = ['buyer', 'me', 'mine'].indexOf(r.shipBy) >= 0 ? r.shipBy : !('shipBy' in r) && xAmt > 0 ? 'buyer' : '';
    var shipDesc = shipBy ? clip_(r.shipDesc, 200) : '';
    if (shipBy && !(xAmt > 0)) throw new Error('Please type the expense amount.');
    if (shipBy && shipBy !== 'buyer' && !shipDesc) throw new Error('Please say what the expense was for.');
    var ship = shipBy === 'buyer' ? xAmt : shipBy === 'me' ? -xAmt : 0;
    if (status === 'pending' && !clip_(r.buyer, 80)) throw new Error('For a payment still to come, please write who owes it.');
    var have = stockAt_(place.id, r.id || null);
    var need = {};
    lines.forEach(function (l) {
      if (l.book === 'DONATION') return;
      if (!books[l.book]) throw new Error('Unknown book.');
      if (l.price < 0) throw new Error('The price can’t be below zero.');
      need[l.book] = (need[l.book] || 0) + l.qty;
    });
    Object.keys(need).forEach(function (b) {
      if ((have[b] || 0) < need[b]) throw new Error('Only ' + (have[b] || 0) + ' of ' + books[b].title + ' in stock at ' + place.name + '. Add stock or transfer some here first.');
    });
    var id = r.id || nextId_('Sales', 'S', true);
    var when = old.length ? old[0].when : now_();
    var paidOn = status === 'paid' ? (old.length && old[0].paidOn ? old[0].paidOn : now_()) : '';
    // The invoice: a sale of books gets the next number in its region (worked out by counting,
    // so it costs no extra write) and keeps it through edits. Numbers are never reused.
    var inv = pick_(old.length ? old[0] : {}, ['inv', 'invReg', 'invN', 'vk', 'invHist']);
    // "I was updating a transaction, please create a new invoice": the invoice as it was is frozen
    // into invHist and this one becomes 3-A (then 3-B…). An error fix keeps the number and changes it.
    var update = r.invMode === 'update' && old.length && old[0].inv;
    if (update) {
      var hist = []; try { hist = JSON.parse(old[0].invHist || '[]') || []; } catch (x) { hist = []; }
      hist.push(freezeInv_(old));
      inv.invHist = JSON.stringify(hist);
      inv.inv = String(old[0].inv).replace(/-[A-Z]+$/, '') + '-' + letters_(hist.length);
    }
    if (!inv.inv && invoicesOn_() && lines.some(function (l) { return l.book !== 'DONATION'; })) {
      // "This invoice should be a part of <region>'s records": numbered in that region instead.
      var into = r.invInto && r.invInto === r.invFrom && one_('Regions', String(r.invInto)) ? String(r.invInto) : place.id;
      inv = nextInvoice_(into);
    }
    var bill = { billAddr: clip_(r.billAddr, 200), billGst: clip_(r.billGst, 20), billContact: clip_(r.billContact, 80), billPhone: clip_(r.billPhone, 30), billEmail: clip_(r.billEmail, 80),
      disc: disc || '', ship: ship || '', invFrom: clip_(r.invFrom, 20), invSig: clip_(r.invSig, 80), invSnap: update ? snap_(r.invSnap) || (old[0].invSnap || '') : snap_(r.invSnap, old),
      shipDesc: shipDesc, shipBy: shipBy, shipX: old.length ? old[0].shipX || '' : '' };
    // The seller's expense: one row in Expenses, kept in step with the sale (written only when it changes).
    var px = r.shipExp || {};
    var fx = Object.assign({ id: id, place: place.id }, bill);
    saleExp_(fx, shipBy === 'me' || shipBy === 'mine' ? { amount: xAmt, date: cleanDate_(px.date) || when.slice(0, 10), cat: clip_(px.cat, 40) || 'Other',
      paidBy: clip_(px.paidBy, 80), note: clip_(px.note, 300), photos: px.photos, newPhotos: px.newPhotos } : null, r.me.name);
    bill.shipX = fx.shipX || '';
    // An edit rewrites the sale's rows in place (bottom up so row numbers stay right).
    old.slice().reverse().forEach(function (s) { del_('Sales', s._row); });
    var total = ship;
    lines.forEach(function (l, i) {
      var isDon = l.book === 'DONATION', amt = isDon ? l.price : num_(l.qty * l.price * (100 - disc) / 100);
      total += amt;
      add_('Sales', Object.assign({ id: id, when: when, place: place.id, placeName: place.name, book: l.book, title: isDon ? 'Donation' : books[l.book].title,
        qty: isDon ? 0 : l.qty, price: l.price, amount: amt, pay: pay, status: status, buyer: clip_(r.buyer, 80), note: clip_(r.note, 200),
        by: old.length ? old[0].by : r.me.name, paidOn: paidOn, deleted: '' }, i ? {} : inv, i ? {} : bill));
    });
    total = num_(total);
    var what = lines.map(function (l) { return l.book === 'DONATION' ? 'a donation' : l.qty + ' × ' + books[l.book].title; }).join(', ');
    logIt_(r.me.name, (old.length ? 'Edited a sale at ' : 'Sold at ') + place.name + ': ' + what + ' for ₹' + total + ' (' + pay + (status === 'pending' ? ', still to be paid by ' + r.buyer : '') + ')',
      id, old.length ? { t: 'sale-edit', id: id, before: old.map(saleSnap_) } : { t: 'sale-add', id: id });
    return { id: id, inv: inv.inv || '' };
  },
  /* A sale made before invoices: the first time someone asks for its invoice it gets the next
     number in its region. One row is written (the sale's first row), and nothing at all after that. */
  numberSale: function (r) {
    var lines = saleLines_(String(r.id || ''));
    if (!lines.length) throw new Error('That sale is gone.');
    var first = lines[0], had = snapOf_(first), snap = had && (had.s || had.b) ? '' : snap_(r.invSnap);
    // Already numbered and already fixed: nothing to write, ever again.
    if (first.inv && !snap) return { noBump: true, inv: first.inv };
    if (!first.inv) {
      if (!invoicesOn_()) throw new Error('Invoices are not switched on.');
      if (!lines.some(function (s) { return s.book !== 'DONATION'; })) throw new Error('A donation has no invoice.');
      Object.assign(first, nextInvoice_(first.place));
    }
    if (snap) first.invSnap = snap;
    put_('Sales', first);
    return { inv: first.inv };
  },
  deleteSale: function (r) { deleteSale_(String(r.id || ''), r.me.name); },
  /* The page an invoice's QR code opens (worker.js draws it). Anyone may ask, but only
     with the sale's check code, which is printed on that invoice alone. Writes nothing. */
  verifyInvoice: function (r) {
    var lines = byId_('Sales')[String(r.id || '')] || [], first = lines[0];
    if (!first || !first.vk || String(r.k || '') !== first.vk) return { ok: false, error: 'No invoice matches this code.' };
    var books = lines.filter(function (s) { return s.book !== 'DONATION'; });
    var total = num_(books.reduce(function (t, s) { return t + num_(s.amount); }, 0) + num_(first.ship));
    var vers = []; try { vers = (JSON.parse(first.invHist || '[]') || []).map(function (v) { return v.inv; }); } catch (x) {}
    return { ok: true, inv: first.inv, earlier: vers, when: first.when, buyer: first.buyer, copies: books.reduce(function (t, s) { return t + num_(s.qty); }, 0),
      total: total, cancelled: first.deleted === 'yes', pending: first.status === 'pending', seller: String((snapOf_(first) || {}).s || sharedInv_(first.invFrom || first.invReg).invSeller || '').trim().split('\n')[0].trim() };
  },
  markPaid: function (r) {
    var lines = rows_('Sales').filter(function (s) { return s.id === r.id && s.deleted !== 'yes'; });
    if (!lines.length) throw new Error('That sale is gone.');
    var pay = clip_(r.pay, 40) || lines[0].pay, before = pick_(lines[0], PAID_FIELDS);
    lines.forEach(function (s) { s.status = 'paid'; s.pay = pay; s.paidOn = now_(); put_('Sales', s); });
    logIt_(r.me.name, 'Marked as paid: ₹' + num_(lines.reduce(function (t, s) { return t + num_(s.amount) + num_(s.ship); }, 0)) + ' from ' + (lines[0].buyer || 'a buyer') + ' at ' + lines[0].placeName + ' (' + pay + ')',
      lines[0].id, { t: 'paid', id: lines[0].id, before: before });
  },

  /* --- expenses --- */
  saveExpense: function (r) {
    var x = r.expense || {}, places = placeMap_();
    fromSale_(x.id ? one_('Expenses', x.id) : null);
    var amount = num_(x.amount);
    if (!(amount > 0)) throw new Error('Please type the amount.');
    var desc = clip_(x.desc, 200);
    if (!desc) throw new Error('Please say what the expense was for.');
    var date = cleanDate_(x.date);
    if (!date) throw new Error('Please give the date.');
    var place = x.place ? places[x.place] : null;
    if (x.place && !place) throw new Error('That place is gone.');
    var row = x.id ? find_('Expenses', x.id) : null;
    if (x.id && (!row || row.deleted === 'yes')) throw new Error('That expense has been deleted.');
    var before = row ? pick_(row, EXP_FIELDS) : null;
    var rec = row || { id: nextId_('Expenses', 'X'), by: r.me.name, when: now_(), deleted: '' };
    rec.date = date; rec.place = place ? place.id : ''; rec.placeName = place ? place.name : 'General';
    rec.cat = clip_(x.cat, 40) || 'Other'; rec.desc = desc; rec.amount = amount; rec.paidBy = clip_(x.paidBy, 80); rec.note = clip_(x.note, 300);
    rec.photos = photos_(row, x.photos, x.newPhotos);
    if (row) put_('Expenses', rec); else add_('Expenses', rec);
    logIt_(r.me.name, (row ? 'Edited an expense: ' : 'Added an expense: ') + desc + ', ₹' + amount + ' (' + rec.placeName + ')',
      rec.id, row ? { t: 'exp-edit', id: rec.id, before: before } : { t: 'exp-add', id: rec.id });
    return { id: rec.id };
  },
  deleteExpense: function (r) { deleteExpense_(String(r.id || ''), r.me.name); },
  /* Deleting an expense that was added on a sale: the sale's "I need to add expenses" is taken off.
     We paid it ourselves: the invoice is untouched. The buyer paid it for us: it was taken off the
     invoice, so the invoice changes: corrected (invMode 'error') or a new one, 3-A ('update'). */
  removeSaleExpense: function (r) {
    var x = one_('Expenses', String(r.id || ''));
    if (!live_(x)) throw new Error('That expense is already deleted.');
    var lines = x.sale ? saleLines_(x.sale) : [];
    if (!lines.length) { deleteExpense_(x.id, r.me.name); return; }
    var f = lines[0], before = lines.map(saleSnap_);
    if (f.shipBy === 'me' && f.inv) {
      if (r.invMode !== 'error' && r.invMode !== 'update') throw new Error('Please choose how the invoice should change.');
      if (r.invMode === 'update') {
        var hist = []; try { hist = JSON.parse(f.invHist || '[]') || []; } catch (e) { hist = []; }
        hist.push(freezeInv_(lines));
        f.invHist = JSON.stringify(hist);
        f.inv = String(f.inv).replace(/-[A-Z]+$/, '') + '-' + letters_(hist.length);
      }
    }
    f.ship = ''; f.shipBy = ''; put_('Sales', f);   // shipX stays, so undo can bring the expense back
    x.deleted = 'yes'; put_('Expenses', x);
    logIt_(r.me.name, 'Deleted an expense from a sale: ' + x.desc + ', ₹' + x.amount + ' (' + x.placeName + ')' + (f.inv && r.invMode === 'update' ? '; new invoice ' + f.inv : ''),
      f.id, { t: 'sale-edit', id: f.id, before: before });
    return { inv: f.inv || '' };
  },
  /* One expense photo (the app asks only when it is shown). Writes nothing. */
  photo: function (r) { return { ok: true, data: DB.photoGet(String(r.id || '')) }; }
};

/* ---------------- deleting, and undoing from the Activity Log ----------------
   Every entry in the Activity Log carries how to undo it ("undo"). Deleting
   something writes its own entry, which can in turn bring it back. An entry
   that added something shows as undone while that thing is gone (and the other
   way round); an edit is marked undone when it is put back from the log. */

var BOOK_FIELDS = ['title', 'lang', 'price', 'active'];
var PLACE_FIELDS = { Regions: ['name', 'closed'], Events: ['name', 'region', 'start', 'end', 'closed'] };
var EXP_FIELDS = ['date', 'place', 'placeName', 'cat', 'desc', 'amount', 'paidBy', 'note', 'photos'];
var PAID_FIELDS = ['status', 'pay', 'paidOn'];
var INV_FIELDS = ['inv', 'invReg', 'invN', 'vk', 'billAddr', 'billGst', 'billContact', 'billPhone', 'billEmail', 'disc', 'ship', 'invFrom', 'invSig', 'invSnap', 'invHist', 'shipDesc', 'shipBy', 'shipX'];
var SALE_FIELDS = ['id', 'when', 'place', 'placeName', 'book', 'title', 'qty', 'price', 'amount', 'pay', 'status', 'buyer', 'note', 'by', 'paidOn'].concat(INV_FIELDS);
var SETTING_NAMES = { appName: 'app name', subtitle: 'line under the name', payTypes: 'payment types', expenseCats: 'kinds of expense', invSeller: 'invoice seller details', invBank: 'invoice bank details', invSigner: 'invoice signature' };

function pick_(row, keys) { var o = {}; keys.forEach(function (k) { o[k] = row[k]; }); return o; }
function saleSnap_(s) { return pick_(s, SALE_FIELDS); }
function live_(x) { return x && x.deleted !== 'yes'; }
function one_(name, id) { return (byId_(name)[String(id || '')] || [])[0] || null; }
function placeTab_(id) { return String(id).charAt(0) === 'R' ? 'Regions' : 'Events'; }
function placeRow_(id) { return id ? one_(placeTab_(id), id) : null; }
function saleLines_(id) { return (byId_('Sales')[id] || []).filter(live_); }
function undoOf_(e) { if (!e.undo) return null; try { return JSON.parse(e.undo); } catch (x) { return null; } }
function needPlace_(id, name) { if (id && !placeRow_(id)) throw new Error((name || 'That place') + ' has been deleted. Bring it back first (Activity Log).'); }
function revertWords_(e, u) { var o = u.of ? find_('Activity Log', u.of) : null; return o ? 'Put back: ' + o.what : 'Undid: ' + e.what; }

var UNDO_ = {
  'person-add': { kind: 'add', done: function (u) { return !person_(u.login); }, run: function (u, by) { removePerson_(u.login, { name: by, login: '' }); } },
  'person-del': { kind: 'del', done: function (u) { return !!person_(u.login); }, run: function (u, by) {
    var p = rows_('People').filter(function (x) { return x.login === u.login; })[0];
    if (!p) throw new Error('That person is gone.');
    p.active = 'yes'; put_('People', p);
    logIt_(by, 'Brought back ' + p.name + ' (' + p.login + ')', 'P:' + p.login, { t: 'person-add', login: p.login });
  } },
  'settings': { kind: 'edit', run: function (u, by, e) {
    var have = rows_('Settings'), cur = settings_(), back = {};
    Object.keys(u.before).forEach(function (k) {
      back[k] = cur[k] === undefined ? '' : cur[k];
      var row = have.filter(function (x) { return x.key === k; })[0];
      if (row) { row.value = u.before[k]; put_('Settings', row); } else add_('Settings', { key: k, value: u.before[k] });
    });
    logIt_(by, revertWords_(e, u), 'settings', { t: 'settings', before: back, of: e.id });
  } },
  'book-add': { kind: 'add', done: function (u) { return !live_(one_('Books', u.id)); }, run: function (u, by) { deleteBook_(u.id, by); } },
  'book-del': { kind: 'del', done: function (u) { return live_(one_('Books', u.id)); }, run: function (u, by) {
    var b = one_('Books', u.id); if (!b) throw new Error('That book is gone.');
    bookClash_(b);
    var lines = (u.moves || []).map(function (id) { return one_('Stock Moves', id); }).filter(Boolean);
    lines.forEach(function (m) { needPlace_(m.from, m.fromName); needPlace_(m.to, m.toName); });
    lines.forEach(function (m) { m.deleted = ''; put_('Stock Moves', m); });
    b.deleted = ''; put_('Books', b);
    logIt_(by, 'Brought back the book ' + b.title + (b.lang ? ' (' + b.lang + ')' : '') + (lines.length ? ', with its stock' : ''), b.id, { t: 'book-add', id: b.id });
  } },
  'book-edit': { kind: 'edit', run: function (u, by, e) {
    var b = one_('Books', u.id); if (!live_(b)) throw new Error('That book has been deleted.');
    var back = pick_(b, BOOK_FIELDS);
    BOOK_FIELDS.forEach(function (k) { b[k] = u.before[k]; });
    bookClash_(b);
    put_('Books', b);
    logIt_(by, revertWords_(e, u), b.id, { t: 'book-edit', id: b.id, before: back, of: e.id });
  } },
  'place-add': { kind: 'add', done: function (u) { return !placeRow_(u.id); }, run: function (u, by) { deletePlace_(u.id, by); } },
  'place-del': { kind: 'del', done: function (u) { return !!placeRow_(u.id); }, run: function (u, by) {
    var tab = placeTab_(u.id), row = u.row;
    if (tab === 'Events') needPlace_(row.region, 'Its region');
    add_(tab, row);
    logIt_(by, 'Brought back ' + (tab === 'Regions' ? 'the region ' : 'the event ') + row.name, u.id, { t: 'place-add', id: u.id });
  } },
  'place-edit': { kind: 'edit', run: function (u, by, e) {
    var tab = placeTab_(u.id), row = placeRow_(u.id);
    if (!row) throw new Error('That ' + (tab === 'Regions' ? 'region' : 'event') + ' has been deleted.');
    if (tab === 'Events') needPlace_(u.before.region, 'Its region');
    var back = pick_(row, PLACE_FIELDS[tab]);
    PLACE_FIELDS[tab].forEach(function (k) { row[k] = u.before[k]; });
    put_(tab, row);
    logIt_(by, revertWords_(e, u), u.id, { t: 'place-edit', id: u.id, before: back, of: e.id });
  } },
  'moves': { kind: 'add', done: function (u) { return u.ids.every(function (id) { return !live_(one_('Stock Moves', id)); }); },
    run: function (u, by) { undoMoves_(u.ids, by); } },
  'moves-del': { kind: 'del', done: function (u) { return u.ids.every(function (id) { return live_(one_('Stock Moves', id)); }); },
    run: function (u, by) { restoreMoves_(u.ids, by); } },
  'sale-add': { kind: 'add', done: function (u) { return !saleLines_(u.id).length; }, run: function (u, by) { deleteSale_(u.id, by); } },
  'sale-del': { kind: 'del', done: function (u) { return saleLines_(u.id).length > 0; }, run: function (u, by) {
    var lines = (byId_('Sales')[u.id] || []).filter(function (s) { return s.deleted === 'yes'; });
    if (!lines.length) throw new Error('That sale is gone.');
    saleFits_(lines, u.id);
    lines.forEach(function (s) { s.deleted = ''; put_('Sales', s); });
    saleExp_(lines[0], null, by);
    logIt_(by, 'Brought back a sale at ' + lines[0].placeName + ': ' + saleWords_(lines), u.id, { t: 'sale-add', id: u.id });
  } },
  'sale-edit': { kind: 'edit', run: function (u, by, e) {
    var cur = saleLines_(u.id);
    if (!cur.length) throw new Error('That sale has been deleted.');
    saleFits_(u.before, u.id);
    var back = cur.map(saleSnap_);
    // A sale numbered by this edit keeps its invoice number (numbers are never reused).
    var keep = u.before[0] && !u.before[0].inv && cur[0].inv ? pick_(cur[0], ['inv', 'invReg', 'invN', 'vk']) : {};
    if (u.before[0] && !u.before[0].shipX && cur[0].shipX) keep.shipX = cur[0].shipX;   // so an expense this edit added is taken off again
    cur.slice().reverse().forEach(function (s) { del_('Sales', s._row); });
    u.before.forEach(function (s, i) { add_('Sales', Object.assign({}, s, { deleted: '' }, i ? {} : keep)); });
    if (u.before[0]) saleExp_(Object.assign({}, u.before[0], keep), null, by);
    logIt_(by, revertWords_(e, u), u.id, { t: 'sale-edit', id: u.id, before: back, of: e.id });
  } },
  'paid': { kind: 'edit', run: function (u, by, e) {
    var lines = saleLines_(u.id);
    if (!lines.length) throw new Error('That sale has been deleted.');
    var back = pick_(lines[0], PAID_FIELDS);
    lines.forEach(function (s) { PAID_FIELDS.forEach(function (k) { s[k] = u.before[k]; }); put_('Sales', s); });
    logIt_(by, revertWords_(e, u), u.id, { t: 'paid', id: u.id, before: back, of: e.id });
  } },
  'exp-add': { kind: 'add', done: function (u) { return !live_(one_('Expenses', u.id)); }, run: function (u, by) { deleteExpense_(u.id, by); } },
  'exp-del': { kind: 'del', done: function (u) { return live_(one_('Expenses', u.id)); }, run: function (u, by) {
    var x = one_('Expenses', u.id); if (!x) throw new Error('That expense is gone.');
    needPlace_(x.place, x.placeName);
    x.deleted = ''; put_('Expenses', x);
    logIt_(by, 'Brought back an expense: ' + x.desc + ', ₹' + x.amount + ' (' + x.placeName + ')', x.id, { t: 'exp-add', id: x.id });
  } },
  'exp-edit': { kind: 'edit', run: function (u, by, e) {
    var x = one_('Expenses', u.id); if (!live_(x)) throw new Error('That expense has been deleted.');
    needPlace_(u.before.place, u.before.placeName);
    var back = pick_(x, EXP_FIELDS);
    EXP_FIELDS.forEach(function (k) { x[k] = u.before[k]; });
    put_('Expenses', x);
    logIt_(by, revertWords_(e, u), x.id, { t: 'exp-edit', id: x.id, before: back, of: e.id });
  } }
};

/* Only the newest "deleted" entry for a thing can bring it back (an older one
   would bring back an older copy of it). Stock lines are exact, so not those. */
function lastFlips_() {
  var m = {};
  rows_('Activity Log').forEach(function (e) { var x = entryUndo_(e); if (x && x.k.kind !== 'edit' && x.u.t.indexOf('moves') < 0) m[x.key] = e.id; });
  return m;
}
function isDone_(e, x, flips) {
  if (x.k.kind === 'edit') return e.undone === 'yes';
  return !!x.k.done(x.u) || (x.k.kind === 'del' && x.u.t !== 'moves-del' && flips[x.key] !== e.id);
}
// How to undo an entry: what it carries, or for an older entry, worked out from its words.
function entryUndo_(e) {
  var u = undoOf_(e), key = e.key;
  if (!u) { var g = infer_(e); if (g) { u = g.u; key = g.key; } }
  return u && UNDO_[u.t] ? { u: u, k: UNDO_[u.t], key: key } : null;
}
function infer_(e) {
  var w = String(e.what || ''), m, hits;
  if (w.indexOf('Added the book ') === 0) {
    hits = rows_('Books').filter(function (b) { return w.indexOf('Added the book ' + b.title + (b.lang ? ' (' + b.lang + ')' : '') + ' at ₹') === 0; });
    return hits.length === 1 ? { u: { t: 'book-add', id: hits[0].id }, key: hits[0].id } : null;
  }
  if (w.indexOf('Added the region ') === 0) {
    hits = rows_('Regions').filter(function (x) { return w === 'Added the region ' + x.name; });
    return hits.length === 1 ? { u: { t: 'place-add', id: hits[0].id }, key: hits[0].id } : null;
  }
  if (w.indexOf('Added the event ') === 0) {
    var places = placeMap_();
    hits = rows_('Events').filter(function (x) { return w === 'Added the event ' + x.name + ' in ' + (places[x.region] || {}).name; });
    return hits.length === 1 ? { u: { t: 'place-add', id: hits[0].id }, key: hits[0].id } : null;
  }
  if ((m = /^(Added|Removed) .+ \(([^()\s]+@[^()\s]+)\)$/.exec(w))) {
    var login = m[2].toLowerCase();
    if (!rows_('People').some(function (p) { return p.login === login; })) return null;
    return { u: { t: m[1] === 'Added' ? 'person-add' : 'person-del', login: login }, key: 'P:' + login };
  }
  return null;
}

// What the Activity Log page shows for one entry: can = Delete undoes it; otherwise Delete takes the line out.
function logView_(e, flips) {
  var o = { id: e.id, when: e.when, by: e.by, what: e.what };
  var x = entryUndo_(e), u = x && x.u, k = x && x.k;
  if (!k) return o;
  o.undone = isDone_(e, x, flips);
  if (o.undone && k.kind === 'edit' && e.undoneBy) o.undoneBy = e.undoneBy;
  o.can = !o.undone;
  if (u.t === 'moves' && u.ids.length > 1) {
    o.parts = u.ids.map(function (id) {
      var m = one_('Stock Moves', id);
      var b = m && one_('Books', m.book);
      return { id: id, text: m ? m.qty + ' × ' + m.title + (b && b.lang ? ' (' + b.lang + ')' : '') : 'a removed line', undone: !live_(m) };
    });
  }
  return o;
}

function removePerson_(login, me) {
  var p = person_(login);
  if (!p) throw new Error('No such login.');
  if (p.login === me.login) throw new Error('You can\u2019t remove your own login.');
  p.active = 'no'; put_('People', p);
  logIt_(me.name, 'Removed ' + p.name + ' (' + p.login + ')', 'P:' + p.login, { t: 'person-del', login: p.login });
}

function bookClash_(b) {
  var t = String(b.title).toLowerCase(), l = String(b.lang).toLowerCase();
  var c = rows_('Books').filter(function (x) { return x.id !== b.id && live_(x) && x.active !== 'no' && String(x.title).toLowerCase() === t && String(x.lang).toLowerCase() === l; })[0];
  if (c && b.active !== 'no') throw new Error('"' + b.title + '" in ' + (b.lang || 'that language') + ' is already in the list.');
}

// A book goes with the stock entered for it, but never once it has been sold.
function deleteBook_(id, by) {
  var b = one_('Books', id);
  if (!live_(b)) throw new Error('That book is already deleted.');
  var sold = rows_('Sales').filter(function (s) { return live_(s) && s.book === id; }).length;
  if (sold) throw new Error(b.title + ' has sales recorded, so it can\u2019t be deleted. You can hide it instead.');
  var moves = rows_('Stock Moves').filter(function (m) { return live_(m) && m.book === id; });
  moves.forEach(function (m) { m.deleted = 'yes'; put_('Stock Moves', m); });
  b.deleted = 'yes'; put_('Books', b);
  logIt_(by, 'Deleted the book ' + b.title + (b.lang ? ' (' + b.lang + ')' : '') + (moves.length ? ', with its stock' : ''), id,
    { t: 'book-del', id: id, moves: moves.map(function (m) { return m.id; }) });
}

// Regions and events can only be deleted while nothing has been recorded there.
function deletePlace_(id, by) {
  var tabName = placeTab_(id), row = placeRow_(id);
  if (!row) throw new Error('That place is gone.');
  var used = rows_('Stock Moves').some(function (m) { return live_(m) && (m.from === id || m.to === id); }) ||
    rows_('Sales').some(function (s) { return live_(s) && s.place === id; }) ||
    rows_('Expenses').some(function (x) { return live_(x) && x.place === id; }) ||
    (tabName === 'Regions' && rows_('Events').some(function (e) { return e.region === id; }));
  if (used) throw new Error(row.name + ' already has books, sales, expenses or events, so it can\u2019t be deleted. You can close it instead.');
  var snap = {}; TABS[tabName].forEach(function (c) { snap[c[0]] = row[c[0]]; });
  del_(tabName, row._row);
  logIt_(by, 'Deleted ' + (tabName === 'Regions' ? 'the region ' : 'the event ') + row.name, id, { t: 'place-del', id: id, row: snap });
}

function movesWords_(lines) {
  return lines.map(function (m) { return m.qty + ' × ' + m.title; }).join(', ') + (lines[0].fromName ? ' from ' + lines[0].fromName : '') + (lines[0].toName ? ' to ' + lines[0].toName : '');
}
// Taking books back out of the place they went to must not leave it below zero.
function undoMoves_(ids, by) {
  var lines = ids.map(function (id) { return one_('Stock Moves', id); }).filter(live_);
  if (!lines.length) throw new Error('That stock change is already undone.');
  movesFit_(lines, 'to', 'Some of those books were already sold or moved on from ', ', so this can\u2019t be undone.');
  lines.forEach(function (m) { m.deleted = 'yes'; put_('Stock Moves', m); });
  logIt_(by, 'Undid a stock change: ' + movesWords_(lines), lines[0].id.split('-')[0], { t: 'moves-del', ids: lines.map(function (m) { return m.id; }) });
}
function restoreMoves_(ids, by) {
  var lines = ids.map(function (id) { return one_('Stock Moves', id); }).filter(function (m) { return m && m.deleted === 'yes'; });
  if (!lines.length) throw new Error('That stock change is already back.');
  lines.forEach(function (m) { needPlace_(m.from, m.fromName); needPlace_(m.to, m.toName); if (!live_(one_('Books', m.book))) throw new Error('The book ' + m.title + ' has been deleted. Bring it back first.'); });
  movesFit_(lines, 'from', 'Those books are no longer all at ', ', so this can\u2019t be brought back.');
  lines.forEach(function (m) { m.deleted = ''; put_('Stock Moves', m); });
  logIt_(by, 'Brought back a stock change: ' + movesWords_(lines), lines[0].id.split('-')[0], { t: 'moves', ids: lines.map(function (m) { return m.id; }) });
}
// The copies taken away from a place (side 'to' when undoing, 'from' when bringing back) must still be there.
function movesFit_(lines, side, pre, post) {
  var need = {};
  lines.forEach(function (m) { if (!m[side]) return; var k = m[side] + '|' + m.book; need[k] = (need[k] || 0) + num_(m.qty); });
  Object.keys(need).forEach(function (k) {
    var place = k.split('|')[0], book = k.split('|')[1];
    if ((stockAt_(place)[book] || 0) < need[k]) throw new Error(pre + lines.filter(function (m) { return m[side] === place; })[0][side + 'Name'] + post);
  });
}

function saleWords_(lines) {
  return lines.map(function (s) { return s.book === 'DONATION' ? 'a donation' : s.qty + ' × ' + s.title; }).join(', ') +
    ' (₹' + num_(lines.reduce(function (t, s) { return t + num_(s.amount) + num_(s.ship); }, 0)) + ')';
}
// A sale coming back needs its place, its books and the copies to still be there.
function saleFits_(lines, id) {
  needPlace_(lines[0].place, lines[0].placeName);
  var have = stockAt_(lines[0].place, id), need = {};
  lines.forEach(function (s) {
    if (s.book === 'DONATION') return;
    if (!live_(one_('Books', s.book))) throw new Error('The book ' + s.title + ' has been deleted. Bring it back first.');
    need[s.book] = (need[s.book] || 0) + num_(s.qty);
  });
  Object.keys(need).forEach(function (b) {
    if ((have[b] || 0) < need[b]) throw new Error('Only ' + (have[b] || 0) + ' of ' + one_('Books', b).title + ' are in stock at ' + lines[0].placeName + ' now, so this can\u2019t be done.');
  });
}
function deleteSale_(id, by) {
  var lines = saleLines_(id);
  if (!lines.length) throw new Error('That sale is already deleted.');
  lines.forEach(function (s) { s.deleted = 'yes'; put_('Sales', s); });
  saleExp_(Object.assign({}, lines[0], { shipBy: '' }), null, by);   // its expense goes with it
  logIt_(by, 'Deleted a sale at ' + lines[0].placeName + ': ' + saleWords_(lines), id, { t: 'sale-del', id: id });
}

/* A sale's own expense ("I am responsible for the expense"): brought into line with the sale's
   first row f (shipBy, shipDesc, shipX, ship). d: the expense form's details (amount, date…), or
   null to keep what the row has. A new expense sets f.shipX. Nothing is written when nothing changes. */
function saleExp_(f, d, by) {
  var row = f.shipX ? one_('Expenses', f.shipX) : null, on = f.shipBy === 'me' || f.shipBy === 'mine';
  if (!on || f.deleted === 'yes') { if (live_(row)) { row.deleted = 'yes'; put_('Expenses', row); } return; }
  var place = placeRow_(f.place);
  var rec = row || { id: nextId_('Expenses', 'X'), by: by, when: now_(), amount: 0, date: '', cat: 'Other', paidBy: '', note: '' };
  var was = row ? JSON.stringify(pick_(row, EXP_FIELDS.concat(['deleted', 'sale']))) : '';
  if (d) { rec.amount = d.amount; rec.date = d.date; rec.cat = d.cat; rec.paidBy = d.paidBy; rec.note = d.note; rec.photos = photos_(row, d.photos, d.newPhotos); }
  if (f.shipBy === 'me' && num_(f.ship)) rec.amount = -num_(f.ship);
  rec.desc = f.shipDesc || rec.desc || 'Expense'; rec.place = f.place; rec.placeName = place ? place.name : ''; rec.sale = f.id; rec.deleted = '';
  if (!row) { add_('Expenses', rec); f.shipX = rec.id; }
  else if (JSON.stringify(pick_(rec, EXP_FIELDS.concat(['deleted', 'sale']))) !== was) put_('Expenses', rec);
}
/* An expense's photos: the ones it had that are kept, then the new ones (each shrunk on the phone,
   one row each in the photo table). A photo taken off stays stored, so undo can bring it back. */
var MAX_PHOTOS_ = 6, MAX_PHOTO_CHARS_ = 1500000;
function photos_(row, keep, fresh) {
  var had = String(row && row.photos || '').split(',').filter(String);
  // Only photos taken off on purpose go: a save that doesn't send the list keeps them all,
  // and an expense coming back (ticked again on its sale) keeps the ones it had.
  var ids = !Array.isArray(keep) || (row && row.deleted === 'yes') ? had.slice() : keep.map(String).filter(function (id) { return had.indexOf(id) >= 0; });
  fresh = Array.isArray(fresh) ? fresh : [];
  if (ids.length + fresh.length > MAX_PHOTOS_) throw new Error('An expense can have up to ' + MAX_PHOTOS_ + ' photos.');
  fresh.forEach(function (d) {
    d = String(d || '');
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(d)) throw new Error('That photo could not be read. Please try another.');
    if (d.length > MAX_PHOTO_CHARS_) throw new Error('That photo is too large. Please try again.');
  });
  fresh.forEach(function (d) { var id = 'F' + uuid_().replace(/-/g, '').slice(0, 16); DB.photoAdd(id, String(d)); ids.push(id); });
  return ids.join(',');
}
// An expense that belongs to a sale is changed only from that sale.
function fromSale_(row) {
  if (row && row.sale && saleLines_(row.sale).length) throw new Error('This expense belongs to a sale. Change it from that sale (Edit on the sale).');
}
function deleteExpense_(id, by) {
  var row = one_('Expenses', id);
  if (!live_(row)) throw new Error('That expense is already deleted.');
  fromSale_(row);
  row.deleted = 'yes'; put_('Expenses', row);
  logIt_(by, 'Deleted an expense: ' + row.desc + ', ₹' + row.amount + ' (' + row.placeName + ')', id, { t: 'exp-del', id: id });
}

/* ---------------- what the app sees ---------------- */

function state_(me) {
  var live = function (x) { return x.deleted !== 'yes'; };
  var strip = function (list, keys) { return list.map(function (x) { var o = {}; keys.forEach(function (k) { o[k] = x[k]; }); return o; }); };
  return {
    ver: ver_(),
    sheetUrl: DB.getProp('sheetUrl') || '',              // practice shows the live spreadsheet's link too (copied, read only)
    practice: PRACTICE_ ? { copiedAt: DB.getProp('practiceCopiedAt') || '' } : null,
    me: { name: me.name, login: me.login, access: readOnly_(me) ? 'readonly' : 'universal' },
    settings: settings_(),
    // Read only doesn't see the People page: names only (for who recorded what), no logins or access.
    people: people_().map(function (p) { return readOnly_(me) ? { name: p.name } : { name: p.name, login: p.login, access: readOnly_(p) ? 'readonly' : 'universal' }; }),
    books: strip(rows_('Books').filter(live), ['id', 'title', 'lang', 'price', 'active']),
    regions: strip(rows_('Regions'), ['id', 'name', 'closed']),
    events: strip(rows_('Events'), ['id', 'region', 'name', 'start', 'end', 'closed']),
    moves: strip(rows_('Stock Moves').filter(live), ['id', 'when', 'book', 'from', 'to', 'qty', 'kind', 'note', 'by']),
    sales: strip(rows_('Sales').filter(live), ['id', 'when', 'place', 'book', 'qty', 'price', 'amount', 'pay', 'status', 'buyer', 'note', 'by', 'paidOn'].concat(INV_FIELDS)),
    expenses: strip(rows_('Expenses').filter(live), ['id', 'date', 'place', 'cat', 'desc', 'amount', 'paidBy', 'note', 'by', 'when', 'sale', 'photos'])
  };
}

/* What the Google spreadsheet shows: one tab each, first row = headings.
   To add a tab or a column to the spreadsheet, change it here only. */
var SHIP_BY_ = { buyer: 'the buyer', me: 'the seller (the buyer paid it for us)', mine: 'the seller' };
function sheetTables_() {
  var places = placeMap_(), books = bookMap_(), regionOf = {};
  rows_('Regions').forEach(function (x) { regionOf[x.id] = x.name; });
  rows_('Events').forEach(function (x) { regionOf[x.id] = (places[x.region] || {}).name || ''; });
  var live = function (x) { return x.deleted !== 'yes'; };
  var sales = rows_('Sales').filter(live), moves = rows_('Stock Moves').filter(live), exps = rows_('Expenses').filter(live);
  // Totals per place
  var sum = {};
  var t = function (id) { return sum[id] = sum[id] || { sold: 0, coll: 0, pend: 0, don: 0, exp: 0, us: 0 }; };
  // An expense the buyer pays is collected for it, not earned: left out of the totals.
  sales.forEach(function (x) { var o = t(x.place), m = num_(x.amount) + Math.min(0, num_(x.ship)); if (x.book !== 'DONATION') o.sold += num_(x.qty); else o.don += num_(x.amount); if (x.status === 'pending') o.pend += m; else o.coll += m;if (num_(x.ship) < 0 && x.status !== 'pending') o.coll -= num_(x.ship); });   // paid: the whole sale is collected (incl. the expense the buyer paid for us)
  exps.forEach(function (x) { t(x.place || '').exp += num_(x.amount); });
  // Stock on hand: one row per book, one column per place
  var plist = [];
  rows_('Regions').forEach(function (rg) { plist.push(rg); rows_('Events').filter(function (e) { return e.region === rg.id; }).forEach(function (e) { plist.push(e); }); });
  var have = {};
  plist.forEach(function (p) { have[p.id] = stockAt_(p.id); });
  // Summary: one line per region (its own stock and all its events together), then the total
  var summary = [['Region', 'Books in stock', 'Books sold', 'Payments pending (₹)', 'Sales total (₹)', 'Expenses (₹)', 'Net sales (₹)']];
  var line = function (name, o) { summary.push([name, o.stock, o.sold, o.pend, o.coll + o.pend, o.exp, o.coll + o.pend - o.exp]); };
  var zero = function () { return { stock: 0, sold: 0, coll: 0, pend: 0, don: 0, exp: 0, us: 0 }; };
  var all = zero();
  rows_('Regions').forEach(function (rg) {
    var tot = zero();
    var ids = [rg.id].concat(rows_('Events').filter(function (e) { return e.region === rg.id; }).map(function (e) { return e.id; }));
    ids.forEach(function (id) {
      var o = sum[id] || {};
      ['sold', 'coll', 'pend', 'don', 'exp', 'us'].forEach(function (k) { tot[k] += o[k] || 0; });
      Object.keys(have[id] || {}).forEach(function (bk) { tot.stock += have[id][bk] || 0; });
    });
    line(rg.name, tot);
    Object.keys(all).forEach(function (k) { all[k] += tot[k]; });
  });
  if (sum['']) { var g = Object.assign(zero(), sum['']); line('General (no region)', g); Object.keys(all).forEach(function (k) { all[k] += g[k] || 0; }); }
  line('ALL REGIONS', all);
  var stock = [['Book', 'Language', 'Total'].concat(plist.map(function (p) { return p.region ? p.name + ' (' + regionOf[p.id] + ')' : p.name + ' (region stock)'; }))];
  rows_('Books').filter(live).forEach(function (b) {
    var nums = plist.map(function (p) { return have[p.id][b.id] || 0; }), total = nums.reduce(function (a, c) { return a + c; }, 0);
    if (b.active === 'no' && !total) return;
    stock.push([b.title, b.lang, total].concat(nums));
  });
  return [
    { name: 'Summary', rows: summary },
    { name: 'Sales', rows: [['Sale ID', 'When', 'Region', 'Place', 'Book', 'Language', 'Copies', 'Price (₹)', 'Amount (₹)', 'Payment', 'Status', 'Buyer', 'Note', 'By', 'Paid on', 'Invoice', 'Discount %', 'Expense on the invoice (₹)', 'Expense', 'Expense paid by']]
      .concat(sales.map(function (x) { return [x.id, x.when, regionOf[x.place] || '', x.placeName, x.title, (books[x.book] || {}).lang || '', x.qty, x.price, x.amount, x.pay, x.status === 'pending' ? 'still to be paid' : 'paid', x.buyer, x.note, x.by, x.paidOn, x.inv, x.disc, x.ship, x.shipDesc, SHIP_BY_[x.shipBy] || '']; })) },
    { name: 'Expenses', rows: [['Date', 'Region', 'Place', 'Kind', 'Description', 'Amount (₹)', 'Paid by', 'Note', 'Recorded by', 'Recorded']]
      .concat(exps.map(function (x) { return [x.date, x.place ? regionOf[x.place] || '' : '', x.placeName, x.cat, x.desc, x.amount, x.paidBy, x.note, x.by, x.when]; })) },
    { name: 'Stock on Hand', rows: stock },
    { name: 'Stock Moves', rows: [['When', 'Kind', 'From', 'To', 'Book', 'Copies', 'Note', 'By']]
      .concat(moves.map(function (x) { return [x.when, x.kind === 'add' ? 'added' : x.kind === 'remove' ? 'taken out' : 'transfer', x.fromName, x.toName, x.title, x.qty, x.note, x.by]; })) },
    { name: 'Books', rows: [['Title', 'Language', 'Price (₹)', 'Hidden']]
      .concat(rows_('Books').filter(live).map(function (b) { return [b.title, b.lang, b.price, b.active === 'no' ? 'yes' : '']; })) },
    { name: 'Regions & Events', rows: [['Region', 'Event', 'Starts', 'Ends', 'Closed']]
      .concat([].concat.apply([], rows_('Regions').map(function (rg) {
        return [[rg.name, '', '', '', rg.closed === 'yes' ? 'yes' : '']].concat(rows_('Events').filter(function (e) { return e.region === rg.id; })
          .map(function (e) { return [rg.name, e.name, e.start, e.end, e.closed === 'yes' ? 'yes' : '']; }));
      }))) },
    { name: 'People', rows: [['Name', 'Login', 'Added']].concat(people_().map(function (p) { return [p.name, p.login, p.added]; })) },
    { name: 'Activity Log', rows: [['When', 'By', 'What happened']].concat(rows_('Activity Log').slice().reverse().map(function (l) { return [l.when, l.by, l.what]; })) }
  ];
}

function stockAt_(place, skipSale) {
  var have = {};
  rows_('Stock Moves').forEach(function (m) {
    if (m.deleted === 'yes') return;
    if (m.to === place) have[m.book] = (have[m.book] || 0) + num_(m.qty);
    if (m.from === place) have[m.book] = (have[m.book] || 0) - num_(m.qty);
  });
  rows_('Sales').forEach(function (s) {
    if (s.deleted === 'yes' || s.place !== place || s.book === 'DONATION' || (skipSale && s.id === skipSale)) return;
    have[s.book] = (have[s.book] || 0) - num_(s.qty);
  });
  return have;
}

function placeMap_() {
  var m = {};
  rows_('Regions').forEach(function (r) { m[r.id] = { id: r.id, name: r.name, closed: r.closed === 'yes' }; });
  rows_('Events').forEach(function (e) { m[e.id] = { id: e.id, name: e.name, closed: e.closed === 'yes' }; });
  return m;
}
function regionOf_(placeId) {
  var ev = one_('Events', placeId), reg = one_('Regions', ev ? ev.region : placeId);
  return reg || { id: placeId, name: 'Invoice' };
}
// The next invoice number in a place's region (counted from the sales, so no counter to write).
function nextInvoice_(placeId) {
  var reg = regionOf_(placeId), n = 0;
  rows_('Sales').forEach(function (s) { if (s.invReg === reg.id && Number(s.invN) > n) n = Number(s.invN); });
  return { inv: reg.name + ' ' + (n + 1), invReg: reg.id, invN: n + 1, vk: uuid_().replace(/-/g, '').slice(0, 12) };
}
// An invoice's fixed contents (JSON from the page), kept as made; at most 3000 characters.
function snap_(v, old) {
  v = String(v || '').slice(0, 3000);
  try { var o = JSON.parse(v); if (!o || typeof o !== 'object') v = ''; } catch (x) { v = ''; }
  return v || (old && old.length ? old[0].invSnap || '' : '');
}
// What a set of invoice details is called: 'all regions' or a region's name ('' if gone).
function invWhere_(reg) { if (reg === 'all') return 'all regions'; var g = find_('Regions', reg); return g ? g.name : ''; }
// A, B, … Z, AA, AB … for the 1st, 2nd … update of an invoice.
function letters_(n) { var t = ''; while (n > 0) { n--; t = String.fromCharCode(65 + n % 26) + t; n = Math.floor(n / 26); } return t; }
// An invoice exactly as it stands (the sale's rows), to keep when a transaction is updated.
function freezeInv_(rows) {
  var f = rows[0];
  return { inv: f.inv, at: now_(), when: f.when, snap: f.invSnap || '', buyer: f.buyer || '', billAddr: f.billAddr || '', billGst: f.billGst || '', billContact: f.billContact || '',
    billPhone: f.billPhone || '', billEmail: f.billEmail || '', disc: num_(f.disc), ship: num_(f.ship), pay: f.pay || '', status: f.status || '', paidOn: f.paidOn || '',
    invFrom: f.invFrom || '', invSig: f.invSig || '', shipDesc: f.shipDesc || '', shipBy: f.shipBy || '',
    lines: rows.map(function (x) { return [x.book, x.title, num_(x.qty), num_(x.price), num_(x.amount)]; }) };
}
function snapOf_(sale) { try { return JSON.parse(sale.invSnap || 'null'); } catch (x) { return null; } }
function myInvKey_(me) { return 'inv:' + String(me.login || '').toLowerCase(); }
/* One person's own invoice row: { d: default details, r: { regionId: details }, sig: [names], p: primary }.
   Older rows were { invSeller, invBank, invSigner } (their own default details and one signature). */
function myInv_(raw) {
  var o = null; try { o = JSON.parse(raw || 'null'); } catch (x) {}
  o = o && typeof o === 'object' ? o : {};
  if (o.invSeller !== undefined || o.invBank !== undefined || o.invSigner !== undefined)
    o = { d: { invSeller: o.invSeller || '', invBank: o.invBank || '' }, sig: o.invSigner ? [o.invSigner] : [] };
  return { d: o.d, r: o.r || {}, sig: o.sig || [], p: Number(o.p) || 0, seen: o.seen || {}, c: o.c || {}, sc: o.sc || {} };
}
// The last change to everyone's details for a region ('all' = the default): { by, login, at }.
function invChange_(reg) {
  var raw = settings_raw_()[reg === 'all' ? 'invch:all' : 'invr:' + reg], o = null;
  try { o = JSON.parse(raw || 'null'); } catch (x) {}
  return o && o.at ? { by: o.by || '', login: o.login || '', at: o.at } : null;
}
function myInvStr_(o) {
  var out = {};
  if (o.d) out.d = o.d;
  if (Object.keys(o.r).length) out.r = o.r;
  if (o.sig.length) { out.sig = o.sig; if (o.p) out.p = o.p; }
  if (o.seen && Object.keys(o.seen).length) out.seen = o.seen;
  if (o.c && Object.keys(o.c).length) out.c = o.c;
  if (o.sc && Object.keys(o.sc).length) out.sc = o.sc;
  return Object.keys(out).length ? JSON.stringify(out) : '';
}
// Everyone's invoice details for a region (its own, else the default).
function sharedInv_(reg) {
  var st = settings_(), x = null;
  if (reg && reg !== 'all') { try { x = JSON.parse(st['invr:' + reg] || 'null'); } catch (e) {} }
  return x && (x.invSeller || x.invBank) ? x : { invSeller: st.invSeller, invBank: st.invBank };
}
// Writes one Settings row only if it changes; notes what it was in before. True if written.
function setRow_(k, v, before) {
  var row = rows_('Settings').filter(function (x) { return x.key === k; })[0], was = row ? String(row.value) : (settings_()[k] || '');
  if (was === v) return false;
  before[k] = was;
  if (row) { row.value = v; put_('Settings', row); } else add_('Settings', { key: k, value: v });
  return true;
}
function bookMap_() { var m = {}; rows_('Books').forEach(function (b) { if (b.deleted !== 'yes') m[b.id] = b; }); return m; }

/* ---------------- people and sessions ---------------- */

function people_() { return rows_('People').filter(function (p) { return p.active !== 'no' && p.login; }); }
function person_(login) { return people_().filter(function (p) { return p.login === login; })[0]; }

function newPerson_(name, email, access) {
  name = clip_(name, 60); email = norm_(email);
  if (!name) throw new Error('Please write the person\u2019s name.');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Please write the Google account they sign in with, for example name@gmail.com.');
  if (person_(email)) throw new Error(email + ' is already on the list.');
  var gone = rows_('People').filter(function (p) { return p.login === email; })[0];
  if (gone) { gone.name = name; gone.active = 'yes'; if (access) gone.access = access; put_('People', gone); return gone; }
  var p = { name: name, login: email, added: now_(), active: 'yes', access: access || '' };
  add_('People', p);
  return p;
}

function newSession_(login) {
  var tok = uuid_().replace(/-/g, '') + uuid_().replace(/-/g, '');
  DB.setProp('S:' + tok, JSON.stringify({ login: login, exp: Date.now() + SESSION_DAYS * 864e5 }));
  // Tidy away long-expired sign-ins now and then.
  if (Math.random() < 0.1) {
    var all = DB.props('S:'), t = Date.now();
    Object.keys(all).forEach(function (k) {
      try { if (JSON.parse(all[k]).exp < t) DB.delProp(k); } catch (e) { DB.delProp(k); }
    });
  }
  return tok;
}

function who_(tok) {
  if (!tok) return null;
  var raw = DB.getProp('S:' + tok);
  if (!raw) return null;
  var s; try { s = JSON.parse(raw); } catch (e) { return null; }
  if (s.exp < Date.now()) return null;
  return person_(s.login) || null;
}

/* ---------------- the records ---------------- */

/* DB is the database, handed in by worker.js (or by the tests):
     DB.rows(tab) -> [{ n, data }]     DB.add(tab, json)     DB.put(n, json)     DB.del(n)
     DB.getProp(k) / DB.setProp(k, v) / DB.delProp(k) / DB.props(prefix) */
var DB = null;
var CACHE_ = {};
var SHEET_SEEN_ = '';                     // when Google's script last asked (memory only; saved at most every 6 hours)
function ensure_() {
  if (CACHE_.ensured) return;
  var have = settings_raw_();
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
    if (have[k] === undefined) add_('Settings', { key: k, value: DEFAULT_SETTINGS[k] });
  });
  CACHE_.ensured = true;
}
function rows_(name) {
  if (CACHE_[name]) return CACHE_[name];
  var keys = TABS[name].map(function (c) { return c[0]; });
  var out = DB.rows(name).map(function (r) {
    var d = JSON.parse(r.data), o = { _row: r.n };
    keys.forEach(function (k) { var v = d[k]; o[k] = typeof v === 'number' ? v : String(v === undefined || v === null ? '' : v); });
    return o;
  });
  CACHE_[name] = out;
  return out;
}
function pack_(name, obj) {
  var o = {};
  TABS[name].forEach(function (c) { var v = obj[c[0]]; if (v !== undefined && v !== null && v !== '') o[c[0]] = v; });
  return JSON.stringify(o);
}
function add_(name, obj) { DB.add(name, pack_(name, obj)); delete CACHE_[name]; delete CACHE_['#' + name]; }
function put_(name, obj) { DB.put(obj._row, pack_(name, obj)); delete CACHE_[name]; delete CACHE_['#' + name]; }
function del_(name, row) { DB.del(row); delete CACHE_[name]; delete CACHE_['#' + name]; }
// Rows by id (a sale has one row per book, so each id gives a list).
function byId_(name) {
  var k = '#' + name;
  if (!CACHE_[k]) { var m = {}; rows_(name).forEach(function (x) { (m[x.id] = m[x.id] || []).push(x); }); CACHE_[k] = m; }
  return CACHE_[k];
}
function find_(name, id) { return rows_(name).filter(function (x) { return x.id === String(id || ''); })[0] || null; }
function settings_raw_() { var o = {}; rows_('Settings').forEach(function (r) { o[r.key] = String(r.value); }); return o; }
function settings_() {
  var o = settings_raw_();
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) { if (o[k] === undefined) o[k] = DEFAULT_SETTINGS[k]; });
  Object.keys(INVOICE_SETTINGS).forEach(function (k) { if (o[k] === undefined) o[k] = INVOICE_SETTINGS[k]; });
  return o;
}
// Ids are never used twice (even after a delete), so the Activity Log can always find what it means.
function nextId_(name, prefix) {
  var max = Number(DB.getProp('last:' + prefix) || 0);
  rows_(name).forEach(function (x) {
    var n = parseInt(String(x.id).split('-')[0].slice(prefix.length), 10);
    if (n > max) max = n;
  });
  DB.setProp('last:' + prefix, String(max + 1));
  return prefix + (max + 1);
}
// key: the record it is about; undo: how to undo it (see UNDO_).
function logIt_(by, what, key, undo) {
  add_('Activity Log', { id: nextId_('Activity Log', 'A'), when: now_(), by: by, what: what, key: key || '', undo: undo ? JSON.stringify(undo) : '' });
}
function ver_() { return Number(DB.getProp('ver') || 0); }
function bump_() { DB.setProp('ver', String(ver_() + 1)); }

/* ---------------- small helpers ---------------- */

function now_() { return new Date(Date.now() + TIME_ZONE_MINUTES * 6e4).toISOString().slice(0, 16).replace('T', ' '); }
function uuid_() { return crypto.randomUUID(); }
function num_(v) { var n = Number(String(v === undefined || v === null ? '' : v).replace(/[,₹\s]/g, '')); return isFinite(n) ? Math.round(n * 100) / 100 : 0; }
function norm_(s) { return String(s || '').trim().toLowerCase(); }
function clip_(s, n) { return String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n); }
function cleanDate_(s) { s = String(s || '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }

/* The practice space's copy (spaces.js): every live record and setting replaces
   practice's, except the live sign-ins and the spreadsheet link. Practice keeps
   its own sign-ins, and its version moves past both so every device refetches.
   Only what differs is written (Cloudflare counts every row written): records and
   settings practice already has unchanged are left alone. */
var NOT_COPIED_ = /^(S:|linkCode$|sheetSeen$|practiceCopiedAt$)/;   // the spreadsheet's link comes across, for the menu
export function practiceLoad(db, dump) {
  return (db.tx || function (f) { return f(); })(function () {
    var oldVer = Number(db.getProp('ver') || 0), liveVer = 0;
    var have = {}, want = {};
    db.allRecs().forEach(function (r) { have[r.n] = r; });
    (dump.rec || []).forEach(function (r) {
      var h = have[r.n]; want[r.n] = 1;
      if (!h) db.addAt(r.n, r.tab, r.data);
      else if (h.tab !== r.tab) { db.del(r.n); db.addAt(r.n, r.tab, r.data); }
      else if (h.data !== r.data) db.put(r.n, r.data);
    });
    Object.keys(have).forEach(function (n) { if (!want[n]) db.del(Number(n)); });
    var hp = {}, wp = {};
    db.allProps().forEach(function (p) { hp[p.k] = p.v; });
    (dump.prop || []).forEach(function (p) {
      if (p.k === 'ver') { liveVer = Number(p.v) || 0; return; }
      if (NOT_COPIED_.test(p.k)) return;
      wp[p.k] = 1; if (hp[p.k] !== p.v) db.setProp(p.k, p.v);
    });
    Object.keys(hp).forEach(function (k) { if (!wp[k] && !/^(S:|ver$|practiceCopiedAt$)/.test(k)) db.delProp(k); });
    db.setProp('ver', String(Math.max(oldVer, liveVer) + 1));
    db.setProp('practiceCopiedAt', now_());
    return { ok: true };
  });
}

/* Whose live sign-in this is (for the practice space, spaces.js). Only reads. */
export function whoIs(db, token) {
  DB = db; CACHE_ = {};
  var p = who_(token);
  return { login: p ? p.login : '' };
}

/* One request in, one answer out. */
export function answer(db, body) {
  DB = db; CACHE_ = {};
  try {
    var req = JSON.parse(body || '{}');
    // Each change is all-or-nothing: if anything goes wrong half way, nothing is kept.
    return (db.tx || function (f) { return f(); })(function () { return handle_(req); });
  } catch (err) {
    CACHE_ = {};
    return { ok: false, error: String(err && err.message || err) };
  }
}
