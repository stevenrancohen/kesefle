/* =====================================================================================
 * ZZ_KFL_SECOND_OPINION.gs — "דעה שנייה" לכל הודעה שסווגה למקום כללי (סבב 39, 19/12/2026)
 * -------------------------------------------------------------------------------------
 * הבעיה: מילות מפתח נותנות לפעמים תשובה "בטוחה" אבל כללית ("עסק / הוצאות תפעוליות",
 * "שונות"), וה-AI רץ רק כשאין שום התאמה — ועם רשימת קטגוריות קבועה שלא מכירה את
 * השורות והעסקים האמיתיים של המשתמש.
 *
 * הפתרון:
 *  1. ההיסטוריה של המשתמש היא הטקסונומיה: כל צמד (קטגוריה › תת-קטגוריה) שכבר קיים
 *     ב'תנועות', יחד עם שורות העסקים מהלשוניות, הם הרשימה היחידה שמותר לבחור ממנה.
 *  2. זיכרון מדויק (חינם): אם הודעה זהה כבר נרשמה בעבר — אותו מקום.
 *  3. AI (Gemini Flash-Lite → Gemini Flash → Claude Haiku): בוחר מספר שורה מהרשימה,
 *     עם דוגמאות דומות מההיסטוריה. מתקבל רק בביטחון ≥ 0.75 ורק לשורה שקיימת.
 *  4. מטמון 6 שעות לכל טקסט, ותקרה של 300 קריאות AI ביום.
 * פועל רק כשהתוצאה כללית ורק לבעלים (למשתמשים רגילים — בסבב הבא דרך האתר).
 * בדיקה: KFL_SO_SELFTEST (כותב רק ליומן).
 * ===================================================================================== */

var _KFL_SO_GENERIC_SUBS_ = ['', 'שונות', 'אחר', 'לא ברור', 'כללי', 'הוצאות תפעוליות'];
var _KFL_SO_MIN_CONF_ = 0.75;
var _KFL_SO_DAILY_CAP_ = 300;

