/* ============================================================
   Book Sales — settings for the web page
   ============================================================ */

window.APP_CONFIG = {

  // The app's server on Cloudflare, ending in /api. For example:
  //   'https://book-sales.yourname.workers.dev/api'
  SERVER_URL: 'https://book-sales.girirajaswamibooks.workers.dev/api',

  // The practice space's own server (wrangler.practice.toml), for the copy of the app at …/practice/.
  PRACTICE_SERVER_URL: 'https://book-sales-practice.girirajaswamibooks.workers.dev/api',

  // The two pictures in the header. Put your own pictures in the
  // public folder of the GitHub repository and write their file names here (for example 'guru.jpg').
  LEFT_PICTURE:  'Srila_Prabhupada.jpeg',
  RIGHT_PICTURE: 'Giriraja_Swami.jpeg',

  // How often (in seconds) each device checks for other people's changes.
  REFRESH_SECONDS: 20,

  // Invoices on the live app (false = in the practice space only; see INVOICES_LIVE in server/app.js).
  INVOICES: true

};
