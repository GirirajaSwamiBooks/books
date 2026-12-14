/* Lets phones add the app to their home screen. It keeps nothing on the phone:
   every page and record still comes fresh from the internet, as before. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
