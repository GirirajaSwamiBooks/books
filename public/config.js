/* ============================================================
   Book Sales — settings for the web page
   ============================================================ */

window.APP_CONFIG = {

  // Where the page sends its requests. '/api' means "the same Cloudflare
  // address as this page", so there is nothing to change here.
  SERVER_URL: '/api',

  // The two pictures in the header. Put your own pictures in the
  // public folder and write their file names here (for example 'guru.jpg').
  LEFT_PICTURE:  'picture-left.svg',
  RIGHT_PICTURE: 'picture-right.svg',

  // How often (in seconds) each device checks for other people's changes.
  REFRESH_SECONDS: 20

};
