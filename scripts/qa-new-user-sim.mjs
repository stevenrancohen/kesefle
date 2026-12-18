#!/usr/bin/env node
// scripts/qa-new-user-sim.mjs
//
// END-TO-END "new user" money check, independent of the bot's own dashboard-row
// prediction: message -> REAL bot parse/classify (bot/bot-replay.js) -> the REAL
// tenant row writer (lib/sheet-writer.js buildExpenseRow, exactly as
// /api/sheet/append builds it) -> evaluated against the REAL SUMIFS formulas of a
// freshly provisioned tenant sheet (buildTenantSheetSpec). Reports, per message:
//   * NO_AMOUNT     the bot could not find an amount (nothing is written)
//   * INVISIBLE     the written row is summed by NO category row of מאזן אישי
//   * DOUBLE        the row is summed by 2+ category rows of מאזן אישי (inflated totals)
//   * WRONG_SIGN    corpus label says income/expense and the bot did the opposite
//   * CRASH         the bot logic threw
// Usage: node scripts/qa-new-user-sim.mjs corpus.jsonl [--json out.json]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const { replay } = require(path.join(ROOT, 'bot/bot-replay.js'));
const sw = await import(path.join(ROOT, 'lib/sheet-writer.js'));

const spec = sw.buildTenantSheetSpec('בדיקה', {});
const YEAR = new Date().getFullYear();

// ── extract every category-row SUMIFS term of a tab, for the month column of March (D) ──
function termsOf(f) {
  const out = [];
  const re = /SUMIFS\(\s*'([^']+)'!C:C\s*,([^)]*)\)/g; let m;
  while ((m = re.exec(f))) {
    const parts = m[2].split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((s) => s.trim());
    const crit = [];
    for (let i = 0; i + 1 < parts.length; i += 2) crit.push([(/!\$?([A-Z]+):/.exec(parts[i]) || [])[1], parts[i + 1]]);
    const before = f.slice(0, m.index).replace(/\s+$/, '');
    out.push({ src: m[1], crit, sign: before.endsWith('-') ? -1 : 1 });
  }
  return out;
}
function tabModel(title) {
  const s = spec.sheets.find((x) => x.properties.title === title);
  const rows = (s.data[0].rowData || []).map((r) => (r.values || []).map((c) => c.userEnteredValue || {}));
  const cell = (a1) => { const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(a1); const col = m[1].charCodeAt(0) - 64; const v = (rows[Number(m[2]) - 1] || [])[col - 1] || {}; return v.stringValue ?? v.numberValue ?? v.boolValue ?? ''; };
  const cats = [];
  rows.forEach((r, i) => {
    const f = (r[4] || {}).formulaValue; // column E = March
    if (!f || !/SUMIFS/.test(f)) return;
    const terms = termsOf(f).filter((t) => t.src === 'תנועות');
    if (terms.length) cats.push({ row: i + 1, label: String(cell('A' + (i + 1))), terms });
  });
  return { cats, cell };
}
function critMatch(col, crit, row, cell) {
  const val = { B: row[1], D: row[3], E: row[4], H: row[7] }[col];
  let c = crit.trim();
  if (/^TRUE$/i.test(c)) return val === true;
  if (/^FALSE$/i.test(c)) return val === false;
  // month: $B$2&"-03"
  let m = /^\$?B\$?(\d+)\s*&\s*"(-\d\d)"$/.exec(c);
  if (m) return String(val) === String(cell('B' + m[1])) + m[2];
  // build pattern from "x" / $A5 / "*"&$A5&"*"
  let pat = '';
  for (const p of c.split('&').map((x) => x.trim())) {
    const q = /^"([^"]*)"$/.exec(p); if (q) { pat += q[1]; continue; }
    const r = /^\$?([A-Z])\$?(\d+)$/.exec(p); if (r) { pat += String(cell(r[1] + r[2])); continue; }
    return false;
  }
  const rx = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'is');
  return rx.test(String(val ?? ''));
}
const TABS = { personal: tabModel('מאזן אישי'), company: tabModel('מאזן חברה'), extended: tabModel('פירוט מורחב') };
// Every dashboard reads the year from its own year cell: pin it to this year.
for (const k of Object.keys(TABS)) {
  const t = TABS[k]; const orig = t.cell;
  t.cell = (a1) => (/^\$?B\$?[24]$/.test(a1) ? YEAR : orig(a1));
}
function hits(model, row) {
  return model.cats.filter((c) => c.terms.reduce((acc, t) => acc + (t.crit.every(([col, cr]) => critMatch(col, cr, row, model.cell)) ? t.sign : 0), 0) > 0).map((c) => c.label);
}

