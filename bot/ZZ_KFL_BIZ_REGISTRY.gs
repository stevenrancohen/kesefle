/* =====================================================================================
 * ZZ_KFL_BIZ_REGISTRY.gs — ניתוב לכל עסק שיש לו לשונית בגיליון (סבב 38, 19/12/2026)
 * -------------------------------------------------------------------------------------
 * הבעיה: "70 gitlab הוצאה בעסק של BTAE" נרשם תחת עסק/הוצאות תפעוליות. היה ניתוב קשיח
 * רק ל"עסק מוזיקה" ול-"ecom"; sato ו-BTAE (ועסקים עתידיים) לא היו מוכרים לבוט.
 *
 * הפתרון: הבוט מגלה לבד את העסקים מהגיליון — כל לשונית שסוכמת מ'תנועות' לפי קטגוריה
 * מסוימת (עמודה D) היא עסק, והשורות שלה (עמודה A) הן תתי-הקטגוריות. הודעה שמזכירה את
 * שם העסק נרשמת אליו, ותת-הקטגוריה נבחרת לפי מילון מילות מפתח (gitlab → CI ופיתוח,
 * render → שרתים ואחסון, claude → כלי AI ...). עסק חדש = לשונית חדשה, בלי קוד.
 * הרשימה נשמרת במטמון 6 שעות. רענון מיידי: KFL_BIZ_REFRESH.
 *
 * רק לבעלים: למשתמשים רגילים (__kflSpecialSuspended) הנתב לא פועל — אצלם אין הלשוניות.
 * עסקים שכבר יש להם נתב משלהם (עסק / עסק מוזיקה / הוצאות ecom) נשארים כמו שהם.
 * בדיקה: KFL_BIZ_SELFTEST (כותב רק ליומן).
 * ===================================================================================== */

var _KFL_BIZ_SKIP_ = ['עסק', 'עסק מוזיקה', 'הוצאות ecom', 'הכנסות', 'אוכל', 'תחבורה', 'הוצאות קבועות', 'אישי'];

// keyword family -> [message regex, row-label regex]. Order = priority (specific first).
var _KFL_BIZ_FAMILIES_ = [
  [/stripe|paypal|פייפאל|nowpayments|btcpay|coinbase\s*commerce|creem|polar\.sh|(^|\s)polar(\s|$)|paddle|tranzila|טרנזילה|cardcom|קארדקום|payoneer|סליקה|עמל(ה|ות)|(^|\s)fees?(\s|$)/i, /סליקה|תשלומים|עמלות|payment/i],
  [/neon|supabase|mongo(db)?|postgres|mysql|redis|upstash|planetscale|firebase|turso|cockroach|database|מסד\s*נתונים|(^|\s)db(\s|$)/i, /מסד|database|(^|\s)db(\s|$)/i],
  [/spaceship|namecheap|godaddy|גודדי|porkbun|דומיי?ן|domain|google\s*workspace|workspace|zoho|(^|\s)e?-?mail|אימייל|מייל|(^|\s)ssl(\s|$)|dns/i, /דומיי?ן|אימייל|domain|mail/i],
  // advertising beats the platform it runs on ("sato פרסום בטלגרם 200" = marketing)
  [/פרסום|שיווק|קמפיין|ממומן|(^|\s)ads?(\s|$)|google\s*ads|meta\s*ads|קידום|influenc|משפיענ/i, /שיווק|פרסום|marketing/i],
  [/telegram|טלגרם|(^|\s)stars(\s|$)|כוכבים/i, /טלגרם|telegram/i],
  [/render(\.com)?|vercel|netlify|heroku|(^|\s)aws(\s|$)|amazon\s*web|ec2|(^|\s)s3(\s|$)|digital\s*ocean|digitalocean|hetzner|linode|hostinger|railway|fly\.io|cloud\s*run|(^|\s)gcp(\s|$)|azure|(^|\s)vps(\s|$)|שרת|שרתים|אחסון|hosting|server|cloudflare|kubernetes|k8s|docker/i, /שרת|אחסון|hosting|server/i],
  [/gitlab|github|bitbucket|circleci|travis|jenkins|ci\/cd|(^|\s)ci(\s|$)|pipeline|דקות\s*ci|דקות|minutes|cursor|copilot|jetbrains|webstorm|codex|sentry|datadog|פיתוח|(^|\s)dev(\s|$)|מתכנת|פרילנסר\s*פיתוח|upwork|fiverr/i, /(^|\s)CI(\s|$)|פיתוח|dev/i],
  [/claude|anthropic|openai|chatgpt|(^|\s)gpt|gemini|grok|xai|midjourney|elevenlabs|perplexity|kling|higgsfield|runway|suno|replicate|hugging\s*face|(^|\s)ai(\s|$)|בינה\s*מלאכותית/i, /(^|\s)AI(\s|$)|בינה/i],
  [/polygon\.io|polygon|finnhub|alpha\s*vantage|twelve\s*data|coingecko|coinmarketcap|cryptocompare|binance\s*api|(^|\s)api(\s|$)|market\s*data|נתוני\s*שוק|מחירי\s*מניות|tradingview/i, /API|נתוני\s*שוק/i],
  [/פרסום|שיווק|קמפיין|ממומן|(^|\s)ads?(\s|$)|facebook|פייסבוק|instagram|אינסטגרם|tiktok|טיקטוק|google\s*ads|meta\s*ads|seo|קידום|influenc|משפיענ|לנדינג|landing|אתר|website|wix|webflow|framer|canva|קנבה|logo|לוגו/i, /שיווק|פרסום|אתר|marketing/i],
  [/מנוי|subscription|tool|כלי|saas|notion|zapier|make\.com|slack|figma|linear|jira|1password/i, /כלים|מנויים|tools|API/i]
];

