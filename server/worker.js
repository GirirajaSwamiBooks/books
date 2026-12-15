/* Book Sales on Cloudflare: the server and its records.
   - The screens (public/) are on GitHub Pages; they, and Google's
     spreadsheet script, send their requests here, to /api.
   - Google sign-ins are checked here (auth.js) before anything else.
   - Every request goes to ONE Durable Object ("Records"), which answers them
     one at a time, so two phones saving together can never clash. */
import { DurableObject } from 'cloudflare:workers';
import { answer, practiceLoad, whoIs } from './app.js';
import { askPractice } from './spaces.js';
import { makeStore } from './store.js';
import { verifyGoogle } from './auth.js';
import { verifyPage } from './verify.js';

export class Records extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    this.db = makeStore((q, ...p) => sql.exec(q, ...p).toArray());
    this.db.tx = f => ctx.storage.transactionSync(f);
  }
  async fetch(request) {
    const path = new URL(request.url).pathname;
    // For the practice space (spaces.js): hand over a copy, or take one in.
    if (path === '/dump') return Response.json(this.db.dump());
    if (path === '/load') return Response.json(practiceLoad(this.db, await request.json()));
    if (path === '/who') return Response.json(whoIs(this.db, (await request.json()).token));
    if (path === '/photo') return Response.json({ data: this.db.photoGet(String((await request.json()).id || '')) });   // practice reading a live photo
    return Response.json(answer(this.db, await request.text()));
  }
}

/* Which records: on the live server, 'main' and 'practice' are its two Durable Objects.
   On the practice server, 'practice' is its own and 'main' is the live server's (env.LIVE). */
function recordsOf(env, space) {
  const ns = env.PRACTICE && space === 'main' ? env.LIVE : env.RECORDS;
  return ns.get(ns.idFromName(space));
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // /api is the live app; /practice/api is the practice space (its own records, spaces.js).
    if (url.pathname === '/api' || url.pathname === '/practice/api') {
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      if (request.method !== 'POST') return new Response('The Book Sales server is running.', { headers: CORS });
      let body;
      try { body = JSON.parse(await request.text() || '{}'); } catch (e) { body = {}; }
      // Only this code may say who someone is: never trust it from the outside.
      delete body.verified; delete body.practice; delete body.asLogin;
      body.googleClientId = env.GOOGLE_CLIENT_ID || '';
      if (body.idToken) {
        try { body.verified = await verifyGoogle(body.idToken, env.GOOGLE_CLIENT_ID, { jwks: env.TEST_JWKS }); }
        catch (e) { return Response.json({ ok: false, error: e.message }, { headers: CORS }); }
        delete body.idToken;
      }
      const call = async (space, path, payload) => {
        const records = recordsOf(env, space);
        return (await records.fetch('https://records' + path, { method: 'POST', body: JSON.stringify(payload) })).json();
      };
      // The practice server (env.PRACTICE, wrangler.practice.toml) answers everything from practice.
      const out = url.pathname === '/api' && !env.PRACTICE ? await call('main', '/api', body) : await askPractice(body, call);
      return Response.json(out, { headers: Object.assign({ 'Cache-Control': 'no-store' }, CORS) });
    }
    // The page an invoice's QR code opens: /verify?i=<sale>&k=<check code> (or /practice/verify).
    if (url.pathname === '/verify' || url.pathname === '/practice/verify') {
      const space = url.pathname === '/verify' && !env.PRACTICE ? 'main' : 'practice';
      const records = recordsOf(env, space);
      const body = { action: 'verifyInvoice', id: url.searchParams.get('i') || '', k: url.searchParams.get('k') || '', practice: space === 'practice' };
      const r = await (await records.fetch('https://records/api', { method: 'POST', body: JSON.stringify(body) })).json();
      return new Response(verifyPage(r, space === 'practice'), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    }
    return new Response('The Book Sales server is running. The app itself is on GitHub Pages.', { headers: CORS });
  }
};

