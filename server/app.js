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
  'People':      [['name','Name'],['login','Login'],['pass','Password (scrambled)'],['added','Added'],['active','Active']],
  'Books':       [['id','Book ID'],['title','Title'],['lang','Language'],['cat','Category'],['price','Price (₹)'],['active','Active'],['added','Added']],
  'Regions':     [['id','Region ID'],['name','Name'],['closed','Closed'],['added','Added']],
  'Events':      [['id','Event ID'],['region','Region ID'],['name','Name'],['start','Start'],['end','End'],['closed','Closed'],['added','Added']],
  'Stock Moves': [['id','Move ID'],['when','When'],['book','Book ID'],['title','Title'],['from','From ID'],['fromName','From'],
                  ['to','To ID'],['toName','To'],['qty','Copies'],['kind','Kind'],['note','Note'],['by','By'],['deleted','Deleted']],
  'Sales':       [['id','Sale ID'],['when','When'],['place','Place ID'],['placeName','Place'],['book','Book ID'],['title','Title'],
                  ['qty','Copies'],['price','Price (₹)'],['amount','Amount (₹)'],['pay','Payment'],['status','Status'],
                  ['buyer','Buyer'],['note','Note'],['by','By'],['paidOn','Paid on'],['deleted','Deleted']],
  'Expenses':    [['id','Expense ID'],['date','Date'],['place','Place ID'],['placeName','Place'],['cat','Category'],['desc','Description'],
                  ['amount','Amount (₹)'],['paidBy','Paid by'],['note','Note'],['by','Recorded by'],['when','Recorded'],['deleted','Deleted']],
  'Activity Log':[['when','When'],['by','By'],['what','What happened']],
  'Settings':    [['key','Setting'],['value','Value']]
};

var DEFAULT_SETTINGS = {
  appName: 'Book Sales',
  subtitle: '',
  bookCats: 'Big Books\nSmall Books\nOther',
  payTypes: 'Cash\nUPI\nCard\nBank Transfer',
  expenseCats: 'Printing\nShipping\nTravel\nFood\nVenue\nSupplies\nOther'
};

/* ---------------- request router ---------------- */

var PUBLIC = { hello: 1, firstPerson: 1, signIn: 1, sheetExport: 1 };

function handle_(req) {
  var a = String(req.action || '');
  if (!ACTIONS[a]) throw new Error('Unknown request: ' + a);
  if (!PUBLIC[a]) {
    var me = who_(req.token);
    if (!me) return { ok: false, signedOut: true, error: 'Please sign in again.' };
    req.me = me;
  }
  if (a === 'state' || a === 'hello' || a === 'log' || a === 'ver' || a === 'sheetExport') return ACTIONS[a](req);
  ensure_();
  var res = ACTIONS[a](req) || {};
  if (res.ok === undefined) res.ok = true;
  if (res.ok && !res.noBump) bump_();
  if (res.ok && req.me) res.state = state_(req.me);
  return res;
}

