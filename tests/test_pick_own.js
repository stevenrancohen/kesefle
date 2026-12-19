// סבב 41 (bot/ZZ_KFL_PICK_OWN.gs): owner picker uses his own rows; amount-only asks "על מה?".
const fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'bot', 'ZZ_KFL_PICK_OWN.gs'), 'utf8');
const store = {};
const ctx = {
  Logger: { log() {} },
  _isOwnerPhone_: p => p === 'owner',
  _kflSoTaxonomy_: () => ({ rows: [
    { c: 'אוכל', e: 'אוכל בחוץ', n: 40, inc: false }, { c: 'עסק', e: 'מחזור', n: 30, inc: true },
    { c: 'BTAE', e: 'שרתים ואחסון', n: 20, inc: false }, { c: 'תחבורה', e: 'מונית', n: 9, inc: false },
    { c: 'אוכל', e: 'אוכל לבית', n: 8, inc: false }, { c: 'sato', e: 'טלגרם ומנויים', n: 3, inc: false },
    { c: 'בלתי מזוהה', e: 'שונות', n: 2, inc: false }, { c: 'עסק מוזיקה', e: 'הפצה', n: 1, inc: false }] }),
  _KFL_FULL_PICK_OPTIONS_: () => Array.from({ length: 46 }, (_, i) => ({ c: 'g' + i, s: 's' + i })),
  _kflAskIsQuestion_: t => /\?$|^כמה/.test(t),
  CacheService: { getScriptCache: () => ({ get: k => store[k] || null, put: (k, v) => { store[k] = v; }, remove: k => { delete store[k]; } }) },
};
const api = new Function(...Object.keys(ctx), code + '\nreturn { opts: _kflPickOptionsFor_, preds: _kflPickPredictionsFor_, list: _kflPickTextList_, only: _kflIsAmountOnly_, ask: _kflAmtOnlyAsk_, follow: _kflAmtFollowup_ };')(...Object.values(ctx));
let n = 0, fail = 0; const ok = (c, m) => { n++; if (!c) { fail++; console.log('FAIL', m); } };
const o = api.opts('owner');
ok(o.length === 6, 'owner gets 6 own expense rows, got ' + o.length);
ok(!o.some(x => x.c === 'עסק' && x.s === 'מחזור'), 'income rows excluded');
ok(!o.some(x => x.c === 'בלתי מזוהה'), 'unidentified excluded');
ok(o[0].c === 'אוכל' && o[0].s === 'אוכל בחוץ', 'most used first');
ok(api.opts('tenant').length === 46, 'tenant keeps generic list');
const p = api.preds('owner', [{ category: 'דיור', subcategory: 'שכר דירה' }, { category: 'BTAE', subcategory: 'שרתים ואחסון' }], 4, o);
ok(p.length === 4 && p[0].category === 'BTAE', 'own prediction kept first, generic dropped');
ok(p.every(x => o.some(y => y.c === x.category && y.s === x.subcategory)), 'all predictions are own rows');
const tp = [{ category: 'דיור', subcategory: 'שכר דירה' }];
ok(api.preds('tenant', tp, 4) === tp, 'tenant predictions untouched');
ok(/^📋/.test(api.list(o)) && api.list(o).includes('6. עסק מוזיקה / הפצה'), 'numbered list matches opts');
['50', '₪50', '50 ש"ח', '50 שקל', ' 120 ', 'ללא פירוט'].forEach(t => ok(api.only(t), 'amount only: ' + t));
['קפה', 'gitlab', 'סופר רמי לוי', 'BTAE render'].forEach(t => ok(!api.only(t), 'has words: ' + t));
ok(api.ask({ description: 'קפה', amount: 18 }, 'owner') === null, 'normal expense not asked');
ok(/על מה ה-₪50/.test(api.ask({ description: '50', amount: 50 }, 'owner')), 'asks על מה');
let f = api.follow('owner', 'קפה'); ok(f && f.text === 'קפה 50', 'follow-up joins amount');
ok(api.follow('owner', 'קפה') === null, 'pending cleared after use');
api.ask({ description: '50', amount: 50 }, 'owner');
f = api.follow('owner', 'ביטול'); ok(f && /בוטל/.test(f.reply), 'cancel');
api.ask({ description: '50', amount: 50 }, 'owner');
ok(api.follow('owner', 'כמה הוצאתי?') === null, 'question passes through');
ok(api.follow('owner', '30 דלק') === null && api.follow('owner', 'דלק') === null, 'new expense with digits clears pending');
console.log(`pick own: ${n - fail}/${n} passed`); if (fail) process.exit(1);
