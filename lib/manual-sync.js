// lib/manual-sync.js
//
// Manual dashboard entries for REGULAR (tenant) users.
//
// WHY: every month cell on the tenant dashboards (מאזן אישי / מאזן חברה /
// פירוט מורחב) is a SUMIFS over 'תנועות'. When a user types "80" into such a
// cell, Google Sheets replaces the formula with the number: the dashboard
// keeps showing 80 but nothing reaches 'תנועות', so /dashboard, the bot and
// every total that does not read that cell are wrong, and the formula is gone
// for good. The owner's sheet fixes this with an Apps Script onEdit trigger
// (bot/KFL_MANUAL_EDIT.gs); tenant sheets are created over the API with the
// drive.file scope and carry no script, so the same job runs server-side here.
//
// WHAT syncManualEdits() DOES, per dashboard cell that used to hold a formula:
//   * number typed ("80", "80 distrokid", "-30")  -> one new 'תנועות' row for
//     that row's category + that column's month (ADDED to what is there), then
//     the formula is put back. The typed text after the number becomes the
//     row's description.
//   * text typed with no number                   -> formula put back, the text
//     is kept as a cell note.
//   * cell cleared                                -> formula put back.
//   * typed into a summary cell (annual / totals / net / %) -> formula put back
//     and a note explains where to type instead. Nothing is written.
// Cells that never held a formula (free text next to the table) are untouched.
//
// HOW the formula is rebuilt without a stored copy: tenant rows are generated,
// so every month cell in a row has the same shape and differs only by its
// month token ($B$2&"-MM" / DATE(y,M,1)) and, for total rows, by the column
// letter. We take the nearest formula sibling in the same row, shift its
// relative column refs and swap the month token. Column B (annual) is rebuilt
// as SUM(C:N) for category rows, or from column C shifted one column left.
//
// SAFETY: append the 'תנועות' rows FIRST, then restore the formulas (so a
// failed restore can never lose money); a short KV lock per user prevents two
// concurrent syncs from double-appending; at most MAX_EDITS cells per run.

import { buildExpenseRow, exchangeRefreshForAccess } from './sheet-writer.js';
import { decryptRefreshToken } from './crypto.js';
import { planDashboardRepairs } from './dashboard-repair.js';
import { TX_TAB, PERSONAL_DASHBOARD_TAB, COMPANY_DASHBOARD_TAB, EXTENDED_DASHBOARD_TAB } from './sheet-tabs.js';

export const MANUAL_SYNC_TABS = [PERSONAL_DASHBOARD_TAB, COMPANY_DASHBOARD_TAB, EXTENDED_DASHBOARD_TAB];
export const MANUAL_SOURCE = 'ידני (גיליון)';
const MAX_EDITS = 40;
const MAX_ROWS = 300;
const COLS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

// ─── A1 helpers ────────────────────────────────────────────────────────────
export function colToNum(s) { let n = 0; for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
export function numToCol(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = COLS[m] + s; n = Math.floor((n - 1) / 26); } return s; }

