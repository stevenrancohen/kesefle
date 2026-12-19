// =====================================================================
// סבב 41 (19/12/2026) — רשימת בחירה מתוך השורות של המשתמש + "על מה?"
//
// 1. כשהבוט לא בטוח ושולח רשימת קטגוריות, הבעלים מקבל את השורות שקיימות
//    אצלו בגיליון (מתוך 'תנועות' + טאבי העסקים, לפי שכיחות) במקום רשימה
//    כללית של 46 קטגוריות ("דיור / שכר דירה") שלא קיימות אצלו.
//    הרשימה נשמרת בתוך pending:<phone> כדי שתשובה במספר תמפה בדיוק
//    לשורה שהוצגה. משתמשים אחרים — הרשימה הכללית כמו קודם.
// 2. הודעה עם סכום בלבד ("50") — הבוט שואל "על מה?" ולא פותח רשימה.
//    ההודעה הבאה (טקסט בלי מספר, תוך 10 דקות) מתחברת לסכום ונרשמת.
// =====================================================================

var KFL_PICK_MAX_ = 30;

// Owner: his own EXPENSE rows (the unsure-picker write path is expense-only,
// so income rows would be booked as a cost). Others: the generic list.
function _kflPickOptionsFor_(phone) {
  try {
    if (phone && typeof _isOwnerPhone_ === 'function' && _isOwnerPhone_(phone) &&
        typeof _kflSoTaxonomy_ === 'function') {
      var tax = _kflSoTaxonomy_() || {}, out = [], seen = {};
      (tax.rows || []).forEach(function (r) {
        if (out.length >= KFL_PICK_MAX_ || r.inc) return;
        var k = r.c + '|' + r.e;
        if (seen[k] || /^(בלתי מזוהה)$/.test(r.c)) return;
        seen[k] = 1; out.push({ c: r.c, s: r.e });
      });
      if (out.length >= 5) return out;
    }
  } catch (e) { Logger.log('pick own err: ' + e.message); }
  return (typeof _KFL_FULL_PICK_OPTIONS_ === 'function') ? _KFL_FULL_PICK_OPTIONS_() : [];
}

// Tappable list for the owner: keep predictions that exist in his rows, fill
// the rest with his most-used rows. Non-owner → predictions unchanged.
function _kflPickPredictionsFor_(phone, predictions, size, opts) {
  try {
    if (!(phone && typeof _isOwnerPhone_ === 'function' && _isOwnerPhone_(phone))) return predictions;
    opts = opts || _kflPickOptionsFor_(phone);
    var allowed = {}; opts.forEach(function (o) { allowed[o.c + '|' + o.s] = 1; });
    var out = [], seen = {};
    (predictions || []).forEach(function (p) {
      var k = p.category + '|' + p.subcategory;
      if (out.length < size && allowed[k] && !seen[k]) { seen[k] = 1; out.push(p); }
    });
    for (var i = 0; i < opts.length && out.length < size; i++) {
      var k2 = opts[i].c + '|' + opts[i].s;
      if (seen[k2]) continue;
      seen[k2] = 1; out.push({ category: opts[i].c, subcategory: opts[i].s, isIncome: false, confidence: 0 });
    }
    return out.length ? out : predictions;
  } catch (e) { return predictions; }
}

function _kflPickTextList_(opts) {
  var lines = ['📋 כל הקטגוריות — השב עם מספר (1-' + opts.length + '):'];
  for (var i = 0; i < opts.length; i++) lines.push((i + 1) + '. ' + opts[i].c + ' / ' + opts[i].s);
  lines.push('');
  lines.push('או כתוב "צור קטגוריה <שם>" כדי להוסיף קטגוריה משלך.');
  return lines.join('\n');
}

// ---------- "על מה?" for an amount-only message ----------