function _kflSoNorm_(s) {
  return String(s || '').toLowerCase()
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/(ש"ח|ש״ח|שח|שקלים|שקל|₪|\$|nis|ils|usd|דולר|יורו|€)/g, ' ')
    .replace(/[0-9.,:;!?()\[\]"'״׳\-–—\/\\+*]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function _kflSoTokens_(s) {
  return _kflSoNorm_(s).split(' ').filter(function (w) { return w.length >= 2; }).map(function (w) {
    return w.length > 3 ? w.replace(/^(ו|ה|ב|ל|מ|ש|כ)/, '') : w;
  });
}

// Is the keyword result too generic to trust?
function _kflSoIsWeak_(m) {
  if (!m || typeof m !== 'object') return false;
  var c = String(m.category || '').trim(), s = String(m.subcategory || '').trim();
  if (!c || c === 'בלתי מזוהה') return true;
  return _KFL_SO_GENERIC_SUBS_.indexOf(s) >= 0;
}

// The owner's own ledger rows + examples, read from 'תנועות' (cached 6h).
function _kflSoTaxonomy_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('kfl_so_tax_v1');
  if (hit) { try { return JSON.parse(hit); } catch (_) {} }
  var tax = { rows: [], ex: [] };
  try {
    var sh = _kflBizSs_().getSheetByName('תנועות');
    var lr = sh.getLastRow(), n = Math.min(2000, lr - 1);
    if (n > 0) {
      var vals = sh.getRange(lr - n + 1, 1, n, 8).getValues(), idx = {}, seen = {};
      for (var i = vals.length - 1; i >= 0; i--) {
        var c = String(vals[i][3] || '').trim(), e = String(vals[i][4] || '').trim(), f = String(vals[i][5] || '').trim();
        if (!c || !e) continue;
        var inc = vals[i][7] === false || String(vals[i][7]).toUpperCase() === 'FALSE';
        var k = c + '|' + e;
        if (!idx[k]) { idx[k] = { c: c, e: e, n: 0, inc: inc }; tax.rows.push(idx[k]); }
        idx[k].n++;
        var nf = _kflSoNorm_(f);
        if (nf && !seen[nf] && tax.ex.length < 400) { seen[nf] = 1; tax.ex.push({ t: f.slice(0, 60), k: k }); }
      }
      // business tabs: rows that exist even if never used yet
      try {
        (_kflBizRegistry_() || []).forEach(function (b) {
          b.subs.forEach(function (s) {
            var kk = b.name + '|' + s;
            if (!idx[kk]) { idx[kk] = { c: b.name, e: s, n: 0, inc: s === b.income }; tax.rows.push(idx[kk]); }
          });
        });
      } catch (_r) {}
    }
  } catch (e) { Logger.log('so taxonomy err: ' + e.message); }
  tax.rows.sort(function (a, b) { return b.n - a.n; });
  try { cache.put('kfl_so_tax_v1', JSON.stringify(tax), 6 * 3600); } catch (_) {}
  return tax;
}

function _kflSoLLM_(sys, user) {
  var P = PropertiesService.getScriptProperties();
  var gk = P.getProperty('GEMINI_API_KEY');
  if (gk) {
    var models = ['gemini-flash-lite-latest', 'gemini-flash-latest'];
    for (var i = 0; i < models.length; i++) {
      try {
        var r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + models[i] + ':generateContent?key=' + encodeURIComponent(gk), {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          payload: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: 'user', parts: [{ text: user }] }],
            generationConfig: { temperature: 0, maxOutputTokens: 60, responseMimeType: 'application/json' } })
        });
        if (r.getResponseCode() === 200) {
          var b = JSON.parse(r.getContentText()), p = b.candidates && b.candidates[0] && b.candidates[0].content && b.candidates[0].content.parts;
          if (p && p[0] && p[0].text) return p[0].text;
        } else Logger.log('so gemini ' + models[i] + ' ' + r.getResponseCode());
      } catch (_g) {}
    }
  }
  var ak = P.getProperty('ANTHROPIC_API_KEY');
  if (ak) {
    try {
      var a = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', { method: 'post', muteHttpExceptions: true,
        headers: { 'Content-Type': 'application/json', 'x-api-key': ak, 'anthropic-version': '2023-06-01' },
        payload: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 60, system: sys, messages: [{ role: 'user', content: user }] }) });
      if (a.getResponseCode() === 200) { var ab = JSON.parse(a.getContentText()); return (ab.content && ab.content[0] && ab.content[0].text) || null; }
      Logger.log('so anthropic ' + a.getResponseCode());
    } catch (_a) {}
  }
  return null;
}

function _kflSoCapOk_() {
  try {
    var c = CacheService.getScriptCache(), k = 'kfl_so_n_' + Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyyMMdd');
    var n = Number(c.get(k) || 0); if (n >= _KFL_SO_DAILY_CAP_) return false;
    c.put(k, String(n + 1), 26 * 3600); return true;
  } catch (_) { return true; }
}

