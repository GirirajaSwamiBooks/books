/* The page an invoice's QR code opens (worker.js asks the records, this draws the answer). */
const escH = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dateH = w => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(w || ''); return m ? (+m[3]) + ' ' + MON[m[2] - 1] + ' ' + m[1] : escH(w); };
const rupees = n => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function verifyPage(r, practice) {
  const good = r && r.ok && !r.cancelled;
  const head = !r || !r.ok ? ['✗', 'Not a genuine invoice', 'No invoice matches this code. The invoice may have been altered or copied wrongly.', '#c0392b']
    : r.cancelled ? ['✗', 'This invoice was cancelled', 'The sale on this invoice was deleted, so the invoice is no longer valid.', '#c0392b']
    : ['✓', 'Genuine invoice', 'This invoice was issued by ' + escH(r.seller || 'the seller') + ' and matches their records today.', '#2f7d4f'];
  const rows = r && r.ok ? [['Invoice no.', escH(r.inv) + (r.earlier && r.earlier.length ? ' <small>(latest; earlier: ' + r.earlier.map(escH).join(', ') + ')</small>' : '')], ['Date of sale', dateH(r.when)], ['Billed to', escH(r.buyer || '—')], ['Copies', escH(r.copies)], ['Grand total', rupees(r.total)], ['Payment', r.pending ? 'Still to be paid' : 'Paid']] : [];
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="robots" content="noindex"><title>' + head[1] + '</title><style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:#eef4ef;color:#2d2a26;margin:0;padding:24px 16px}' +
    '.c{max-width:440px;margin:0 auto;background:#fffdf7;border:1px solid #ead9b8;border-radius:14px;padding:22px}' +
    'h1{font-size:22px;margin:0 0 8px;color:' + head[3] + '}p{margin:0 0 14px;line-height:1.45}table{width:100%;border-collapse:collapse}' +
    'td{padding:8px 0;border-top:1px solid #f1e6cf;vertical-align:top}td:first-child{color:#867b6b;width:42%}.pr{background:#fff3c4;padding:8px 10px;border-radius:8px}</style></head>' +
    '<body><div class="c">' + (practice ? '<p class="pr">Practice space: this invoice is not real.</p>' : '') +
    '<h1>' + head[0] + ' ' + head[1] + '</h1><p>' + head[2] + '</p>' +
    (rows.length ? '<table>' + rows.map(x => '<tr><td>' + x[0] + '</td><td>' + (good ? '<b>' + x[1] + '</b>' : x[1]) + '</td></tr>').join('') + '</table>' : '') +
    '</div></body></html>';
}
