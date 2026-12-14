# Book Sales: how to change or expand it

The app is three small parts. Each is one file you can read top to bottom.

| Part | File | What it does |
|---|---|---|
| Web page | `public/index.html`, `public/config.js` | Every screen, button and pop-up (on GitHub Pages). Plain HTML, CSS and JavaScript; no build step. `config.js` names the server. |
| Rules + records | `server/app.js` | Every action the app can do (`ACTIONS`), checks, and the records (`TABS`). |
| Cloudflare glue | `server/worker.js`, `server/store.js`, `wrangler.toml` | The server on Cloudflare: checks Google sign-ins (`server/auth.js`), sends `/api` requests to the database. Rarely needs changing. |
| Google copy | `google/Code.gs` + `sheetTables_()` in `server/app.js` | The spreadsheet tabs. |

## Adding a feature (the usual pattern)

1. **A new kind of record?** Add it to `TABS` in `server/app.js`, for example
   `'Pre-orders': [['id','Pre-order ID'],['book','Book ID'], ...]`. No database change is needed:
   records are stored as JSON rows, so new tabs and new fields just work, and old records simply
   have the new field empty.
2. **A new action?** Add a function to `ACTIONS` (copy a similar one, such as `saveExpense`).
   Read records with `rows_('Tab')` / `find_('Tab', id)`, write with `add_` / `put_`, and call
   `logIt_(r.me.name, '...', recordId, { t: 'kind', ... })` so it appears in the Activity Log.
   The last two say which record it is about and how to undo it: the log's **Delete** button runs
   that undo, so add a matching entry to `UNDO_` (an `add`, `del` or `edit` kind; copy the
   expense ones). Throw an `Error('plain words')` to refuse; nothing is saved when an action throws.
3. **Send it to the page?** If the page needs the new records, add them in `state_()`.
4. **A button?** In `public/index.html` add the button with `data-act="yourAction"`, handle it in the
   one click listener (`switch (a)`), usually opening a `modal(...)` whose `onOk` does
   `await call('yourAction', {...})`. The page redraws itself with the new state.
5. **In the spreadsheet too?** Add a table to `sheetTables_()` in `server/app.js`.
   `google/Code.gs` draws whatever it is given, so it never needs to change.
6. **Test**: add a few lines to `test/server.js` (and `test/browser.js` for screens). Run `npm test`.
7. **Commit to main**: GitHub Actions runs the tests and puts the screens on GitHub Pages and the server on Cloudflare.

## Running it on your own computer

```
npm install
npx wrangler dev          # the real server at http://127.0.0.1:8787, with its own empty database
npx serve public          # the screens; point public/config.js at http://127.0.0.1:8787/api while testing
                          # (and add the screens' address to the Google client's JavaScript origins)
npm test                  # rules, spreadsheet copy, and every screen on phone and computer sizes
```

`test/browser.js` needs Playwright (`npm i -D playwright && npx playwright install chromium`).
`REAL=http://127.0.0.1:8787 node test/browser.js` runs the screen tests against `wrangler dev`.

## Notes

- Money is rupees only; amounts are numbers rounded to paise.
- Sign-in: Google. `worker.js` checks the Google token (`auth.js`) and passes `verified` { email, name }
  to the rules; the People tab is the list of allowed Google accounts. Sign-ins last 60 days.
  Everyone on the list can do everything. If roles are ever needed, `handle_()` in `server/app.js`
  is the one place every request passes through.
- All requests go through one Durable Object, so saves never clash; each action is all-or-nothing.
- The practice space (menu: Advanced › Practice Space) is the same page with `?practice` in its
  address. It talks to `/practice/api`, a second Durable Object ("practice") on the same server
  (`server/spaces.js`). The first time it is used, and on "Start over from the live app", it gets a
  copy of the live records (`practiceLoad` in `server/app.js`; only rows that differ are written),
  never the spreadsheet link. It uses the live sign-in, so it opens without signing in again.
  Nothing in practice reaches the live records or the spreadsheet. The page shows a yellow
  background, a striped banner and its own tab icon (`favicon-practice.png`, `apple-touch-icon-practice.png`).
- Invoices: a sale of books gets the next number in its region when it is saved (`sell` in
  `server/app.js`: `inv`, `invReg`, `invN`, worked out by counting, so no extra write), kept on
  the sale's first row with the bill-to details, discount (%) and courier charge. The page makes
  the PDF on the device (`invoiceHtml` / `invoicePdf` in `public/index.html`, using
  `public/vendor/html2pdf.bundle.min.js`, `qrcode.js` and the `great-vibes.woff2` signature font,
  loaded only when an invoice is made). Seller and bank details are Settings `invSeller` /
  `invBank` (the default) or `invr:<region id>` (JSON, one row per region, for everyone); a
  person's own details and signature names live in their row `inv:<login>` (`myInv_`). A sale
  keeps `invFrom` (region id or `all`) and `invSig` (signature) on its first row. The QR code opens `/verify?i=<sale>&k=<vk>` on the server (`server/verify.js`),
  which reads the sale and writes nothing.
