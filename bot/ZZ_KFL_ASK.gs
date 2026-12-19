/* =====================================================================================
 * ZZ_KFL_ASK.gs — הבנת כוונה לפני רישום: שאלה / תיקון / רישום (סבב 40, 19/12/2026)
 * -------------------------------------------------------------------------------------
 * הבעיה: כל הודעה עם מספר נרשמה כתנועה. "האם אתה רואה שהיה לי הזמנה של 3085?" נרשם
 * כהכנסה של ₪3,085, ושאלות לא קיבלו תשובה.
 *
 * הפתרון:
 *  1. סינון זול (בלי AI): רק הודעה שנראית כמו שאלה ("?", האם/כמה/מה/תבדוק/יש לי...)
 *     או כמו תיקון (תתקן/טעות/זה לא/תעביר...) עוברת הלאה. "50 קפה" לא נוגע כאן בכלל.
 *  2. לבעלים: ה-AI מקבל את התנועות של החודש והחודש הקודם + ההזמנות האחרונות, ומחליט:
 *       question → עונה מתוך הנתונים, לא רושם כלום
 *       correct  → מתקן שורה קיימת (רק אם הסכום זהה, השורה ברשימה והקטגוריה קיימת אצלך)
 *       record   → ממשיך לרישום הרגיל
 *  3. למשתמשים רגילים: שאלה לא נרשמת כתנועה; מקבלים הפניה ל"סיכום".
 * בדיקה: KFL_ASK_SELFTEST (לא כותב לגיליון).
 * ===================================================================================== */

var _KFL_ASK_CMDS_ = /^(סיכום|עזרה|help|מחק|ביטול|בטל|תפריט|menu|דוח|סטטוס|הגדרות|כן|לא|אישור)\s*$/i;

function _kflAskIsQuestion_(t) {
  var s = String(t || '').trim();
  if (s.length < 4 || _KFL_ASK_CMDS_.test(s)) return false;
  if (/[?？]/.test(s)) return true;
  // סבב 42: with an amount and no "?", only an unmistakable question counts —
  // "יש לי קנס 250", "היה לי טסט 1100", "איפה אכלנו 240" are expenses.
  if (/\d/.test(s)) return /^(האם|כמה (?:הוצאתי|הוצאנו|שילמתי|שילמנו|נשאר|יש לי|יש לנו|נכנס|קיבלתי|עלה לי|עלו לי|כסף)|תראה לי|תבדוק|בדוק|תגיד לי|תסכם|הראה|מה היתרה|מה המצב|how much|did |show |check )/i.test(s);
  return /^(האם|כמה|מה |מהו|מהי|מה ה|מה היה|איפה|מתי|למה|איך|תראה לי|תבדוק|בדוק|תגיד לי|תסכם|יש לי|היה לי|רואה|הראה|how |what |did |show |check )/i.test(s);
}
function _kflAskIsCorrection_(t) {
  var s = String(t || '');
  return /\d/.test(s) && /(תתקן|לתקן|טעות|תעדכן|לעדכן|מעדכן|זה לא|הוא לא|היא לא|לא הוצאה|לא הכנסה|תשנה|לשנות|שנה את|תעביר|להעביר|העבר את|במקום)/.test(s);
}

function _kflAskLLM_(sys, user, maxTok) {
  var P = PropertiesService.getScriptProperties(), gk = P.getProperty('GEMINI_API_KEY');
  if (gk) {
    var models = ['gemini-flash-lite-latest', 'gemini-flash-latest'];
    for (var i = 0; i < models.length; i++) {
      try {
        var r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + models[i] + ':generateContent?key=' + encodeURIComponent(gk), {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          payload: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: user }] }],
            generationConfig: i === 0 ? { temperature: 0.1, maxOutputTokens: 1500, responseMimeType: 'application/json' } : { temperature: 0.1, maxOutputTokens: 1500, responseMimeType: 'application/json', thinkingConfig: { thinkingBudget: 0 } } })
        });
        if (r.getResponseCode() === 200) {
          var b = JSON.parse(r.getContentText()), p = b.candidates && b.candidates[0] && b.candidates[0].content && b.candidates[0].content.parts;
          if (p && p[0] && p[0].text) return p[0].text;
        } else Logger.log('ask gemini ' + models[i] + ' ' + r.getResponseCode());
      } catch (_g) {}
    }
  }
  var ak = P.getProperty('ANTHROPIC_API_KEY');
  if (ak) {
    try {
      var a = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', { method: 'post', muteHttpExceptions: true,
        headers: { 'Content-Type': 'application/json', 'x-api-key': ak, 'anthropic-version': '2023-06-01' },
        payload: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: maxTok || 700, system: sys, messages: [{ role: 'user', content: user }] }) });
      if (a.getResponseCode() === 200) { var ab = JSON.parse(a.getContentText()); return (ab.content && ab.content[0] && ab.content[0].text) || null; }
      Logger.log('ask anthropic ' + a.getResponseCode());
    } catch (_a) {}
  }
  return null;
}

