// סבב 42: amounts users really write — each line must book exactly these amounts.
const { replay } = require('../bot/bot-replay.js');
const cases = [
  ['קפה 12 מאפה 18', [12, 18]], ['קפה 12 ומאפה 22', [12, 22]], ['סופר 200 דלק 150', [200, 150]],
  ['אייפון 15 4200', [4200]], ['playstation 5 2300', [2300]], ['יום הולדת 40 לאבא 300', [300]],
  ['אוטובוס קו 480 לירושלים 16', [16]], ['מסעדה ב19:30 220', [220]], ['סופר 13:45 189', [189]],
  ['שווארמה 2 מנות 70', [70]], ['קניתי 3 חולצות 240', [240]], ['2 קפה 30', [30]], ['10 ביצים 22', [22]],
  ['ויטמין D 3 בקבוקים 120', [120]], ['קפה ל-2 אנשים 30', [30]], ['חנייה 3 שעות 24', [24]],
  ['הזמנה #4821 אמזון 230', [230]], ['חשבונית 2026/1234 מחשב 3500', [3500]],
  ['מאה שקל קפה', [100]], ['חמישים שקל דלק', [50]], ['מאה וחמישים סופר', [150]], ['שלוש מאות ועשרים מוסך', [320]],
  ['דלק 1,250', [1250]], ['ספה 4,999.90', [4999.9]], ['050-1234567 שיחה 30', [30]], ['קפה 12', [12]],
];
let n = 0, fail = 0;
for (const [msg, want] of cases) {
  n++;
  const items = (replay(msg).decisions.amountMatch || {}).items || [];
  const got = items.map(i => i.amount);
  if (JSON.stringify(got) !== JSON.stringify(want)) { fail++; console.log('FAIL', msg, 'got', got, 'want', want); }
}
const sep = replay('קפה 12 מאפה 18').decisions.amountMatch.items.map(i => i.description);
n++; if (sep[0] !== 'קפה' || sep[1] !== 'מאפה') { fail++; console.log('FAIL separate descriptions', sep); }
// income / expense sign traps found by the fuzz rounds
for (const [msg, inc] of [['120 שכר דירה', false], ['4500 שכר דירה', false], ['3000 שכר לימוד', false], ['12000 משכורת', true], ['9000 שכר', true],
  ['150 הכנסה', true], ['הכנסה 150', true], ['טיפ 20', false], ['קיבלתי טיפ 200', true], ['שכר דירה שקיבלתי 5200', true], ['הזמנה מאמזון 150', false]]) {
  n++; const p = replay(msg).predicted_target || {};
  if (p.isIncome !== inc) { fail++; console.log('FAIL sign', msg, 'got', p.isIncome, 'want', inc); }
}
console.log(`amount fuzz: ${n - fail}/${n} passed`); if (fail) process.exit(1);
