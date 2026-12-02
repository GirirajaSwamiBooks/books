# Book Sales: setting it up

A simple book sales app: **Regions › Events**, books and stock, sales, pending
payments, donations and expenses, all in **₹ INR**. Everyone with a login can
do everything.

It works like the original app:

- **Cloudflare** keeps the records and shows the app (free plan).
- **GitHub** keeps the code. Every change there goes live on Cloudflare by itself.
- **Google** gets a spreadsheet copy of every record, updated every minute.

Allow about 30 minutes. Do the parts in this order.

---

## Part A: Cloudflare (two things to copy)

1. Sign in to your **new Cloudflare account** at **dash.cloudflare.com**.
2. In the left menu open **Compute (Workers) › Workers & Pages**. If it asks you to choose a
   *workers.dev subdomain*, type a short name (for example your organisation's name) and confirm.
   Your app's address will be `https://book-sales.THAT-NAME.workers.dev`.
3. **Account ID**: on the same page, on the right (or under *Account details*), copy the **Account ID**. Keep it in a note.
4. **API token**: click the person icon (top right) › **Profile** › **API Tokens** › **Create Token**.
   Next to **Edit Cloudflare Workers** press **Use template** › scroll down › **Continue to summary** › **Create Token**.
   Copy the token (it is shown only once). Keep it in the note too.

## Part B: GitHub (the code, which deploys itself)

1. Sign in to your **new GitHub account**. Top right **＋** › **New repository**.
   - Name: `book-sales`. It can be **Private**.
   - Press **Create repository**.
2. On the new repository's page, click **uploading an existing file**.
   Unzip `book-sales.zip` on your computer, open the folder, select **everything inside it**
   (including the folders `public`, `server`, `google`, `test` and `.github`) and drag it in. Press **Commit changes**.
   - The `.github` folder is hidden on most computers. On a Mac press **Cmd + Shift + .** in the folder to see it;
     on Windows tick **View › Hidden items**. It must be uploaded: it is what puts the app on Cloudflare.
   - If it won't upload: **Add file › Create new file**, type the name `.github/workflows/deploy.yml`,
     paste in the contents of that file from the zip, and **Commit changes**.
3. Go to **Settings › Secrets and variables › Actions › New repository secret**, and add two secrets:
   - Name `CLOUDFLARE_API_TOKEN`, value: the token from Part A.
   - Name `CLOUDFLARE_ACCOUNT_ID`, value: the Account ID from Part A.
4. Open the **Actions** tab › **Deploy to Cloudflare** › **Run workflow** › **Run workflow**.
   After a minute or two it shows a green tick ✅.
5. Open your app: `https://book-sales.YOUR-SUBDOMAIN.workers.dev`
   (also listed in Cloudflare under Workers & Pages › book-sales).

## Part C: first use

1. The app says **"Welcome! Create the first login"**. Type your name, a login and a password.
2. **Books** › **＋ Add a Book** (or **＋ Add several** to paste a list: `Title, Language, Price`).
3. **Home** › **＋ Add Region**. Inside the region: **＋ Add Stock**, then **＋ Add Event**.
4. In an event: **⇄ Transfer** books in from the region, then press **Sell** on a book.
5. **People** › **＋ Add a Person** for everyone else. Send them the app link, their login and password.
6. **Settings**: the app's name, book categories, payment types and kinds of expense.

## Part D: the Google spreadsheet

1. In the app open **Settings**. The **Google Spreadsheet** box shows the **App address** and a **Link code**.
2. Sign in to your **new Google account** and open **sheets.new**. Name it, for example, **Book Sales Records**.
3. **Extensions › Apps Script**. Delete everything in `Code.gs`, then paste in all of `google/Code.gs` from the zip.
4. In the two lines near the top, replace `PASTE_THE_APP_ADDRESS_HERE` and `PASTE_THE_LINK_CODE_HERE`
   with the App address and Link code from step 1 (keep the quote marks). Press 💾 **Save**.
5. In the list of functions above the code choose **start**, then press **▶ Run**.
   - Google asks for permission: **Review permissions** › your account.
   - If it says *"Google hasn't verified this app"*: **Advanced** › **Go to … (unsafe)** › **Allow**. That is normal for your own script.
6. Go back to the spreadsheet: it now has tabs **Summary, Sales, Expenses, Stock on Hand, Stock Moves, Books,
   Regions & Events, People, Activity Log**. They update every minute when something changes.
   The app's menu now also has a **📊 Spreadsheet** link.

The spreadsheet is a copy for reading, filtering and downloading. Anything typed into it is replaced on the next update.

## Pictures

The two header pictures are placeholders. In GitHub open the `public` folder › **Add file › Upload files**
and upload your two pictures (for example `left.jpg` and `right.jpg`). Then edit `public/config.js` and change
`LEFT_PICTURE` and `RIGHT_PICTURE` to those names. A minute later the app shows them.

## Good to know

- Every change committed to GitHub goes live by itself (Actions tab shows each run).
- The Activity Log (in the app and in the spreadsheet) shows who did what and when.
- Forgotten password: anyone signed in can set a new one on the **People** page.
- Times are in IST. Cloudflare's free plan allows 100,000 requests a day, far more than needed.
- To add features later, see **DEVELOPING.md**.
