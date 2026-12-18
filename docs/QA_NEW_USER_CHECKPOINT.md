# Checkpoint: new-user QA (stopped 18/12 16:28)
Branch: qa/new-user-audit (NOT merged, NOT deployed)

## Done (local, tested)
- scripts/qa-new-user-sim.mjs: message -> real bot -> tenant row -> real SUMIFS
- lib/sheet-writer.js: no double count (subtraction), revenue row includes bot business income,
  business income -> מחזור, refund-to-customer -> ops cost, multi-label sub -> one row
- bot/ExpenseBot_FIXED.gs: income cues (K-P), received cancelled refund = income,
  multi-item "קפה 12 וסופר 250" keeps both, 9+ digit IDs and URLs are not amounts,
  normalizer mirrors sheet-writer
- tests updated: status filter, manual sync, taxonomy normalize (791/791)
- results: invisible 97->0, double 1930->0, wrong sign 310->249 (17k corpus), crashes 0

## Next
1. full `npm run gauntlet`
2. existing tenant sheets: formula repair for בית/ליים rows + revenue row (via sync-manual/cron)
3. new tests: dedupe + parser regressions (tests/test_new_user_qa.js)
4. reassemble bot/ExpenseBot_DEPLOY.gs; check live bot drift before paste
5. PR -> merge (needs his OK) -> verify live; live signup test (needs his OK)