// ── run ──
const file = process.argv[2];
const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const issues = []; const stat = { msgs: 0, rows: 0, NO_AMOUNT: 0, INVISIBLE: 0, DOUBLE: 0, WRONG_SIGN: 0, CRASH: 0, BIZ_ON_PERSONAL: 0 };
for (const ex of lines) {
  stat.msgs++;
  let r;
  try { r = replay(ex.msg); } catch (e) { stat.CRASH++; issues.push({ kind: 'CRASH', msg: ex.msg, err: String(e.message).slice(0, 120) }); continue; }
  if (r.load_error) { stat.CRASH++; issues.push({ kind: 'CRASH', msg: ex.msg, err: r.load_error }); continue; }
  const pt = r.predicted_target || {}; const am = (r.decisions && r.decisions.amountMatch) || {};
  const items = Array.isArray(am.items) && am.items.length ? am.items : (typeof am.amount === 'number' ? [{ amount: am.amount }] : []);
  if (ex.expect && ex.expect.noAmount) continue; // chit-chat / commands labelled as such
  if (!items.length) { if (ex.expect?.amount != null || ex.money !== false) { stat.NO_AMOUNT++; issues.push({ kind: 'NO_AMOUNT', msg: ex.msg }); } continue; }
  const isIncome = pt.isIncome === true;
  let signChecked = false;
  for (const it of items) {
    stat.rows++;
    const row = sw.buildExpenseRow({ amount: it.amount, isIncome, category: it.category || pt.category, subcategory: it.subcategory || pt.subcategory, rawText: ex.msg, date: `${YEAR}-03-10` });
    if (!signChecked && ex.expect && typeof ex.expect.isIncome === 'boolean') {
      signChecked = true;
      const written = row[7] === false; // H: FALSE = income
      if (ex.expect.isIncome !== written) { stat.WRONG_SIGN++; issues.push({ kind: 'WRONG_SIGN', msg: ex.msg, got: written ? 'income' : 'expense', cat: row[3], sub: row[4] }); }
    }
    const ph = hits(TABS.personal, row);
    const ch = hits(TABS.company, row);
    if (ph.length === 0 && ch.length === 0) { stat.INVISIBLE++; issues.push({ kind: 'INVISIBLE', msg: ex.msg, D: row[3], E: row[4], H: row[7] }); }
    else if (ph.length > 1) { stat.DOUBLE++; issues.push({ kind: 'DOUBLE', msg: ex.msg, E: row[4], rows: ph }); }
    if (row[3] === 'עסק' && ph.length) { stat.BIZ_ON_PERSONAL++; }
  }
}
console.log(JSON.stringify(stat));
const byKind = {}; for (const i of issues) (byKind[i.kind] = byKind[i.kind] || []).push(i);
for (const [k, arr] of Object.entries(byKind)) { console.log(`\n== ${k} (${arr.length})`); arr.slice(0, 25).forEach((i) => console.log('  ' + JSON.stringify(i))); }
const j = process.argv.indexOf('--json'); if (j > 0) fs.writeFileSync(process.argv[j + 1], JSON.stringify({ stat, issues }, null, 1));
