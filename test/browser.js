/* node test/browser.js — the real page in a browser against Code.gs (via the stand-in). Needs Playwright. */
import { createRequire } from 'module';
import fs from 'fs'; import path from 'path'; import os from 'os'; import { fileURLToPath } from 'url';
import { db as makeDb, googleToken } from './testdb.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'), API = 'http://server.test/api';
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'clone-shots'); fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const g = makeDb(), t = [], errors = [];
  g.store.setProp('invoicesLive', '1'); // invoices on in the live records for these tests (they are practice-only for now)
  const ok = (n, c, why) => t.push([n + (!c && why ? ' (' + why + ')' : ''), !!c]);
  const browser = await chromium.launch();
  async function open(w, phone, email, name) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: w, height: phone ? 844 : 950 } }, phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { deviceScaleFactor: 1 }));
    await ctx.addInitScript(tok => { window.__TOKEN = tok; }, await googleToken(email || 'gita@gmail.com', name || 'Gita'));
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    const REAL = process.env.REAL;
    // A stand-in for Google's sign-in button: pressing it signs in with the test token.
    const FAKE_GSI = `window.google = { accounts: { id: { initialize(o){ window.__gsi = o; }, disableAutoSelect(){}, prompt(){ window.__prompted = true; },
      renderButton(el){ el.innerHTML = '<button id="fakeGsi" style="padding:10px 22px;border-radius:20px;background:#1a73e8;color:#fff;border:0;font-weight:600">Sign in with Google</button>';
        el.querySelector('button').onclick = () => window.__gsi.callback({ credential: window.__TOKEN }); } } } };`;
    // The screens come from public/ (as GitHub Pages serves them); the server is either
    // the rules in this process, or the real Cloudflare runtime (REAL=http://127.0.0.1:8787).
    const api = REAL ? REAL.replace(/\/$/, '') + '/api' : API;
    const papi = api.replace(/\/api$/, '/practice/api');
    await page.route('**/*', async route => {
      const u = route.request().url();
      if (/accounts\.google\.com\/gsi/.test(u)) return route.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_GSI });
      // (Chrome won't let a page reach a server on this computer directly, so the test passes the request on.)
      // The practice space: its own records on the same server (/practice/api).
      if (u.startsWith(papi)) {
        const body = REAL ? await (await fetch(papi, { method: 'POST', body: route.request().postData() || '{}' })).text() : JSON.stringify(await g.askPractice(route.request().postData() || '{}'));
        return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body });
      }
      if (REAL && u.startsWith(api)) { const r = await fetch(api, { method: 'POST', body: route.request().postData() || '{}' });
        if (r.headers.get('access-control-allow-origin') !== '*') errors.push('the server did not allow other sites (CORS)');
        return route.fulfill({ status: r.status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: await r.text() }); }
      if (!REAL && u.startsWith(API)) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(await g.askAsync(route.request().postData() || '{}')) });
      if (u.startsWith('http://app.test/')) {
        // …/practice/ is the practice copy of the app (the same files here).
        const rel = new URL(u).pathname.slice(1).replace(/^practice\//, '') || 'index.html';
        const f = path.join(ROOT, rel);
        if (rel === 'config.js') return route.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(f, 'utf8').replace(/ SERVER_URL:\s*'[^']*'/, " SERVER_URL: '" + api + "'").replace(/PRACTICE_SERVER_URL:\s*'[^']*'/, "PRACTICE_SERVER_URL: '" + papi + "'") + (process.env.REAL ? '' : '\nwindow.APP_CONFIG.INVOICES = true;') });
        if (fs.existsSync(f)) return route.fulfill({ status: 200, body: fs.readFileSync(f), contentType: rel.endsWith('.html') ? 'text/html' : rel.endsWith('.svg') ? 'image/svg+xml' : rel.endsWith('.png') ? 'image/png' : rel.endsWith('.jpeg') ? 'image/jpeg' : rel.endsWith('.woff2') ? 'font/woff2' : rel.endsWith('.webmanifest') ? 'application/manifest+json' : 'text/javascript' });
        return route.fulfill({ status: 404, body: '' });
      }
      return route.fulfill({ status: 204, body: '' });
    });
    return page;
  }
  const fits = pg => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll('.modal, .panel, .tcard, .card, .row')].every(e => e.scrollWidth <= e.clientWidth + 2));
  const shot = (pg, n) => pg.screenshot({ path: path.join(OUT, n + '.png'), fullPage: !process.env.VIEWPORT });  // VIEWPORT=1: just what is on screen (to look at pop-ups)
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    // First visit on a phone: create the first login, set everything up through the screens.
    let pg = await open(390, true);
    await pg.goto('http://app.test/index.html'); await wait(500);
    ok('first visit offers to set up the app with Google', await pg.isVisible('text=Sign in with Google to set up the app'));
    ok('Google\u2019s account picker is offered too', await pg.evaluate(() => window.__prompted === true));
    ok('phones won\u2019t turn emails into mail links', await pg.evaluate(() => /email=no/.test(document.querySelector('meta[name=format-detection]').content)));
    await shot(pg, 'p-first-login');
    await pg.click('#fakeGsi'); await wait(600);
    ok('the app opens', await pg.isVisible('#main'));
    ok('390px: a refresh button at the top right, opposite the menu', await pg.evaluate(() => { const r = document.querySelector('#reloadBtn').getBoundingClientRect(), m = document.querySelector('#menuBtn').getBoundingClientRect(); return r.width === 40 && Math.abs(r.top - m.top) < 1 && r.right <= innerWidth && r.left > innerWidth / 2; }));
    await shot(pg, 'p-home-empty');
    // books
    await pg.evaluate(() => location.hash = '#/books'); await wait(200);
    for (const [ti, la, pr] of [['Bhagavad Gita As It Is', 'English', 350], ['Bhagavad Gita As It Is', 'Hindi', 300], ['Science of Self Realization', 'English', 150]]) {
      await pg.click('text=＋ Add a Book'); await wait(200); await pg.fill('.modal [name=title]', ti); await pg.fill('.modal [name=lang]', la); await pg.fill('.modal [name=price]', String(pr)); await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached' });
    }
    await pg.click('text=＋ Add several'); await pg.fill('.modal [name=list]', 'Coming Back, English, 80\nBeyond Birth and Death, Tamil, 60\nKrishna Book Vol 1, English, 1200');
    ok('no category on the add-several form', !(await pg.$('.modal [name=cat]'))); await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached' });
    ok('six books', await pg.evaluate(() => S.books.length) === 6);
    ok('no category anywhere on the Books page', !/categor|big books|small books/i.test(await pg.innerText('body')));
    await shot(pg, 'p-books');
    // region + event
    await pg.evaluate(() => location.hash = '#/'); await wait(200);
    await pg.click('text=＋ Add Region'); await pg.fill('.modal [name=name]', 'South India'); await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('region page opens', await pg.evaluate(() => location.hash.startsWith('#/region/')));
    await pg.click('[data-act=stock][data-kind=add]'); await wait(200);
    ok('add stock: boxes start empty, with a grey 0', await pg.evaluate(() => { const i = document.querySelector('.modal [name=q_B1]'); return i.value === '' && i.placeholder === '0'; }));
    ok('add stock: the note is called Note', await pg.isVisible('.modal >> text=Note (optional)'));
    await pg.evaluate(() => Object.entries({ B1: 40, B2: 20, B3: 30, B4: 50, B5: 25, B6: 6 }).forEach(([b, n]) => document.querySelector('.modal [name=q_' + b + ']').value = n));
    await pg.fill('.modal [name=note]', 'From the printer');
    await shot(pg, 'p-addstock');
    await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    await pg.click('text=＋ Add Event'); await pg.fill('.modal [name=name]', 'Chennai Book Fair'); await pg.fill('.modal [name=start]', '2026-12-05'); await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('event page opens', await pg.evaluate(() => location.hash.startsWith('#/event/')));
    await pg.click('[data-act=stock][data-kind=transfer]'); await wait(200);
    await pg.evaluate(() => document.querySelectorAll('.modal [name=from]')[0].value);
    // transfer from the region into the event
    await pg.evaluate(() => { const f = document.querySelector('.modal [name=from]'); f.value = 'R1'; f.dispatchEvent(new Event('change')); const t = document.querySelector('.modal [name=to]'); t.value = 'E1'; });
    ok('transfer: From and To are search boxes showing the places', await pg.evaluate(() => { const b = [...document.querySelectorAll('.modal .pp-in')].map(i => i.value); return b.length === 2 && b[0] === 'South India (region stock)' && b[1] === 'Chennai Book Fair'; }));
    await pg.locator('.modal .pp-in').nth(1).tap(); await wait(150);
    ok('phone: a search list opens full screen', await pg.isVisible('.pp-full .ppf-head >> text=To'));
    ok('…regions bold, their events indented beneath', await pg.evaluate(() => { const r = document.querySelector('.pp-full .pp-row.pp-region'), e = document.querySelector('.pp-full .pp-row.pp-event');
      return r && e && getComputedStyle(r).fontWeight >= 700 && parseFloat(getComputedStyle(e).paddingLeft) > parseFloat(getComputedStyle(r).paddingLeft); }));
    await pg.fill('.pp-full .pp-in', 'chennai'); await wait(100);
    ok('…typing narrows it, keeping the region above', await pg.evaluate(() => [...document.querySelectorAll('.pp-full .pp-row')].map(x => x.textContent).join('|') === 'South India (region stock)|Chennai Book Fair'));
    await shot(pg, 'p-transfer-search');
    await pg.tap('.pp-full .pp-row.pp-event'); await wait(250);
    ok('…picking closes it', !(await pg.$('.pp-full')) && await pg.evaluate(() => document.querySelector('.modal [name=to]').value === 'E1'));
    await pg.evaluate(() => ['B1', 'B2', 'B3', 'B5'].forEach(b => document.querySelector('.modal [data-all=' + b + ']').click()));
    await shot(pg, 'p-transfer');
    await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('books arrived at the event', await pg.evaluate(() => (D.stock.E1 || {}).B1 === 40));
    // sell one
    await pg.click('.card [data-act=sell][data-book=B1]'); await wait(200);
    { const z = await pg.evaluate(() => { const r = document.querySelector('.modal').getBoundingClientRect(); return [r.width, r.height]; });
      ok('a one-book sale opens at the same steady size', z[1] > 500); }
    await pg.click('.modal [data-b=B1] [data-st="1"]');
    await shot(pg, 'p-sell');
    await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('sold 2', await pg.evaluate(() => S.sales.length === 1 && S.sales[0].qty === 2 && S.sales[0].amount === 700));
    // multiple sale, pending
    await pg.click('text=＋ Multiple Book Sale'); await wait(200);
    ok('multiple sale: one empty line to start', await pg.evaluate(() => document.querySelectorAll('.modal .sl').length === 1 && document.querySelector('.modal [name=q_0]').value === ''));
    await pg.tap('.modal .sl .pp-in'); await wait(150); await pg.fill('.pp-full .pp-in', 'hindi'); await wait(100);
    await pg.tap('.pp-full .pp-row >> text=Bhagavad Gita As It Is (Hindi)'); await wait(250);
    ok('…a book once chosen starts at 1', await pg.evaluate(() => document.querySelector('.modal [name=q_0]').value === '1' && document.querySelector('#saleTotal').textContent.includes('300')));
    const sz0 = await pg.evaluate(() => { const r = document.querySelector('.modal').getBoundingClientRect(); return [r.width, r.height]; });
    await pg.tap('.modal [data-more]'); await wait(300);
    ok('…＋ Add another book opens the next search', await pg.isVisible('.pp-full'));
    await pg.fill('.pp-full .pp-in', 'self'); await wait(100); await pg.tap('.pp-full .pp-row'); await wait(250);
    ok('the sale window keeps one size as books are added', await pg.evaluate(z => { const r = document.querySelector('.modal').getBoundingClientRect(); return Math.abs(r.width - z[0]) < 1 && Math.abs(r.height - z[1]) < 1; }, sz0));
    ok('…a book already on a line is not offered again', await pg.evaluate(() => ![...document.querySelectorAll('.modal [name=b_1] option')].some(o => o.value === 'B2')));
    await pg.click('.modal [data-b=B3] [data-st="1"]'); await pg.click('.modal [data-b=B3] [data-st="1"]');
    await shot(pg, 'p-multisale');
    ok('…and is easy to change (3 copies)', await pg.evaluate(() => document.querySelector('.modal [name=q_1]').value === '3' && document.querySelector('#saleTotal').textContent.includes('750')));
    ok('390px: multiple sale fits', await fits(pg));
    await pg.click('.modal .chips >> text=UPI'); await pg.click('.modal >> text=Still to be paid');
    await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('a pending sale needs a name', await pg.isVisible('.modal .err'));
    ok('Still to be paid opens Invoice details, Buyer\u2019s name first and needed', await pg.evaluate(() => { const d = document.querySelector('.modal details.invd'); return d.open && d.querySelector('input').name === 'buyer' && /buyer\u2019s name needed/.test(d.querySelector('summary').textContent); }));
    await pg.fill('.modal [name=buyer]', 'Ramesh');
    await pg.fill('.modal [name=billAddr]', 'ISKCON Gifts, Kondhwa Budruk, Pune 411048'); await pg.fill('.modal [name=billGst]', '27AAATI0017P5ZJ');
    ok('no separate Contact person box (the buyer is the contact)', await pg.evaluate(() => !document.querySelector('.modal [name=billContact]'))); await pg.fill('.modal [name=billPhone]', '09689880781'); await pg.fill('.modal [name=disc]', '25');
    ok('"I need to add expenses" starts unticked, its choices hidden', await pg.evaluate(() => !document.querySelector('.modal [name=xNeed]').checked && document.querySelector('.modal .xch').hidden));
    await pg.check('.modal [name=xNeed]'); await wait(50);
    ok('ticking it shows the three choices', await pg.evaluate(() => document.querySelectorAll('.modal [name=shipBy]').length === 3 && !document.querySelector('.modal .xch').hidden && document.querySelector('.modal .xf').hidden));
    await pg.check('.modal [name=shipBy][value=buyer]'); await wait(50);
    ok('the buyer pays: description and amount only', await pg.evaluate(() => !document.querySelector('.modal .xf').hidden && document.querySelector('.modal .xs').hidden && document.querySelector('.modal [name=shipDesc]').placeholder === 'Shipping charges'));
    await pg.fill('.modal [name=ship]', '40');
    ok('the sale total takes off the discount and adds the courier', await pg.evaluate(() => { const want = Math.round((D.books.B2.price * 1 + D.books.B3.price * 3) * 75) / 100 + 40; return document.querySelector('#saleTotal').textContent.replace(/[^\d.]/g, '') == want; }));
    ok('the sale picks its region\u2019s invoice details and my signature', await pg.evaluate(() => document.querySelector('.modal [name=invFrom]').value === 'R1' && document.querySelector('.modal [name=invSig]').value === mySigs().primary && document.querySelector('.modal [name=invFrom] option[value=all]').textContent === 'All regions (default)'));
    ok('390px: sale window with invoice details fits', await fits(pg));
    await pg.evaluate(() => { D.places.RX = { id: 'RX', name: 'Gargaon', type: 'region', region: 'RX' }; const x = document.querySelector('.modal [name=invFrom]'); x.add(new Option('Gargaon', 'RX')); x.value = 'RX'; x.dispatchEvent(new Event('change', { bubbles: true })); });
    ok('another region\u2019s details offer "part of its records"', await pg.isVisible('.modal .invinto >> text=This invoice should be a part of Gargaon\u2019s records') && await pg.evaluate(() => !document.querySelector('.modal [name=invInto]').checked));
    ok('390px: the tick box fits', await fits(pg));
    await (await pg.$('.modal details.invd')).screenshot({ path: path.join(OUT, 'sale-invoice-choices.png') });
    await pg.evaluate(() => { const x = document.querySelector('.modal [name=invFrom]'); x.value = 'R1'; x.dispatchEvent(new Event('change', { bubbles: true })); x.remove(x.length - 1); delete D.places.RX; });
    ok('…and hides it for the sale\u2019s own region', await pg.evaluate(() => document.querySelector('.modal .invinto').hidden));
    await shot(pg, 'p-sale-invoice-details');
    await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('pending sale saved, 25% off', await pg.evaluate(() => S.sales.some(s => s.status === 'pending' && s.buyer === 'Ramesh') && S.sales.filter(s => s.buyer === 'Ramesh').reduce((t, s) => t + s.amount + s.ship, 0) === 602.5));
    ok('the saved message offers the invoice', await pg.isVisible('#toast [data-act=invoice]') && /South India 2/.test(await pg.textContent('#toast')));
    await pg.screenshot({ path: path.join(OUT, 'p-sale-toast.png') });
    {
      await pg.tap('#toast [data-act=invoice]'); await pg.waitForSelector('.modal .invprev .inv', { timeout: 10000 }); await wait(300);
      ok('Invoice shows the invoice first, with Edit and Download', await pg.isVisible('.modal [data-act=invEdit]') && await pg.isVisible('.modal [data-act=invDownload]') && /South India 2/.test(await pg.textContent('.modal .invprev')));
      ok('390px: the invoice preview fits', await fits(pg) && await pg.evaluate(() => { const r = document.querySelector('.modal .invprev .inv').getBoundingClientRect(); return r.right <= innerWidth; }));
      await pg.screenshot({ path: path.join(OUT, 'p-invoice-preview.png') });
      const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), pg.tap('.modal [data-act=invDownload]')]);
      const f = path.join(OUT, 'invoice-phone.pdf'); await dl.saveAs(f);
      const pdf = fs.readFileSync(f);
      ok('one tap downloads the invoice PDF, named by its number', dl.suggestedFilename() === 'South India 2.pdf' && pdf.slice(0, 4).toString() === '%PDF' && pdf.length > 20000);
      await pg.tap('.modal .cancel'); await wait(200);
    }
    // donation
    await pg.click('.card.don'); await pg.fill('.modal [name=amt]', '501'); await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    // expense
    await pg.click('[data-act=addExpense]'); await pg.fill('.modal [name=amount]', '1200'); await pg.fill('.modal [name=desc]', 'Stall rent'); await pg.evaluate(() => { document.querySelector('.modal [name=cat]').value = 'Venue'; }); await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('expense saved at the event', await pg.evaluate(() => S.expenses.length === 1 && S.expenses[0].place === 'E1'));
    await shot(pg, 'p-event');
    ok('390px: event page fits', await fits(pg));
    await pg.evaluate(() => location.hash = '#/region/R1'); await wait(300);
    ok('390px: region page fits', await fits(pg));
    await shot(pg, 'p-region');
    await pg.evaluate(() => location.hash = '#/expenses'); await wait(300);
    ok('390px: expenses fit', await fits(pg));
    await shot(pg, 'p-expenses');
    // Repeat customers: the buyer's name suggests earlier buyers and fills in their details (nothing extra saved)
    await pg.evaluate(() => location.hash = '#/event/E1'); await wait(300);
    await pg.click('.card [data-act=sell][data-book=B1]'); await wait(200);
    ok('a paid sale keeps Invoice details folded', await pg.evaluate(() => !document.querySelector('.modal details.invd').open && /optional/.test(document.querySelector('.modal details.invd summary').textContent)));
    await pg.tap('.modal details.invd summary'); await pg.tap('.modal [name=buyer]'); await pg.type('.modal [name=buyer]', 'rAm');
    ok('typing a buyer’s name suggests earlier customers', await pg.isVisible('.modal .bsug .pp-row >> text=Ramesh'));
    ok('390px: the suggestions fit', await fits(pg));
    await pg.screenshot({ path: path.join(OUT, 'p-buyer-suggest.png') });
    await pg.tap('.modal .bsug .pp-row >> text=Ramesh'); await wait(100);
    ok('picking a customer fills in their invoice details', await pg.evaluate(() => { const f = n => document.querySelector('.modal [name=' + n + ']').value; return f('buyer') === 'Ramesh' && /Kondhwa/.test(f('billAddr')) && f('billPhone') === '09689880781' && f('billGst') === '27AAATI0017P5ZJ' && document.querySelector('.modal details.invd').open && document.querySelector('.modal .bsug .pp-list').hidden; }));
    await pg.evaluate(() => { D.cust = customers().concat([{ key: 'mohan', name: 'Mohan', names: {}, sales: [], total: 0, due: 0, last: '', d: null }]); });
    await pg.fill('.modal [name=buyer]', ''); await pg.type('.modal [name=buyer]', 'moh'); await pg.tap('.modal .bsug .pp-row >> text=Mohan'); await wait(100);
    ok('picking a buyer with no details empties the previous buyer\u2019s details', await pg.evaluate(() => ['billAddr', 'billGst', 'billPhone', 'billEmail'].every(n => document.querySelector('.modal [name=' + n + ']').value === '') && document.querySelector('.modal [name=buyer]').value === 'Mohan'));
    await pg.evaluate(() => { D.cust = null; });
    await pg.fill('.modal [name=buyer]', ' ramesh ');
    await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    await pg.evaluate(() => location.hash = '#/customers'); await wait(300);
    ok('Customer Records lists each customer once (capitals and spaces don’t matter)', await pg.evaluate(() => customers().length === 1 && customers()[0].sales.length === 2) && await pg.isVisible('#main [data-cust] >> text=Ramesh'));
    ok('390px: Customer Records fits', await fits(pg));
    await shot(pg, 'p-customers');
    await pg.tap('#main [data-cust] >> text=Ramesh'); await wait(300);
    ok('a customer shows all their sales', await pg.evaluate(() => document.querySelectorAll('#main .row.sr').length === 2));
    await pg.evaluate(v => { const x = document.querySelector('[data-cf=per]'); x.value = v; x.dispatchEvent(new Event('change', { bubbles: true })); }, 'm1'); await wait(200);
    ok('Last month sets the dates', await pg.evaluate(() => CF.from === daysAgo(30) && document.querySelector('[data-cf=from]').value === CF.from));
    await pg.evaluate(() => { const x = document.querySelector('[data-cf=from]'); x.value = '2099-01-01'; x.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(200);
    ok('a half-typed date (year 0002) changes nothing and keeps the box', await pg.evaluate(() => { const x = document.querySelector('[data-cf=from]'); window.__fromBox = x; x.value = '0002-01-01'; x.dispatchEvent(new Event('change', { bubbles: true })); return CF.from === '2099-01-01' && document.querySelector('[data-cf=from]') === x; }));
    ok('Clear dates shows when dates are set', await pg.isVisible('[data-cfclear]'));
    ok('calendar dates narrow it down', await pg.evaluate(() => CF.per === 'dates' && !document.querySelector('#main .row.sr') && /No sales to Ramesh/.test(document.querySelector('#main').textContent)));
    await pg.tap('[data-cfclear]'); await wait(200);
    ok('Clear dates empties both dates and shows all the sales again', await pg.evaluate(() => !CF.from && !CF.to && CF.per === 'all' && !document.querySelector('[data-cf=from]').value && document.querySelectorAll('#main .row.sr').length === 2 && document.querySelector('.cclear').hidden));
    ok('390px: a customer’s records fit', await fits(pg));
    await shot(pg, 'p-customer');
    await pg.tap('[data-act=custStatement]'); await pg.waitForSelector('.modal .invprev .inv', { timeout: 10000 }); await wait(300);
    ok('the statement lists everything with the total and what is still to be paid', await pg.evaluate(() => { const t = document.querySelector('.modal .invprev').textContent; return /STATEMENT OF ACCOUNT/.test(t) && /Ramesh/.test(t) && /Kondhwa/.test(t) && document.querySelectorAll('.modal .istmt tbody tr').length >= 4 && /STILL TO BE PAID/.test(t) && /Receiver’s Details/.test(t) && /Name: Ramesh/.test(t) && !/Contact Person/.test(t) && /Contact: 09689880781/.test(t); }));
    ok('390px: the statement preview fits', await fits(pg));
    await pg.screenshot({ path: path.join(OUT, 'p-statement.png') });
    { const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), pg.tap('.modal [data-act=stmtDownload]')]);
      const f = path.join(OUT, 'statement.pdf'); await dl.saveAs(f); const pdf = fs.readFileSync(f);
      ok('the statement downloads as a PDF', /^Statement Ramesh \d{4}-\d\d-\d\d\.pdf$/.test(dl.suggestedFilename()) && pdf.slice(0, 4).toString() === '%PDF'); }
    await pg.tap('.modal .cancel'); await wait(200);
    await pg.evaluate(async () => { await call('deleteSale', { id: customers()[0].sales[0].id }); CF.c = ''; location.hash = '#/event/E1'; }); await wait(300);   // back as it was, for the tests below
    // "Add to home screen": the phone's install offer shows our pop-up; Not now is remembered
    ok('the app has a manifest with the app icons', await pg.evaluate(async () => { const m = await (await fetch(document.querySelector('link[rel=manifest]').href)).json(); return m.icons.length === 2 && m.display === 'standalone'; }));
    await pg.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__installed = true; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); });
    await wait(200);
    ok('phones are offered Add to home screen', await pg.isVisible('#pwa >> text=to your home screen'));
    ok('390px: the pop-up fits', await fits(pg) && await pg.evaluate(() => { const r = document.querySelector('#pwa').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }));
    await pg.screenshot({ path: path.join(OUT, 'p-add-to-home.png') });
    await pg.tap('#pwa [data-pwa=add]'); await wait(200);
    ok('Add opens the phone\u2019s own install window', await pg.evaluate(() => window.__installed === true && document.querySelector('#pwa').hidden));
    ok('…once added, it never asks again', await pg.evaluate(() => Number(localStorage.getItem('pwaNotNow')) > Date.now() + 1e13));
    await pg.evaluate(() => localStorage.removeItem('pwaNotNow'));
    await pg.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => {}; e.userChoice = Promise.resolve({ outcome: 'dismissed' }); window.dispatchEvent(e); }); await wait(200);
    await pg.tap('#pwa [data-pwa=no]'); await wait(100);
    await pg.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => {}; e.userChoice = Promise.resolve({}); window.dispatchEvent(e); }); await wait(200);
    ok('Not now is remembered on this phone', await pg.evaluate(() => document.querySelector('#pwa').hidden && Number(localStorage.getItem('pwaNotNow')) > Date.now()));
    // iPhone: no install window, so the pop-up says how (share icon, Add to Home Screen)
    await pg.evaluate(() => { localStorage.removeItem('pwaNotNow'); PWA_EVT = null; Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', configurable: true }); pwaOffer(); }); await wait(100);
    ok('iPhone: the pop-up gives the steps with the share icon', await pg.evaluate(() => { const t = document.querySelector('#pwa .pwa-tx'); return !document.querySelector('#pwa').hidden && /^To add the app to your home screen:Tap the share icon  next to the URL, then click \u201cAdd to Home Screen\u201d$/.test(t.textContent) && !!t.querySelector('svg.pwa-share'); }));
    ok('390px: the iPhone pop-up fits', await fits(pg));
    await pg.screenshot({ path: path.join(OUT, 'p-add-to-home-iphone.png') });
    await pg.tap('#pwa [data-pwa=done]'); await wait(100);
    ok('iPhone: Added hides the pop-up for good', await pg.evaluate(() => { localStorage.getItem('pwaNotNow'); pwaOffer(); return document.querySelector('#pwa').hidden && Number(localStorage.getItem('pwaNotNow')) > Date.now() + 1e13; }));
    ok('phone header shows both pictures', await pg.evaluate(() => [...document.querySelectorAll('#hdr .pic')].every(i => getComputedStyle(i).visibility === 'visible' && i.getBoundingClientRect().width > 40)));
    // Activity Log on a phone: days, lines of a stock change, deleting one line
    await pg.evaluate(() => location.hash = '#/log'); await wait(600);
    ok('log: grouped by day', await pg.evaluate(() => /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d+ \w+/.test(document.querySelector('#logList .grp').textContent)));
    await pg.click('.logrow:has-text("books from South India to Chennai") .ltog'); await wait(100);
    await shot(pg, 'p-log');
    ok('390px: activity log fits', await fits(pg));
    await pg.click('.lpart:has-text("Beyond Birth and Death") [data-act=logDelPart]'); await wait(200);
    await pg.click('.modal .ok'); await wait(700);
    ok('log: one line of a transfer deleted', await pg.evaluate(() => !S.moves.some(m => m.to === 'E1' && m.book === 'B5')));
    ok('…lines show the language', await pg.isVisible('.lpart >> text=40 × Bhagavad Gita As It Is (English)'));
    ok('…the entry says partly undone', await pg.isVisible('.logrow:has-text("books from South India to Chennai") >> text=Partly undone'));
    await pg.click('#menuBtn'); await wait(300);
    await pg.screenshot({ path: path.join(OUT, 'p-menu.png') });
    await pg.mouse.click(370, 500); await wait(200);
    // phone: refresh keeps you signed in
    await pg.reload(); await wait(800);
    ok('still signed in after reload', await pg.isVisible('#main') && await pg.evaluate(() => !!S));
    await pg.context().close();

    // Computer
    // Someone not on the list
    pg = await open(1280, false, 'stranger@gmail.com', 'Stranger');
    await pg.goto('http://app.test/index.html'); await wait(500);
    await pg.click('#fakeGsi'); await wait(500);
    ok('someone not on the list is told to ask to be added', await pg.isVisible('text=isn\u2019t on the list'));
    await shot(pg, 'c-not-listed');
    await pg.context().close();
    pg = await open(1280, false);
    await pg.goto('http://app.test/index.html'); await wait(500);
    await shot(pg, 'c-signin');
    await pg.click('#fakeGsi'); await wait(700);
    ok('computer signs in', await pg.evaluate(() => !!S));
    await shot(pg, 'c-home');
    ok('1280px: home fits', await fits(pg));
    await pg.evaluate(() => { location.hash = '#/customers'; }); await wait(300);
    ok('1280px: Customer Records fits', await fits(pg)); await shot(pg, 'c-customers');
    await pg.click('#main [data-cust] >> text=Ramesh'); await wait(300);
    ok('1280px: a customer\u2019s records fit', await fits(pg)); await shot(pg, 'c-customer');
    await pg.click('[data-cf=from]', { position: { x: 14, y: 20 } }); await pg.keyboard.type('12012026'); await wait(200);
    ok('typing a date on a computer: the box stays put and the date is used', await pg.evaluate(() => CF.from === '2026-12-01' && document.activeElement === document.querySelector('[data-cf=from]') && CF.per === 'dates'));
    await pg.keyboard.press('Backspace'); await pg.keyboard.press('Shift+Tab'); await pg.keyboard.press('Backspace'); await pg.keyboard.press('Shift+Tab'); await pg.keyboard.press('Backspace'); await wait(200);
    ok('erasing a date on a computer clears it', await pg.evaluate(() => CF.from === '' && CF.per === 'all'));
    await pg.evaluate(() => { CF.c = ''; location.hash = '#/'; }); await wait(300);
    await pg.evaluate(() => location.hash = '#/event/E1'); await wait(300);
    await shot(pg, 'c-event');
    ok('1280px: event fits', await fits(pg));
    ok('totals: collections ₹700 + ₹501, ₹562.5 to come (25% off ₹750; the ₹40 expense the buyer pays isn\u2019t counted), expenses ₹1,200', await pg.evaluate(() => { const x = document.querySelector('.totals').textContent; return x.includes('₹1,201') && x.includes('₹562.5 still to come') && x.includes('₹1,200'); }));
    ok('…the ₹40 is noted on its own line, not counted', await pg.evaluate(() => [...document.querySelectorAll('.tbl tr.pass')].some(r => /still to collect from buyers/.test(r.textContent) && /₹40/.test(r.textContent))));
    ok('…and on the sale', await pg.evaluate(() => [...document.querySelectorAll('.row.sr')].some(r => /incl\. ₹40 .* to collect/.test(r.textContent))));
    await pg.click('[data-act=markPaid]'); await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('mark paid', await pg.evaluate(() => !S.sales.some(s => s.status === 'pending')));
    await pg.click('[data-act=editSale] >> nth=0'); await wait(200);
    await shot(pg, 'c-editsale');
    ok('1280px: edit sale window fits', await fits(pg));
    await pg.click('.modal .cancel'); await wait(150);
    await pg.click('[data-act=editSale] >> nth=1'); await wait(200);
    ok('edit a multiple sale: its books on their own lines', await pg.evaluate(() => [...document.querySelectorAll('.modal .sl .pp-in')].map(i => i.value).join('|') === 'Bhagavad Gita As It Is (Hindi)|Science of Self Realization (English)'));
    await pg.click('.modal [data-more]'); await wait(200);
    ok('computer: the list hangs under the box', await pg.evaluate(() => { const l = document.querySelector('.modal .sl:last-child .pp-list'); return l && !l.hidden && !document.querySelector('.pp-full'); }));
    await shot(pg, 'c-multisale');
    ok('1280px: multiple sale fits', await fits(pg));
    await pg.click('.modal .cancel');
    await pg.evaluate(() => location.hash = '#/region/R1'); await wait(300);
    await shot(pg, 'c-region');
    ok('1280px: region fits', await fits(pg));
    await pg.evaluate(() => location.hash = '#/expenses'); await wait(300);
    await shot(pg, 'c-expenses');
    await pg.click('.xfilters .pp-in >> nth=1'); await pg.keyboard.type('ven'); await pg.keyboard.press('Enter'); await wait(300);
    ok('expenses: filter by typing a category', await pg.evaluate(() => XF.cat === 'Venue' && document.querySelectorAll('.xfilters .pp-in')[1].value === 'Venue'));
    await pg.evaluate(() => location.hash = '#/people'); await wait(200);
    await pg.click('text=＋ Add a Person'); await pg.fill('.modal [name=name]', 'Hari'); await pg.fill('.modal [name=email]', 'hari@gmail.com'); await pg.click('.modal .ok'); await pg.waitForSelector('.modal', { state: 'detached', timeout: 5000 }).catch(() => {}); await wait(100);
    ok('person added', await pg.evaluate(() => S.people.length === 2));
    await shot(pg, 'c-people');
    await pg.evaluate(() => location.hash = '#/log'); await wait(500);
    await shot(pg, 'c-log');
    ok('activity log lists the work', await pg.evaluate(() => document.querySelectorAll('#main .row').length > 10));
    ok('1280px: activity log fits', await fits(pg));
    await pg.fill('#logQ', 'stall'); await wait(150);
    ok('log: search finds the expense', await pg.evaluate(() => document.querySelectorAll('#logList .logrow').length === 1));
    await pg.click('#logList [data-act=logDel]'); await wait(200);
    ok('log: delete asks first', await pg.isVisible('.modal >> text=Added an expense: Stall rent'));
    await pg.click('.modal .ok'); await wait(800);
    ok('log: the expense is gone', await pg.evaluate(() => S.expenses.length === 0));
    ok('…its entry shows as undone, and the delete is in the log', await pg.isVisible('.logrow.undone:has-text("Added an expense: Stall rent")') && await pg.isVisible('.logrow:has-text("Deleted an expense: Stall rent")'));
    await shot(pg, 'c-log-search');
    await pg.click('.logrow:has-text("Deleted an expense") [data-act=logDel]'); await wait(200); await pg.click('.modal .ok'); await wait(800);
    ok('log: …and it can be brought back', await pg.evaluate(() => S.expenses.length === 1));
    ok('log: every entry has a Delete button', await pg.evaluate(() => [...document.querySelectorAll('#logList .logrow')].every(r => r.querySelector(':scope > button.red'))));
    await pg.click('.logrow.undone:has-text("Deleted an expense: Stall rent") [data-act=logRm]'); await wait(200);
    ok('log: deleting an undone entry asks to take the line out', await pg.isVisible('.modal >> text=Only the line goes'));
    await pg.click('.modal .ok'); await wait(900);
    ok('log: …and the line is gone, the expense stays', await pg.evaluate(() => S.expenses.length === 1) && !(await pg.isVisible('.logrow:has-text("Deleted an expense: Stall rent")')));
    await pg.fill('#logQ', ''); await wait(100);
    // deleting a book where it lives
    await pg.evaluate(() => location.hash = '#/books'); await wait(200);
    ok('Books page: stock and sold for each place, adding up to the totals', await pg.evaluate(() => { const rs = [...document.querySelectorAll('.row.bk')].filter(r => r.querySelector('.loc'));
      const n = t => Number(t.textContent); return rs.length > 0 && rs.every(r => { const st = r.querySelectorAll('.stat b'), rg = [...r.querySelectorAll('.loc:not(.ev)')];
        return rg.reduce((a, t) => a + n(t.querySelector('b')), 0) === n(st[0]) && rg.reduce((a, t) => a + Number((/· (\d+) sold/.exec(t.textContent) || [0, 0])[1]), 0) === n(st[1]); }) && rs.some(r => r.querySelector('.loc.ev') && Number(r.querySelector('.stat.sold b').textContent) > 0); }));
    ok('390px/1280px: the Books page fits', await fits(pg));
    await shot(pg, 'p-books-byregion');
    { const vs = pg.viewportSize(); await pg.setViewportSize({ width: 390, height: 844 }); await wait(150); ok('390px: the Books page fits', await fits(pg)); await pg.screenshot({ path: path.join(OUT, 'books-phone.png') }); await pg.setViewportSize(vs); await wait(150); }
    await pg.click('.row:has-text("Coming Back") [data-act=editBook]'); await wait(200);
    await pg.click('.modal [data-act=deleteBook]'); await wait(200);
    await pg.click('.modal:has-text("Delete Coming Back") .ok'); await wait(800);
    ok('a book can be deleted from its Edit window', await pg.evaluate(() => !S.books.some(b => b.title === 'Coming Back') && !document.querySelector('.ov')));
    await pg.click('.row:has-text("Science of Self Realization") [data-act=editBook]'); await wait(200);
    await pg.click('.modal [data-act=deleteBook]'); await wait(200); await pg.click('.modal:has-text("Delete Science") .ok'); await wait(800);
    ok('…but not one that has been sold', await pg.evaluate(() => S.books.some(b => b.id === 'B3')) && await pg.isVisible('#toast.bad >> text=has sales recorded'));
    await pg.evaluate(() => document.querySelectorAll('.ov .x').forEach(x => x.click())); await wait(200);
    await pg.evaluate(() => location.hash = '#/settings'); await wait(200);
    await pg.fill('[name=appName]', 'Krishna Book Seva'); await pg.click('text=Save settings'); await wait(300);
    ok('app name changes the header', await pg.evaluate(() => document.querySelector('#hTitle').textContent === 'Krishna Book Seva'));
    await wait(300);
    ok('Settings shows the Google link code', await pg.evaluate(() => /Link code/.test(document.body.textContent) && !!SHEET && SHEET.linkCode.length === 24));
    ok('Settings shows the spreadsheet set-up only as a closed dropdown', await pg.evaluate(() => { const d = document.querySelector('details.sheetadv'); return !!d && !d.open && d.querySelector('summary').textContent === 'Spreadsheet Setup Settings (Advanced)' && /Link code/.test(d.textContent) && /App address/.test(d.textContent) && !/Google Spreadsheet/.test(document.querySelector('main, body').textContent.replace(/Settings › Google Spreadsheet/g, '')); }));
    await pg.evaluate(() => { SHEET = Object.assign({}, SHEET, { sheetUrl: 'https://docs.google.com/spreadsheets/d/abc', sheetSeen: '2026-12-13 12:20' }); render(); }); await wait(200);
    ok('…and no spreadsheet link in Settings', await pg.evaluate(() => !document.querySelector('.pb a[href*="docs.google.com"]')));
    { const card = await pg.$('details.sheetadv >> xpath=../..'); await card.screenshot({ path: path.join(OUT, 'sheet-closed.png') });
      await pg.click('details.sheetadv > summary'); await wait(150); await card.screenshot({ path: path.join(OUT, 'sheet-open.png') });
      for (const w of [390, 1280]) { await pg.setViewportSize({ width: w, height: 900 }); await wait(150);
        ok('spreadsheet dropdown fits at ' + w + 'px', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await card.screenshot({ path: path.join(OUT, 'sheet-' + w + '.png') }); }
      await pg.click('details.sheetadv > summary'); }
    await pg.fill('[name=invSeller]', 'SRI GIRIRAJ MAHARAJ ART AND PHILOSOPHY CHARITABLE TRUST\nHouse #160, Raman Reti Bageecha,\nParikrama Marg, Raman Reti,\nVrindavan - 281121, Uttar Pradesh, India.\nContact: Radhapadadhuli Dasi\nEmail: trust@example.org');
    await pg.fill('[name=invBank]', 'Account Name: SRI GIRIRAJ MAHARAJ ART AND PHILOSOPHY CHARITABLE TRUST\nBank of India Current A/C: 0000\nIFSC Code: BKID0000000\nPAN: AAAAA0000A');
    ok('Settings › Invoices starts on All regions', await pg.evaluate(() => document.querySelector('#invForm [name=invRegion]').value === 'all'));
    await pg.click('text=Save for me only'); await wait(300);
    ok('invoice details save for me only', await pg.evaluate(() => { const d = invDetails(); return d.own && /^SRI GIRIRAJ/.test(d.invSeller) && /IFSC/.test(d.invBank) && !S.settings.invSeller; }) && await pg.isVisible('text=Use everyone\u2019s instead'));
    await pg.click('[data-act=invForAll]'); await wait(200);
    ok('Save for everyone warns first', await pg.isVisible('.modal >> text=Change the invoice details for everyone?'));
    await pg.click('.modal .ok'); await wait(400);
    ok('…then saves for everyone, and I use everyone\u2019s', await pg.evaluate(() => { const d = invDetails(); return !d.own && /^SRI GIRIRAJ/.test(S.settings.invSeller); }));
    // My signatures: several, one primary
    await pg.fill('#sigRows .sigrow:nth-child(1) [name=sig]', 'Radhapadadhuli Dasi');
    await pg.click('[data-act=sigAdd]'); await pg.fill('#sigRows .sigrow:nth-child(2) [name=sig]', 'R. P. Dasi');
    await pg.click('[data-act=sigAdd]'); await pg.fill('#sigRows .sigrow:nth-child(3) [name=sig]', 'Gone Soon'); await pg.click('#sigRows .sigrow:nth-child(3) [data-act=sigDel]');
    ok('my login signature starts with my login email', await pg.evaluate(() => document.querySelector('#sigRows .sigrow:nth-child(1) [name=sigE]').value === S.me.login));
    await pg.fill('#sigRows .sigrow:nth-child(1) [name=sigM]', '+91 98765 43210'); await pg.fill('#sigRows .sigrow:nth-child(1) [name=sigE]', 'rpd@example.org');
    await pg.check('#sigRows .sigrow:nth-child(1) [name=sigPrimary]');
    await pg.click('text=Save my signatures'); await wait(400);
    ok('a signature keeps the seller\u2019s mobile and email', await pg.evaluate(() => { const c = sigContact('Radhapadadhuli Dasi'); return c.m === '+91 98765 43210' && c.e === 'rpd@example.org'; }));
    for (const w of [390, 1280]) { await pg.setViewportSize({ width: w, height: 900 }); await wait(150); ok('signatures fit at ' + w + 'px', await fits(pg)); await (await pg.$('#sigForm')).screenshot({ path: path.join(OUT, 'sig-contacts-' + w + '.png') }); }
    ok('several signatures save, one of them primary', await pg.evaluate(() => { const m = myInv(); return m.sig.join('|') === 'Radhapadadhuli Dasi|R. P. Dasi' && mySigs().primary === 'Radhapadadhuli Dasi'; }));
    await pg.check('#sigRows .sigrow:nth-child(2) [name=sigPrimary]'); await pg.click('text=Save my signatures'); await wait(400);
    ok('…and the primary can change', await pg.evaluate(() => mySigs().primary === 'R. P. Dasi' && document.querySelector('#sigRows .sigrow:nth-child(2) [name=sigPrimary]').checked));
    await pg.check('#sigRows .sigrow:nth-child(1) [name=sigPrimary]'); await pg.click('text=Save my signatures'); await wait(400);
    // A region's own details: pick it in the drop-down, save for everyone
    await pg.evaluate(() => { const x = document.querySelector('#invForm [name=invRegion]'); x.value = 'R1'; x.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(150);
    ok('choosing a region shows that nothing is saved for it yet', await pg.evaluate(() => /Nothing is saved for South India yet/.test(document.querySelector('#invForm .invwho').textContent) && /^SRI GIRIRAJ/.test(document.querySelector('#invForm [name=invSeller]').value)));
    await pg.fill('[name=invSeller]', 'SOUTH INDIA BOOK TRUST\nChennai'); await pg.click('[data-act=invForAll]'); await wait(200); await pg.click('.modal .ok'); await wait(400);
    ok('a region\u2019s details save for everyone', await pg.evaluate(() => JSON.parse(S.settings['invr:R1']).invSeller === 'SOUTH INDIA BOOK TRUST\nChennai' && /^SRI GIRIRAJ/.test(S.settings.invSeller) && document.querySelector('#invForm [name=invRegion]').value === 'R1'));
    for (const w of [390, 1280]) { await pg.setViewportSize({ width: w, height: 900 }); await wait(150);
      ok('invoice settings fit at ' + w + 'px', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await (await pg.$('#invBox')).screenshot({ path: path.join(OUT, 'inv-settings-' + w + '.png') }); }
    ok('a sale in that region prints its details; one set to All regions prints the default', await pg.evaluate(async () => { await loadScript('vendor/qrcode.js'); const s = D.sales.find(x => x.inv);
      return /SOUTH INDIA BOOK TRUST/.test(invoiceHtml(s)) && /SRI GIRIRAJ MAHARAJ/.test(invoiceHtml(Object.assign({}, s, { invFrom: 'all' }))) && /R\. P\. Dasi/.test(invoiceHtml(Object.assign({}, s, { invSig: 'R. P. Dasi' }))); }));
    await pg.evaluate(() => { const x = document.querySelector('#invForm [name=invRegion]'); x.value = 'all'; x.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(150);
    ok('blank lines typed in Settings show on the invoice', await pg.evaluate(() => { const s = D.sales.find(x => x.inv), keep = S.settings['invr:R1'];
      S.settings['invr:R1'] = JSON.stringify({ invSeller: 'TRUST\nHouse 1\n\nContact: x', invBank: 'Bank\n\nIFSC' }); const h = invoiceHtml(s); S.settings['invr:R1'] = keep;
      return /House 1<br><br>Contact: x/.test(h) && /Bank<br><br>IFSC/.test(h); }));
    ok('the invoice prints the signer\u2019s mobile and email, and no Receiver\u2019s Signature', await pg.evaluate(() => { const s = Object.assign({}, D.sales.find(x => x.inv), { invSnap: '', invSig: 'Radhapadadhuli Dasi' }); const h = invoiceHtml(s);
      return /Mobile: \+91 98765 43210<br>Email: rpd@example.org/.test(h) && !/Receiver’s Signature/.test(h); }));
    ok('an invoice once made doesn\u2019t change when Settings or the person change', await pg.evaluate(() => { const s = Object.assign({}, D.sales.find(x => x.inv)); s.invSnap = makeSnap('R1', 'First Maker');
      const keep = S.settings['invr:R1']; S.settings['invr:R1'] = JSON.stringify({ invSeller: 'SOMEONE ELSE', invBank: 'x' }); const h = invoiceHtml(s); S.settings['invr:R1'] = keep;
      return /SOUTH INDIA BOOK TRUST/.test(h) && !/SOMEONE ELSE/.test(h) && /Signed digitally by First Maker/.test(h); }));
    ok('Save for everyone warns in Gita\u2019s words', await (async () => { await pg.click('[data-act=invForAll]'); await wait(200); const t = await pg.textContent('.modal'); await pg.click('.modal .cancel'); await wait(150);
      return /Everyone using default settings for invoices for this region will see these changes\. Please make sure all details are correct before submitting\./.test(t); })());
    // My own named custom settings
    await pg.click('[data-act=invNameAdd]'); await wait(200);
    ok('Add custom settings asks for a name', await pg.isVisible('.modal >> text=Add custom settings') && await pg.evaluate(() => document.querySelector('.modal [name=nm]').placeholder === 'Gita\u2019s Invoice Settings'));
    await pg.fill('.modal [name=nm]', 'Gita\u2019s Invoice Settings'); await pg.click('.modal .ok'); await wait(500);
    ok('…it is chosen in my drop-down, with Save and Delete', await pg.evaluate(() => { const x = document.querySelector('#invForm [name=invRegion]'); return x.options[x.selectedIndex].textContent === 'Gita\u2019s Invoice Settings' && /^C/.test(x.value) && !document.querySelector('[data-act=invForAll]') && !!document.querySelector('[data-act=invNameDel]'); }));
    await pg.fill('[name=invSeller]', 'GITA\u2019S OWN SELLER\nAddress'); await pg.click('#invForm button[type=submit]'); await wait(400);
    ok('…its details save, for me only', await pg.evaluate(() => Object.values(myInv().c)[0].invSeller === 'GITA\u2019S OWN SELLER\nAddress' && !Object.keys(S.settings).some(k => k.startsWith('invr:C'))));
    for (const w of [390, 1280]) { await pg.setViewportSize({ width: w, height: 900 }); await wait(150); ok('custom settings fit at ' + w + 'px', await fits(pg)); await (await pg.$('#invForm')).screenshot({ path: path.join(OUT, 'inv-custom-' + w + '.png') }); }
    ok('…and the sale can use them', await pg.evaluate(() => { const id = Object.keys(myInv().c)[0]; return /GITA\u2019S OWN SELLER/.test(invoiceHtml(Object.assign({}, D.sales.find(x => x.inv), { invSnap: '', invFrom: id }))); }));
    await pg.click('[data-act=invNameDel]'); await wait(200); await pg.click('.modal .ok'); await wait(500);
    ok('…and can be deleted', await pg.evaluate(() => !Object.keys(myInv().c).length && document.querySelector('#invForm [name=invRegion]').value === 'all'));
    // Access: the People page, and what Read only sees
    await pg.evaluate(() => location.hash = '#/people'); await wait(300);
    ok('People shows each person\u2019s access', await pg.evaluate(() => [...document.querySelectorAll('select.acc')].length === S.people.length && document.querySelector('select.acc').value === 'universal'));
    ok('390px/1280px: people page fits', await fits(pg));
    await pg.click('[data-act=addPerson]'); await wait(200);
    ok('adding a person asks for their access (Read only first)', await pg.evaluate(() => document.querySelector('.modal [name=access]').value === 'readonly'));
    await pg.fill('.modal [name=name]', 'Reader'); await pg.fill('.modal [name=email]', 'reader@example.org'); await pg.click('.modal .ok'); await wait(500);
    ok('…and they are added read only', await pg.evaluate(() => S.people.find(p => p.login === 'reader@example.org').access === 'readonly'));
    await pg.evaluate(() => { const x = document.querySelector('select.acc[data-login="reader@example.org"]'); x.value = 'universal'; x.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(500);
    ok('a Universal person can change someone\u2019s access', await pg.evaluate(() => S.people.find(p => p.login === 'reader@example.org').access === 'universal'));
    await pg.screenshot({ path: path.join(OUT, 'people-access.png') });
    await pg.evaluate(() => { S.me.access = 'readonly'; roBar(); location.hash = '#/event/E1'; }); await wait(400);
    ok('Read only: a note says so, and the change buttons are gone', await pg.evaluate(() => !!document.querySelector('#roBar') && ![...document.querySelectorAll('.btn[data-act=sell], [data-act=addExpense], [data-act=stock], [data-act=editSale]')].some(x => x.offsetParent) && [...document.querySelectorAll('[data-act=invoice]')].some(x => x.offsetParent)));
    await pg.screenshot({ path: path.join(OUT, 'readonly-event.png') });
    ok('Read only: no People page', await pg.evaluate(() => { const l = document.querySelector('[data-nav=people]'); location.hash = '#/people'; return !l.offsetParent; }) && await (async () => { await wait(300); return !(await pg.isVisible('select.acc')); })());
    await pg.evaluate(() => { S.me.access = 'universal'; roBar(); location.hash = '#/settings'; }); await wait(400);
    // Someone else changes everyone's details for a region where I keep my own: I'm asked to review
    await pg.evaluate(() => { S.settings['inv:gita@gmail.com'] = JSON.stringify(Object.assign(JSON.parse(S.settings['inv:gita@gmail.com'] || '{}'), { r: { R1: { invSeller: 'MY OWN SOUTH\nDetails', invBank: 'My bank' } } }));
      S.settings['invr:R1'] = JSON.stringify({ invSeller: 'NEW SOUTH TRUST\nChennai', invBank: 'Indian Bank', by: 'Madhu', login: 'madhu@x.org', at: '2099-01-01 10:00' }); invCheck(); }); await wait(300);
    ok('…"Madhu has changed the default settings for this region"', /Madhu has changed the default settings for this region \(South India\), would you like to review the new settings\?/.test(await pg.textContent('.modal')));
    await pg.click('.modal .ok'); await wait(300);
    ok('…Yes shows the new settings beside mine, with Keep and Accept', await pg.evaluate(() => { const m = document.querySelector('.modal'); return /NEW SOUTH TRUST/.test(m.textContent) && /MY OWN SOUTH/.test(m.textContent) && m.querySelector('.cancel').textContent === 'Keep my custom settings' && m.querySelector('.ok').textContent === 'Accept the changes'; }));
    for (const w of [390, 1280]) { await pg.setViewportSize({ width: w, height: 900 }); await wait(150); ok('review fits at ' + w + 'px', await fits(pg)); await pg.screenshot({ path: path.join(OUT, 'inv-review-' + w + '.png') }); }
    await pg.click('.modal .cancel'); await wait(500);
    ok('…Keep my custom settings notes it, and isn\u2019t asked again', await pg.evaluate(() => !document.querySelector('.modal')));
    await pg.evaluate(() => { const s = D.sales.find(x => x.inv); s.invFrom = 'all'; });
    await shot(pg, 'c-settings');
    ok('1280px: settings fit', await fits(pg));
    // the invoice itself, drawn on screen to look at (the PDF is this, as a picture)
    await pg.evaluate(async () => { await loadScript('vendor/qrcode.js'); const s = D.sales.find(x => x.inv);
      const w = document.createElement('div'); w.id = 'invShow'; w.style.cssText = 'position:absolute;left:0;top:0;z-index:999;background:#999;padding:10px'; w.innerHTML = '<div class="inv">' + invoiceHtml(s) + '</div>'; document.body.appendChild(w);
      await document.fonts.load('40px "Invoice Sign"'); });
    await wait(300);
    ok('the invoice shows "Date of sale", "Signed digitally by" and the phone on its own line', await pg.evaluate(() => { const t = document.querySelector('#invShow').textContent; const sl = D.sales.find(x => x.inv); return (sl.status === 'pending' ? /PAYMENT PENDING: ₹[\d,.]+ still to be paid/ : /Paid by \w+ on \d\d\.\d\d\.\d{4}/).test(t) && /Phone: 09689880781/.test(t) && /Name: Ramesh/.test(t) && !/Contact Person/.test(t) && /Date of sale/.test(t) && !/Date of Receipt/i.test(t) && /Signed digitally by Radhapadadhuli Dasi/.test(t) && /South India 2/.test(t); }), await pg.evaluate(() => document.querySelector('#invShow').textContent.slice(-400)));
    ok('the signature uses the handwriting font', await pg.evaluate(() => document.fonts.check('38px "Invoice Sign"')));
    ok('the invoice fits on one A4 page', await pg.evaluate(() => document.querySelector('#invShow .inv').scrollHeight <= 1123 && document.querySelector('#invShow .inv').scrollWidth <= 794));
    await (await pg.$('#invShow .inv')).screenshot({ path: path.join(OUT, 'invoice.png') });
    await pg.evaluate(() => document.querySelector('#invShow').remove());
    // A sale from before invoices: its Invoice button gives it a number, then the PDF.
    if (!process.env.REAL) {
      g.exec("UPDATE rec SET data = json_remove(data, '$.inv', '$.invReg', '$.invN', '$.vk') WHERE tab = 'Sales' AND json_extract(data, '$.id') = 'S1'");
      await pg.evaluate(() => call('state', {}, true)); await pg.evaluate(() => location.hash = '#/event/E1'); await wait(400);
      ok('an older sale (no number yet) still offers its invoice', await pg.evaluate(() => !D.saleById.S1.inv) && await pg.isVisible('.row:has([data-id=S1]) [data-act=invoice]'));
      await pg.click('.row:has([data-id=S1]) [data-act=invoice]'); await pg.waitForSelector('.modal .invprev .inv', { timeout: 10000 });
      const [dl2] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), pg.click('.modal [data-act=invDownload]')]);
      ok('…and gets the next number in its region when it is made', /^South India \d+\.pdf$/.test(dl2.suggestedFilename()) && await pg.evaluate(() => /^South India \d+$/.test(D.saleById.S1.inv)));
      ok('…and what it prints is fixed from then on', await pg.evaluate(() => { const o = invSnapOf(D.saleById.S1); return !!o && /SOUTH INDIA BOOK TRUST|SRI GIRIRAJ/.test(o.s) && o.g === mySigs().primary; }), await pg.evaluate(() => D.saleById.S1.invSnap + ' | ' + mySigs().primary + ' | sig=' + D.saleById.S1.invSig + ' | ' + JSON.stringify(myInv()) + ' | ' + S.me.login));
      await pg.click('.modal [data-act=invEdit]'); await wait(400);
      ok('Edit opens the sale with its invoice details filled in', await pg.evaluate(() => { const m = document.querySelector('.modal'); return /Edit Sale/.test(m.querySelector('h3').textContent) && m.querySelector('details.invd').open && document.querySelectorAll('.modal').length === 1; }));
      // Saving asks: an error fix (same invoice) or a transaction update (a new invoice, -A)
      const was = await pg.evaluate(() => D.saleById.S1.inv);
      await pg.fill('.modal [name=q_0]', '1'); await pg.click('.modal .ok'); await wait(300);
      ok('saving an invoiced sale asks: error or transaction update', await pg.isVisible('.modal >> text=I was editing an error, please change the original invoice.') && await pg.isVisible('.modal >> text=I was updating a transaction, please create a new invoice.'));
      await pg.screenshot({ path: path.join(OUT, 'edit-kind.png') });
      await pg.click('.modal [data-k=update]'); await wait(700);
      ok('…a transaction update makes ' + was + '-A and keeps ' + was, await pg.evaluate(w => D.saleById.S1.inv === w + '-A' && invHistOf(D.saleById.S1)[0].inv === w && !document.querySelector('.modal'), was));
      await pg.click('.row:has([data-id=S1]) [data-act=invoice]'); await pg.waitForSelector('.modal .invprev .inv', { timeout: 10000 }); await wait(300);
      ok('…its invoice shows the original and the correction', await pg.evaluate(w => { const t = document.querySelector('.modal .invprev').textContent; return t.includes('Original: Invoice ' + w) && /Update: Invoice .*-A.*Returned 1 × /.test(t) && t.includes('Updated transaction'); }, was));
      ok('…and lists both versions', await pg.evaluate(() => document.querySelectorAll('.modal [data-act=invVer]').length === 2));
      ok('390px: the updated invoice preview fits', await fits(pg));
      await (await pg.$('.modal .invprev .inv')).screenshot({ path: path.join(OUT, 'invoice-update.png') });
      await pg.click('.modal [data-act=invVer][data-v="0"]'); await wait(500);
      ok('…the original opens exactly as it was', await pg.evaluate(w => { const t = document.querySelector('.modal .invprev').textContent; return t.includes(w) && !t.includes('Original transaction') && !document.querySelector('.modal [data-act=invEdit]'); }, was));
      const [dl3] = await Promise.all([pg.waitForEvent('download', { timeout: 20000 }), pg.click('.modal [data-act=invDownload]')]);
      ok('…and downloads under its own number', dl3.suggestedFilename() === was + '.pdf');
      await pg.click('.modal .cancel'); await wait(200);
    }
    // "I need to add expenses": the buyer paid it for us (taken off the invoice, and an expense)
    await pg.evaluate(() => { location.hash = '#/event/E1'; const b = Object.keys(D.stock.E1 || {}).find(k => D.stock.E1[k] > 0); saleModal('E1', { book: b }); }); await wait(300);
    await pg.fill('.modal [name=buyer]', 'Madhava').catch(async () => { await pg.click('.modal details.invd summary'); await pg.fill('.modal [name=buyer]', 'Madhava'); });
    const tot0 = await pg.evaluate(() => Number(document.querySelector('#saleTotal').textContent.replace(/[^\d.]/g, '')));
    await pg.check('.modal [name=xNeed]'); await pg.check('.modal [name=shipBy][value=me]'); await wait(50);
    ok('the buyer paid it for us: the expense form, paid by the buyer', await pg.evaluate(() => !document.querySelector('.modal .xs').hidden && document.querySelector('.modal [name=xPaidBy]').value === 'Madhava' && !!document.querySelector('.modal [name=xDate]').value));
    await pg.fill('.modal [name=shipDesc]', 'Shipping charges'); await pg.fill('.modal [name=ship]', '50'); await wait(50);
    ok('…and the total comes down by it', await pg.evaluate(t => Number(document.querySelector('#saleTotal').textContent.replace(/[^\d.]/g, '')) === t - 50, tot0));
    ok('1280px: the expense choices fit', await fits(pg));
    await (await pg.$('.modal .xadd')).screenshot({ path: path.join(OUT, 'sale-expense-choices.png') });
    await pg.click('.modal .ok'); await wait(900);
    ok('…saved: the sale and one expense from it', await pg.evaluate(() => { const s = D.sales.find(x => x.shipBy === 'me'); const x = s && S.expenses.find(e => e.sale === s.id); return s && s.ship === -50 && x && x.amount === 50 && x.desc === 'Shipping charges' && x.paidBy === 'Madhava'; }));
    ok('…paid: the whole sale counts as collected, the ₹50 as an expense, Net takes it off once', await pg.evaluate(() => { const s = D.sales.find(x => x.shipBy === 'me'), t = totals([s.place]), u = (() => { const keep = s.lines[0].ship; s.lines[0].ship = 0; const r = totals([s.place]); s.lines[0].ship = keep; return r; })();
      return Math.abs(u.collected - t.collected) < 0.01 && Math.abs(u.net - t.net) < 0.01 && t.byPay['Expenses buyers paid for us'] === 50; }));
    ok('…still to be paid: only what they owe is to come, nothing of the ₹50 collected', await pg.evaluate(() => { const s = D.sales.find(x => x.shipBy === 'me'), before = totals([s.place]); s.lines.forEach(l => l.status = 'pending'); const t = totals([s.place]); s.lines.forEach(l => l.status = 'paid');
      return Math.abs(t.pending - before.pending - s.total) < 0.01 && !t.byPay['Expenses buyers paid for us'] && Math.abs(before.collected - t.collected - s.total - 50) < 0.01; }));
    ok('…its invoice shows just the description, then − and the amount', await pg.evaluate(() => { const s = D.sales.find(x => x.shipBy === 'me'); const d = document.createElement('div'); d.innerHTML = invoiceHtml(s); const r = [...d.querySelectorAll('.itot tr')].find(t => /Shipping charges/.test(t.textContent)); return r && /^Shipping charges\s*−\s*50\.00$/.test(r.textContent.replace(/[\s\u00a0]+/g, ' ').trim()); }), await pg.evaluate(() => { const s = D.sales.find(x => x.shipBy === 'me'); const d = document.createElement('div'); d.innerHTML = invoiceHtml(s); const r = [...d.querySelectorAll('.itot tr')].find(t => /Shipping/.test(t.textContent)); return r ? JSON.stringify(r.textContent) : d.querySelector('.itot') && d.querySelector('.itot').textContent; }));
    ok('we paid it ourselves: nothing about it on the buyer\u2019s invoice', await pg.evaluate(() => { const s = Object.assign({}, D.sales.find(x => x.shipBy === 'me'), { shipBy: 'mine', ship: 0 }); const d = document.createElement('div'); d.innerHTML = invoiceHtml(s); return !/Shipping charges|Freight/.test(d.textContent); }));
    await pg.evaluate(() => { Object.assign(XF, { place: '*', cat: '', from: '', to: '', q: '' }); location.hash = '#/expenses'; }); await wait(300);
    ok('Expenses: it shows "From a sale", with Delete', await pg.evaluate(() => { const s = D.sales.find(x => x.shipBy === 'me'), x = S.expenses.find(e => e.sale === s.id), r = document.querySelector('.row:has([data-id="' + x.id + '"])'); return /From a sale/.test(r.textContent) && !!r.querySelector('[data-act=deleteExpense]'); }));
    await pg.click('.row:has-text("Shipping charges") [data-act=deleteExpense]'); await wait(300);
    ok('deleting it asks: correct the invoice or a new one', await pg.isVisible('.modal >> text=I was updating a transaction, please create a new invoice.'));
    await pg.click('.modal [data-k=update]'); await wait(800);
    ok('…a new invoice, and the expense is gone', await pg.evaluate(() => { const s = D.sales.find(x => /-A$/.test(x.inv || '') && invHistOf(x).length && !x.shipBy); return s && !S.expenses.some(e => e.sale === s.id); }));
    await pg.evaluate(() => { const s = D.sales.find(x => x.shipX && !x.shipBy && /-A$/.test(x.inv || '')); return call('deleteSale', { id: s.id }); }); await wait(300);
    ok('deleting that sale takes its expense away', await pg.evaluate(() => !S.expenses.some(e => e.sale && !D.saleById[e.sale])));
    // Expense photos: a phone-sized photo of a receipt, shrunk on the device, still readable
    {
      const bctx = await pg.context().browser().newContext({ viewport: { width: 1500, height: 2000 }, deviceScaleFactor: 2 });
      const rp = await bctx.newPage();
      await rp.setContent('<body style="margin:0;background:#d8d2c4;font-family:monospace"><div style="margin:80px auto;width:1100px;background:#fff;padding:60px;font-size:30px;line-height:1.5;color:#222">' +
        '<div style="text-align:center;font-size:44px;font-weight:bold">DTDC COURIER</div><div style="text-align:center">Shop 4, Mathura Road, Vrindavan 281121 · GSTIN 09ABCDE1234F1Z5</div><hr>' +
        'Receipt no. 77812 &nbsp; Date 15.12.2026<br>Consignee: Madhava, Pune 411048<br>Weight 6.5 kg · 2 parcels<hr>' +
        '<table style="width:100%;font-size:30px"><tr><td>Freight</td><td style="text-align:right">410.00</td></tr><tr><td>Fuel surcharge</td><td style="text-align:right">41.00</td></tr><tr><td>GST 18%</td><td style="text-align:right">81.18</td></tr><tr><td><b>TOTAL</b></td><td style="text-align:right"><b>532.18</b></td></tr></table><hr>' +
        '<div style="font-size:20px">Small print: goods carried at owner\u2019s risk. Claims within 7 days of delivery only. Thank you.</div></div></body>');
      const big = await rp.screenshot({ type: 'jpeg', quality: 92 }); await bctx.close();
      await pg.evaluate(() => { location.hash = '#/expenses'; expenseModal(''); }); await wait(300);
      await pg.fill('.modal [name=amount]', '532.18'); await pg.fill('.modal [name=desc]', 'Courier to Pune');
      await pg.setInputFiles('.modal .phadd input', { name: 'receipt.jpg', mimeType: 'image/jpeg', buffer: big }); await pg.waitForSelector('.modal .phot img[src^="data:"]', { timeout: 10000 });
      const sz = await pg.evaluate(() => { const d = document.querySelector('.modal')._photos || document.querySelector('.modal .mform')._photos; return d && d[0].data.length; });
      ok('a 3000 × 4000 photo is shrunk on the device (' + Math.round((sz || 0) * 0.75 / 1024) + ' KB)', sz && sz < 1400000);
      ok('1280px: the expense form with a photo fits', await fits(pg));
      await pg.click('.modal .ok'); await wait(900);
      ok('…saved with the expense', await pg.evaluate(() => { const x = S.expenses.find(e => e.desc === 'Courier to Pune'); return x && x.photos.split(',').length === 1; }));
      await pg.evaluate(() => Object.assign(XF, { place: '*', cat: '', from: '', to: '', q: '' }) && render()); await wait(200);
      await pg.click('.row:has-text("Courier to Pune") [data-act=viewPhotos]'); await pg.waitForSelector('.modal .phview img[src^="data:"]', { timeout: 10000 }); await wait(300);
      ok('📷 shows the photo', await pg.evaluate(() => { const i = document.querySelector('.modal .phview img'); return i.naturalWidth === 1200 && i.naturalHeight === 1600; }), await pg.evaluate(() => { const i = document.querySelector('.modal .phview img'); return i.naturalWidth + 'x' + i.naturalHeight; }));
      await pg.evaluate(() => { const i = document.querySelector('.modal .phview img'); const w = document.createElement('div'); w.id = 'phFull'; w.style.cssText = 'position:absolute;left:0;top:0;z-index:999'; w.innerHTML = '<img src="' + i.src + '">'; document.body.appendChild(w); });
      await (await pg.$('#phFull img')).screenshot({ path: path.join(OUT, 'photo-as-stored.png') });
      await pg.evaluate(() => document.querySelector('#phFull').remove());
      await pg.screenshot({ path: path.join(OUT, 'c-photo-viewer.png') });
      await pg.click('.modal .cancel'); await wait(200);
      await pg.evaluate(() => { const x = S.expenses.find(e => e.desc === 'Courier to Pune'); expenseModal('', x.id); }); await wait(500);
      ok('Edit shows the photo, with ✕ to take it off', await pg.evaluate(() => document.querySelectorAll('.modal .phot img').length === 1 && !!document.querySelector('.modal .ph-x')));
      await pg.click('.modal .cancel'); await wait(200);
      // The expense summary: what the filters show, totalled, then the receipt photos
      await pg.evaluate(() => { Object.assign(XF, { place: '*', cat: '', from: '', to: '', q: '' }); location.hash = '#/expenses'; render(); }); await wait(300);
      await pg.click('[data-act=expSummary]'); await pg.waitForSelector('.modal .invprev .ircpt img', { timeout: 10000 }); await wait(500);
      ok('Summary: every expense shown, the total, and the receipt photo', await pg.evaluate(() => { const t = document.querySelector('.modal .invprev').textContent; const tot = S.expenses.reduce((a, x) => a + x.amount, 0);
        return /Expense Summary/.test(t) && S.expenses.every(x => t.includes(x.desc)) && t.includes(money(tot)) && /#\d+ · .*Courier to Pune/.test(t) && document.querySelector('.modal .ircpt img').naturalWidth === 1200; }));
      await (await pg.$('.modal .invprev')).screenshot({ path: path.join(OUT, 'expense-summary.png') });
      const [dls] = await Promise.all([pg.waitForEvent('download', { timeout: 30000 }), pg.click('.modal [data-act=expSumDownload]')]);
      ok('…downloads as a PDF (' + dls.suggestedFilename() + ')', /^Expenses All places .*\.pdf$/.test(dls.suggestedFilename()));
      await pg.click('.modal .cancel'); await wait(200);
      await pg.evaluate(() => { const x = S.expenses.find(e => e.desc === 'Courier to Pune'); Object.assign(XF, { place: 'E1', from: x.date, to: x.date }); render(); }); await wait(200);
      const want = await pg.evaluate(() => expFiltered().map(x => x.desc));
      await pg.click('[data-act=expSummary]'); await wait(800);
      ok('…by event and dates: only those (' + want.length + ')', await pg.evaluate(w => { const t = document.querySelector('.modal .invprev').textContent; return /Chennai Book Fair/.test(t) && S.expenses.every(x => w.includes(x.desc) === t.includes(x.desc)); }, want));
      await pg.click('.modal .cancel'); await wait(200);
      await pg.evaluate(() => { Object.assign(XF, { place: '*', cat: '', from: '', to: '', q: '' }); render(); });
    }
    // ---- the practice space ----
    await pg.evaluate(() => location.hash = '#/'); await wait(300);
    ok('panel headings keep their full width (no squashed titles)', await pg.evaluate(() => [...document.querySelectorAll('.panel > .ph h2')].every(h => h.getBoundingClientRect().width > 140)));
    ok('the menu has Advanced › Practice Space, opening in a new tab', await pg.evaluate(() => { const a = document.querySelector('#practiceLink'), h = a.previousElementSibling;
      return h.textContent === 'Advanced' && a.offsetParent && /\/practice\/(#|$)/.test(a.getAttribute('href')) && a.target === '_blank'; }));
    ok('the live app has no practice banner or practice colour', await pg.evaluate(() => document.querySelector('#practiceBar').hidden && !document.documentElement.classList.contains('practice')));
    const liveBg = await pg.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const liveBooks = await pg.evaluate(() => S.books.length);
    await pg.context().close();
    for (const [w, phone, tag] of [[390, true, 'p'], [1280, false, 'c']]) {
      pg = await open(w, phone);
      if (phone) { await pg.goto('http://app.test/practice/'); await wait(500);
        ok('practice opened without a sign-in asks for one', await pg.isVisible('#fakeGsi'));
        await pg.click('#fakeGsi'); await wait(700);
      } else { await pg.goto('http://app.test/index.html'); await wait(300); await pg.click('#fakeGsi'); await wait(700);
        await pg.goto('http://app.test/practice/'); await wait(700);
        ok('signed in to the live app, practice opens straight away', await pg.isVisible('#main') && !(await pg.isVisible('#fakeGsi'))); }
      ok(w + 'px: practice opens with a copy of the live records', await pg.evaluate(n => S.books.length === n && S.practice && !!S.practice.copiedAt, liveBooks));
      ok(w + 'px: practice has its own background colour', await pg.evaluate(bg => getComputedStyle(document.body).backgroundColor !== bg && getComputedStyle(document.body).backgroundColor === 'rgb(255, 243, 196)', liveBg));
      ok(w + 'px: the striped banner says when it was copied, with Start over and Leave practice', await pg.evaluate(() => { const b = document.querySelector('#practiceBar');
        return !b.hidden && /Last updated from the live app/.test(b.textContent) && !!b.querySelector('[data-act=practiceReset]') && /Leave practice/.test(b.textContent); }));
      ok(w + 'px: Practice has no home-screen shortcut', await pg.evaluate(() => !document.querySelector('link[rel=manifest]') && document.querySelector('#pwa').hidden && (pwaOffer(), document.querySelector('#pwa').hidden)));
      ok(w + 'px: the tab title and icon say Practice', await pg.evaluate(() => document.title.startsWith('🧪 Practice') && /favicon-practice/.test(document.querySelector('link[rel=icon]').href)));
      ok(w + 'px: practice and the live app share one sign-in', await pg.evaluate(() => !!localStorage.getItem('bs_token')));
      ok(w + 'px: the menu offers Leave Practice Space', await pg.evaluate(() => { const a = document.querySelector('#practiceLink'); return /Leave Practice Space/.test(a.textContent) && !/practice/.test(a.getAttribute('href')); }));
      await shot(pg, tag + '-practice-home');
      ok(w + 'px: practice home fits', await fits(pg));
      if (phone) {
        await pg.click('#menuBtn'); await wait(300); await shot(pg, 'p-practice-menu'); await pg.evaluate(() => document.body.classList.remove('nav-open')); await wait(200);
        await pg.click('text=＋ Add Region'); await pg.fill('.modal [name=name]', 'Practice Region'); await pg.click('.modal .ok'); await wait(600);
        ok('a region added in practice', await pg.evaluate(() => S.regions.some(r => r.name === 'Practice Region')));
        await pg.evaluate(() => location.hash = '#/settings'); await wait(300);
        ok('practice Settings says there is no spreadsheet', await pg.isVisible('text=The practice space has no Google spreadsheet'));
        ok('practice Settings has the invoice details', await pg.isVisible('text=Save for me only'));
        ok('390px: practice settings fit', await fits(pg));
        await shot(pg, 'p-practice-settings');
        await pg.click('#practiceBar [data-act=practiceReset]'); await wait(200);
        ok('Start over asks first', await pg.isVisible('.modal >> text=Update practice to reflect the live app?'));
        await pg.click('.modal .ok'); await wait(900);
        ok('Start over brings back the live records', await pg.evaluate(() => !S.regions.some(r => r.name === 'Practice Region')));
      }
      await pg.context().close();
    }
    pg = await open(1280, false);
    await pg.goto('http://app.test/index.html'); await wait(300); await pg.click('#fakeGsi'); await wait(700);
    ok('the live app never saw the practice region', await pg.evaluate(() => S.regions.length > 0 && !S.regions.some(r => r.name === 'Practice Region')));
    await pg.context().close();
  } catch (e) { try { const ps = browser.contexts().flatMap(c => c.pages()); if (ps[0]) { await ps[0].screenshot({ path: path.join(OUT, 'stopped.png') }); console.log(await ps[0].evaluate(() => [...document.querySelectorAll('.err')].map(e => e.textContent).join(' | '))); } } catch (z) {} console.log('STOPPED:', e.message.split('\n').slice(0, 8).join('\n')); t.push(['ran to the end', false]); }
  ok('no errors in the page', !errors.length); if (errors.length) console.log(errors);
  t.forEach(([n, k]) => console.log((k ? 'PASS ' : 'FAIL ') + n));
  console.log('screenshots in', OUT);
  await browser.close();
  if (t.some(x => !x[1])) process.exitCode = 1;
})();
