/* Checks a "Sign in with Google" token: that Google really signed it, for
   this app (GOOGLE_CLIENT_ID), recently, for a confirmed email address.
   Returns { email, name } or throws. */
let certs = null, certsAt = 0;

async function googleKeys(fetchImpl, jwksOverride) {
  if (jwksOverride) return JSON.parse(jwksOverride).keys;
  if (!certs || Date.now() - certsAt > 3600e3) {
    const r = await fetchImpl('https://www.googleapis.com/oauth2/v3/certs');
    if (!r.ok) throw new Error('Could not reach Google to check the sign-in. Please try again.');
    certs = (await r.json()).keys; certsAt = Date.now();
  }
  return certs;
}
const b64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));

export async function verifyGoogle(idToken, clientId, opts = {}) {
  if (!clientId) throw new Error('Google sign-in isn’t set up yet (GOOGLE_CLIENT_ID in wrangler.toml).');
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('That sign-in didn’t work. Please try again.');
  const head = JSON.parse(new TextDecoder().decode(b64(parts[0])));
  const body = JSON.parse(new TextDecoder().decode(b64(parts[1])));
  const fail = () => { throw new Error('That sign-in didn’t work. Please try again.'); };
  let keys = await googleKeys(opts.fetchImpl || fetch, opts.jwks);
  let jwk = keys.find(k => k.kid === head.kid);
  if (!jwk && !opts.jwks) { certs = null; keys = await googleKeys(opts.fetchImpl || fetch); jwk = keys.find(k => k.kid === head.kid); }
  if (!jwk || head.alg !== 'RS256') fail();
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const good = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!good) fail();
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(body.iss)) fail();
  if (body.aud !== clientId) fail();
  if (!(body.exp * 1000 > Date.now())) throw new Error('That sign-in has expired. Please try again.');
  if (!body.email || body.email_verified === false || body.email_verified === 'false') fail();
  return { email: String(body.email).toLowerCase(), name: String(body.name || '') };
}
