// Run the authenticated monthly statement endpoint with offline Sheets fixtures.
import assert from 'node:assert/strict';
import { setSessionCookie } from '../api/_lib/session.js';

process.env.SESSION_SECRET = 'synthetic-statement-test-session';
process.env.GOOGLE_CLIENT_ID = 'synthetic-client';
process.env.GOOGLE_CLIENT_SECRET = 'synthetic-client-value';
process.env.KV_REST_API_URL = 'https://kv.test';
process.env.KV_REST_API_TOKEN = 'synthetic-kv';

const sub = 'statement-fixture';
const sheetId = 'fixture-sheet';
const date = '2026-05-31';
const amountViews = {
  formatted: '1,234.56 ₪',
  raw: 1234.56,
};

globalThis.fetch = async (input, options) => {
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
    assert.equal(options.headers.Authorization, 'Bearer synthetic-sheet-access');
    const raw = url.searchParams.get('valueRenderOption') === 'UNFORMATTED_VALUE';
    if (raw) assert.equal(url.searchParams.get('dateTimeRenderOption'), 'FORMATTED_STRING');
    return Response.json({ values: [
      [date, '2026-06', raw ? amountViews.raw : amountViews.formatted, 'אוכל', '', 'קנייה', '', true, true],
      ['2026-06-02', '2026-06', 2000, 'הכנסות', '', 'שכר', '', false, false],
      ['2026-06-04', '', '15.44', 'אוכל', '', 'תנועה ישנה', '', 'TRUE'],
      ['2026-06-05', '2026-06', raw ? true : 'TRUE', 'אוכל', '', 'תא שאינו סכום', '', true],
      ['2026-07-01', '2026-07', 999, 'אוכל', '', 'חודש אחר', '', true],
    ] });
  }
  throw new Error('Unexpected fixture request: ' + url.href);
};

const { default: handler } = await import('../api/sheet/monthly-statement.js');
const cookieHeaders = new Map();
setSessionCookie({
  getHeader: (key) => cookieHeaders.get(key),
  setHeader: (key, value) => cookieHeaders.set(key, value),
}, sub);
const cookie = cookieHeaders.get('Set-Cookie').split(';')[0];

async function statement(month) {
  const res = {
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ method: 'GET', headers: { cookie }, query: { month } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}

const june = await statement('2026-06');
assert.deepEqual(june.summary, {
  totalExpenses: 1250,
  totalIncome: 2000,
  netBalance: 750,
  transactionCount: 3,
  expenseCount: 2,
  incomeCount: 1,
});
assert.deepEqual(june.by_category, [{ name: 'אוכל', total: 1250, pct: 100 }]);
assert.equal(june.items[0].date, date);
assert.equal(june.items[0].vatDeductible, true);
assert.equal(june.items[1].isIncome, true);

const may = await statement('2026-05');
assert.equal(may.summary.transactionCount, 0, 'canonical month excludes the row from the displayed date’s month');
assert.equal(may.summary.totalExpenses, 0);

console.log('Monthly statement numbers, month precedence and legacy fallback passed');
