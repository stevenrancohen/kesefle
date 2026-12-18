/* =====================================================================================
 * KFL_MANUAL_EDIT.gs — הזנה ידנית ישירות בתאי הדשבורד (סבב 38, 18/12/2026)
 * -------------------------------------------------------------------------------------
 * הבעיה: כל תא חודשי בדשבורדים (מאזן אישי, עסק מוזיקה, sato, BTAE ...) הוא נוסחת SUMIFS
 * מתוך "תנועות". הקלדה בתא מוחקת את הנוסחה, והניקוי האוטומטי מוחק מספרים מוקלדים.
 *
 * הפתרון: מקלידים מספר בתא החודש בשורה של הקטגוריה, והסקריפט:
 *   1. מחזיר את הנוסחה המקורית לתא (מתוך צילום נוסחאות בלשונית מוסתרת _kfl_formulas).
 *   2. מוסיף שורה אמיתית ל"תנועות" עם הקטגוריה, תת-הקטגוריה והחודש של התא.
 *   3. התא, הסיכום השנתי, הרווח והמאזן האישי מתעדכנים לבד, וגם האתר והבוט רואים את הסכום.
 *
 * מה מקלידים:
 *   80              → מוסיף 80 ₪ לתא (שורה חדשה בתנועות)
 *   80 distrokid    → אותו דבר, עם פירוט "distrokid"
 *   -30             → מוריד 30 ₪ (שורת תיקון שלילית)
 *   טקסט בלי מספר   → נשמר כהערה על התא, הנוסחה נשארת
 *   מחיקה (Delete)  → מחזיר את הנוסחה
 *   =נוסחה משלך     → נשמרת כמו שהיא (הסקריפט מכבד נוסחה שהקלדת)
 * תאים ריקים / בלי נוסחה: כתיבה חופשית רגילה, הסקריפט לא נוגע בהם.
 * תאי סיכום (שנתי, סה"כ, רווח, אחוזים): הנוסחה חוזרת ומופיעה הודעה איפה להקליד.
 *
 * התקנה (פעם אחת): להריץ KFL_ME_INSTALL. ביטול: KFL_ME_UNINSTALL.
 * בדיקה בלי לשנות כלום: KFL_ME_SELFTEST (בודק את הפענוח על כל תאי הדשבורדים, כותב רק ליומן).
 * ===================================================================================== */

var KFL_ME = {
  SNAP_TAB: '_kfl_formulas',
  TX_TAB: 'תנועות',
  SRC: 'הזנה ידנית בדשבורד',
  SKIP: ['תנועות', 'הזמנות', 'מילון לימוד', '_kfl_formulas', '_kfl_diag', 'PIN'],
  MAX_CELLS: 60,
  TZ: 'Asia/Jerusalem'
};

function _kflMeSs_() {
  if (typeof _kfl29SheetId_ === 'function') return SpreadsheetApp.openById(_kfl29SheetId_());
  return SpreadsheetApp.openById(SHEET_ID);
}

function _kflMeIsDash_(sh) {
  var n = sh.getName();
  if (KFL_ME.SKIP.indexOf(n) >= 0 || n.charAt(0) === '_') return false;
  if (sh.getLastRow() < 1 || sh.getLastColumn() < 1) return false;
  return String(sh.getRange(1, 1).getDisplayValue()).trim() !== 'תאריך'; // לשוניות נתונים מתחילות ב"תאריך"
}

/* ---------- התקנה ---------- */
function KFL_ME_INSTALL() {
  var ss = _kflMeSs_();
  KFL_ME_UNINSTALL(true);
  ScriptApp.newTrigger('KFL_ME_onEdit').forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger('KFL_ME_SNAPSHOT').forSpreadsheet(ss).onOpen().create();
  ScriptApp.newTrigger('KFL_ME_SNAPSHOT').timeBased().everyHours(6).create();
  var s = KFL_ME_SNAPSHOT();
  Logger.log('KFL_ME installed. ' + s);
  return s;
}
function KFL_ME_UNINSTALL(quiet) {
  var k = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['KFL_ME_onEdit', 'KFL_ME_SNAPSHOT'].indexOf(t.getHandlerFunction()) >= 0) { ScriptApp.deleteTrigger(t); k++; }
  });
  if (!quiet) Logger.log('KFL_ME removed ' + k + ' triggers');
  return k;
}