// -> {c, e, inc, why} or null. Pure decision; does not touch `matched`.
function _kflSoDecide_(rawText, matched, tax, llm) {
  if (!tax || !tax.rows || !tax.rows.length) return null;
  var byKey = {}; tax.rows.forEach(function (r) { byKey[r.c + '|' + r.e] = r; });
  var nt = _kflSoNorm_(rawText);
  if (!nt) return null;
  // 1) exact memory
  for (var i = 0; i < tax.ex.length; i++) {
    if (_kflSoNorm_(tax.ex[i].t) === nt) {
      var mr = byKey[tax.ex[i].k];
      if (mr && !_kflSoIsWeak_({ category: mr.c, subcategory: mr.e })) return { c: mr.c, e: mr.e, inc: mr.inc, why: 'memory' };
    }
  }
  if (!llm) return null;
  // 2) AI over the user's own rows
  var rows = tax.rows.slice(0, 120);
  var tok = _kflSoTokens_(rawText);
  var scored = tax.ex.map(function (x) {
    var tt = _kflSoTokens_(x.t), s = 0;
    tt.forEach(function (w) { if (tok.indexOf(w) >= 0) s++; });
    return { x: x, s: s };
  }).filter(function (o) { return o.s > 0; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 12);
  if (scored.length < 6) scored = scored.concat(tax.ex.slice(0, 6 - scored.length).map(function (x) { return { x: x }; }));
  var rowId = {}; rows.forEach(function (r, j) { rowId[r.c + '|' + r.e] = j + 1; });
  var sys = 'You file ONE money message from an Israeli user into exactly one row of THEIR OWN ledger. ' +
    'Rows are listed as "id. category › subcategory". Decide by meaning: vendor, tool, service, business name and words like ' +
    '"income/received" vs "paid/bought". A business name in the message (e.g. a company the user owns) means a row of that business. ' +
    'Prefer a specific row over generic rows (שונות / הוצאות תפעוליות / כללי). If nothing fits, use id 0. ' +
    'Answer ONLY JSON: {"id": <number>, "confidence": <0..1>}';
  var user = 'ROWS:\n' + rows.map(function (r, j) { return (j + 1) + '. ' + r.c + ' › ' + r.e + (r.inc ? ' (income)' : ''); }).join('\n') +
    '\n\nHOW THIS USER FILED SIMILAR MESSAGES:\n' + scored.map(function (o) { return '"' + o.x.t + '" → ' + (rowId[o.x.k] || 0); }).join('\n') +
    '\n\nKEYWORD GUESS (may be wrong): ' + (matched ? (matched.category || '') + ' › ' + (matched.subcategory || '') : '-') +
    '\nMESSAGE: "' + String(rawText).slice(0, 200).replace(/"/g, "'") + '"';
  var txt = llm(sys, user);
  if (!txt) return null;
  var m = /\{[\s\S]*?\}/.exec(String(txt));
  if (!m) return null;
  var j; try { j = JSON.parse(m[0]); } catch (_) { return null; }
  var id = Number(j.id), conf = Number(j.confidence);
  if (!(id >= 1 && id <= rows.length) || !(conf >= _KFL_SO_MIN_CONF_)) return null;
  var pick = rows[id - 1];
  if (_kflSoIsWeak_({ category: pick.c, subcategory: pick.e })) return null;
  return { c: pick.c, e: pick.e, inc: pick.inc, why: 'ai ' + conf };
}

// Hook (called from _resolveIsIncome_ after the business / music / ecom routes, for expenses).
function _kflSecondOpinion_(rawText, matched, coreIsInc) {
  if (coreIsInc === true || !_kflSoIsWeak_(matched)) return null;
  if (/(^|\s)(שונות|אחר|כללי|הוצאות תפעוליות)(\s|$)/.test(String(rawText || ''))) return null; // the user asked for a generic row
  if (typeof __kflSpecialSuspended !== 'undefined' && __kflSpecialSuspended > 0) return null; // tenants: next round
  var key = 'kfl_so_d_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, _kflSoNorm_(rawText), Utilities.Charset.UTF_8));
  var cache = CacheService.getScriptCache(), d = null, hit = cache.get(key);
  if (hit) { try { d = JSON.parse(hit); } catch (_) {} }
  else {
    d = _kflSoDecide_(rawText, matched, _kflSoTaxonomy_(), _kflSoCapOk_() ? _kflSoLLM_ : null);
    try { cache.put(key, JSON.stringify(d), 6 * 3600); } catch (_) {}
  }
  if (!d) return null;
  console.log('second opinion: "' + String(rawText).slice(0, 60) + '" ' + matched.category + '/' + matched.subcategory + ' -> ' + d.c + '/' + d.e + ' (' + d.why + ')');
  matched.category = d.c; matched.subcategory = d.e; matched.isIncome = !!d.inc;
  return !!d.inc;
}

function KFL_SO_SELFTEST() {
  var tax = _kflSoTaxonomy_(), out = ['rows: ' + tax.rows.length + ', examples: ' + tax.ex.length];
  ['70 gitlab', 'ארוחה עם לקוח 300', 'מנוי spotify 20', 'קורס פייתון 400', 'תיקון מזגן 450', 'מתנה לאמא 200',
   'עמלת העברה 15', 'נעליים 350', 'hetzner 18 שרת', 'פרסום באינסטגרם לחנות 120'].forEach(function (t) {
    var m = { category: 'עסק', subcategory: 'הוצאות תפעוליות' };
    var d = _kflSoDecide_(t, m, tax, _kflSoLLM_);
    out.push(t + ' -> ' + (d ? d.c + ' / ' + d.e + ' (' + d.why + ')' : 'no change'));
  });
  var s = out.join('\n'); Logger.log(s); return s;
}
