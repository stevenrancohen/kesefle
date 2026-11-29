// Exercise the real authenticated summary route without contacting a provider.
import assert from 'node:assert/strict';
import { setSessionCookie } from '../api/_lib/session.js';

process.env.TZ = 'America/Los_Angeles';
process.env.SESSION_SECRET = 'synthetic-summary-test-session';
process.env.GOOGLE_CLIENT_ID = 'synthetic-client';
process.env.GOOGLE_CLIENT_SECRET = 'synthetic-client-value';
process.env.KV_REST_API_URL = 'https://kv.test';
process.env.KV_REST_API_TOKEN = 'synthetic-kv';

const NativeDate = globalThis.Date;
const instant = NativeDate.parse('2027-01-01T00:30:00.000Z');
globalThis.Date = class FixedDate extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return instant; }
};

const sub = 'summary-fixture';
const sheetId = 'summary-sheet';
function row(date, month, amount, category, expense = true) {
  return [date, month, amount, category, '', '', 'fixture', expense];
}

globalThis.fetch = async (input, { headers } = {}) => {
  const url = new URL(input);
  if (url.origin === 'https://kv.test') {
    if (url.pathname === '/pipeline') return Response.json([{ result: 1 }, { result: 1 }]);
    const key = decodeURIComponent(url.pathname.replace('/get/', ''));
    if (key === 'sheet:' + sub) return Response.json({ result: JSON.stringify({ spreadsheetId: sheetId }) });
    if (key === 'user:' + sub) return Response.json({ result: JSON.stringify({ refreshToken: 'synthetic-refresh' }) });
  }
  if (url.href === 'https://oauth2.googleapis.com/token') {
    return Response.json({ access_token: 'synthetic-sheet-access' });
  }
  if (url.host === 'sheets.googleapis.com' && url.pathname.startsWith('/v4/spreadsheets/' + sheetId + '/values/')) {
    assert.equal(headers.Authorization, 'Bearer synthetic-sheet-access');
    return Response.json({ values: [
      row('2026-12-31T23:30:00.000Z', '2027-01', 125, 'אוכל'),
      row('2027-01-02', '', 25, 'אוכל'),
      row('2027-01-03', '2027-01', 1200, 'הכנסות', false),
      row('2026-12-12', '', 100, 'אוכל'),
      row('2027-02-02', '2027-02', 9999, 'אוכל'),
      row('2027-01-10', '2027-02', 800, 'אוכל'),
      row('2027-01-01', '2026-12', 50, 'אוכל'),
      row('2027-01-05', '2027-13', 60, 'תחבורה'),
    ] });
  }
  throw new Error('Unexpected fixture request: ' + url.href);
};

const { default: handler } = await import('../api/sheet/summary.js');
const responseHeaders = new Map();
const res = {
  setHeader(key, value) { responseHeaders.set(key, value); },
  getHeader(key) { return responseHeaders.get(key); },
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
};
setSessionCookie(res, sub);
const cookie = res.getHeader('Set-Cookie').split(';')[0];
await handler({ method: 'GET', headers: { cookie } }, res);

assert.equal(res.statusCode, 200, JSON.stringify(res.body));
assert.equal(res.body.month_expenses, 210);
assert.equal(res.body.month_income, 1200);
assert.equal(res.body.month_count, 4);
assert.equal(res.body.month_expenses_delta_pct, 40);
assert.deepEqual(res.body.top_categories, [{ name: 'אוכל', total: 150 }, { name: 'תחבורה', total: 60 }]);
assert.equal(res.body.recent.length, 8, 'period calculations do not remove rows from the recent list');
console.log('Summary totals follow the Sheet month across the year boundary');