var ACTIONS = {
  hello: function () {
    ensure_();
    var st = settings_();
    return { ok: true, needsFirstPerson: people_().length === 0, appName: st.appName, subtitle: st.subtitle };
  },
  ver: function () { return { ok: true, ver: ver_() }; },

  /* --- signing in --- */
  firstPerson: function (r) {
    if (people_().length) throw new Error('The first login already exists. Please sign in.');
    var p = newPerson_(r.name, r.login, r.password);
    var tok = newSession_(p.login);
    logIt_(p.name, 'Created the first login (' + p.login + ')');
    return { token: tok, name: p.name };
  },
  signIn: function (r) {
    var login = norm_(r.login), p = people_().filter(function (x) { return x.login === login; })[0];
    if (!p || !checkPass_(r.password, p.pass)) { return { ok: false, error: 'That login and password don’t match.' }; }
    var tok = newSession_(p.login);
    return { token: tok, name: p.name, noBump: true };
  },
  signOut: function (r) { DB.delProp('S:' + r.token); return { noBump: true }; },

  state: function (r) { return { ok: true, state: state_(r.me) }; },
  log: function () {
    var all = rows_('Activity Log');
    return { ok: true, log: all.slice(-400).reverse().map(function (x) { return { when: x.when, by: x.by, what: x.what }; }) };
  },

  /* --- people --- */
  addPerson: function (r) {
    var p = newPerson_(r.name, r.login, r.password);
    logIt_(r.me.name, 'Added a login for ' + p.name + ' (' + p.login + ')');
  },
  setPassword: function (r) {
    var login = norm_(r.login || r.me.login), p = person_(login);
    if (!p) throw new Error('No such login.');
    if (String(r.password || '').length < 4) throw new Error('Please use at least 4 characters for the password.');
    p.pass = hashPass_(r.password); put_('People', p);
    logIt_(r.me.name, login === r.me.login ? 'Changed their own password' : 'Set a new password for ' + p.name);
  },
  removePerson: function (r) {
    var p = person_(norm_(r.login));
    if (!p) throw new Error('No such login.');
    if (p.login === r.me.login) throw new Error('You can’t remove your own login.');
    p.active = 'no'; put_('People', p);
    logIt_(r.me.name, 'Removed the login for ' + p.name);
  },

  /* --- the Google spreadsheet copy ---
     Google's script (google/Code.gs) asks for this every minute with the link
     code, and redraws the spreadsheet whenever something has changed. */
  sheetExport: function (r) {
    ensure_();
    var code = DB.getProp('linkCode');
    if (!code || String(r.code || '') !== code) return { ok: false, error: 'The link code is not right. Copy it again from the app: Settings › Google Spreadsheet.' };
    if (r.sheetUrl && /^https:\/\/docs\.google\.com\//.test(String(r.sheetUrl)) && DB.getProp('sheetUrl') !== String(r.sheetUrl)) DB.setProp('sheetUrl', String(r.sheetUrl));
    DB.setProp('sheetSeen', now_());
    var v = ver_();
    if (Number(r.since) === v) return { ok: true, same: true, ver: v };
    return { ok: true, ver: v, tables: sheetTables_() };
  },
  sheetInfo: function () {
    if (!DB.getProp('linkCode')) DB.setProp('linkCode', uuid_().replace(/-/g, '').slice(0, 24));
    return { ok: true, noBump: true, linkCode: DB.getProp('linkCode'), sheetUrl: DB.getProp('sheetUrl') || '', sheetSeen: DB.getProp('sheetSeen') || '' };
  },
  newLinkCode: function (r) {
    DB.setProp('linkCode', uuid_().replace(/-/g, '').slice(0, 24));
    logIt_(r.me.name, 'Made a new Google link code (the spreadsheet needs the new code)');
    return { noBump: true, linkCode: DB.getProp('linkCode') };
  },

  /* --- settings --- */
  saveSettings: function (r) {
    var have = rows_('Settings'), changed = [];
    Object.keys(DEFAULT_SETTINGS).forEach(function (k) {
      if (r.settings[k] === undefined) return;
      var v = String(r.settings[k]).trim(), row = have.filter(function (x) { return x.key === k; })[0];
      if (row) { if (String(row.value) !== v) { row.value = v; put_('Settings', row); changed.push(k); } }
      else { add_('Settings', { key: k, value: v }); changed.push(k); }
    });
    if (changed.length) logIt_(r.me.name, 'Changed settings: ' + changed.join(', '));
  },

  /* --- books --- */
  saveBook: function (r) {
    var b = r.book || {}, title = clip_(b.title, 120);
    if (!title) throw new Error('Please give the book a title.');
    var price = num_(b.price);
    if (price < 0) throw new Error('The price can’t be below zero.');
    var row = b.id ? find_('Books', b.id) : null;
    var clash = rows_('Books').filter(function (x) { return x.id !== b.id && x.active !== 'no' &&
      x.title.toLowerCase() === title.toLowerCase() && String(x.lang).toLowerCase() === String(b.lang || '').trim().toLowerCase(); })[0];
    if (clash) throw new Error('"' + title + '" in ' + (b.lang || 'that language') + ' is already in the list.');
    if (row) {
      row.title = title; row.lang = clip_(b.lang, 40); row.cat = clip_(b.cat, 40); row.price = price;
      if (b.active !== undefined) row.active = b.active ? 'yes' : 'no';
      put_('Books', row);
      logIt_(r.me.name, 'Edited the book ' + title + ' (₹' + price + ')');
      return { id: row.id };
    }
    var id = nextId_('Books', 'B');
    add_('Books', { id: id, title: title, lang: clip_(b.lang, 40), cat: clip_(b.cat, 40), price: price, active: 'yes', added: now_() });
    logIt_(r.me.name, 'Added the book ' + title + (b.lang ? ' (' + b.lang + ')' : '') + ' at ₹' + price);
    return { id: id };
  },

  /* --- regions and events --- */
  saveRegion: function (r) {
    var name = clip_(r.name, 80);
    if (!name) throw new Error('Please give the region a name.');
    if (r.id) {
      var row = find_('Regions', r.id); if (!row) throw new Error('That region is gone.');
      var was = row.name; row.name = name; if (r.closed !== undefined) row.closed = r.closed ? 'yes' : '';
      put_('Regions', row);
      logIt_(r.me.name, r.closed !== undefined ? (r.closed ? 'Closed' : 'Reopened') + ' the region ' + name : 'Renamed the region ' + was + ' to ' + name);
      return { id: row.id };
    }
    if (rows_('Regions').some(function (x) { return x.name.toLowerCase() === name.toLowerCase(); })) throw new Error('There is already a region called ' + name + '.');
    var id = nextId_('Regions', 'R');
    add_('Regions', { id: id, name: name, closed: '', added: now_() });
    logIt_(r.me.name, 'Added the region ' + name);
    return { id: id };
  },
  saveEvent: function (r) {
    var name = clip_(r.name, 80);
    if (!name) throw new Error('Please give the event a name.');
    var reg = find_('Regions', r.region);
    if (!reg) throw new Error('Please choose the region this event belongs to.');
    if (r.id) {
      var row = find_('Events', r.id); if (!row) throw new Error('That event is gone.');
      row.name = name; row.region = reg.id; row.start = cleanDate_(r.start); row.end = cleanDate_(r.end);
      if (r.closed !== undefined) row.closed = r.closed ? 'yes' : '';
      put_('Events', row);
      logIt_(r.me.name, r.closed !== undefined ? (r.closed ? 'Closed' : 'Reopened') + ' the event ' + name : 'Edited the event ' + name);
      return { id: row.id };
    }
    var id = nextId_('Events', 'E');
    add_('Events', { id: id, region: reg.id, name: name, start: cleanDate_(r.start), end: cleanDate_(r.end), closed: '', added: now_() });
    logIt_(r.me.name, 'Added the event ' + name + ' in ' + reg.name);
    return { id: id };
  },
  deletePlace: function (r) {
    var id = String(r.id || ''), tabName = id.charAt(0) === 'R' ? 'Regions' : 'Events', row = find_(tabName, id);
    if (!row) throw new Error('That place is gone.');
    var used = rows_('Stock Moves').some(function (m) { return m.deleted !== 'yes' && (m.from === id || m.to === id); }) ||
      rows_('Sales').some(function (s) { return s.deleted !== 'yes' && s.place === id; }) ||
      rows_('Expenses').some(function (x) { return x.deleted !== 'yes' && x.place === id; }) ||
      (tabName === 'Regions' && rows_('Events').some(function (e) { return e.region === id; }));
    if (used) throw new Error(row.name + ' already has books, sales, expenses or events, so it can’t be deleted. You can close it instead.');
    del_(tabName, row._row);
    logIt_(r.me.name, 'Deleted ' + (tabName === 'Regions' ? 'the region ' : 'the event ') + row.name);
  },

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
    var id = nextId_('Stock Moves', 'M', true), when = now_(), note = clip_(r.note, 200), total = 0;
    items.forEach(function (i, n) {
      if (!books[i.book]) throw new Error('Unknown book.');
      total += i.qty;
      add_('Stock Moves', { id: id + '-' + (n + 1), when: when, book: i.book, title: books[i.book].title, from: from, fromName: from ? places[from].name : '',
        to: to, toName: to ? places[to].name : '', qty: i.qty, kind: kind, note: note, by: r.me.name, deleted: '' });
    });
    var words = kind === 'add' ? 'Added ' + total + ' books to ' + places[to].name
      : kind === 'remove' ? 'Took ' + total + ' books out of ' + places[from].name
      : 'Moved ' + total + ' books from ' + places[from].name + ' to ' + places[to].name;
    logIt_(r.me.name, words + (note ? ' (' + note + ')' : ''));
    return { id: id };
  },
  undoMove: function (r) {
    var id = String(r.id || ''), lines = rows_('Stock Moves').filter(function (m) { return m.id.split('-')[0] === id && m.deleted !== 'yes'; });
    if (!lines.length) throw new Error('That stock change is gone.');
    // Taking books back out of the place they went to must not leave it below zero.
    var to = lines[0].to;
    if (to) {
      var have = stockAt_(to);
      lines.forEach(function (m) { if ((have[m.book] || 0) < m.qty) throw new Error('Some of those books were already sold or moved on from ' + lines[0].toName + ', so this can’t be undone.'); });
    }
    lines.forEach(function (m) { m.deleted = 'yes'; put_('Stock Moves', m); });
    logIt_(r.me.name, 'Undid a stock change: ' + lines.map(function (m) { return m.qty + ' × ' + m.title; }).join(', ') +
      (lines[0].fromName ? ' from ' + lines[0].fromName : '') + (lines[0].toName ? ' to ' + lines[0].toName : ''));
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
    // An edit rewrites the sale's rows in place (bottom up so row numbers stay right).
    old.slice().reverse().forEach(function (s) { del_('Sales', s._row); });
    var total = 0;
    lines.forEach(function (l) {
      var isDon = l.book === 'DONATION', amt = isDon ? l.price : l.qty * l.price;
      total += amt;
      add_('Sales', { id: id, when: when, place: place.id, placeName: place.name, book: l.book, title: isDon ? 'Donation' : books[l.book].title,
        qty: isDon ? 0 : l.qty, price: l.price, amount: amt, pay: pay, status: status, buyer: clip_(r.buyer, 80), note: clip_(r.note, 200),
        by: old.length ? old[0].by : r.me.name, paidOn: paidOn, deleted: '' });
    });
    var what = lines.map(function (l) { return l.book === 'DONATION' ? 'a donation' : l.qty + ' × ' + books[l.book].title; }).join(', ');
    logIt_(r.me.name, (old.length ? 'Edited a sale at ' : 'Sold at ') + place.name + ': ' + what + ' for ₹' + total + ' (' + pay + (status === 'pending' ? ', still to be paid by ' + r.buyer : '') + ')');
    return { id: id };
  },
  deleteSale: function (r) {
    var lines = rows_('Sales').filter(function (s) { return s.id === r.id && s.deleted !== 'yes'; });
    if (!lines.length) throw new Error('That sale is gone.');
    lines.forEach(function (s) { s.deleted = 'yes'; put_('Sales', s); });
    logIt_(r.me.name, 'Deleted a sale at ' + lines[0].placeName + ': ' + lines.map(function (s) { return s.book === 'DONATION' ? 'a donation' : s.qty + ' × ' + s.title; }).join(', ') +
      ' (₹' + lines.reduce(function (t, s) { return t + num_(s.amount); }, 0) + ')');
  },
  markPaid: function (r) {
    var lines = rows_('Sales').filter(function (s) { return s.id === r.id && s.deleted !== 'yes'; });
    if (!lines.length) throw new Error('That sale is gone.');
    var pay = clip_(r.pay, 40) || lines[0].pay;
    lines.forEach(function (s) { s.status = 'paid'; s.pay = pay; s.paidOn = now_(); put_('Sales', s); });
    logIt_(r.me.name, 'Marked as paid: ₹' + lines.reduce(function (t, s) { return t + num_(s.amount); }, 0) + ' from ' + (lines[0].buyer || 'a buyer') + ' at ' + lines[0].placeName + ' (' + pay + ')');
  },

  /* --- expenses --- */
  saveExpense: function (r) {
    var x = r.expense || {}, places = placeMap_();
    var amount = num_(x.amount);
    if (!(amount > 0)) throw new Error('Please type the amount.');
    var desc = clip_(x.desc, 200);
    if (!desc) throw new Error('Please say what the expense was for.');
    var date = cleanDate_(x.date);
    if (!date) throw new Error('Please give the date.');
    var place = x.place ? places[x.place] : null;
    if (x.place && !place) throw new Error('That place is gone.');
    var row = x.id ? find_('Expenses', x.id) : null;
    var rec = row || { id: nextId_('Expenses', 'X'), by: r.me.name, when: now_(), deleted: '' };
    rec.date = date; rec.place = place ? place.id : ''; rec.placeName = place ? place.name : 'General';
    rec.cat = clip_(x.cat, 40) || 'Other'; rec.desc = desc; rec.amount = amount; rec.paidBy = clip_(x.paidBy, 80); rec.note = clip_(x.note, 300);
    if (row) put_('Expenses', rec); else add_('Expenses', rec);
    logIt_(r.me.name, (row ? 'Edited an expense: ' : 'Added an expense: ') + desc + ', ₹' + amount + ' (' + rec.placeName + ')');
    return { id: rec.id };
  },
  deleteExpense: function (r) {
    var row = find_('Expenses', r.id);
    if (!row || row.deleted === 'yes') throw new Error('That expense is gone.');
    row.deleted = 'yes'; put_('Expenses', row);
    logIt_(r.me.name, 'Deleted an expense: ' + row.desc + ', ₹' + row.amount + ' (' + row.placeName + ')');
  }
};

