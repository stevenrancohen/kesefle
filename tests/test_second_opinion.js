// Second opinion (bot/ZZ_KFL_SECOND_OPINION.gs): generic keyword results get re-filed
// into the user's own ledger rows, from exact memory or an AI pick limited to those rows.
const fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'bot', 'ZZ_KFL_SECOND_OPINION.gs'), 'utf8');
const store = {};
const ctx = {
  CacheService: { getScriptCache: () => ({ get: k => store[k] || null, put: (k, v) => { store[k] = v; } }) },
  Utilities: { formatDate: () => '20261219', base64EncodeWebSafe: b => Buffer.from(b).toString('base64'), computeDigest: (a, s) => Buffer.from(String(s)), DigestAlgorithm: {}, Charset: {} },
  Logger: { log() {} }, console: { log() {} }, PropertiesService: null, UrlFetchApp: null, __kflSpecialSuspended: 0
};
const api = new Function(...Object.keys(ctx), code + '\nreturn { decide: _kflSoDecide_, weak: _kflSoIsWeak_, so: _kflSecondOpinion_, setTax: function(t){ _kflSoTaxonomy_ = function(){ return t; }; }, setLLM: function(f){ _kflSoLLM_ = f; }, setSusp: function(n){ __kflSpecialSuspended = n; } };')(...Object.values(ctx));
const tax = { rows: [
  { c: 'אוכל', e: 'אוכל בחוץ', n: 150, inc: false }, { c: 'עסק', e: 'הוצאות תפעוליות', n: 6, inc: false },
  { c: 'BTAE', e: 'CI ופיתוח', n: 8, inc: false }, { c: 'הוצאות קבועות', e: 'אפליקציות', n: 47, inc: false },
  { c: 'הכנסות', e: 'שונות (הכנסות)', n: 11, inc: true }, { c: 'שונות ואחרים', e: 'שונות', n: 19, inc: false } ],
  ex: [{ t: 'gitlab הוצאה של BTAE', k: 'BTAE|CI ופיתוח' }, { t: 'spotify', k: 'הוצאות קבועות|אפליקציות' }, { t: 'משהו', k: 'שונות ואחרים|שונות' }] };
let n = 0, fail = 0; const ok = (c, m) => { n++; if (!c) { fail++; console.log('FAIL', m); } };
ok(api.weak({ category: 'עסק', subcategory: 'הוצאות תפעוליות' }), 'ops is weak');
ok(!api.weak({ category: 'שונות ואחרים', subcategory: "ציוד מחשבי וגדג'טים" }), 'specific misc row is not weak');
ok(!api.weak({ category: 'BTAE', subcategory: 'CI ופיתוח' }), 'business row not weak');
// exact memory, no AI needed
let d = api.decide('spotify 20', { category: 'עסק', subcategory: '' }, tax, null);
ok(d && d.e === 'אפליקציות' && d.why === 'memory', 'memory hit ' + JSON.stringify(d));
ok(api.decide('משהו 5', {}, tax, null) === null, 'memory to a weak row is ignored');
// AI pick limited to the user's rows
const llm = (id, conf) => () => JSON.stringify({ id, confidence: conf });
d = api.decide('github actions 20', {}, tax, llm(3, 0.9)); ok(d && d.c === 'BTAE' && d.e === 'CI ופיתוח', 'ai pick');
ok(api.decide('github actions 20', {}, tax, llm(3, 0.5)) === null, 'low confidence rejected');
ok(api.decide('x 1', {}, tax, llm(99, 0.99)) === null, 'unknown id rejected');
ok(api.decide('x 1', {}, tax, llm(2, 0.99)) === null, 'generic row from AI rejected');
ok(api.decide('x 1', {}, tax, () => 'garbage') === null, 'garbage reply rejected');
d = api.decide('קיבלתי החזר 50', {}, tax, llm(5, 0.9)); ok(d && d.inc === true, 'income row carries income flag');
// hook behaviour
api.setTax(tax); api.setLLM(llm(4, 0.95));
let m = { category: 'עסק', subcategory: 'הוצאות תפעוליות' };
ok(api.so('notion 40', m, false) === false && m.e !== 'x' && m.subcategory === 'אפליקציות', 'hook rewrites matched');
m = { category: 'אוכל', subcategory: 'אוכל בחוץ' }; ok(api.so('pizza 50', m, false) === null, 'strong result untouched');
m = { category: 'עסק', subcategory: '' }; ok(api.so('salary 9000', m, true) === null, 'income path untouched');
api.setSusp(1); m = { category: 'עסק', subcategory: '' }; ok(api.so('zzz 3', m, false) === null, 'tenants untouched'); api.setSusp(0);
console.log(`second opinion: ${n - fail}/${n} passed`); if (fail) process.exit(1);
