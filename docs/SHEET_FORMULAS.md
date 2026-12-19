# מאזן חברה — Formula Architecture

How the company-balance dashboard sheet aggregates business transactions, what can go wrong, and how to fix it.

## Source of truth

- **תנועות tab** — every business transaction row, 8 columns:
  | A תאריך | B חודש (YYYY-MM) | C סכום | D קטגוריה | E תת-קטגוריה | F תיאור | G מקור | H הוצאה? |
- A row is a "business" row when D = `עסק`.
- The bucket (marketing / raw materials / shipping / operational / revenue) is decided by matching E (subcategory) or F (description) against the per-bucket regex in `_COMPANY_SUB_BUCKETS_` (in `bot/personal_sheet_fix.gs`).

## מאזן חברה layout

Repeated year blocks, one per year:
```
שנת 2026
                   ינואר  פברואר  מרץ  ...
מחזור ברוטו         X       X      X
עלות חומרי גלם      X       X      X
עלות שיווק          X       X      X     <- bucket 3
משלוחים והתקנות     X       X      X
הוצאות תפעוליות     X       X      X
רווח נטו חודשי      = formula
אחוז רווחיות        = formula
```

## Canonical cell formula (per bucket, per month)

```
=IFERROR(SUMPRODUCT(
  ('תנועות'!C2:C5000)                                     -- amounts
  * ('תנועות'!B2:B5000 = "YYYY-MM")                       -- month
  * ('תנועות'!D2:D5000 = "עסק")                           -- business rows only
  * ((IFERROR(REGEXMATCH('תנועות'!E2:E5000, "(?i)<pattern>"), FALSE)
    + IFERROR(REGEXMATCH('תנועות'!F2:F5000, "(?i)<pattern>"), FALSE)) > 0)
), 0)
```

`<pattern>` per bucket: see `_COMPANY_SUB_BUCKETS_[].regex`. Marketing pattern includes שיווק, פרסום, קמפיין, מודעות, facebook, instagram, google ads, meta ads, seo, ppc, לידים, משפיענים, קריאייטיב, דף נחיתה — see `_PSF_MARKETING_PATTERN_`.

## What goes wrong

### Bug class 1 — "local-column SUMIFS"
Cell ends up with a formula like:
```
=SUMIFS($I$20:$I$500, $A$20:$A$500, "יוני")
```
That sums columns of the dashboard tab itself (where `$I$20` is empty), not תנועות. Always returns 0 or random adjacent numbers. `_isBrokenDashFormula_` Pattern 2 catches this.

### Bug class 2 — "hardcoded +N suffix"
```
=SUMIFS('תנועות'!C:C, 'תנועות'!B:B, "2026-05") + 2100
```
The `+ 2100` is a leftover manual override. `_isBrokenDashFormula_` Pattern 1 catches it. The ONLY legitimate `+ N` suffix is the May 2026 marketing override (₪2100 cash payment).

### Bug class 3 — "stale value"
Cell shows a hard number with no formula (someone typed a value manually). Preserved by the cleaners, replaced by `RECOMPUTE_COMPANY_DASHBOARD` when it has a fresh computed total.

## Repair functions (run from Apps Script editor)

| Function | Scope | What it does |
|---|---|---|
| `DRY_RUN_MARKETING_ALL_YEARS` | Marketing row, all years | Read-only diagnostic |
| `FIX_MARKETING_ALL_YEARS` | Marketing row, all years | Writes canonical SUMPRODUCT |
| `FIX_ALL_BUCKETS_ALL_YEARS` | All 5 buckets, all years | Same but for every bucket |
| `CLEAN_BROKEN_FORMULAS` | All buckets, B4 year only | Replaces only broken formulas with values |
| `CLEAN_BROKEN_FORMULAS_ALL_YEARS` | All buckets, all years | Same as above, every year block |
| `RECOMPUTE_COMPANY_DASHBOARD` | All buckets, B4 year only | Source-of-truth recompute, writes values |
| `DEEP_DIAGNOSE` | Single cell | Inspects what's actually in a cell |
| `SCAN_BUSINESS_TABS` | All tabs | Lists tabs with the תנועות schema (multi-biz audit) |

## Recommended order when the marketing row looks wrong

1. `DRY_RUN_MARKETING_ALL_YEARS` — see current state
2. `FIX_ALL_BUCKETS_ALL_YEARS` — write canonical SUMPRODUCT formulas everywhere
3. Refresh sheet (Cmd+R)
4. If anything still looks wrong, `DEEP_DIAGNOSE` the specific cell

