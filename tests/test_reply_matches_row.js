// The single-item confirmation reply (and _saveLastExpense_) must use the exact matched
// object that was written to the sheet, after _resolveIsIncome_ routing (business tabs,
// second opinion), not a fresh matchCategorySmart call. Regression: "BTAE render 1" was
// written as BTAE / שרתים ואחסון but the reply said הוצאות קבועות.
const fs = require('fs'), path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'bot', 'ExpenseBot_FIXED.gs'), 'utf8');
const s = src.indexOf('function processExpense('), body = src.slice(s, s + 200000);
let n = 0, fail = 0; const ok = (c, m) => { n++; if (!c) { fail++; console.log('FAIL', m); } };
const decl = body.indexOf('var __kflWritten = null;'), set = body.indexOf('__kflWritten = matched;'),
  resolve = body.indexOf('var __isInc = _resolveIsIncome_(matched, item.segment'),
  reuse = body.indexOf('(parsed.items.length === 1 && __kflWritten) ? __kflWritten : matchCategorySmart(it.description, fromPhone)'),
  save = body.indexOf('_saveLastExpense_(fromPhone, sheet.getLastRow(), it, matched)');
ok(decl > 0, 'declared in processExpense');
ok(resolve > 0 && set > resolve, 'captured after routing');
ok(reuse > set, 'reply reuses the written object');
ok(save > reuse, 'last-expense record uses it too');
console.log(`reply matches row: ${n - fail}/${n} passed`); if (fail) process.exit(1);