/* ---------- צילום נוסחאות ---------- */
function KFL_ME_SNAPSHOT() {
  var ss = _kflMeSs_(), rows = [];
  ss.getSheets().forEach(function (sh) {
    if (!_kflMeIsDash_(sh)) return;
    var f = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getFormulas();
    for (var r = 0; r < f.length; r++) for (var c = 0; c < f[r].length; c++)
      if (f[r][c]) rows.push([sh.getName(), r + 1, c + 1, 'F:' + f[r][c]]);
  });
  var snap = ss.getSheetByName(KFL_ME.SNAP_TAB);
  if (!snap) { snap = ss.insertSheet(KFL_ME.SNAP_TAB); snap.hideSheet(); }
  snap.clearContents();
  if (rows.length) {
    snap.getRange(1, 1, rows.length, 4).setNumberFormat('@');
    snap.getRange(1, 1, rows.length, 4).setValues(rows);
  }
  CacheService.getScriptCache().remove('kflme_v');
  PropertiesService.getScriptProperties().setProperty('KFL_ME_SNAP_AT', new Date().toISOString());
  return 'snapshot: ' + rows.length + ' formula cells';
}

function _kflMeSnapMap_(ss, tab) {
  var snap = ss.getSheetByName(KFL_ME.SNAP_TAB);
  if (!snap || snap.getLastRow() < 1) return null;
  var v = snap.getRange(1, 1, snap.getLastRow(), 4).getValues(), m = {}, any = false;
  for (var i = 0; i < v.length; i++) if (v[i][0] === tab) { m[v[i][1] + ',' + v[i][2]] = { row: i + 1, f: String(v[i][3]).replace(/^F:/, '') }; any = true; }
  return any ? m : null;
}

/* ---------- הטריגר ---------- */
function KFL_ME_onEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  if (!_kflMeIsDash_(sh)) return;
  var nr = e.range.getNumRows(), nc = e.range.getNumColumns();
  if (nr * nc > KFL_ME.MAX_CELLS) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return;
  try {
    var ss = e.source || sh.getParent(), map = _kflMeSnapMap_(ss, sh.getName());
    if (!map) return;
    var r0 = e.range.getRow(), c0 = e.range.getColumn(), vals = e.range.getValues(), fms = e.range.getFormulas(), msgs = [];
    for (var i = 0; i < nr; i++) for (var j = 0; j < nc; j++) {
      var r = r0 + i, c = c0 + j, s = map[r + ',' + c];
      if (!s) continue;                                  // תא בלי נוסחה → כתיבה חופשית
      var cell = sh.getRange(r, c), typedF = fms[i][j], typed = vals[i][j];
      if (typedF) {                                      // המשתמש כתב נוסחה משלו → מכבדים ומעדכנים צילום
        if (typedF !== s.f) ss.getSheetByName(KFL_ME.SNAP_TAB).getRange(s.row, 4).setValue('F:' + typedF);
        continue;
      }
      cell.setFormula(s.f);                              // תמיד מחזירים קודם את הנוסחה
      if (typed === '' || typed === null) continue;      // מחיקה = שחזור
      var p = _kflMeParseInput_(typed);
      if (!p) { _kflMeAddNote_(cell, String(typed)); msgs.push('הטקסט נשמר כהערה על התא'); continue; }
      var t = _kflMeTarget_(s.f, function (a1) { return sh.getRange(a1).getValue(); });
      if (!t.ok) { msgs.push(t.reason); continue; }
      var cat = t.cat || null, isExp = null, hist = _kflMeHistory_(ss, t.sub, t.cat);
      if (!cat) cat = hist.cat || _kflMeSectionAbove_(sh, r) || t.sub;
      isExp = hist.isExp !== null ? hist.isExp : !/הכנס/.test(cat + ' ' + t.sub);
      var detail = (p.note ? p.note + ' · ' : '') + 'הוזן ידנית בלשונית ' + sh.getName();
      var row = _kflMeAppendTx_(ss, t.ym, p.amount, cat, t.sub, detail, isExp);
      SpreadsheetApp.flush();
      msgs.push((p.amount > 0 ? 'נוסף ' : 'הופחת ') + Math.abs(p.amount) + ' ₪ ל"' + t.sub + '" ' + t.ym + ' (תנועות שורה ' + row + '). עכשיו בתא: ' + cell.getDisplayValue());
    }
    if (msgs.length) ss.toast(msgs.join('\n'), 'כספ\'לה · הזנה ידנית', 8);
  } catch (err) {
    try { (e.source || sh.getParent()).toast('שגיאה בהזנה ידנית: ' + err.message, 'כספ\'לה', 8); } catch (_) {}
    Logger.log('KFL_ME_onEdit error: ' + (err && err.stack));
  } finally { lock.releaseLock(); }
}