function _kflBizSs_() {
  if (typeof _kfl29SheetId_ === 'function') return SpreadsheetApp.openById(_kfl29SheetId_());
  return SpreadsheetApp.openById(SHEET_ID);
}

// -> [{ name, aliases:[...], subs:[...], income:'הכנסות X'|null, general:'כללי (X)'|null }]
function _kflBizDiscover_() {
  var ss = _kflBizSs_(), found = {};
  ss.getSheets().forEach(function (sh) {
    var lr = Math.min(sh.getLastRow(), 60), lc = Math.min(sh.getLastColumn(), 4);
    if (lr < 2 || lc < 3) return;
    if (String(sh.getRange(1, 1).getDisplayValue()).trim() === 'תאריך') return;
    var f = sh.getRange(1, 1, lr, lc).getFormulas(), v = sh.getRange(1, 1, lr, 1).getDisplayValues();
    for (var r = 0; r < lr; r++) {
      var cell = f[r][2] || f[r][3] || f[r][1] || '';
      var m = /'תנועות'!\$?D:\$?D\s*,\s*"([^"]+)"/.exec(cell);
      if (!m) continue;
      var name = m[1].trim();
      if (_KFL_BIZ_SKIP_.indexOf(name) >= 0) continue;
      var label = String(v[r][0] || '').trim();
      var e = /'תנועות'!\$?E:\$?E\s*,\s*"([^"]+)"/.exec(cell);
      if (!label && e) label = e[1];
      if (!label) continue;
      var b = found[name] || (found[name] = { name: name, aliases: [name], subs: [], income: null, general: null });
      if (sh.getName() !== name && b.aliases.indexOf(sh.getName()) < 0) b.aliases.push(sh.getName());
      if (b.subs.indexOf(label) < 0) b.subs.push(label);
      if (/הכנס/.test(label)) b.income = label;
      else if (/^כללי/.test(label)) b.general = label;
    }
  });
  return Object.keys(found).map(function (k) { return found[k]; });
}

function _kflBizRegistry_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('kfl_biz_registry_v1');
  if (hit) { try { return JSON.parse(hit); } catch (_) {} }
  var reg = [];
  try { reg = _kflBizDiscover_(); } catch (e) { Logger.log('biz discover err: ' + e.message); }
  try { cache.put('kfl_biz_registry_v1', JSON.stringify(reg), 6 * 3600); } catch (_) {}
  return reg;
}
function KFL_BIZ_REFRESH() {
  CacheService.getScriptCache().remove('kfl_biz_registry_v1');
  var reg = _kflBizRegistry_();
  var s = 'businesses: ' + reg.map(function (b) { return b.name + ' [' + b.subs.join(' | ') + ']'; }).join('  ;  ');
  Logger.log(s); return s;
}