// Owner data for the model: recent ledger rows (id = sheet row) + recent orders.
function _kflAskOwnerData_() {
  var ss = _kflBizSs_(), tz = 'Asia/Jerusalem', now = new Date();
  var thisM = Utilities.formatDate(now, tz, 'yyyy-MM');
  var prev = new Date(now.getFullYear(), now.getMonth() - 1, 15), prevM = Utilities.formatDate(prev, tz, 'yyyy-MM');
  var out = { month: thisM, prevMonth: prevM, rows: [], orders: [] };
  var sh = ss.getSheetByName('תנועות'), lr = sh.getLastRow(), n = Math.min(1500, lr - 1);
  var v = sh.getRange(lr - n + 1, 1, n, 8).getValues(), vd = sh.getRange(lr - n + 1, 2, n, 1).getDisplayValues();
  for (var i = 0; i < v.length; i++) {
    var m = String(vd[i][0] || '').trim();
    if (m !== thisM && m !== prevM) continue;
    var d = v[i][0] instanceof Date ? Utilities.formatDate(v[i][0], tz, 'dd/MM') : String(v[i][0]).slice(0, 10);
    var inc = v[i][7] === false || String(v[i][7]).toUpperCase() === 'FALSE';
    out.rows.push({ id: lr - n + 1 + i, d: d, m: m, a: Number(v[i][2]) || 0, c: String(v[i][3] || ''), e: String(v[i][4] || ''), f: String(v[i][5] || '').slice(0, 50), inc: inc });
  }
  if (out.rows.length > 450) out.rows = out.rows.slice(out.rows.length - 450);
  out.totals = {};
  out.rows.forEach(function (r) { var k = r.m + '|' + r.c + ' › ' + r.e + '|' + (r.inc ? 'income' : 'expense'); out.totals[k] = Math.round(((out.totals[k] || 0) + r.a) * 100) / 100; });
  try {
    var os = ss.getSheetByName('הזמנות');
    if (os) {
      var olr = os.getLastRow(), on = Math.min(300, olr - 1), ov = os.getRange(olr - on + 1, 1, on, 12).getValues(), ovd = os.getRange(olr - on + 1, 2, on, 1).getDisplayValues();
      for (var j = 0; j < ov.length; j++) {
        if (!ov[j][0]) continue;
        var od = ov[j][0] instanceof Date ? Utilities.formatDate(ov[j][0], tz, 'dd/MM/yyyy') : String(ov[j][0]);
        out.orders.push({ d: od, m: String(ovd[j][0] || '').trim(), who: String(ov[j][2] || '').slice(0, 30), what: String(ov[j][3] || '').slice(0, 30), cost: ov[j][5], price: ov[j][6], st: String(ov[j][11] || '') });
      }
      out.orders = out.orders.slice(-40);
    }
  } catch (_o) {}
  return out;
}