/* ---------------- what the app sees ---------------- */

function state_(me) {
  var live = function (x) { return x.deleted !== 'yes'; };
  var strip = function (list, keys) { return list.map(function (x) { var o = {}; keys.forEach(function (k) { o[k] = x[k]; }); return o; }); };
  return {
    ver: ver_(),
    sheetUrl: DB.getProp('sheetUrl') || '',
    me: { name: me.name, login: me.login },
    settings: settings_(),
    people: people_().map(function (p) { return { name: p.name, login: p.login }; }),
    books: strip(rows_('Books'), ['id', 'title', 'lang', 'cat', 'price', 'active']),
    regions: strip(rows_('Regions'), ['id', 'name', 'closed']),
    events: strip(rows_('Events'), ['id', 'region', 'name', 'start', 'end', 'closed']),
    moves: strip(rows_('Stock Moves').filter(live), ['id', 'when', 'book', 'from', 'to', 'qty', 'kind', 'note', 'by']),
    sales: strip(rows_('Sales').filter(live), ['id', 'when', 'place', 'book', 'qty', 'price', 'amount', 'pay', 'status', 'buyer', 'note', 'by', 'paidOn']),
    expenses: strip(rows_('Expenses').filter(live), ['id', 'date', 'place', 'cat', 'desc', 'amount', 'paidBy', 'note', 'by', 'when'])
  };
}

