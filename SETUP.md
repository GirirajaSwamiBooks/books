# Book Sales: setting it up

A simple book sales app: **Regions › Events**, books and stock, sales, pending
payments, donations and expenses, all in **₹ INR**. People sign in with their
Google account, and everyone on the People list can do everything.

It works like the original app:

- **GitHub** keeps the code and shows the app's screens (GitHub Pages: `https://YOUR-GITHUB-NAME.github.io/book-sales/`).
- **Cloudflare** is the server: it keeps the records (free plan).
- Every change committed on GitHub goes live by itself, on both.
- **Google** does the sign-in, and gets a spreadsheet copy of every record, updated every minute.

Allow about 40 minutes. Do the parts in this order.

---

## Part A: Cloudflare (two things to copy)

1. Sign in to your **new Cloudflare account** at **dash.cloudflare.com**.
2. In the left menu open **Compute (Workers) › Workers & Pages**. If it asks you to choose a
   *workers.dev subdomain*, type a short name (for example your organisation's name) and confirm.
   Your server's address will be `https://book-sales.THAT-NAME.workers.dev`.
3. **Account ID**: on the same page, on the right (or under *Account details*), copy the **Account ID**. Keep it in a note.
4. **API token**: click the person icon (top right) › **Profile** › **API Tokens** › **Create Token**.
   Next to **Edit Cloudflare Workers** press **Use template** › scroll down › **Continue to summary** › **Create Token**.
   Copy the token (it is shown only once). Keep it in the note too.

## Part B: GitHub (the code, the screens, and the automatic deploy)

1. Sign in to your **new GitHub account**. Top right **＋** › **New repository**.
   - Name: `book-sales`.
   - Choose **Public** (free GitHub Pages needs a public repository; the records stay private on Cloudflare,
     and there are no passwords or keys in these files).
   - Press **Create repository**.
2. On the new repository's page, click **uploading an existing file**.
   Unzip `book-sales.zip` on your computer, open the folder, select **everything inside it**
   (the folders `public`, `server`, `google`, `test` and the other files) and drag it in. Press **Commit changes**.
3. The hidden `.github` folder usually doesn't upload, so make that file by hand:
   **Add file › Create new file**, type the name `.github/workflows/deploy.yml`, paste in the contents of
   that file from the zip (open it with a text editor), and **Commit changes**.
4. **Settings › Pages** (left side): under *Build and deployment*, set **Source** to **GitHub Actions**.
5. **Settings › Secrets and variables › Actions › New repository secret**, add two secrets:
   - Name `CLOUDFLARE_API_TOKEN`, value: the token from Part A.
   - Name `CLOUDFLARE_ACCOUNT_ID`, value: the Account ID from Part A.
6. Open the **Actions** tab › **Deploy** (left) › **Run workflow** › **Run workflow**.
   After a minute or two both parts show a green tick ✅: *Server on Cloudflare* and *Screens on GitHub Pages*.
7. **Connect the screens to the server.** Find your server's address in Cloudflare
   (Workers & Pages › book-sales, for example `https://book-sales.YOUR-SUBDOMAIN.workers.dev`).
   In GitHub open **public/config.js** › ✏️ pencil, and replace `PASTE_YOUR_CLOUDFLARE_ADDRESS_HERE` with it,
   keeping `/api` on the end and the quote marks:
   `SERVER_URL: 'https://book-sales.YOUR-SUBDOMAIN.workers.dev/api',` › **Commit changes**.
8. A minute later your app is at **`https://YOUR-GITHUB-NAME.github.io/book-sales/`**
   (also shown in Settings › Pages). That is the link everyone uses.

## Part C: Google sign-in (one Client ID)

The app's sign-in page opens by saying Google sign-in isn't set up yet. This part fixes that.

1. Go to **console.cloud.google.com** and sign in with your **new Google account** (accept the terms if asked).
2. At the top, click the project picker › **New project** › name it `Book Sales` › **Create**. Make sure it is selected at the top.
3. In the search bar type **Google Auth Platform** (it used to be called *OAuth consent screen*) and open it › **Get started**:
   - App name `Book Sales`, support email: your new Google account › **Next**
   - Audience: **External** › **Next**
   - Contact email: your new Google account › **Next** › tick the agreement › **Create**.
4. In the left menu open **Audience** › under *Publishing status* press **Publish app** › **Confirm**.
   (Otherwise only people listed as "test users" could sign in. Sign-in only shares name and email, so Google needs no review.)
5. Left menu **Clients** › **＋ Create client**:
   - Application type: **Web application**, Name: `Book Sales`
   - **Authorized JavaScript origins** › **＋ Add URI** › `https://YOUR-GITHUB-NAME.github.io`
     (just that: no `/book-sales`, no `/` at the end)
   - **Create**. Copy the **Client ID** (it ends in `.apps.googleusercontent.com`).
6. In GitHub open the file **wrangler.toml** › ✏️ pencil. On the last line, paste the Client ID between the quotes:
   `GOOGLE_CLIENT_ID = "1234…apps.googleusercontent.com"` › **Commit changes**.
   The app updates itself in a minute or two (Actions tab shows the run).

## Part D: first use

1. Open the app and press **Sign in with Google**. The first Google account to sign in sets up the app
   and becomes its first person, so do this yourself straight away.
2. **Books** › **＋ Add a Book** (or **＋ Add several** to paste a list: `Title, Language, Price`).
3. **Home** › **＋ Add Region**. Inside the region: **＋ Add Stock**, then **＋ Add Event**.
4. In an event: **⇄ Transfer** books in from the region, then press **Sell** on a book.
5. **People** › **＋ Add a Person**: their name and the Google account (email) they use. Send them the app link;
   they press **Sign in with Google**. **Remove** stops someone signing in (what they recorded stays).
6. **Settings**: the app's name, book categories, payment types and kinds of expense.

## Part E: the Google spreadsheet

1. In the app open **Settings**. The **Google Spreadsheet** box shows the **App address** (the Cloudflare server) and a **Link code**.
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
- Someone can't sign in? Check their exact Google account (email) is on the **People** page.
- Times are in IST. Cloudflare's free plan allows 100,000 requests a day, far more than needed.
- To add features later, see **DEVELOPING.md**.
