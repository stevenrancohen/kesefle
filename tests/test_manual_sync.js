// tests/test_manual_sync.js
//
// Manual dashboard entries for tenant sheets (lib/manual-sync.js).
// Builds a REAL tenant spec with buildTenantSheetSpec, turns each dashboard
// tab into the FORMULA grid the Sheets API would return, "types" into cells
// the way a user would, and asserts the sync plan:
//   * a number in a month cell -> one 'תנועות' row (right month, sub, sign)
//     and the exact original formula restored
//   * text -> formula restored + note; empty -> formula restored
//   * summary cells (annual / totals / net) -> formula restored, nothing added
//   * untouched sheet -> no actions at all (no false positives)
//
// House pattern: no mocking framework, real ES modules, no network.
//   Run: node tests/test_manual_sync.js

let pass = 0, fail = 0;
const fails = [];
function ok(label, cond) {
  if (cond) { pass++; console.log('  ✅ ' + label); }
  else { fail++; fails.push(label); console.log('  ❌ ' + label); }
}

const TAB_PERSONAL = 'מאזן אישי';
const TAB_COMPANY = 'מאזן חברה';

function gridOf(tab) {
  return (tab.data[0].rowData || []).map((r) => (r.values || []).map((c) => {
    const v = c.userEnteredValue || {};
    if (v.formulaValue != null) return v.formulaValue;
    if (v.stringValue != null) return v.stringValue;
    if (v.numberValue != null) return v.numberValue;
    if (v.boolValue != null) return v.boolValue;
    return '';
  }));
}
function setCell(grid, a1, val, colToNum) {
  const m = /^([A-Z]+)(\d+)$/.exec(a1);
  const r = Number(m[2]) - 1, c = colToNum(m[1]) - 1;
  while (grid.length <= r) grid.push([]);
  while (grid[r].length <= c) grid[r].push('');
  const before = grid[r][c];
  grid[r][c] = val;
  return before;
}
function findRow(grid, re) { for (let i = 0; i < grid.length; i++) if (re.test(String(grid[i][0] || ''))) return i + 1; return -1; }

