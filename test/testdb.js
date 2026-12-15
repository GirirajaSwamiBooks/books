/* A real SQLite database in memory, set up the way Cloudflare's is, with the
   same front door as server/worker.js (Google sign-ins checked by auth.js). */
import { DatabaseSync } from 'node:sqlite';
import { makeStore } from '../server/store.js';
import { answer, practiceLoad, whoIs } from '../server/app.js';
import { askPractice } from '../server/spaces.js';
import { verifyGoogle } from '../server/auth.js';

export const CLIENT_ID = 'test-client.apps.googleusercontent.com';
// TEST_KEY=file: reuse a saved test key (so `wrangler dev --var TEST_JWKS:...` can share it).
import fs from 'fs';
const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
let pair;
if (process.env.TEST_KEY && fs.existsSync(process.env.TEST_KEY)) {
  const k = JSON.parse(fs.readFileSync(process.env.TEST_KEY, 'utf8'));
  pair = { privateKey: await crypto.subtle.importKey('jwk', k.priv, ALG, true, ['sign']), publicKey: await crypto.subtle.importKey('jwk', k.pub, ALG, true, ['verify']) };
} else {
  pair = await crypto.subtle.generateKey(Object.assign({ modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, ALG), true, ['sign', 'verify']);
  if (process.env.TEST_KEY) fs.writeFileSync(process.env.TEST_KEY, JSON.stringify({ priv: await crypto.subtle.exportKey('jwk', pair.privateKey), pub: await crypto.subtle.exportKey('jwk', pair.publicKey) }));
}
export const JWKS = JSON.stringify({ keys: [Object.assign(await crypto.subtle.exportKey('jwk', pair.publicKey), { kid: 'k1', alg: 'RS256', use: 'sig' })] });
const b64 = x => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
/* A Google sign-in token, signed with the test key (or broken on purpose). */
export async function googleToken(email, name, change = {}) {
  const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
  const body = b64(Object.assign({ iss: 'https://accounts.google.com', aud: CLIENT_ID, email, name, email_verified: true, exp: Math.floor(Date.now() / 1000) + 3600 }, change));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head + '.' + body));
  return head + '.' + body + '.' + Buffer.from(sig).toString('base64url');
}

export function db() {
  const sql = new DatabaseSync(':memory:');
  const exec = (q, ...p) => { const st = sql.prepare(q); return /^\s*select/i.test(q) ? st.all(...p) : (st.run(...p), []); };
  const store = makeStore(exec);
  store.tx = f => { sql.exec('BEGIN'); try { const r = f(); sql.exec('COMMIT'); return r; } catch (e) { sql.exec('ROLLBACK'); throw e; } };
  const checked = new Map();
  const front = (body, verified) => {
    body = typeof body === 'string' ? JSON.parse(body || '{}') : Object.assign({}, body);
    delete body.verified; delete body.practice; delete body.asLogin; body.googleClientId = CLIENT_ID;
    if (body.idToken) { if (!verified) return { ok: false, error: 'not checked' }; body.verified = verified; delete body.idToken; }
    return answer(store, JSON.stringify(body));
  };
  /* The practice space, as worker.js does it (spaces.js): its own records, copied from these. */
  let prac = null;
  const practiceDb = () => prac || (prac = db());
  const call = async (space, path, payload) => {
    const st = space === 'main' ? store : practiceDb().store;
    if (path === '/dump') return JSON.parse(JSON.stringify(st.dump()));
    if (path === '/load') return practiceLoad(st, payload);
    if (path === '/who') return whoIs(st, payload.token);
    if (path === '/photo') return { data: st.photoGet(String(payload.id || '')) };
    return JSON.parse(JSON.stringify(answer(st, JSON.stringify(payload))));
  };
  const frontPractice = async (body, verified) => {
    body = Object.assign({}, body); delete body.verified; delete body.practice; delete body.asLogin; body.googleClientId = CLIENT_ID;
    if (body.idToken) { if (!verified) return { ok: false, error: 'not checked' }; body.verified = verified; delete body.idToken; }
    return askPractice(body, call);
  };
  return {
    exec, store,
    get practiceStore() { return practiceDb().store; },
    /* rows changed in practice so far (SQLite's own count), to check how little is written */
    practiceChanges: () => practiceDb().exec('SELECT total_changes() AS c')[0].c,
    /* the practice space's front door (/practice/api), Google check included */
    askPractice: async body => {
      const b = typeof body === 'string' ? JSON.parse(body || '{}') : body;
      let v = null;
      if (b.idToken) { v = checked.get(b.idToken); if (!v) { try { v = await verifyGoogle(b.idToken, CLIENT_ID, { jwks: JWKS }); } catch (e) { return { ok: false, error: e.message }; } } }
      return frontPractice(b, v);
    },
    /* like the worker, for requests with no sign-in token (or one checked by `google`) */
    ask: body => { const b = typeof body === 'string' ? JSON.parse(body || '{}') : body; return front(b, b.idToken && checked.get(b.idToken)); },
    /* the worker's full path, Google check included */
    askAsync: async body => {
      const b = typeof body === 'string' ? JSON.parse(body || '{}') : body;
      let v = null;
      if (b.idToken) { try { v = await verifyGoogle(b.idToken, CLIENT_ID, { jwks: JWKS }); } catch (e) { return { ok: false, error: e.message }; } }
      return front(b, v);
    },
    /* a checked Google token, ready for `ask` */
    google: async (email, name) => { const t = await googleToken(email, name); checked.set(t, await verifyGoogle(t, CLIENT_ID, { jwks: JWKS })); return t; }
  };
}
