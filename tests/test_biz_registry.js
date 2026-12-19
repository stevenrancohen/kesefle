// Business router (bot/ZZ_KFL_BIZ_REGISTRY.gs): messages that name an owner business tab
// (BTAE, sato, any future tab) land on that tab's row. Loads the real .gs source.
const fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'bot', 'ZZ_KFL_BIZ_REGISTRY.gs'), 'utf8');
const reg = [
  { name: 'BTAE', aliases: ['BTAE'], subs: ['שרתים ואחסון','CI ופיתוח','מסד נתונים','נתוני שוק ו API','דומיינים ואימייל','כלי AI','סליקה ותשלומים','שיווק ואתר','כללי (BTAE)','הכנסות BTAE'], income: 'הכנסות BTAE', general: 'כללי (BTAE)' },
  { name: 'sato', aliases: ['sato'], subs: ['דומיין ואתר','שרתים ואחסון','טלגרם ומנויים','כלים ו API','פרסום ושיווק','עמלות ותשלומים','כללי (sato)','הכנסות sato'], income: 'הכנסות sato', general: 'כללי (sato)' }
];
const ctx = { CacheService: { getScriptCache: () => ({ get: () => JSON.stringify(reg), put() {}, remove() {} }) }, Logger: { log() {} }, __kflSpecialSuspended: 0 };
const fn = new Function(...Object.keys(ctx), code + '\nreturn { route: _kflBizRoute_, self: KFL_BIZ_SELFTEST, setSusp: function(n){ __kflSpecialSuspended = n; } };');
const api = fn(...Object.values(ctx));
let fail = 0, n = 0;
const ok = (c, msg) => { n++; if (!c) { fail++; console.log('FAIL', msg); } };
api.self().split('\n').slice(1).forEach(l => ok(l.startsWith('OK'), l));
[['BTAE github actions 20$', 'BTAE', 'CI ופיתוח'], ['sato פרסום בטלגרם 200', 'sato', 'פרסום ושיווק'],
 ['BTAE upstash redis 10', 'BTAE', 'מסד נתונים'], ['sato openai api 10', 'sato', 'כלים ו API'],
 ['BTAE שרתים ואחסון 50', 'BTAE', 'שרתים ואחסון'], ['btae vercel 20', 'BTAE', 'שרתים ואחסון']
].forEach(([m, c, s]) => { const o = { category: 'עסק' }; api.route(m, o, false); ok(o.category === c && o.subcategory === s, m + ' -> ' + o.category + '/' + o.subcategory); });
ok(api.route('satori 50', { category: 'x' }, false) === null, 'whole-word match only');
api.setSusp(1); ok(api.route('BTAE render 50', { category: 'עסק' }, false) === null, 'tenant: router off'); api.setSusp(0);
console.log(`biz registry: ${n - fail}/${n} passed`); if (fail) process.exit(1);
