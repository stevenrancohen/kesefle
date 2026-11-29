// Verify the bot spending response with offline provider responses.
import assert from 'node:assert/strict';

process.env.TZ = 'UTC';
process.env.KESEFLE_BOT_SECRET = 'synthetic-bot-secret';
process.env.GOOGLE_CLIENT_ID = 'synthetic-client';
process.env.GOOGLE_CLIENT_SECRET = 'synthetic-client-value';
process.env.KV_REST_API_URL = 'https://kv.test';
process.env.KV_REST_API_TOKEN = 'synthetic-kv';

const NativeDate = globalThis.Date;
const instant = NativeDate.parse('2026-06-15T12:00:00.000Z');
globalThis.Date = class FixedDate extends NativeDate {
  constructor(...args) { super(...(args.length ? args : [instant])); }
  static now() { return instant; }
};

const phone = '12025550123';
const sub = 'stats-fixture';
const spreadsheetId = 'fixture-sheet';
const { TX_TAB, TX_HEADERS } = await import('../lib/sheet-writer.js');
let values;
let hasYearTab;

globalThis.fetch = async (input, { headers } = {}) => {
  const url = new URL(input);
  if (url.origin === 'https://kv.test') {
    if (url.pathname === '/pipeline') return Response.json([{ result: 1 }, { result: 1 }]);
    const key = decodeURIComponent(url.pathname.replace('/get/', ''));
    if (key === 'phone:' + phone) return Response.json({ result: JSON.stringify({ userSub: sub }) });
    if (key === 'sheet:' + sub) return Response.json({ result: JSON.stringify({ spreadsheetId }) });
    if (key === 'user:' + sub) return Response.json({ result: JSON.stringify({ refreshToken: 'synthetic-refresh' }) });
  }
  if (url.href === 'https://oauth2.googleapis.com/token') {
    return Response.json({ access_token: 'synthetic-sheet-access' });
  }
  const path = decodeURIComponent(url.pathname);
  const prefix = '/v4/spreadsheets/' + spreadsheetId + '/values/';
  if (url.host === 'sheets.googleapis.com' && path.startsWith(prefix)) {
    assert.equal(headers.Authorization, 'Bearer synthetic-sheet-access');
    if (path === prefix + "'2026'!A1:N" && !hasYearTab) return Response.json({}, { status: 404 });
    assert.equal(path, prefix + (hasYearTab ? "'2026'" : "'" + TX_TAB + "'") + '!A1:N');
    return Response.json({ values });
  }
  throw new Error('Unexpected fixture request: ' + url.href);
};

const { default: handler } = await import('../api/sheet/stats.js');
async function stats(rows, usesYearTab = false) {
  values = rows;
  hasYearTab = usesYearTab;
  const res = {
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  await handler({ method: 'POST', headers: { 'x-kesefle-bot-secret': process.env.KESEFLE_BOT_SECRET }, body: { phone } }, res);
  assert.equal(res.statusCode, 200, JSON.stringify(res.body));
  return res.body;
}

function row(date, amount, category, isExpense) {
  return [date, date.slice(0, 7), amount, category, '', '', 'fixture', isExpense];
}

const canonical = await stats([
  TX_HEADERS,
  row('2026-06-01', 100, 'אוכל', true),
  row('2026-06-02', 50, 'תחבורה', 'TRUE'),
  row('2026-06-03', 4500, 'עבודה', false),
  row('2026-06-04', 900, 'החזר', ' FALSE '),
  row('2026-06-05', 500, 'הכנסות', ''),
  row('2026-05-01', 75, 'אוכל', true),
  row('2026-05-02', 3000, 'עסק', false),
]);
assert.deepEqual(canonical.thisMonth, { total: 150, count: 2, topCategory: 'אוכל', topCategoryAmount: 100 });
assert.equal(canonical.lastMonth.total, 75);

const reordered = await stats([
  ['Category', 'Is_Expense', 'Date', 'Amount'],
  ['Food', true, '01/06/2026', '₪200.50'],
  ['Work', 'הכנסה', '02/06/2026', 3000],
  ['Income', '', '03/06/2026', 150],
], true);
assert.deepEqual(reordered.thisMonth, { total: 201, count: 1, topCategory: 'Food', topCategoryAmount: 201 });

const headerless = await stats([
  ['01/06/2026', 120, '', '', 'אוכל', '', '', false],
  ['02/06/2026', 700, '', '', 'הכנסה'],
], true);
assert.deepEqual(headerless.thisMonth, { total: 120, count: 1, topCategory: 'אוכל', topCategoryAmount: 120 });
console.log('WhatsApp spending excludes income and respects canonical and legacy columns');
