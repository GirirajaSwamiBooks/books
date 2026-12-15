/* The practice space: a second set of records, kept on the same server, for
   trying things out. The page sends practice requests to /practice/api.
   - The first time practice is used (and on "Start over from the live app")
     it gets a full copy of the live records.
   - Practice uses the live sign-in, so it opens without signing in again:
     signing in and out happen on the live records, and each practice request
     carries the login that the live records say the sign-in belongs to.
   - Nothing done in practice reaches the live records or the spreadsheet.
   `call(space, path, payload)` asks one set of records ('main' or 'practice')
   and returns its answer; worker.js and the tests each supply their own. */
export async function askPractice(body, call) {
  body = Object.assign({}, body, { practice: true, asLogin: '' });
  if (body.action === 'signIn' || body.action === 'signOut' || body.action === 'firstPerson') {
    delete body.practice; delete body.asLogin;
    return call('main', '/api', body);
  }
  if (body.token) body.asLogin = (await call('main', '/who', { token: body.token })).login || '';
  let r = await call('practice', '/api', body);
  if (r && (r.needCopy || r.wantCopy)) {
    await call('practice', '/load', await call('main', '/dump', {}));
    r = r.needCopy ? await call('practice', '/api', body)
      : await call('practice', '/api', { action: 'state', token: body.token, practice: true, asLogin: body.asLogin });
  }
  // A photo from before practice was last copied lives only in the live records.
  if (body.action === 'photo' && r && r.ok && !r.data) r.data = (await call('main', '/photo', { id: body.id })).data || null;
  return r;
}