// -> { intent, answer, row, category, subcategory } or null. Pure: no sheet writes.
function _kflAskDecide_(text, data, llm, taxRows) {
  var pairs = (taxRows || []).slice(0, 120).map(function (r) { return r.c + ' › ' + r.e; });
  var sys = 'You are the brain of a Hebrew WhatsApp money bot for an Israeli user. You see THEIR real data below. ' +
    'Decide what the message means:\n' +
    '- "question": the user asks about their money/data (did X happen, how much, what is in a category, totals). Answer it from the data ONLY, in natural Hebrew, short (max ~6 lines), with exact numbers, dates and where it is recorded. If something looks wrong (e.g. an order filed under a different month, a duplicate), say so plainly. Never invent data.\n' +
    '- "correct": the user says an EXISTING row is wrong and asks to change its category. Give "row" (id from ROWS with the same amount) and the new "category" and "subcategory" chosen ONLY from ALLOWED PAIRS, plus a short Hebrew "answer" saying what you changed.\n' +
    '- "record": the user reports a NEW expense/income to log (even if phrased casually, or clarifying that something is a one-off payment). Then answer can be empty.\n' +
    'For sums ALWAYS use the TOTALS table (exact, computed by code); never add numbers yourself. Orders count in their "month counted" column: if it differs from the order date, say so. If an order amount also appears as an income row in ROWS, warn that it may be counted twice.\n' +
    'Return ONLY JSON: {"intent":"question|correct|record","answer":"...","row":0,"category":"","subcategory":""}';
  var user = 'TODAY MONTH: ' + data.month + ' (previous: ' + data.prevMonth + ')\n\nROWS (id|date|month|amount|category|subcategory|detail|income?):\n' +
    data.rows.map(function (r) { return r.id + '|' + r.d + '|' + r.m + '|' + r.a + '|' + r.c + '|' + r.e + '|' + r.f + '|' + (r.inc ? 'income' : 'expense'); }).join('\n') +
    '\n\nTOTALS (month|category › subcategory|type|sum):\n' + Object.keys(data.totals || {}).map(function (k) { return k + '|' + data.totals[k]; }).join('\n') +
    '\n\nRECENT ORDERS of the photo-printing business (date|month counted|customer|item|cost|price|status):\n' +
    (data.orders.length ? data.orders.map(function (o) { return o.d + '|' + o.m + '|' + o.who + '|' + o.what + '|' + o.cost + '|' + o.price + '|' + o.st; }).join('\n') : '(none)') +
    '\n\nALLOWED PAIRS for corrections:\n' + pairs.join('\n') +
    '\n\nMESSAGE: "' + String(text).slice(0, 400).replace(/"/g, "'") + '"';
  var txt = llm(sys, user, 1500);
  if (!txt) return null;
  var mm = /\{[\s\S]*\}/.exec(String(txt));
  if (!mm) { Logger.log('ask: no json in ' + String(txt).slice(0, 200)); return null; }
  var j; try { j = JSON.parse(mm[0]); } catch (_) { Logger.log('ask: bad json ' + String(txt).slice(0, 200)); return null; }
  var intent = String(j.intent || '');
  if (['question', 'correct', 'record'].indexOf(intent) < 0) return null;
  return { intent: intent, answer: String(j.answer || '').slice(0, 1500), row: Number(j.row) || 0, category: String(j.category || ''), subcategory: String(j.subcategory || '') };
}

// Validate a correction against the data the model saw. -> row object or null.
function _kflAskCheckCorrection_(dec, text, data, taxRows) {
  if (!dec || dec.intent !== 'correct' || !dec.row) return null;
  var row = null; data.rows.forEach(function (r) { if (r.id === dec.row) row = r; });
  if (!row) return null;
  var amounts = (String(text).match(/\d[\d,]*(\.\d+)?/g) || []).map(function (x) { return Number(x.replace(/,/g, '')); });
  if (amounts.indexOf(row.a) < 0) return null;
  var ok = (taxRows || []).some(function (p) { return p.c === dec.category && p.e === dec.subcategory; });
  return ok ? row : null;
}

// Hook: called from doPost before commands / router / expense parsing.
// סבב 42: a plan / reminder / budget wish is not money that was spent.
// Returns 'reminder' | 'budget' | 'plan' | null. Conservative: past-tense
// purchases ("קניתי", "שילמתי") never match.
function _kflAskPlanKind_(t) {
  var s = String(t || '').trim();
  if (!s || /^(?:יעד\s+תקציב|תזכורת\s+\S+\s|תזכורות$|budget\s)/i.test(s)) return null; // real commands
  if (/(?:^|\s)(?:קניתי|קנינו|שילמתי|שילמנו|הוצאתי|הזמנתי|נכנס|קיבלתי)(?:\s|$)/.test(s)) return null;
  if (/^(?:תזכיר|תזכירי|תזכרו|תזכור|remind me)|(?:^|\s)תזכיר לי(?:\s|$)/i.test(s)) return 'reminder';
  if (/תקציב/.test(s) && /(?:רוצה|לקבוע|תקבע|קבע|להגדיר|תגדיר|שים|יהיה|של\s*₪?\d)/.test(s)) return 'budget';
  if (/^(?:אולי|אני מתכנן|אני מתכננת|מתכנן ל|מתכננת ל|אני אקנה|אקנה|נקנה|אני רוצה לקנות|רוצה לקנות|אני צריך לשלם|אני צריכה לשלם|צריך לשלם|צריכה לשלם|אצטרך|אשלם|נשלם|בשבוע הבא|בחודש הבא|בשנה הבאה|כמה עולה|כמה יעלה|כמה זה עולה|הצעת מחיר)(?:\s|$)/.test(s)) return 'plan';
  return null;
}

function _kflIntentIntercept_(fromPhone, text) {
  var planKind = _kflAskPlanKind_(text);
  if (planKind === 'reminder') return { handled: true, reply: 'לא רשמתי את זה כהוצאה 🙂\nלתזכורת תשלום כתוב: תזכורת 10/1 חשמל 450\nלרשימת התזכורות: תזכורות' };
  if (planKind === 'budget') return { handled: true, reply: 'לא רשמתי את זה כהוצאה 🙂\nלקביעת תקציב כתוב: יעד תקציב אוכל = 2000\nלראות תקציבים: תקציב' };
  if (planKind === 'plan') return { handled: true, reply: 'נשמע כמו תכנון ולא הוצאה שכבר שולמה, אז לא רשמתי 🙂\nכשזה ישולם, כתוב סכום ותיאור, למשל: טלוויזיה 2500\nרוצה תזכורת? כתוב: תזכורת 10/1 רכב 3000' };
  var isQ = _kflAskIsQuestion_(text), isC = _kflAskIsCorrection_(text);
  if (!isQ && !isC) return null;
  var owner = (typeof _isOwnerPhone_ === 'function') && _isOwnerPhone_(fromPhone);
  if (!owner) {
    if (!isQ) return null; // tenants: corrections go through the normal flow / change-category button
    return { handled: true, reply: 'נראה שזו שאלה, ולכן לא רשמתי אותה כהוצאה 🙂\nלמצב החודש כתוב "סיכום". לרישום הוצאה כתוב סכום ותיאור, למשל: 50 קפה.' };
  }
  var data = _kflAskOwnerData_(), tax = (typeof _kflSoTaxonomy_ === 'function') ? _kflSoTaxonomy_().rows : [];
  var dec = _kflAskDecide_(text, data, _kflAskLLM_, tax);
  if (!dec) {
    if (isQ) return { handled: true, reply: 'לא הצלחתי לענות כרגע (שירות ה-AI לא זמין), ולא רשמתי את זה כתנועה. נסה שוב בעוד דקה, או כתוב "סיכום".' };
    return null;
  }
  console.log('intent: "' + String(text).slice(0, 60) + '" -> ' + dec.intent + (dec.row ? ' row ' + dec.row : ''));
  if (dec.intent === 'record') return null;
  if (dec.intent === 'question') return { handled: true, reply: dec.answer || 'לא מצאתי תשובה בנתונים.' };
  var row = _kflAskCheckCorrection_(dec, text, data, tax);
  if (!row) return { handled: true, reply: (dec.answer ? dec.answer + '\n\n' : '') + 'לא שיניתי כלום כי לא מצאתי בוודאות שורה אחת עם הסכום הזה. אפשר ללחוץ "שנה קטגוריה" על ההודעה של ההוצאה.' };
  var sh = _kflBizSs_().getSheetByName('תנועות');
  var pair = null; tax.forEach(function (p) { if (p.c === dec.category && p.e === dec.subcategory) pair = p; });
  sh.getRange(row.id, 4, 1, 2).setValues([[dec.category, dec.subcategory]]);
  if (pair && pair.inc !== row.inc) sh.getRange(row.id, 8).setValue(!pair.inc);
  return { handled: true, reply: '✏️ עודכן: ₪' + row.a + ' (' + row.f + ', ' + row.d + ')\nמ: ' + row.c + ' › ' + row.e + '\nל: ' + dec.category + ' › ' + dec.subcategory };
}

function KFL_ASK_SELFTEST() {
  var data = _kflAskOwnerData_(), tax = _kflSoTaxonomy_().rows, out = ['rows ' + data.rows.length + ', orders ' + data.orders.length];
  ['האם אתה רואה שהיה לי גם הזמנה החודש של תמונה בסך 3085 בערך?', 'כמה הוצאתי על אוכל בחוץ החודש?', '50 קפה', 'קניתי נעליים ב-300?'].forEach(function (t) {
    var flagged = _kflAskIsQuestion_(t) || _kflAskIsCorrection_(t);
    if (!flagged) { out.push(t + ' -> not flagged (normal flow)'); return; }
    var d = _kflAskDecide_(t, data, _kflAskLLM_, tax);
    out.push(t + ' -> ' + (d ? d.intent + ': ' + d.answer.replace(/\n/g, ' / ').slice(0, 300) : 'null'));
  });
  var s = out.join('\n'); Logger.log(s); return s;
}
