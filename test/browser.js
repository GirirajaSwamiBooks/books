/* node test/browser.js — the real page in a browser against Code.gs (via the stand-in). Needs Playwright. */
import { createRequire } from 'module';
import fs from 'fs'; import path from 'path'; import os from 'os'; import { fileURLToPath } from 'url';
import { db as makeDb } from './testdb.js';
const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public'), API = 'http://app.test/api';
const OUT = process.env.SHOTS || path.join(os.tmpdir(), 'clone-shots'); fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const g = makeDb(), t = [], errors = [];
  const ok = (n, c) => t.push([n, !!c]);
  const browser = await chromium.launch();
  async function open(w, phone) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: w, height: phone ? 844 : 950 } }, phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { deviceScaleFactor: 1 }));
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    const REAL = process.env.REAL;
    if (!REAL) await page.route('**/*', async route => {
      const u = route.request().url();
      if (u.startsWith(API)) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(g.ask(route.request().postData() || '{}')) });
      if (u.startsWith('http://app.test/')) {
        const rel = new URL(u).pathname.slice(1) || 'index.html';
        const f = path.join(ROOT, rel);
        if (fs.existsSync(f)) return route.fulfill({ status: 200, body: fs.readFileSync(f), contentType: rel.endsWith('.html') ? 'text/html' : rel.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript' });
        return route.fulfill({ status: 404, body: '' });
      }
      return route.fulfill({ status: 204, body: '' });
    });
    return page;
  }
  const fits = pg => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll('.modal, .panel, .tcard, .card, .row')].every(e => e.scrollWidth <= e.clientWidth + 2));
  const shot = (pg, n) => pg.screenshot({ path: path.join(OUT, n + '.png'), fullPage: true });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  try {
    // First visit on a phone: create the first login, set everything up through the screens.
    let pg = await open(390, true);
    await pg.goto((process.env.REAL || 'http://app.test') + '/index.html'); await wait(500);
    ok('first visit asks for the first login', await pg.isVisible('text=Create the first login'));
    await shot(pg, 'p-first-login');
    await pg.fill('[name=name]', 'Gita'); await pg.fill('[name=login]', 'gita'); await pg.fill('[name=password]', 'abcd'); await pg.fill('[name=again]', 'abcd');
    await pg.click('text=Create login'); await wait(500);
    ok('the app opens', await pg.isVisible('#main'));
    await shot(pg, 'p-home-empty');
    // books
    await pg.evaluate(() => location.hash = '#/books'); await wait(200);
    for (const [ti, la, pr] of [['Bhagavad Gita As It Is', 'English', 350], ['Bhagavad Gita As It Is', 'Hindi', 300], ['Science of Self Realization', 'English', 150]]) {
      await pg.click('text=＋ Add a Book'); await pg.fill('.modal [name=title]', ti); await pg.fill('.modal [name=lang]', la); await pg.fill('.modal [name=price]', String(pr)); await pg.click('.modal .ok'); await wait(250);
    }
    await pg.click('text=＋ Add several'); await pg.fill('.modal [name=list]', 'Coming Back, English, 80\nBeyond Birth and Death, Tamil, 60\nKrishna Book Vol 1, English, 1200');
    await pg.selectOption('.modal [name=cat]', 'Small Books'); await pg.click('.modal .ok'); await wait(400);
    ok('six books', await pg.evaluate(() => S.books.length) === 6);
    await shot(pg, 'p-books');
    // region + event
    await pg.evaluate(() => location.hash = '#/'); await wait(200);
    await pg.click('text=＋ Add Region'); await pg.fill('.modal [name=name]', 'South India'); await pg.click('.modal .ok'); await wait(300);
    ok('region page opens', await pg.evaluate(() => location.hash.startsWith('#/region/')));
    await pg.click('[data-act=stock][data-kind=add]'); await wait(200);
    await pg.evaluate(() => document.querySelectorAll('.modal .step input').forEach((i, n) => i.value = [40, 20, 30, 50, 25, 6][n]));
    await pg.fill('.modal [name=note]', 'From the printer');
    await shot(pg, 'p-addstock');
    await pg.click('.modal .ok'); await wait(300);
    await pg.click('text=＋ Add Event'); await pg.fill('.modal [name=name]', 'Chennai Book Fair'); await pg.fill('.modal [name=start]', '2026-12-05'); await pg.click('.modal .ok'); await wait(300);
    ok('event page opens', await pg.evaluate(() => location.hash.startsWith('#/event/')));
    await pg.click('[data-act=stock][data-kind=transfer]'); await wait(200);
    await pg.evaluate(() => document.querySelectorAll('.modal [name=from]')[0].value);
    // transfer from the region into the event
    await pg.evaluate(() => { const f = document.querySelector('.modal [name=from]'); f.value = 'R1'; f.dispatchEvent(new Event('change')); const t = document.querySelector('.modal [name=to]'); t.value = 'E1'; });
    await pg.evaluate(() => document.querySelectorAll('.modal [data-all]').forEach((b, n) => { if (n < 4) b.click(); }));
    await shot(pg, 'p-transfer');
    await pg.click('.modal .ok'); await wait(300);
    ok('books arrived at the event', await pg.evaluate(() => (D.stock.E1 || {}).B1 === 40));
    // sell one
    await pg.click('.card [data-act=sell][data-book=B1]'); await wait(200);
    await pg.click('.modal [data-st="1"]');
    await shot(pg, 'p-sell');
    await pg.click('.modal .ok'); await wait(300);
    ok('sold 2', await pg.evaluate(() => S.sales.length === 1 && S.sales[0].qty === 2 && S.sales[0].amount === 700));
    // multiple sale, pending
    await pg.click('text=＋ Multiple Book Sale'); await wait(200);
    await pg.evaluate(() => { const q = document.querySelectorAll('.modal .step input'); q[1].value = 1; q[2].value = 3; q[2].dispatchEvent(new Event('input', { bubbles: true })); });
    await pg.click('.modal .chips >> text=UPI'); await pg.click('.modal >> text=Still to be paid');
    await pg.click('.modal .ok'); await wait(300);
    ok('a pending sale needs a name', await pg.isVisible('.modal .err'));
    await pg.fill('.modal [name=buyer]', 'Ramesh'); await pg.click('.modal .ok'); await wait(300);
    ok('pending sale saved', await pg.evaluate(() => S.sales.some(s => s.status === 'pending' && s.buyer === 'Ramesh')));
    // donation
    await pg.click('.card.don'); await pg.fill('.modal [name=amt]', '501'); await pg.click('.modal .ok'); await wait(300);
    // expense
    await pg.click('[data-act=addExpense]'); await pg.fill('.modal [name=amount]', '1200'); await pg.fill('.modal [name=desc]', 'Stall rent'); await pg.selectOption('.modal [name=cat]', 'Venue'); await pg.click('.modal .ok'); await wait(300);
    ok('expense saved at the event', await pg.evaluate(() => S.expenses.length === 1 && S.expenses[0].place === 'E1'));
    await shot(pg, 'p-event');
    ok('390px: event page fits', await fits(pg));
    await pg.evaluate(() => location.hash = '#/region/R1'); await wait(300);
    ok('390px: region page fits', await fits(pg));
    await shot(pg, 'p-region');
    await pg.evaluate(() => location.hash = '#/expenses'); await wait(300);
    ok('390px: expenses fit', await fits(pg));
    await shot(pg, 'p-expenses');
    await pg.click('#menuBtn'); await wait(300);
    await pg.screenshot({ path: path.join(OUT, 'p-menu.png') });
    await pg.mouse.click(370, 500); await wait(200);
    // phone: refresh keeps you signed in
    await pg.reload(); await wait(800);
    ok('still signed in after reload', await pg.isVisible('#main') && await pg.evaluate(() => !!S));
    await pg.context().close();

    // Computer
    pg = await open(1280, false);
    await pg.goto((process.env.REAL || 'http://app.test') + '/index.html'); await wait(500);
    await shot(pg, 'c-signin');
    await pg.fill('[name=login]', 'gita'); await pg.fill('[name=password]', 'wrong'); await pg.click('#siForm button[type=submit]'); await wait(300);
    ok('wrong password message', await pg.isVisible('#siForm .err'));
    await pg.fill('[name=password]', 'abcd'); await pg.click('#siForm button[type=submit]'); await wait(600);
    ok('computer signs in', await pg.evaluate(() => !!S));
    await shot(pg, 'c-home');
    ok('1280px: home fits', await fits(pg));
    await pg.evaluate(() => location.hash = '#/event/E1'); await wait(300);
    await shot(pg, 'c-event');
    ok('1280px: event fits', await fits(pg));
    ok('totals: collections ₹700 + ₹501, ₹750 to come, expenses ₹1,200', await pg.evaluate(() => { const x = document.querySelector('.totals').textContent; return x.includes('₹1,201') && x.includes('₹750 still to come') && x.includes('₹1,200'); }));
    await pg.click('[data-act=markPaid]'); await pg.click('.modal .ok'); await wait(300);
    ok('mark paid', await pg.evaluate(() => !S.sales.some(s => s.status === 'pending')));
    await pg.click('[data-act=editSale] >> nth=0'); await wait(200);
    await shot(pg, 'c-editsale');
    ok('1280px: edit sale window fits', await fits(pg));
    await pg.click('.modal .cancel');
    await pg.evaluate(() => location.hash = '#/region/R1'); await wait(300);
    await shot(pg, 'c-region');
    ok('1280px: region fits', await fits(pg));
    await pg.evaluate(() => location.hash = '#/expenses'); await wait(300);
    await shot(pg, 'c-expenses');
    await pg.evaluate(() => location.hash = '#/people'); await wait(200);
    await pg.click('text=＋ Add a Person'); await pg.fill('.modal [name=name]', 'Hari'); await pg.fill('.modal [name=login]', 'hari'); await pg.fill('.modal [name=password]', 'hari1'); await pg.click('.modal .ok'); await wait(300);
    ok('person added', await pg.evaluate(() => S.people.length === 2));
    await shot(pg, 'c-people');
    await pg.evaluate(() => location.hash = '#/log'); await wait(500);
    await shot(pg, 'c-log');
    ok('activity log lists the work', await pg.evaluate(() => document.querySelectorAll('#main .row').length > 10));
    await pg.evaluate(() => location.hash = '#/settings'); await wait(200);
    await pg.fill('[name=appName]', 'Krishna Book Seva'); await pg.click('text=Save settings'); await wait(300);
    ok('app name changes the header', await pg.evaluate(() => document.querySelector('#hTitle').textContent === 'Krishna Book Seva'));
    await wait(300);
    ok('Settings shows the Google link code', await pg.evaluate(() => /Link code/.test(document.body.textContent) && !!SHEET && SHEET.linkCode.length === 24));
    await shot(pg, 'c-settings');
    ok('1280px: settings fit', await fits(pg));
    await pg.context().close();
  } catch (e) { try { const ps = browser.contexts().flatMap(c => c.pages()); if (ps[0]) { await ps[0].screenshot({ path: path.join(OUT, 'stopped.png') }); console.log(await ps[0].evaluate(() => [...document.querySelectorAll('.err')].map(e => e.textContent).join(' | '))); } } catch (z) {} console.log('STOPPED:', e.message.split('\n').slice(0, 8).join('\n')); t.push(['ran to the end', false]); }
  ok('no errors in the page', !errors.length); if (errors.length) console.log(errors);
  t.forEach(([n, k]) => console.log((k ? 'PASS ' : 'FAIL ') + n));
  console.log('screenshots in', OUT);
  await browser.close();
  if (t.some(x => !x[1])) process.exitCode = 1;
})();
