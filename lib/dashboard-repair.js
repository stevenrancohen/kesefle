// lib/dashboard-repair.js
//
// Brings ALREADY-PROVISIONED tenant dashboards up to the 2026-12-18 template:
//   1. מאזן אישי: a row whose label is contained in another row's label ("בית" in
//      "אוכל לבית" / "תחזוקת בית", "ליים" in "מנויים דיגיטליים") double-counted
//      that row's money. It now subtracts the containing rows.
//   2. מאזן חברה revenue row: also sums business income logged via the bot
//      (תנועות D="עסק" E="מחזור" H=FALSE), which used to show on no dashboard.
//
// SAFETY: a cell is rewritten ONLY when its formula is byte-identical to the old
// generated template formula for that exact row/month. Anything the user edited
// (or a future template) is left alone, so running this twice is a no-op.
// Row numbers are read from the live sheet (rows may have been inserted), never
// assumed from the template.

import {
  personalCategoryFormula, companyRevenueFormula, companyRevenueFormulaLegacy,
} from './sheet-writer.js';
import { PERSONAL_DASHBOARD_TAB, COMPANY_DASHBOARD_TAB } from './sheet-tabs.js';

const MONTH_COLS = 'CDEFGHIJKLMN'.split(''); // C = January ... N = December

// grid: rows of the tab read with valueRenderOption=FORMULA.
// -> [{ a1, restore }] cells to rewrite (same shape manual-sync uses).
export function planDashboardRepairs(tabName, grid) {
  if (tabName === PERSONAL_DASHBOARD_TAB) return _personal(grid);
  if (tabName === COMPANY_DASHBOARD_TAB) return _company(grid);
  return [];
}

function _personal(grid) {
  // Category rows = rows whose January cell is exactly the OLD formula for that row.
  const cats = [];
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r] || [];
    const label = String(row[0] == null ? '' : row[0]).trim();
    if (!label) continue;
    const c = String(row[2] == null ? '' : row[2]);
    const rowNum = r + 1;
    let inc = null;
    if (c === personalCategoryFormula(rowNum, '01', false, [])) inc = false;
    else if (c === personalCategoryFormula(rowNum, '01', true, [])) inc = true;
    if (inc === null) continue;
    cats.push({ rowNum, label, inc, row });
  }
  const out = [];
  for (const cat of cats) {
    const supersets = cats
      .filter((o) => o !== cat && o.inc === cat.inc && o.label.indexOf(cat.label) >= 0)
      .map((o) => o.rowNum)
      .sort((a, b) => a - b);
    if (!supersets.length) continue;
    MONTH_COLS.forEach((col, i) => {
      const mm = String(i + 1).padStart(2, '0');
      const cur = String(cat.row[2 + i] == null ? '' : cat.row[2 + i]);
      if (cur !== personalCategoryFormula(cat.rowNum, mm, cat.inc, [])) return; // edited -> leave it
      out.push({ a1: `${col}${cat.rowNum}`, restore: personalCategoryFormula(cat.rowNum, mm, cat.inc, supersets) });
    });
  }
  return out;
}

function _company(grid) {
  const out = [];
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r] || [];
    MONTH_COLS.forEach((col, i) => {
      const cur = String(row[2 + i] == null ? '' : row[2 + i]);
      if (cur && cur === companyRevenueFormulaLegacy(i + 1)) {
        out.push({ a1: `${col}${r + 1}`, restore: companyRevenueFormula(i + 1) });
      }
    });
  }
  return out;
}