function _kflBizEsc_(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// Business named in the message as a whole word (any case).
function _kflBizFind_(text, reg) {
  var s = String(text || '');
  for (var i = 0; i < reg.length; i++) {
    for (var j = 0; j < reg[i].aliases.length; j++) {
      var a = reg[i].aliases[j];
      if (new RegExp('(^|[^0-9A-Za-z\u0590-\u05FF])' + _kflBizEsc_(a) + '(?=$|[^0-9A-Za-z\u0590-\u05FF])', 'i').test(s)) return reg[i];
    }
  }
  return null;
}
// Pick the business row for an expense message.
function _kflBizPickSub_(biz, text) {
  var body = String(text || '');
  biz.aliases.forEach(function (a) { body = body.replace(new RegExp(_kflBizEsc_(a), 'gi'), ' '); });
  var exp = biz.subs.filter(function (l) { return l !== biz.income; });
  // 1) a row label written in the message ("BTAE שרתים ואחסון 50")
  for (var k = 0; k < exp.length; k++) if (body.indexOf(exp[k]) >= 0) return exp[k];
  // 2) keyword families
  for (var i = 0; i < _KFL_BIZ_FAMILIES_.length; i++) {
    if (!_KFL_BIZ_FAMILIES_[i][0].test(body)) continue;
    for (var j = 0; j < exp.length; j++) if (_KFL_BIZ_FAMILIES_[i][1].test(exp[j])) return exp[j];
  }
  return biz.general || exp[exp.length - 1] || biz.subs[0];
}

// Hook (called from _resolveIsIncome_ before the music / ecom routes).
function _kflBizRoute_(rawText, matched, coreIsInc) {
  if (!matched || typeof matched !== 'object') return null;
  if (typeof __kflSpecialSuspended !== 'undefined' && __kflSpecialSuspended > 0) return null; // tenants
  var reg = _kflBizRegistry_();
  if (!reg.length) return null;
  var s = String(rawText || '');
  var biz = _kflBizFind_(s, reg);
  if (!biz) {
    for (var q = 0; q < reg.length; q++) if (String(matched.category || '') === reg[q].name) { biz = reg[q]; break; }
  }
  if (!biz) return null;
  var inc = coreIsInc === true || /(^|\s)(הכנסה|הכנסות|נכנס|נכנסו|קיבלתי|שילמו\s*לי|שולם\s*לי|revenue|sales|payout|מכירה|מכירות|לקוח\s+שילם)(\s|$)/i.test(s);
  if (inc && biz.income && !/(^|\s)(הוצאה|הוצאות|שילמתי|קניתי|מנוי|עמלה)(\s|$)/.test(s)) {
    matched.category = biz.name; matched.subcategory = biz.income; matched.isIncome = true; return true;
  }
  matched.category = biz.name; matched.subcategory = _kflBizPickSub_(biz, s); matched.isIncome = false;
  return false;
}
// Normalizer guard: a business row stays exactly as written.
function _kflBizSubsFor_(category) {
  if (typeof __kflSpecialSuspended !== 'undefined' && __kflSpecialSuspended > 0) return null;
  var reg = _kflBizRegistry_();
  for (var i = 0; i < reg.length; i++) if (reg[i].name === category) return reg[i];
  return null;
}
// Router pre-clean: "עסק BTAE gitlab 70" must not fall into the photo-business picker.
function _kflBizClean_(text) {
  var s = String(text || '').trim(); if (!s) return null;
  if (/^\s*[1-4]\s*$/.test(s)) return null;
  if (typeof __kflSpecialSuspended !== 'undefined' && __kflSpecialSuspended > 0) return null;
  var reg; try { reg = _kflBizRegistry_(); } catch (_) { return null; }
  if (!reg.length || !_kflBizFind_(s, reg)) return null;
  return s.replace(/^(עסק|biz|business)\s*[:\-–—]?\s*/i, '').replace(/\s*[\-–—:]+\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function KFL_BIZ_SELFTEST() {
  var reg = _kflBizRegistry_(), out = ['registry: ' + reg.map(function (b) { return b.name; }).join(', ')];
  [['70 gitlab הוצאה בעסק של BTAE', 'BTAE', 'CI ופיתוח'], ['BTAE render 50', 'BTAE', 'שרתים ואחסון'],
   ['BTAE neon 20$', 'BTAE', 'מסד נתונים'], ['claude 590 BTAE', 'BTAE', 'כלי AI'], ['BTAE polygon api 29', 'BTAE', 'נתוני שוק ו API'],
   ['BTAE spaceship דומיין 40', 'BTAE', 'דומיינים ואימייל'], ['BTAE stripe עמלה 12', 'BTAE', 'סליקה ותשלומים'],
   ['BTAE פרסום פייסבוק 300', 'BTAE', 'שיווק ואתר'], ['BTAE 100', 'BTAE', 'כללי (BTAE)'], ['קיבלתי 2000 מלקוח BTAE', 'BTAE', 'הכנסות BTAE'],
   ['sato telegram 43', 'sato', 'טלגרם ומנויים'], ['sato render 25', 'sato', 'שרתים ואחסון'], ['sato דומיין 30', 'sato', 'דומיין ואתר'],
   ['sato nowpayments עמלה 5', 'sato', 'עמלות ותשלומים'], ['sato 50', 'sato', 'כללי (sato)'], ['סופר 120', null, null]
  ].forEach(function (t) {
    var m = { category: 'עסק', subcategory: '' }, r = _kflBizRoute_(t[0], m, false);
    var ok = t[1] === null ? r === null : (m.category === t[1] && m.subcategory === t[2]);
    out.push((ok ? 'OK   ' : 'FAIL ') + t[0] + ' -> ' + (r === null ? '(not a business)' : m.category + ' / ' + m.subcategory));
  });
  var s = out.join('\n'); Logger.log(s); return s;
}