## Multi-business tabs (PR #35) — known limitation

After PR #35, the bot can create per-business TABS in the same spreadsheet (e.g. `כספלה`, `הרמס`). Each tab follows the same 8-col schema.

**Currently the dashboard only sums `תנועות`.** Transactions written to other biz tabs are NOT yet included in מאזן חברה totals.

Run `SCAN_BUSINESS_TABS` to see which tabs the dashboard is missing. Next iteration (separate PR) will extend the formulas to union across all biz tabs.

## Test coverage

`bot/test_marketing_formula.js` exercises:
- `_isBrokenDashFormula_` against the exact bug shapes (incl. Steven's 2026-05-26 screenshot)
- `_bucketForBizSub_` against 22 inputs covering marketing (8), other buckets (6), and non-business categories (5 — must return null)

Run: `node bot/test_marketing_formula.js`. Today: 27/27 pass.

## Manual entries typed into dashboard cells (2026-12-18)

Typing a number into a dashboard month cell used to overwrite its SUMIFS formula,
so the amount never reached `תנועות` and the formula was lost. Now:

| Who | How | When |
|---|---|---|
| Owner sheet | `bot/KFL_MANUAL_EDIT.gs` installable onEdit trigger (`KFL_ME_INSTALL`) | instantly |
| Tenant sheets | `lib/manual-sync.js` via `POST /api/sheet/sync-manual` | on every /dashboard load |
| Tenant sheets | `api/cron/manual-sync.js` daily sweep | dry run until `KFL_MANUAL_SYNC_CRON=1` |

Typed `80` / `80 distrokid` / `-30` -> one `תנועות` row for that row's category and
that column's month (added on top), source `ידני (גיליון)`, formula restored.
Text -> formula restored + cell note. Summary cells -> formula restored + note, nothing added.
Kill switch for both tenant paths: `KFL_MANUAL_SYNC=0`. Tests: `node tests/test_manual_sync.js`.

## New-user QA (2026-12-18)

`node scripts/qa-new-user-sim.mjs <corpus.jsonl>` runs each message through the real
bot -> the real tenant row writer -> the real SUMIFS of a fresh tenant sheet, and
reports invisible rows, double-counted rows, sign errors, missing amounts and crashes.
Gate: `tests/test_new_user_qa.js`.

Fixed: personal rows whose label is contained in another label ("בית" in "אוכל לבית" /
"תחזוקת בית", "ליים" in "מנויים דיגיטליים") now subtract the containing rows; the
company revenue row also sums bot-logged business income (עסק/מחזור, H=FALSE).
Existing tenant sheets are repaired by `lib/dashboard-repair.js` (exact-old-formula
match only, idempotent) from /api/sheet/sync-manual and the daily cron.

Bot: the live Apps Script `ExpenseBot.gs` has drifted from `bot/ExpenseBot_DEPLOY.gs`
(1,655,944 vs 1,892,394 chars, same KFL_BUILD_VERSION). Do NOT paste DEPLOY.gs over it;
apply the FIXED.gs changes to the live file as targeted replacements.

## Second opinion and AI models (round 39, 19 Dec 2026)

- `bot/ZZ_KFL_SECOND_OPINION.gs` (live copy appended to ZZ_KFL_CANON_PATCH, hooked in `_resolveIsIncome_` after the
  business / music / ecom routes). When the keyword result is generic (`עסק / הוצאות תפעוליות`, `שונות`, `כללי`, unknown)
  the owner's own (category, subcategory) pairs from 'תנועות' become the only allowed answers: exact past message first,
  then an AI pick (Gemini Flash-Lite → Gemini Flash → Claude Haiku) accepted only at confidence ≥ 0.75. Cache 6h, cap 300/day.
  Live self-test (real AI + real sheet): 9/10 sample messages moved to a specific row, 1 left unchanged.
- The bot's main AI chain lists `gemini-2.0-flash` / `gemini-1.5-flash` first; both return 404 now, so every call wastes
  two requests before `gemini-2.5-flash`. Fix by setting Script Property `GEMINI_MODEL=gemini-flash-lite-latest`.
- `bot/ExpenseBot_KEYWORDS.gs` (138,487 deduped phrases, 329k raw in packs) is NOT deployed live. Measured on the
  17k corpus: on 366 messages the bot does not recognise, it answers 239 but the top category matches only 88 and the
  income/expense sign disagrees on 40. Because it runs before the AI fallback, deploying it as-is would replace better AI
  answers with weaker ones. Plan: feed its hit to the AI as a hint instead of a final answer.