(async () => {
  const sw = await import('../lib/sheet-writer.js');
  const ms = await import('../lib/manual-sync.js');
  const spec = sw.buildTenantSheetSpec('בדיקה', {});
  const tab = (name) => spec.sheets.find((s) => s.properties.title === name);

  console.log('\n[1] pure helpers');
  ok('shiftFormula moves relative refs only', ms.shiftFormula('=SUM(C18:C32)', 0, 2) === '=SUM(E18:E32)');
  ok('shiftFormula keeps $-anchors and whole-column source ranges',
    ms.shiftFormula(`=IFERROR(SUMIFS('תנועות'!C:C, 'תנועות'!B:B, $B$2&"-01", 'תנועות'!E:E, "*"&$A5&"*"), 0)`, 0, 3)
      === `=IFERROR(SUMIFS('תנועות'!C:C, 'תנועות'!B:B, $B$2&"-01", 'תנועות'!E:E, "*"&$A5&"*"), 0)`);
  ok('shiftFormula leaves function names alone', ms.shiftFormula('=IF(N(C11)<=0,"–",C13/C11)', 0, 1) === '=IF(N(D11)<=0,"–",D13/D11)');
  ok('swapMonth "-MM" token', ms.swapMonth('$B$2&"-01"', 1, 11) === '$B$2&"-11"');
  ok('swapMonth DATE(y,m,1) pair', ms.swapMonth('">="&DATE($B$4,3,1),"<"&DATE($B$4,4,1)', 3, 11) === '">="&DATE($B$4,11,1),"<"&DATE($B$4,12,1)');
  const pt = ms.parseTyped;
  ok('parse 80', pt(80).amount === 80 && pt('80').amount === 80);
  ok('parse "80 distrokid"', pt('80 distrokid').amount === 80 && pt('80 distrokid').note === 'distrokid');
  ok('parse "-30" negative', pt('-30').amount === -30);
  ok('parse "₪1,200"', pt('₪1,200').amount === 1200);
  ok('parse text -> null', pt('הערה') === null && pt('') === null && pt(0) === null);

  console.log('\n[2] untouched tenant sheet -> zero actions');
  for (const name of ms.MANUAL_SYNC_TABS) {
    const t = tab(name);
    if (!t) { ok(`tab ${name} exists in spec`, false); continue; }
    const p = ms.planTab(name, gridOf(t));
    ok(`${name}: no actions on a fresh sheet`, p.actions.length === 0);
  }

  console.log('\n[3] personal: type in a category month cell');
  const g = gridOf(tab(TAB_PERSONAL));
  const year = g[1][1];
  ok('personal year cell B2 holds a year', Number(year) > 2000);
  // first expense category row (has SUMIFS with H:H, TRUE)
  let expRow = -1, incRow = -1;
  for (let i = 0; i < g.length; i++) {
    const f = String(g[i][2] || '');
    if (/SUMIFS/.test(f) && /H:H, TRUE/.test(f) && expRow < 0) expRow = i + 1;
    if (/SUMIFS/.test(f) && /H:H, FALSE/.test(f) && incRow < 0) incRow = i + 1;
  }
  ok('found an expense row and an income row', expRow > 0 && incRow > 0);
  const origM = setCell(g, 'M' + expRow, '80 distrokid', ms.colToNum); // November
  const origC = setCell(g, 'C' + incRow, 500, ms.colToNum);             // January income
  let p = ms.planTab(TAB_PERSONAL, g, { now: new Date(Date.UTC(2026, 11, 18)) });
  const aM = p.actions.find((a) => a.a1 === 'M' + expRow);
  const aC = p.actions.find((a) => a.a1 === 'C' + incRow);
  ok('exactly 2 actions', p.actions.length === 2);
  ok('November formula restored EXACTLY', aM && aM.restore === origM);
  ok('January income formula restored EXACTLY', aC && aC.restore === origC);
  ok('November append: 80, month YYYY-11, expense', aM && aM.append && aM.append.amount === 80 && aM.append.ym === `${year}-11` && aM.append.isIncome === false);
  ok('subcategory = row label', aM && aM.append.subcategory === String(g[expRow - 1][0]).trim());
  ok('description keeps the typed text', aM && /distrokid/.test(aM.append.rawText));
  ok('income append is income', aC && aC.append && aC.append.isIncome === true && aC.append.amount === 500 && aC.append.ym === `${year}-01`);
  ok('past month dated on the 15th', aC && aC.append.date === `${year}-01-15`);

  console.log('\n[4] the appended row lands in the cell\'s SUMIFS');
  const row = sw.buildExpenseRow({ amount: 80, isIncome: false, category: aM.append.category, subcategory: aM.append.subcategory, rawText: aM.append.rawText, date: aM.append.date });
  row[4] = aM.append.subcategory;
  ok('col B month matches the cell', row[1] === `${year}-11`);
  ok('col E contains the row label (SUMIFS "*label*")', String(row[4]).includes(String(g[expRow - 1][0]).trim()));
  ok('col H = TRUE for an expense', row[7] === true);

  console.log('\n[5] text, clear, and summary cells');
  const g2 = gridOf(tab(TAB_PERSONAL));
  const origD = setCell(g2, 'D' + expRow, 'לבדוק את זה', ms.colToNum);
  const origE = setCell(g2, 'E' + expRow, '', ms.colToNum);
  const origB = setCell(g2, 'B' + expRow, 999, ms.colToNum);
  const totRow = findRow(g2, /סה״כ/);
  let origTot = null;
  if (totRow > 0) origTot = setCell(g2, 'F' + totRow, 50, ms.colToNum);
  p = ms.planTab(TAB_PERSONAL, g2);
  const by = (a1) => p.actions.find((a) => a.a1 === a1);
  ok('text -> restored + note, no append', by('D' + expRow) && by('D' + expRow).restore === origD && by('D' + expRow).note === 'לבדוק את זה' && !by('D' + expRow).append);
  ok('cleared -> restored', by('E' + expRow) && by('E' + expRow).restore === origE && !by('E' + expRow).append);
  ok('annual B -> restored, nothing added', by('B' + expRow) && by('B' + expRow).restore === origB && !by('B' + expRow).append && /סיכום/.test(by('B' + expRow).note));
  if (totRow > 0) ok('total row -> restored exactly, nothing added', by('F' + totRow) && by('F' + totRow).restore === origTot && !by('F' + totRow).append);

  console.log('\n[6] company dashboard (D="עסק", $B$4 year)');
  const cg = gridOf(tab(TAB_COMPANY));
  let bizRow = -1;
  for (let i = 0; i < cg.length; i++) if (/'!D:D, "עסק"/.test(String(cg[i][2] || '')) && !/הזמנות/.test(String(cg[i][2] || ''))) { bizRow = i + 1; break; }
  ok('found a business expense row', bizRow > 0);
  const origCo = setCell(cg, 'H' + bizRow, 120, ms.colToNum); // June
  p = ms.planTab(TAB_COMPANY, cg);
  const ac = p.actions.find((a) => a.a1 === 'H' + bizRow);
  ok('company formula restored exactly', ac && ac.restore === origCo);
  ok('company append: category עסק, June, expense', ac && ac.append && ac.append.category === 'עסק' && /-06$/.test(ac.append.ym) && ac.append.isIncome === false);
  // revenue row reads 'הזמנות' -> must not write to תנועות
  let revRow = -1;
  for (let i = 0; i < cg.length; i++) if (/'הזמנות'!/.test(String(cg[i][2] || ''))) { revRow = i + 1; break; }
  if (revRow > 0) {
    const origRev = setCell(cg, 'C' + revRow, 300, ms.colToNum);
    p = ms.planTab(TAB_COMPANY, cg);
    const ar = p.actions.find((a) => a.a1 === 'C' + revRow);
    ok('revenue cell: restored exactly, booked as business income (עסק/מחזור)', ar && ar.restore === origRev && ar.append && ar.append.isIncome === true && ar.append.category === 'עסק' && ar.append.subcategory === 'מחזור');
  }

  console.log(`\nmanual_sync: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