// Shift RELATIVE single-cell refs (and relative ends of ranges like C18:C32)
// by dRow / dCol. Leaves untouched: text in quotes, $-anchored parts, and
// whole-column ranges ('תנועות'!C:C) which tenant formulas use as fixed
// source ranges, not copy-relative refs.
export function shiftFormula(f, dRow, dCol) {
  let out = '', i = 0;
  while (i < f.length) {
    const ch = f[i];
    if (ch === '"') { const j = f.indexOf('"', i + 1); const end = j < 0 ? f.length : j + 1; out += f.slice(i, end); i = end; continue; }
    if (ch === "'") { const j = f.indexOf("'", i + 1); const end = j < 0 ? f.length : j + 1; out += f.slice(i, end); i = end; continue; }
    const m = /^(\$?)([A-Z]{1,3})(\$?)(\d+)?/.exec(f.slice(i));
    const prev = i > 0 ? f[i - 1] : '';
    if (m && !/[A-Za-z0-9_.]/.test(prev)) {
      const after = f[i + m[0].length] || '';
      if (/[A-Za-z0-9_(]/.test(after)) { out += m[0]; i += m[0].length; continue; } // function name / longer word
      if (!m[4]) { // whole-column ref (C:C) -> fixed source range, keep
        out += m[0]; i += m[0].length; continue;
      }
      const col = m[1] ? m[2] : numToCol(colToNum(m[2]) + dCol);
      const row = m[3] ? m[4] : String(Number(m[4]) + dRow);
      out += m[1] + col + m[3] + row; i += m[0].length; continue;
    }
    out += ch; i++;
  }
  return out;
}

// Re-point the month token of a sibling formula from month `fromM` to `toM`.
export function swapMonth(f, fromM, toM) {
  const mm = (n) => String(n).padStart(2, '0');
  let g = f.replace(/&\s*"-(\d{2})"/g, (s, d) => (Number(d) === fromM ? s.replace(d, mm(toM)) : s));
  g = g.replace(/"(\d{4})-(\d{2})"/g, (s, y, d) => (Number(d) === fromM ? `"${y}-${mm(toM)}"` : s));
  g = g.replace(/DATE\(\s*([^,()]+)\s*,\s*(\d{1,2})\s*,\s*1\s*\)/gi, (s, y, d) => `DATE(${y},${Number(d) - fromM + toM},1)`);
  return g;
}

// ─── Formula parsing: which 'תנועות' bucket does this cell sum? ────────────
function splitArgs(s) {
  const out = []; let depth = 0, q = false, cur = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') q = !q;
    if (!q && ch === "'") { const k = s.indexOf("'", i + 1); if (k > i) { cur += s.slice(i, k + 1); i = k; continue; } }
    if (!q && ch === '(') depth++;
    if (!q && ch === ')') { if (depth === 0) { out.push(cur.trim()); return out; } depth--; }
    if (!q && depth === 0 && ch === ',') { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function evalText(crit, getCell) {
  // "lit" | $A5 | "*"&$A5&"*" | "*lit*"
  const parts = crit.split('&').map((p) => p.trim());
  let s = '';
  for (const p of parts) {
    let m = /^"([^"]*)"$/.exec(p);
    if (m) { s += m[1]; continue; }
    m = /^\$?([A-Z]+)\$?(\d+)$/.exec(p);
    if (m) { s += String(getCell(m[1] + m[2]) ?? '').trim(); continue; }
    return null;
  }
  s = s.replace(/^\*+|\*+$/g, '').trim();
  return s && !/[*?]/.test(s) ? s : null;
}

function yearOf(tok, getCell) {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(String(tok).trim());
  if (m) { const v = getCell(m[1] + m[2]); return Number(v); }
  return Number(tok);
}

function evalMonth(crit, getCell) {
  const ym = (y, mo) => (y >= 2000 && y < 2100 && mo >= 1 && mo <= 12 ? `${y}-${String(mo).padStart(2, '0')}` : null);
  let m = /^(\$?[A-Z]+\$?\d+)\s*&\s*"-(\d{1,2})"$/.exec(crit);
  if (m) return ym(yearOf(m[1], getCell), Number(m[2]));
  m = /^"(\d{4})-(\d{1,2})"$/.exec(crit);
  if (m) return ym(Number(m[1]), Number(m[2]));
  m = /^DATE\(\s*([^,]+)\s*,\s*(\d{1,2})\s*,\s*1\s*\)$/i.exec(crit);
  if (m) return ym(yearOf(m[1], getCell), Number(m[2]));
  return null;
}

// -> { ok:true, category|null, subcategory, ym:'YYYY-MM', isIncome|null } or { ok:false, reason }
export function targetOfFormula(f, getCell) {
  const src = String(f || '');
  const re = /SUMIFS\s*\(/gi; let mt; let args = null; let firstTab = null;
  while ((mt = re.exec(src))) {
    const a = splitArgs(src.slice(mt.index + mt[0].length));
    const tab = (/^'?([^'!]+)'?!/.exec(a[0]) || [])[1];
    if (firstTab == null) firstTab = tab || null;
    if (tab === TX_TAB) { args = a; break; } // revenue row = orders + תנועות: book into תנועות
  }
  if (firstTab == null) return { ok: false, reason: 'summary' };
  if (!args) return { ok: false, reason: 'other_tab', tab: firstTab };
  let category = null, subcategory = null, ym = null, isIncome = null;
  for (let i = 1; i + 1 < args.length; i += 2) {
    const col = (/!\$?([A-Z]+):\$?[A-Z]+$/.exec(args[i]) || [])[1];
    const crit = args[i + 1];
    if (col === 'D') category = evalText(crit, getCell);
    else if (col === 'E') subcategory = evalText(crit, getCell);
    else if (col === 'B') ym = evalMonth(crit, getCell);
    else if (col === 'H') isIncome = /^FALSE$/i.test(crit) ? true : (/^TRUE$/i.test(crit) ? false : null);
  }
  if (!ym) return { ok: false, reason: 'summary' };
  if (!subcategory && !category) return { ok: false, reason: 'no_category' };
  return { ok: true, category, subcategory: subcategory || category, ym, isIncome };
}

// ─── Typed input ───────────────────────────────────────────────────────────
export function parseTyped(x) {
  if (typeof x === 'number') return isFinite(x) && x !== 0 ? { amount: Math.round(x * 100) / 100, note: '' } : null;
  const s = String(x ?? '').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/[₪,]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const m = /^(.*?)(-|\+|−)?\s*(\d+(?:\.\d+)?)\s*(?:ש"ח|ש״ח|שח|nis|ils)?(.*)$/i.exec(s);
  if (!m) return null;
  let amount = Number(m[3]);
  if (!amount) return null;
  if (m[2] === '-' || m[2] === '−') amount = -amount;
  return { amount, note: (m[1] + ' ' + m[4]).replace(/\s+/g, ' ').trim() };
}

// ─── Planning (pure): grid of formulas/values -> list of actions ──────────
// grid: rows (0-based) of cells as returned by values.get with
// valueRenderOption=FORMULA (formula string for formula cells, raw value
// otherwise). Returns { actions: [{ a1, row, col, restore, append?, note? }] }
export function planTab(tabName, grid, { now = new Date() } = {}) {
  const getCell = (a1) => { const m = /^([A-Z]+)(\d+)$/.exec(a1); if (!m) return ''; return ((grid[Number(m[2]) - 1] || [])[colToNum(m[1]) - 1]) ?? ''; };
  const isF = (v) => typeof v === 'string' && v.startsWith('=');
  // Month columns from the header row ("ינואר" ... "דצמבר"); default C..N.
  const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  const monthOfCol = {};
  for (let r = 0; r < Math.min(grid.length, 12) && !Object.keys(monthOfCol).length; r++) {
    (grid[r] || []).forEach((v, c) => { const k = MONTHS.indexOf(String(v).trim()); if (k >= 0) monthOfCol[c + 1] = k + 1; });
  }
  if (Object.keys(monthOfCol).length < 12) { for (let c = 3; c <= 14; c++) monthOfCol[c] = c - 2; }
  const monthCols = Object.keys(monthOfCol).map(Number).sort((a, b) => a - b);
  const firstMonthCol = monthCols[0];

  const actions = [];
  for (let r = 0; r < Math.min(grid.length, MAX_ROWS); r++) {
    const row = grid[r] || [];
    const fCols = monthCols.filter((c) => isF(row[c - 1]));
    if (fCols.length < 6) continue; // not a generated data row
    const candCols = [2].concat(monthCols); // B + months
    for (const c of candCols) {
      const v = row[c - 1];
      if (isF(v)) continue;
      // Rebuild the formula from a sibling.
      let restore = null;
      if (c === 2) {
        const cF = row[firstMonthCol - 1];
        if (!isF(cF)) continue;
        restore = /SUMIFS\s*\(/i.test(cF)
          ? `=SUM(${numToCol(firstMonthCol)}${r + 1}:${numToCol(monthCols[monthCols.length - 1])}${r + 1})`
          : shiftFormula(cF, 0, 2 - firstMonthCol);
      } else {
        const sib = fCols.reduce((best, x) => (best == null || Math.abs(x - c) < Math.abs(best - c) ? x : best), null);
        if (sib == null) continue;
        restore = swapMonth(shiftFormula(row[sib - 1], 0, c - sib), monthOfCol[sib], monthOfCol[c]);
      }
      const a1 = `${numToCol(c)}${r + 1}`;
      const act = { a1, row: r + 1, col: c, restore };
      if (v === '' || v == null) { actions.push(act); continue; }
      const p = parseTyped(v);
      if (!p) { act.note = String(v).slice(0, 300); actions.push(act); continue; }
      const t = c === 2 ? { ok: false, reason: 'summary' } : targetOfFormula(restore, getCell);
      if (!t.ok) {
        act.note = t.reason === 'other_tab'
          ? `${p.amount} לא נוסף: התא מחושב מלשונית "${t.tab}". הוסף שם.`
          : `${p.amount} לא נוסף: זה תא סיכום. הקלד בתא החודש של שורת הקטגוריה.`;
        actions.push(act); continue;
      }
      const label = String(row[0] || '').trim();
      const isIncome = t.isIncome != null ? t.isIncome : /הכנס/.test(`${t.category || ''} ${t.subcategory}`);
      const category = t.category || sectionAbove(grid, r) || (isIncome ? 'הכנסות' : 'אישי');
      const nowYm = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
      act.append = {
        amount: p.amount,
        isIncome,
        category,
        subcategory: t.subcategory,
        rawText: (p.note ? p.note + ' · ' : '') + `הוזן ידנית ב${tabName}` + (label && label !== t.subcategory ? ` (${label})` : ''),
        date: t.ym === nowYm ? undefined : `${t.ym}-15`,
        ym: t.ym,
      };
      actions.push(act);
    }
    if (actions.length >= MAX_EDITS) break;
  }
  return { actions: actions.slice(0, MAX_EDITS) };
}

function sectionAbove(grid, r) {
  for (let i = r - 1; i >= 0; i--) {
    const row = grid[i] || [];
    const a = String(row[0] || '').trim();
    const hasF = row.some((v) => typeof v === 'string' && v.startsWith('='));
    if (a && !hasF) return a.replace(/^[^\u0590-\u05FFA-Za-z]+/, '').trim() || null;
  }
  return null;
}

// ─── IO ────────────────────────────────────────────────────────────────────
async function gfetch(url, token, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const txt = await r.text();
  let j = null; try { j = txt ? JSON.parse(txt) : null; } catch { /* keep text */ }
  if (!r.ok) { const e = new Error(`sheets_${r.status}: ${(j?.error?.message || txt).slice(0, 160)}`); e.status = r.status; throw e; }
  return j;
}

async function kvLock(key, ttlSec) {
  const url = process.env.KV_REST_API_URL, tok = process.env.KV_REST_API_TOKEN;
  if (!url || !tok) return true; // no KV (tests / local): run unlocked
  try {
    const r = await fetch(`${url}/set/${encodeURIComponent(key)}/1/NX/EX/${ttlSec}`, { headers: { Authorization: `Bearer ${tok}` } });
    const j = await r.json().catch(() => ({}));
    return j && j.result === 'OK';
  } catch { return true; }
}

// userRecord: { userSub, spreadsheetId, refreshTokenEnvelope?, refreshToken? }
// -> { ok, added:[{a1, tab, amount, subcategory, ym}], restored:n, notes:n, skipped? }
// repairsInDryRun: apply the formula-only template repairs (lib/dashboard-repair)
// even when money appends are a dry run (the daily cron's rollout mode).
export async function syncManualEdits({ userRecord, dryRun = false, accessToken = null, repairsInDryRun = false }) {
  const sid = userRecord?.spreadsheetId;
  if (!sid) return { ok: false, error: 'no_spreadsheet_id' };
  if (!dryRun && !(await kvLock(`manual_sync_lock:${userRecord.userSub}`, 60))) return { ok: true, skipped: 'locked', added: [], restored: 0, notes: 0 };

  let token = accessToken;
  if (!token) {
    let refresh = userRecord.refreshToken || null;
    if (userRecord.refreshTokenEnvelope) refresh = decryptRefreshToken(userRecord.refreshTokenEnvelope, userRecord.userSub);
    if (!refresh) return { ok: false, error: 'no_refresh_token' };
    token = await exchangeRefreshForAccess(refresh, userRecord.userSub);
  }
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sid)}`;
  const meta = await gfetch(`${base}?fields=sheets.properties(sheetId,title)`, token);
  const idOf = {}; (meta.sheets || []).forEach((s) => { idOf[s.properties.title] = s.properties.sheetId; });
  const tabs = MANUAL_SYNC_TABS.filter((t) => idOf[t] != null);
  if (!tabs.length || idOf[TX_TAB] == null) return { ok: true, added: [], restored: 0, notes: 0, skipped: 'no_dashboard_tabs' };

  const qs = tabs.map((t) => 'ranges=' + encodeURIComponent(`'${t}'!A1:N${MAX_ROWS}`)).join('&');
  const got = await gfetch(`${base}/values:batchGet?${qs}&valueRenderOption=FORMULA`, token);
  const plans = [];
  const repairs = [];
  (got.valueRanges || []).forEach((vr, i) => {
    const grid = vr.values || [];
    const p = planTab(tabs[i], grid); p.actions.forEach((a) => plans.push({ tab: tabs[i], ...a }));
    const taken = new Set(p.actions.map((a) => a.a1));
    planDashboardRepairs(tabs[i], grid).forEach((r) => { if (!taken.has(r.a1)) repairs.push({ tab: tabs[i], ...r }); });
  });
  let repaired = 0;
  if (repairs.length && (!dryRun || repairsInDryRun)) {
    await gfetch(`${base}/values:batchUpdate`, token, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: repairs.map((r) => ({ range: `'${r.tab}'!${r.a1}`, values: [[r.restore]] })) }),
    });
    repaired = repairs.length;
  }
  if (!plans.length) return { ok: true, added: [], restored: 0, notes: 0, repaired };
  if (dryRun) return { ok: true, dryRun: true, plan: plans, repaired };

  // 1) money first: append the 'תנועות' rows.
  const toAppend = plans.filter((p) => p.append);
  if (toAppend.length) {
    const rows = toAppend.map((p) => {
      const row = buildExpenseRow({ amount: p.append.amount, isIncome: p.append.isIncome, category: p.append.category, subcategory: p.append.subcategory, rawText: p.append.rawText, date: p.append.date });
      row[4] = p.append.subcategory; // keep the exact dashboard row label (no re-normalisation)
      row[6] = MANUAL_SOURCE;
      return row;
    });
    const range = encodeURIComponent(`'${TX_TAB}'!A:I`);
    await gfetch(`${base}/values/${range}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, token, { method: 'POST', body: JSON.stringify({ values: rows }) });
  }

  // 2) put every formula back.
  await gfetch(`${base}/values:batchUpdate`, token, {
    method: 'POST',
    body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: plans.map((p) => ({ range: `'${p.tab}'!${p.a1}`, values: [[p.restore]] })) }),
  });

  // 3) notes (text that was typed, or why a number was not added).
  const noted = plans.filter((p) => p.note);
  if (noted.length) {
    await gfetch(`${base}:batchUpdate`, token, {
      method: 'POST',
      body: JSON.stringify({
        requests: noted.map((p) => ({
          updateCells: {
            start: { sheetId: idOf[p.tab], rowIndex: p.row - 1, columnIndex: p.col - 1 },
            rows: [{ values: [{ note: p.note }] }],
            fields: 'note',
          },
        })),
      }),
    }).catch(() => { /* a note is cosmetic; never fail the sync for it */ });
  }

  return {
    ok: true,
    added: toAppend.map((p) => ({ tab: p.tab, a1: p.a1, amount: p.append.amount, subcategory: p.append.subcategory, ym: p.append.ym })),
    restored: plans.length,
    notes: noted.length,
    repaired,
  };
}
