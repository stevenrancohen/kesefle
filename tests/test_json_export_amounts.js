// Exercise the real authenticated export route against offline provider fixtures.
import assert from 'node:assert/strict';
import { setSessionCookie } from '../api/_lib/session.js';
import { TX_HEADERS } from '../lib/sheet-writer.js';

process.env.SESSION_SECRET = 'synthetic-export-test-session';
process.env.GOOGLE_CLIENT_ID = 'synthetic-client';
process.env.GOOGLE_CLIENT_SECRET = 'synthetic-client-value';
process.env.KV_REST_API_URL = 'https://kv.test';
process.env.KV_REST_API_TOKEN = 'synthetic-kv';

const sub = 'export-fixture';
const spreadsheetId = 'export-fixture-sheet';
const sheetReads = [];
const formatted = [
  ['2026-06-01', '2026-06', '1,234.56 ₪', 'אוכל', '', 'תיאור, "דוגמה"', 'web', '1', '1'],
  ['2026-06-02', '2026-06', '-12.50 ₪', 'אוכל', '', 'תיקון', 'web', 'TRUE', 'FALSE'],
  ['2026-06-03', '2026-06', '25.50', 'הכנסות', '', 'ישן', 'whatsapp', 'FALSE', 'FALSE'],
];
const raw = [
  ['2026-06-01', '2026-06', 1234.56, 'אוכל', '', 'תיאור, "דוגמה"', 'web', 1, 1],
  ['2026-06-02', '2026-06', -12.5, 'אוכל', '', 'תיקון', 'web', true, false],
  ['2026-06-03', '2026-06', '25.50', 'הכנסות', '', 'ישן', 'whatsapp', 'FALSE', 'FALSE'],
];

globalThis.fetch = async (input, { headers } = {}) => {
  const url = new URL(input);
  if (url.origin === 'https://kv.test') {
    if (url.pathname === '/pipeline') return Response.json([{ result: 1 }, { result: 1 }]);
    const key = decodeURIComponent(url.pathname.replace('/get/', ''));
    if (key === 'sheet:' + sub) return Response.json({ result: JSON.stringify({ spreadsheetId }) });
    if (key === 'user:' + sub) return Response.json({ result: JSON.stringify({ refreshToken: 'synthetic-refresh' }) });
  }
  if (url.href === 'https://oauth2.googleapis.com/token') {
    return Response.json({ access_token: 'synthetic-sheet-access' });
  }
  if (url.host === 'sheets.googleapis.com' && url.pathname.startsWith('/v4/spreadsheets/' + spreadsheetId + '/values/')) {
    assert.equal(headers.Authorization, 'Bearer synthetic-sheet-access');
    sheetReads.push(url);
    return Response.json({ values: url.searchParams.get('valueRenderOption') === 'UNFORMATTED_VALUE' ? raw : formatted });
  }
  throw new Error('Unexpected fixture request: ' + url.href);
};

const { default: handler } = await import('../api/sheet/export.js');
const cookieHeaders = new Map();
setSessionCookie({ getHeader: (key) => cookieHeaders.get(key), setHeader: (key, value) => cookieHeaders.set(key, value) }, sub);
const cookie = cookieHeaders.get('Set-Cookie').split(';')[0];

async function exportTransactions(format) {
  const headers = new Map();
  const res = {
    headers,
    setHeader(key, value) { headers.set(key, value); },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
  };
  await handler({ method: 'GET', headers: { cookie }, query: { format } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res;
}

const json = await exportTransactions('json');
assert.equal(json.headers.get('Content-Type'), 'application/json; charset=utf-8');
assert.equal(json.body.total_rows, 3);
assert.deepEqual(json.body.items.map(({ amount }) => amount), [1234.56, -12.5, 25.5]);
assert.deepEqual(json.body.items.map(({ date, month }) => [date, month]), [
  ['2026-06-01', '2026-06'], ['2026-06-02', '2026-06'], ['2026-06-03', '2026-06'],
]);
assert.deepEqual(json.body.items.map(({ isExpense, vatDeductible }) => [isExpense, vatDeductible]), [
  [true, true], [true, false], [false, false],
]);
assert.equal(sheetReads[0].searchParams.get('valueRenderOption'), 'UNFORMATTED_VALUE');
assert.equal(sheetReads[0].searchParams.get('dateTimeRenderOption'), 'FORMATTED_STRING');

const csv = await exportTransactions(undefined);
assert.equal(csv.headers.get('Content-Type'), 'text/csv; charset=utf-8');
assert.equal(sheetReads[1].search, '');
assert.equal(csv.body, [
  '\uFEFF' + TX_HEADERS.join(','),
  '2026-06-01,2026-06,"1,234.56 ₪",אוכל,,"תיאור, ""דוגמה""",web,1,1',
  '2026-06-02,2026-06,-12.50 ₪,אוכל,,תיקון,web,TRUE,FALSE',
  '2026-06-03,2026-06,25.50,הכנסות,,ישן,whatsapp,FALSE,FALSE',
].join('\n'));
console.log('JSON exports preserve numeric amounts and CSV output stays identical');
