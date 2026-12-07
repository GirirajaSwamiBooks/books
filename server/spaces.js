/* The practice space: a second set of records, kept on the same server, for
   trying things out. The page sends practice requests to /practice/api.
   - The first time practice is used (and on "Start over from the live app")
     it gets a full copy of the live records. Practice keeps its own sign-ins.
   - Nothing done in practice reaches the live records or the spreadsheet.
   `call(space, path, payload)` asks one set of records ('main' or 'practice')
   and returns its answer; worker.js and the tests each supply their own. */
export async function askPractice(body, call) {
  body = Object.assign({}, body, { practice: true });
  let r = await call('practice', '/api', body);
  if (r && (r.needCopy || r.wantCopy)) {
    await call('practice', '/load', await call('main', '/dump', {}));
    r = r.needCopy ? await call('practice', '/api', body)
      : await call('practice', '/api', { action: 'state', token: body.token, practice: true });
  }
  return r;
}
