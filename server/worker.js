/* Book Sales on Cloudflare: the server and its records.
   - The screens (public/) are on GitHub Pages; they, and Google's
     spreadsheet script, send their requests here, to /api.
   - Google sign-ins are checked here (auth.js) before anything else.
   - Every request goes to ONE Durable Object ("Records"), which answers them
     one at a time, so two phones saving together can never clash. */
import { DurableObject } from 'cloudflare:workers';
import { answer } from './app.js';
import { makeStore } from './store.js';
import { verifyGoogle } from './auth.js';

export class Records extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.db = makeStore((q, ...p) => sql.exec(q, ...p).toArray());
    this.db.tx = f => ctx.storage.transactionSync(f);
  }
  async fetch(request) {
    return Response.json(answer(this.db, await request.text()));
  }
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api') {
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      if (request.method !== 'POST') return new Response('The Book Sales server is running.', { headers: CORS });
      let body;
      try { body = JSON.parse(await request.text() || '{}'); } catch (e) { body = {}; }
      // Only this code may say who someone is: never trust it from the outside.
      delete body.verified;
      body.googleClientId = env.GOOGLE_CLIENT_ID || '';
      if (body.idToken) {
        try { body.verified = await verifyGoogle(body.idToken, env.GOOGLE_CLIENT_ID, { jwks: env.TEST_JWKS }); }
        catch (e) { return Response.json({ ok: false, error: e.message }, { headers: CORS }); }
        delete body.idToken;
      }
      const records = env.RECORDS.get(env.RECORDS.idFromName('main'));
      const r = await records.fetch('https://records/api', { method: 'POST', body: JSON.stringify(body) });
      return new Response(r.body, { headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, CORS) });
    }
    return new Response('The Book Sales server is running. The app itself is on GitHub Pages.', { headers: CORS });
  }
};