// True when the description carries no words — only digits, currency marks,
// punctuation or a bare currency word ("50", "₪50", "50 ש\"ח", "50 שקל").
function _kflIsAmountOnly_(description) {
  var d = String(description || '')
    .replace(/ש["״]ח/g, ' ')
    .replace(/[0-9.,\s₪$€£+\-*\/()'"״׳:!?]/g, ' ')
    .replace(/(^|\s)(שח|שקל|שקלים|nis|ils|usd|eur|דולר|יורו|הוצאה|ללא|פירוט|תיאור)(?=\s|$)/gi, ' ')
    .trim();
  return d === '';
}

function _kflAmtKey_(phone) { return 'kfl_amt_' + String(phone || '').replace(/[^0-9]/g, ''); }

// Called from processExpense for a single item. Returns the reply text when it
// asked "על מה?" (nothing is written), else null.
function _kflAmtOnlyAsk_(soleItem, fromPhone) {
  if (!soleItem || !fromPhone || !_kflIsAmountOnly_(soleItem.description)) return null;
  var amt = Math.abs(Number(soleItem.amount) || 0);
  if (!amt) return null;
  try { CacheService.getScriptCache().put(_kflAmtKey_(fromPhone), JSON.stringify({ a: amt, t: Date.now() }), 600); } catch (_) {}
  return 'על מה ה-₪' + amt + '? 🤔\nכתוב במילה או שתיים, למשל: קפה / דלק / סופר\n(או "ביטול")';
}

var _KFL_AMT_SKIP_RE_ = /^(סיכום|עזרה|תפריט|כן|לא|אישור|מחק|בטל אחרון|היום|החודש|יעדים|תקציב|help|menu)$/;

// Called from doPost before any other router. Returns
//   { text: '<desc> <amount>' }  → process as an expense
//   { reply: '...' }             → send this and stop (cancel)
//   null                         → nothing pending / not a follow-up
function _kflAmtFollowup_(fromPhone, text) {
  var cache = CacheService.getScriptCache(), key = _kflAmtKey_(fromPhone), raw = null;
  try { raw = cache.get(key); } catch (_) {}
  if (!raw) return null;
  var t = String(text || '').trim();
  if (!t) return null;
  if (/^(ביטול|בטל|cancel)$/i.test(t)) { try { cache.remove(key); } catch (_) {} return { reply: 'בוטל 👍 לא נרשם כלום.' }; }
  if (/\d/.test(t) || t.length > 40 || _KFL_AMT_SKIP_RE_.test(t)) { try { cache.remove(key); } catch (_) {} return null; }
  if (typeof _kflAskIsQuestion_ === 'function' && _kflAskIsQuestion_(t)) return null;
  var p = null; try { p = JSON.parse(raw); } catch (_) {}
  try { cache.remove(key); } catch (_) {}
  if (!p || !p.a) return null;
  return { text: t + ' ' + p.a };
}

function KFL_PICK_SELFTEST() {
  var out = [], ok = 0, n = 0;
  function chk(name, cond) { n++; if (cond) ok++; out.push((cond ? 'OK ' : 'FAIL ') + name); }
  chk('amount only 50', _kflIsAmountOnly_('50'));
  chk('amount only ₪50 ש"ח', _kflIsAmountOnly_('₪50 ש"ח'));
  chk('not amount only קפה', !_kflIsAmountOnly_('קפה'));
  chk('not amount only gitlab', !_kflIsAmountOnly_('gitlab'));
  var owner = PropertiesService.getScriptProperties().getProperty('SHEET_OWNER_PHONE') || '';
  var opts = _kflPickOptionsFor_(owner);
  chk('owner opts >=5 (' + opts.length + ')', opts.length >= 5);
  chk('owner opts not generic', !opts.some(function (o) { return o.c === 'דיור' && o.s === 'שכר דירה'; }) || opts.length < 46);
  var preds = _kflPickPredictionsFor_(owner, [{ category: 'דיור', subcategory: 'שכר דירה' }], 6, opts);
  chk('owner preds from own rows', preds.length === 6 && preds.every(function (p) { return opts.some(function (o) { return o.c === p.category && o.s === p.subcategory; }); }));
  chk('generic for other phone', _kflPickOptionsFor_('972500000000').length === 46);
  var s = 'pick selftest ' + ok + '/' + n + '\n' + out.join('\n') + '\nfirst opts: ' + opts.slice(0, 8).map(function (o) { return o.c + '/' + o.s; }).join(', ');
  Logger.log(s); return s;
}