/* ---------- פענוח מה שהוקלד ---------- */
function _kflMeParseInput_(x) {
  if (typeof x === 'number') return isFinite(x) && x !== 0 ? { amount: Math.round(x * 100) / 100, note: '' } : null;
  var s = String(x).replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/[₪,]/g, ' ').replace(/\s+/g, ' ').trim();
  var m = s.match(/^(.*?)(-|\+|−)?\s*(\d+(?:\.\d+)?)\s*(?:ש"ח|ש״ח|שח|nis|ils)?(.*)$/i);
  if (!m) return null;
  var amt = Number(m[3]);
  if (!amt) return null;
  if (m[2] === '-' || m[2] === '−') amt = -amt;
  var note = (m[1] + ' ' + m[4]).replace(/\s+/g, ' ').trim();
  return { amount: amt, note: note };
}

/* ---------- פענוח הנוסחה המקורית → קטגוריה / תת-קטגוריה / חודש ---------- */
function _kflMeSplitArgs_(s) { // מפצל ארגומנטים ברמה העליונה
  var out = [], depth = 0, q = false, cur = '';
  for (var i = 0; i < s.length; i++) {
    var ch = s.charAt(i);
    if (ch === '"') q = !q;
    if (!q && ch === '(') depth++;
    if (!q && ch === ')') { if (depth === 0) { out.push(cur.trim()); return out; } depth--; }
    if (!q && ch === "'" ) { var k = s.indexOf("'", i + 1); if (k > i) { cur += s.slice(i, k + 1); i = k; continue; } }
    if (!q && depth === 0 && ch === ',') { out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function _kflMeTarget_(f, getCell) {
  var at = f.search(/SUMIFS\s*\(/i);
  if (at < 0) return { ok: false, reason: 'זה תא סיכום מחושב — הקלד בתא החודש של שורת הקטגוריה המתאימה' };
  var args = _kflMeSplitArgs_(f.slice(f.indexOf('(', at) + 1));
  var sumTab = (args[0].match(/^'?([^'!]+)'?!/) || [])[1];
  if (sumTab !== KFL_ME.TX_TAB) return { ok: false, reason: 'התא הזה מחושב מלשונית "' + (sumTab || '?') + '" — הוסף את הסכום שם' };
  var cat = null, sub = null, ym = null;
  for (var i = 1; i + 1 < args.length; i += 2) {
    var col = (args[i].match(/!\$?([A-Z]+):\$?[A-Z]+$/) || [])[1], crit = args[i + 1];
    if (col === 'D') cat = _kflMeEvalText_(crit, getCell);
    else if (col === 'E') sub = _kflMeEvalText_(crit, getCell);
    else if (col === 'B') ym = _kflMeEvalMonth_(crit, getCell);
  }
  if (!ym) return { ok: false, reason: 'זה תא סיכום (בלי חודש) — הקלד בעמודת החודש' };
  if (sub && /[*?]/.test(sub)) sub = null;
  if (cat && /[*?]/.test(cat)) cat = null;
  if (!sub && !cat) return { ok: false, reason: 'לא זוהתה קטגוריה לתא הזה — הוסף שורה בלשונית תנועות' };
  if (!sub) sub = cat;
  return { ok: true, cat: cat, sub: String(sub).trim(), ym: ym };
}

function _kflMeEvalText_(crit, getCell) {
  var m = crit.match(/^"([^"]*)"$/);
  if (m) return m[1];
  m = crit.match(/^\$?([A-Z]+)\$?(\d+)$/);
  if (m) return String(getCell(m[1] + m[2]) || '').trim() || null;
  return null;
}

function _kflMeYearOf_(tok, getCell) {
  var m = String(tok).trim().match(/^\$?([A-Z]+)\$?(\d+)$/);
  if (m) { var v = getCell(m[1] + m[2]); return v instanceof Date ? v.getFullYear() : Number(v); }
  return Number(tok);
}

function _kflMeEvalMonth_(crit, getCell) {
  var m = crit.match(/^(\$?[A-Z]+\$?\d+)\s*&\s*"-(\d{1,2})"$/);           // $B$2&"-01"
  if (m) return _kflMeYm_(_kflMeYearOf_(m[1], getCell), Number(m[2]));
  m = crit.match(/^"(\d{4})-(\d{1,2})"$/);                                    // "2026-10"
  if (m) return _kflMeYm_(Number(m[1]), Number(m[2]));
  m = crit.match(/^DATE\(\s*([^,]+)\s*,\s*(\d{1,2})\s*,\s*1\s*\)$/i);         // DATE(2026,11,1) / DATE($B$4,11,1)
  if (m) return _kflMeYm_(_kflMeYearOf_(m[1], getCell), Number(m[2]));
  return null;
}
function _kflMeYm_(y, mo) { return (y >= 2000 && y < 2100 && mo >= 1 && mo <= 12) ? y + '-' + (mo < 10 ? '0' : '') + mo : null; }

/* ---------- עזרי כתיבה ---------- */
function _kflMeHistory_(ss, sub, cat) { // הקטגוריה וסוג (הוצאה/הכנסה) הנפוצים לתת-קטגוריה הזו
  var tx = ss.getSheetByName(KFL_ME.TX_TAB), n = tx.getLastRow(), out = { cat: null, isExp: null };
  if (n < 2) return out;
  var from = Math.max(2, n - 4000), v = tx.getRange(from, 4, n - from + 1, 5).getValues(), cats = {}, exp = { t: 0, f: 0 };
  for (var i = 0; i < v.length; i++) {
    if (String(v[i][1]).trim() !== sub || (cat && String(v[i][0]).trim() !== cat)) continue;
    cats[v[i][0]] = (cats[v[i][0]] || 0) + 1;
    if (v[i][4] === true) exp.t++; else if (v[i][4] === false) exp.f++;
  }
  var best = 0; Object.keys(cats).forEach(function (k) { if (cats[k] > best) { best = cats[k]; out.cat = k; } });
  if (exp.t + exp.f) out.isExp = exp.t >= exp.f;
  return out;
}

function _kflMeSectionAbove_(sh, r) { // כותרת קבוצה (שורה בלי נוסחאות) מעל השורה, בלי אימוג'י
  for (var i = r - 1; i >= 1; i--) {
    var a = String(sh.getRange(i, 1).getDisplayValue()).trim(), b = sh.getRange(i, 3).getFormula();
    if (a && !b) return a.replace(/^[^\u0590-\u05FFA-Za-z]+/, '').trim() || null;
  }
  return null;
}

function _kflMeAppendTx_(ss, ym, amt, cat, sub, det, isExp) {
  var tx = ss.getSheetByName(KFL_ME.TX_TAB), n = tx.getLastRow(), row = n + 1, tz = ss.getSpreadsheetTimeZone();
  var nowYm = Utilities.formatDate(new Date(), KFL_ME.TZ, 'yyyy-MM');
  var when = ym === nowYm ? new Date() : Utilities.parseDate(ym + '-15 12:00:00', KFL_ME.TZ, 'yyyy-MM-dd HH:mm:ss');
  var mk = Utilities.parseDate(ym + '-01 00:00:00', tz, 'yyyy-MM-dd HH:mm:ss');
  tx.getRange(n, 1, 1, 8).copyTo(tx.getRange(row, 1, 1, 8), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  tx.getRange(row, 6).setNumberFormat('@');
  tx.getRange(row, 1, 1, 8).setValues([[when, mk, amt, cat, sub, det, KFL_ME.SRC, isExp]]);
  tx.getRange(row, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
  tx.getRange(row, 2).setNumberFormat('yyyy-mm');
  return row;
}

function _kflMeAddNote_(cell, text) {
  var old = cell.getNote(), stamp = Utilities.formatDate(new Date(), KFL_ME.TZ, 'dd/MM HH:mm');
  cell.setNote((old ? old + '\n' : '') + stamp + ' — ' + text);
}

/* ---------- בדיקה יבשה: לא כותב כלום, רק יומן ---------- */
function KFL_ME_SELFTEST() {
  var ss = _kflMeSs_(), out = [], ok = 0, skip = 0;
  ss.getSheets().forEach(function (sh) {
    if (!_kflMeIsDash_(sh)) return;
    var f = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getFormulas(), vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
    var get = function (a1) { var m = a1.match(/^([A-Z]+)(\d+)$/), c = 0; for (var k = 0; k < m[1].length; k++) c = c * 26 + m[1].charCodeAt(k) - 64; return (vals[m[2] - 1] || [])[c - 1]; };
    var shown = 0;
    for (var r = 0; r < f.length; r++) {
      if (!f[r][2]) continue; // בודק את עמודת ינואר (C) בכל שורה
      var t = _kflMeTarget_(f[r][2], get);
      if (t.ok) ok++; else skip++;
      if (shown < 40) { out.push(sh.getName() + '!C' + (r + 1) + ' "' + String(vals[r][0]).slice(0, 25) + '" → ' + (t.ok ? 'D=' + (t.cat || '(לפי היסטוריה)') + ' E=' + t.sub + ' ' + t.ym : 'סיכום: ' + t.reason)); shown++; }
    }
  });
  out.unshift('SELFTEST: ' + ok + ' input rows, ' + skip + ' summary rows');
  Logger.log(out.join('\n'));
  return out[0];
}
