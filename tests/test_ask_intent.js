// Intent layer (bot/ZZ_KFL_ASK.gs): questions are answered, not recorded; corrections only
// touch one verified row; plain expenses never reach the AI.
const fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'bot', 'ZZ_KFL_ASK.gs'), 'utf8');
const ctx = { Logger: { log() {} }, console: { log() {} }, _isOwnerPhone_: p => p === 'owner' };
const api = new Function(...Object.keys(ctx), code + '\nreturn { q: _kflAskIsQuestion_, c: _kflAskIsCorrection_, decide: _kflAskDecide_, check: _kflAskCheckCorrection_, hook: _kflIntentIntercept_, plan: _kflAskPlanKind_ };')(...Object.values(ctx));
let n = 0, fail = 0; const ok = (c, m) => { n++; if (!c) { fail++; console.log('FAIL', m); } };
['האם אתה רואה שהיה לי גם הזמנה החודש של תמונה בסך 3085 בערך?', 'כמה הוצאתי על אוכל החודש', 'תבדוק אם נכנס תשלום מלקוח', 'did I pay netflix?'].forEach(t => ok(api.q(t), 'question: ' + t));
['50 קפה', 'סופר 230', 'סיכום', 'כן', 'עסק 35 שיווק', 'BTAE render 1'].forEach(t => ok(!api.q(t) && !api.c(t), 'plain: ' + t));
ok(api.c('ה 140 אוכל לבית הוא לא הוצאה קבועה'), 'correction flagged');
const data = { month: '2026-12', prevMonth: '2026-11', rows: [{ id: 50, d: '19/12', m: '2026-12', a: 140, c: 'הוצאות קבועות', e: 'בית', f: 'סופר', inc: false }], orders: [] };
const tax = [{ c: 'אוכל', e: 'אוכל לבית', inc: false }, { c: 'הוצאות קבועות', e: 'בית', inc: false }];
const llm = o => () => JSON.stringify(o);
let d = api.decide('x?', data, llm({ intent: 'question', answer: 'כן' }), tax); ok(d && d.intent === 'question' && d.answer === 'כן', 'question decision');
ok(api.decide('x', data, () => 'nonsense', tax) === null, 'garbage -> null');
ok(api.decide('x', data, llm({ intent: 'delete_all' }), tax) === null, 'unknown intent rejected');
d = { intent: 'correct', row: 50, category: 'אוכל', subcategory: 'אוכל לבית' };
ok(api.check(d, 'ה 140 זה לא בית', data, tax), 'valid correction');
ok(!api.check(d, 'ה 150 זה לא בית', data, tax), 'amount must match');
ok(!api.check(Object.assign({}, d, { row: 99 }), 'ה 140', data, tax), 'row must be in data');
ok(!api.check(Object.assign({}, d, { category: 'חדש' }), 'ה 140', data, tax), 'pair must exist');
const t = api.hook('tenant', 'כמה הוצאתי החודש?'); ok(t && t.handled && !/₪\d/.test(t.reply), 'tenant question not recorded');
ok(api.hook('tenant', '50 קפה') === null, 'tenant expense untouched');
[['תזכיר לי לשלם חשמל ב-10 לחודש','reminder'],['אני רוצה תקציב של 2000 לאוכל','budget'],['אולי אקנה טלוויזיה ב-2500','plan'],['בשבוע הבא אני צריך לשלם 3000 על הרכב','plan'],['כמה עולה מנוי לחדר כושר','plan']].forEach(([t,k]) => ok(api.plan(t) === k, 'plan ' + k + ': ' + t));
['קניתי טלוויזיה 2500', 'יעד תקציב אוכל = 2000', 'תזכורת 15/6 חשמל 450', 'שילמתי 3000 על הרכב', '50 קפה', 'תקציב', 'אתמול דלק 200'].forEach(t => ok(api.plan(t) === null, 'not plan: ' + t));
ok(api.hook('tenant', 'אולי אקנה טלוויזיה ב-2500').handled, 'tenant plan not recorded');
console.log(`ask intent: ${n - fail}/${n} passed`); if (fail) process.exit(1);
