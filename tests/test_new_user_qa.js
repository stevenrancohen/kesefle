// tests/test_new_user_qa.js
//
// Regression gate for the 2026-12-18 new-user QA (scripts/qa-new-user-sim.mjs):
//   1. every expense lands in EXACTLY one מאזן אישי row (no double count) and no
//      row is invisible, end-to-end: real bot -> real tenant row -> real SUMIFS
//   2. existing sheets: lib/dashboard-repair turns the OLD template formulas into
//      the new ones exactly, is idempotent, and never touches an edited cell
//   3. amount parser: two-item lines keep both amounts; IDs / links are not money
//   4. income vs expense on the cases that were wrong
//   5. dashboard normalizer: business income, refunds to customers, multi-label subs
// Run: node tests/test_new_user_qa.js
'use strict';
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0; const fails = [];
function ok(name, cond, extra) { if (cond) { pass++; } else { fail++; fails.push(name); console.log('  ❌ ' + name + (extra ? '  [' + extra + ']' : '')); } }

(async () => {
  // ── 1. end-to-end money visibility on the labelled corpus ──
  console.log('\n[1] corpus: no invisible / double-counted money, no crash');
  const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/qa-new-user-sim.mjs'), path.join(ROOT, 'tests/wa-sim/corpus.jsonl')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
  const stat = JSON.parse(out.split('\n')[0]);
  ok('corpus messages > 1000', stat.msgs > 1000, stat.msgs);
  ok('no crash', stat.CRASH === 0, stat.CRASH);
  ok('no invisible row', stat.INVISIBLE === 0, stat.INVISIBLE);
  ok('no double-counted row', stat.DOUBLE === 0, stat.DOUBLE);
  ok('sign errors at or under 45 (ratchet)', stat.WRONG_SIGN <= 45, stat.WRONG_SIGN);

  // ── 2. repair of already-provisioned sheets ──
  console.log('\n[2] existing sheets: template repair');
  const sw = await import(path.join(ROOT, 'lib/sheet-writer.js'));
  const rp = await import(path.join(ROOT, 'lib/dashboard-repair.js'));
  const spec = sw.buildTenantSheetSpec('בדיקה', {});
  const gridOf = (title) => spec.sheets.find((s) => s.properties.title === title).data[0].rowData.map((r) => (r.values || []).map((c) => {
    const v = c.userEnteredValue || {}; return v.formulaValue ?? v.stringValue ?? v.numberValue ?? v.boolValue ?? '';
  }));
  for (const title of ['מאזן אישי', 'מאזן חברה']) {
    const target = gridOf(title);
    // Rebuild the OLD (pre-2026-12-18) formulas from the new grid.
    const old = target.map((row, r) => row.map((v, c) => {
      if (typeof v !== 'string' || c < 2 || c > 13) return v;
      const mm = String(c - 1).padStart(2, '0');
      if (/ - SUMIFS/.test(v) && /'תנועות'!E:E, "\*"&\$A/.test(v)) return sw.personalCategoryFormula(r + 1, mm, /H:H, FALSE/.test(v), []);
      if (v === sw.companyRevenueFormula(c - 1)) return sw.companyRevenueFormulaLegacy(c - 1);
      return v;
    }));
    const changed = old.reduce((n, row, r) => n + row.filter((v, c) => v !== target[r][c]).length, 0);
    ok(`${title}: old template differs from new (${changed} cells)`, changed >= 12);
    const plan = rp.planDashboardRepairs(title, old);
    ok(`${title}: repair plans exactly the changed cells`, plan.length === changed, `${plan.length} vs ${changed}`);
    const fixed = old.map((row) => row.slice());
    for (const p of plan) { const m = /^([A-Z])(\d+)$/.exec(p.a1); fixed[Number(m[2]) - 1][m[1].charCodeAt(0) - 65] = p.restore; }
    ok(`${title}: repaired sheet == new template`, JSON.stringify(fixed) === JSON.stringify(target));
    ok(`${title}: second run is a no-op`, rp.planDashboardRepairs(title, fixed).length === 0);
    if (plan.length) {
      const edited = old.map((row) => row.slice());
      const m = /^([A-Z])(\d+)$/.exec(plan[0].a1);
      edited[Number(m[2]) - 1][m[1].charCodeAt(0) - 65] = '=123';
      ok(`${title}: a user-edited cell is never touched`, !rp.planDashboardRepairs(title, edited).some((p) => p.a1 === plan[0].a1));
    }
  }

  // ── 3 + 4. bot parser and sign, through the real bot code ──
  const { replay } = require(path.join(ROOT, 'bot/bot-replay.js'));
  const amounts = (m) => { const am = (replay(m).decisions || {}).amountMatch || {}; return (am.items || []).map((x) => x.amount); };
  const income = (m) => replay(m).predicted_target.isIncome === true;
  console.log('\n[3] amount parser');
  ok('"קפה 12 וסופר 250" keeps both', JSON.stringify(amounts('קפה 12 וסופר 250')) === '[12,250]', amounts('קפה 12 וסופר 250'));
  ok('"קפה 5 וסופר 35" keeps both', JSON.stringify(amounts('קפה 5 וסופר 35')) === '[5,35]');
  ok('"2 קפה 30" is one item of 30 (quantity)', JSON.stringify(amounts('2 קפה 30')) === '[30]');
  ok('"קניתי 3 חולצות ב 150" is 150', JSON.stringify(amounts('קניתי 3 חולצות ב 150')) === '[150]');
  ok('ID number is not money', amounts('ת.ז 123456789').length === 0);
  ok('20-digit run is not money', amounts('12345678901234567890 סופר').length === 0);
  ok('a link is not money', amounts('https://wa.me/123 שלום').length === 0);
  ok('"1,200 שכירות" still 1200', JSON.stringify(amounts('1,200 שכירות')) === '[1200]');
  console.log('\n[4] income vs expense');
  for (const m of ['salary 3500', 'שכר 3500', 'зарплата 8000', 'מתנה מסבתא 120', 'קיבלתי ביטוח לאומי 800', 'קיבלתי החזר על קורס שבוטל 500', 'שיעור פרטי 130 קיבלתי', 'עדכון אתר ללקוחה נכנס 650', 'עיצוב אריזה שולם לי 4500']) ok('income: ' + m, income(m));
  for (const m of ['שכר דירה 4000', 'שכר לימוד 3000', 'משכורת לעובד 6000', 'קיבלתי קנס 250', 'החזר ללקוח על הזמנה שבוטלה 120', 'סופר 245', 'מתנה לאמא 200', 'שילמתי 300 חשמל']) ok('expense: ' + m, !income(m));

  // ── 5. dashboard normalizer ──
  console.log('\n[5] normalizer');
  const n = sw.normalizeSubcategoryForDashboard;
  ok('business income -> מחזור', n('עלות שיווק', 'עסק', true) === 'מחזור');
  ok('business expense tagged מחזור -> הוצאות תפעוליות', n('מחזור', 'עסק', false) === 'הוצאות תפעוליות');
  ok('"ציוד וטיפוח לתינוק" -> one row (תינוק)', n('ציוד וטיפוח לתינוק', 'אישי', false) === 'תינוק');
  ok('"אוכל לבית" stays (superset handled by the formula)', n('אוכל לבית', 'אוכל', false) === 'אוכל לבית');

  console.log(`\nnew_user_qa: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