/* What the Google spreadsheet shows: one tab each, first row = headings.
   To add a tab or a column to the spreadsheet, change it here only. */
function sheetTables_() {
  var places = placeMap_(), books = bookMap_(), regionOf = {};
  rows_('Regions').forEach(function (x) { regionOf[x.id] = x.name; });
  rows_('Events').forEach(function (x) { regionOf[x.id] = (places[x.region] || {}).name || ''; });
  var live = function (x) { return x.deleted !== 'yes'; };
  var sales = rows_('Sales').filter(live), moves = rows_('Stock Moves').filter(live), exps = rows_('Expenses').filter(live);
  // Totals per place
  var sum = {};
  var t = function (id) { return sum[id] = sum[id] || { sold: 0, coll: 0, pend: 0, don: 0, exp: 0 }; };
  sales.forEach(function (x) { var o = t(x.place); if (x.book !== 'DONATION') o.sold += num_(x.qty); else o.don += num_(x.amount); if (x.status === 'pending') o.pend += num_(x.amount); else o.coll += num_(x.amount); });
  exps.forEach(function (x) { t(x.place || '').exp += num_(x.amount); });
  var summary = [['Region', 'Event', 'Books sold', 'Collections (₹)', 'Still to come (₹)', 'Of which donations (₹)', 'Expenses (₹)', 'Net (₹)']];
  var line = function (rname, ename, o) { summary.push([rname, ename, o.sold, o.coll, o.pend, o.don, o.exp, o.coll - o.exp]); };
  var all = { sold: 0, coll: 0, pend: 0, don: 0, exp: 0 };
  rows_('Regions').forEach(function (rg) {
    var tot = { sold: 0, coll: 0, pend: 0, don: 0, exp: 0 };
    var ids = [rg.id].concat(rows_('Events').filter(function (e) { return e.region === rg.id; }).map(function (e) { return e.id; }));
    ids.forEach(function (id) { var o = sum[id] || {}; Object.keys(tot).forEach(function (k) { tot[k] += o[k] || 0; }); });
    line(rg.name, '(whole region)', tot);
    line(rg.name, '(region stock)', sum[rg.id] || { sold: 0, coll: 0, pend: 0, don: 0, exp: 0 });
    rows_('Events').filter(function (e) { return e.region === rg.id; }).forEach(function (e) { line(rg.name, e.name, sum[e.id] || { sold: 0, coll: 0, pend: 0, don: 0, exp: 0 }); });
    Object.keys(all).forEach(function (k) { all[k] += tot[k]; });
  });
  if (sum['']) { line('General', '', sum['']); Object.keys(all).forEach(function (k) { all[k] += sum[''][k] || 0; }); }
  line('EVERYTHING', '', all);
  // Stock on hand: one row per book, one column per place
  var plist = [];
  rows_('Regions').forEach(function (rg) { plist.push(rg); rows_('Events').filter(function (e) { return e.region === rg.id; }).forEach(function (e) { plist.push(e); }); });
  var have = {};
  plist.forEach(function (p) { have[p.id] = stockAt_(p.id); });
  var stock = [['Book', 'Language', 'Category', 'Total'].concat(plist.map(function (p) { return p.region ? p.name + ' (' + regionOf[p.id] + ')' : p.name + ' (region stock)'; }))];
  rows_('Books').forEach(function (b) {
    var nums = plist.map(function (p) { return have[p.id][b.id] || 0; }), total = nums.reduce(function (a, c) { return a + c; }, 0);
    if (b.active === 'no' && !total) return;
    stock.push([b.title, b.lang, b.cat, total].concat(nums));
  });
  return [
    { name: 'Summary', rows: summary },
    { name: 'Sales', rows: [['Sale ID', 'When', 'Region', 'Place', 'Book', 'Language', 'Copies', 'Price (₹)', 'Amount (₹)', 'Payment', 'Status', 'Buyer', 'Note', 'By', 'Paid on']]
      .concat(sales.map(function (x) { return [x.id, x.when, regionOf[x.place] || '', x.placeName, x.title, (books[x.book] || {}).lang || '', x.qty, x.price, x.amount, x.pay, x.status === 'pending' ? 'still to be paid' : 'paid', x.buyer, x.note, x.by, x.paidOn]; })) },
    { name: 'Expenses', rows: [['Date', 'Region', 'Place', 'Kind', 'Description', 'Amount (₹)', 'Paid by', 'Note', 'Recorded by', 'Recorded']]
      .concat(exps.map(function (x) { return [x.date, x.place ? regionOf[x.place] || '' : '', x.placeName, x.cat, x.desc, x.amount, x.paidBy, x.note, x.by, x.when]; })) },
    { name: 'Stock on Hand', rows: stock },
    { name: 'Stock Moves', rows: [['When', 'Kind', 'From', 'To', 'Book', 'Copies', 'Note', 'By']]
      .concat(moves.map(function (x) { return [x.when, x.kind === 'add' ? 'added' : x.kind === 'remove' ? 'taken out' : 'transfer', x.fromName, x.toName, x.title, x.qty, x.note, x.by]; })) },
    { name: 'Books', rows: [['Title', 'Language', 'Category', 'Price (₹)', 'Hidden']]
      .concat(rows_('Books').map(function (b) { return [b.title, b.lang, b.cat, b.price, b.active === 'no' ? 'yes' : '']; })) },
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
function bookMap_() { var m = {}; rows_('Books').forEach(function (b) { m[b.id] = b; }); return m; }

/* ---------------- people and sessions ---------------- */

function people_() { return rows_('People').filter(function (p) { return p.active !== 'no' && p.login; }); }
function person_(login) { return people_().filter(function (p) { return p.login === login; })[0]; }

function newPerson_(name, login, password) {
  name = clip_(name, 60); login = norm_(login);
  if (!name) throw new Error('Please write the person’s name.');
  if (!login) throw new Error('Please choose a login (for example their first name or email).');
  if (String(password || '').length < 4) throw new Error('Please use at least 4 characters for the password.');
  if (person_(login)) throw new Error('The login "' + login + '" is already taken.');
  var gone = rows_('People').filter(function (p) { return p.login === login; })[0];
  if (gone) { gone.name = name; gone.pass = hashPass_(password); gone.active = 'yes'; put_('People', gone); return gone; }
  var p = { name: name, login: login, pass: hashPass_(password), added: now_(), active: 'yes' };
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

function hashPass_(pw) {
  var salt = uuid_().replace(/-/g, '').slice(0, 16);
  return salt + '$' + digest_(salt + String(pw));
}
function checkPass_(pw, stored) {
  stored = String(stored || '');
  var i = stored.indexOf('$');
  if (i < 0) return false;
  return digest_(stored.slice(0, i) + String(pw)) === stored.slice(i + 1);
}
function digest_(s) {
  return sha256_(s);
}

/* ---------------- the records ---------------- */

/* DB is the database, handed in by worker.js (or by the tests):
     DB.rows(tab) -> [{ n, data }]     DB.add(tab, json)     DB.put(n, json)     DB.del(n)
     DB.getProp(k) / DB.setProp(k, v) / DB.delProp(k) / DB.props(prefix) */
var DB = null;
var CACHE_ = {};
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
function add_(name, obj) { DB.add(name, pack_(name, obj)); delete CACHE_[name]; }
function put_(name, obj) { DB.put(obj._row, pack_(name, obj)); delete CACHE_[name]; }
function del_(name, row) { DB.del(row); delete CACHE_[name]; }
function find_(name, id) { return rows_(name).filter(function (x) { return x.id === String(id || ''); })[0] || null; }
function settings_raw_() { var o = {}; rows_('Settings').forEach(function (r) { o[r.key] = String(r.value); }); return o; }
function settings_() {
  var o = settings_raw_();
  Object.keys(DEFAULT_SETTINGS).forEach(function (k) { if (o[k] === undefined) o[k] = DEFAULT_SETTINGS[k]; });
  return o;
}
function nextId_(name, prefix) {
  var max = 0;
  rows_(name).forEach(function (x) {
    var n = parseInt(String(x.id).split('-')[0].slice(prefix.length), 10);
    if (n > max) max = n;
  });
  return prefix + (max + 1);
}
function logIt_(by, what) { add_('Activity Log', { when: now_(), by: by, what: what }); }
function ver_() { return Number(DB.getProp('ver') || 0); }
function bump_() { DB.setProp('ver', String(ver_() + 1)); }

/* ---------------- small helpers ---------------- */

function now_() { return new Date(Date.now() + TIME_ZONE_MINUTES * 6e4).toISOString().slice(0, 16).replace('T', ' '); }
function uuid_() { return crypto.randomUUID(); }
function num_(v) { var n = Number(String(v === undefined || v === null ? '' : v).replace(/[,₹\s]/g, '')); return isFinite(n) ? Math.round(n * 100) / 100 : 0; }
function norm_(s) { return String(s || '').trim().toLowerCase(); }
function clip_(s, n) { return String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n); }
function cleanDate_(s) { s = String(s || '').trim(); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }

/* SHA-256 (for scrambling passwords), small and synchronous. */
function sha256_(str) {
  var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  var bytes = Array.from(new TextEncoder().encode(str)), bitLen = bytes.length * 8;
  bytes.push(0x80); while (bytes.length % 64 !== 56) bytes.push(0);
  for (var i = 7; i >= 0; i--) bytes.push(i >= 4 ? 0 : (bitLen >>> (i * 8)) & 255);
  var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19], W = new Array(64);
  var rot = function (x, n) { return (x >>> n) | (x << (32 - n)); };
  for (var c = 0; c < bytes.length; c += 64) {
    for (var t = 0; t < 16; t++) W[t] = (bytes[c + t * 4] << 24) | (bytes[c + t * 4 + 1] << 16) | (bytes[c + t * 4 + 2] << 8) | bytes[c + t * 4 + 3];
    for (t = 16; t < 64; t++) {
      var s0 = rot(W[t - 15], 7) ^ rot(W[t - 15], 18) ^ (W[t - 15] >>> 3), s1 = rot(W[t - 2], 17) ^ rot(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    var a = H[0], b = H[1], cc = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (t = 0; t < 64; t++) {
      var T1 = (h + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + W[t]) | 0;
      var T2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & cc) ^ (b & cc))) | 0;
      h = g; g = f; f = e; e = (d + T1) | 0; d = cc; cc = b; b = a; a = (T1 + T2) | 0;
    }
    H = [(H[0] + a) | 0, (H[1] + b) | 0, (H[2] + cc) | 0, (H[3] + d) | 0, (H[4] + e) | 0, (H[5] + f) | 0, (H[6] + g) | 0, (H[7] + h) | 0];
  }
  return H.map(function (x) { return ('0000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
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
