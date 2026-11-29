// Run the authenticated report with offline Sheets and OAuth responses.
import assert from 'node:assert/strict';
import { setSessionCookie } from '../api/_lib/session.js';

process.env.SESSION_SECRET = 'synthetic-tax-report-test-session';
process.env.GOOGLE_CLIENT_ID = 'synthetic-client';
process.env.GOOGLE_CLIENT_SECRET = 'synthetic-client-value';
process.env.KV_REST_API_URL = 'https://kv.test';
process.env.KV_REST_API_TOKEN = 'synthetic-kv';

const subject = 'report-fixture';
const sheetId = 'report-sheet';
const sheetPath = '/v4/spreadsheets/' + sheetId + '/values/';
let sheetRead;

function row(date, amount, category, flag) {
  return [date, date.slice(0, 7), amount, category, '', 'נתוני בדיקה', '', true, flag];
}

globalThis.fetch = async (input, options) => {
  const url = new URL(input);
  if (url.origin === 'https://kv.test') {
    if (url.pathname === '/pipeline') return Response.json([{ result: 1 }, { result: 1 }]);
    const key = decodeURIComponent(url.pathname.replace('/get/', ''));
    if (key === 'sheet:' + subject) return Response.json({ result: JSON.stringify({ spreadsheetId: sheetId }) });
    if (key === 'user:' + subject) return Response.json({ result: JSON.stringify({ refreshToken: 'synthetic-refresh' }) });
  }
  if (url.href === 'https://oauth2.googleapis.com/token') {
    return Response.json({ access_token: 'synthetic-sheet-access' });
  }
  if (url.host === 'sheets.googleapis.com' && url.pathname.startsWith(sheetPath)) {
    assert.equal(options.headers.Authorization, 'Bearer synthetic-sheet-access');
    sheetRead = url;
    const raw = url.searchParams.get('valueRenderOption') === 'UNFORMATTED_VALUE';
    return Response.json({ values: [
      row('2026-01-02', raw ? 1234.56 : '1,234.56 ₪', 'ציוד', true),
      row('2026-01-03', '12.30 ₪', 'ציוד', 'TRUE'),
      row('2026-02-01', '₪2,048.75', 'תוכנות', raw ? 1 : '1'),
      row('2026-02-02', '0.44', 'תוכנות', 'כן'),
      row('2026-02-03', '55 בטקסט', 'ציוד', true),
      row('2026-02-04', '1,23.45 ₪', 'ציוד', true),
      row('2026-02-05', true, 'ציוד', true),
      row('2026-02-06', -99, 'ציוד', true),
      row('2026-02-07', 500, 'ציוד', false),
      row('2025-12-31', 999, 'ציוד', true),
    ] });
  }
  throw new Error('Unexpected fixture request: ' + url.href);
};

const { default: handler } = await import('../api/sheet/tax-report.js');
const headers = new Map();
const res = {
  setHeader(key, value) { headers.set(key, value); },
  getHeader(key) { return headers.get(key); },
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
};
setSessionCookie(res, subject);
const cookie = res.getHeader('Set-Cookie').split(';')[0];
await handler({ method: 'GET', headers: { cookie }, query: { year: '2026' } }, res);

assert.equal(res.statusCode, 200, JSON.stringify(res.body));
const report = res.body;
assert.equal(report.totalDeductible, 3296.05);
assert.equal(report.rowCount, 4);
assert.deepEqual(report.byCategory, { 'ציוד': 1246.86, 'תוכנות': 2049.19 });
assert.deepEqual(report.byMonth, { '2026-01': 1246.86, '2026-02': 2049.19 });
assert.deepEqual(report.sample.map(({ date, amount }) => [date, amount]), [
  ['2026-01-02', 1234.56], ['2026-01-03', 12.30], ['2026-02-01', 2048.75], ['2026-02-02', 0.44],
]);
assert.equal(sheetRead.searchParams.get('valueRenderOption'), 'UNFORMATTED_VALUE');
assert.equal(sheetRead.searchParams.get('dateTimeRenderOption'), 'FORMATTED_STRING');
console.log('Annual report preserves formatted numeric amounts and valid legacy text');
