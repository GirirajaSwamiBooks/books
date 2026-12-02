/* Book Sales on Cloudflare.
   - The web page (public/) is served as it is.
   - The page (and Google's spreadsheet script) send requests to /api.
   - Every request goes to ONE Durable Object ("Records"), which answers them
     one at a time, so two phones saving together can never clash. */
import { DurableObject } from 'cloudflare:workers';
import { answer } from './app.js';
import { makeStore } from './store.js';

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
      const records = env.RECORDS.get(env.RECORDS.idFromName('main'));
      const r = await records.fetch('https://records/api', { method: 'POST', body: await request.text() });
      return new Response(r.body, { headers: Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, CORS) });
    }
    return env.ASSETS.fetch(request);
  }
};
