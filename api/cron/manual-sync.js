// api/cron/manual-sync.js
//
// Daily sweep: for every provisioned tenant sheet, turn numbers typed straight
// into dashboard cells into real 'תנועות' rows and restore the formulas
// (lib/manual-sync.js). /dashboard already does this on page load; this cron
// covers users who only ever open the Google Sheet itself.
//
// Until the sweep runs the typed number still shows in the sheet (the cell
// holds the value), so the delay never hides money; it only matters for the
// website/bot view and for later bot writes into the same cell.
//
// Schedule: vercel.json `20 2 * * *` (02:20 UTC). Auth: Bearer CRON_SECRET.
// Kill switch: env KFL_MANUAL_SYNC=0. Time budget: stops after ~50s.
// ROLLOUT: the sweep only REPORTS (dry run) until env KFL_MANUAL_SYNC_CRON=1,
// so numbers typed long ago (possibly under another selected year) are not
// booked in bulk before Steven has seen the dry-run counts in the logs.

import { withRequestId, log, subHash } from '../../lib/log.js';
import { syncManualEdits } from '../../lib/manual-sync.js';

const KV_URL = process.env.KV_REST_API_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN;
const BUDGET_MS = 50000;

async function kvFetch(path) {
  if (!KV_URL || !KV_TOKEN) return { ok: false };
  try {
    const r = await fetch(`${KV_URL}${path}`, { headers: { Authorization: `Bearer ${KV_TOKEN}` } });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, ...j };
  } catch (e) { return { ok: false, error: e.message }; }
}
async function kvScan(pattern) {
  let cursor = '0'; const keys = [];
  for (let i = 0; i < 50; i++) {
    const r = await kvFetch(`/scan/${cursor}?match=${encodeURIComponent(pattern)}&count=200`);
    if (!r.ok) break;
    cursor = r.result?.[0] || '0';
    keys.push(...(r.result?.[1] || []));
    if (cursor === '0') break;
  }
  return keys;
}
async function kvGet(key) {
  const r = await kvFetch(`/get/${encodeURIComponent(key)}`);
  if (!r.ok || r.result == null) return null;
  try { return JSON.parse(r.result); } catch { return null; }
}

async function verifyCronAuth(req) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) return { ok: false, code: 503, error: 'cron_secret_not_configured' };
  const auth = req.headers['authorization'] || '';
  const { constantTimeEqual } = await import('../../lib/crypto.js');
  if (!auth || !constantTimeEqual(String(auth), `Bearer ${cronSecret}`)) return { ok: false, code: 401, error: 'cron_unauthorized' };
  return { ok: true };
}

async function handlerImpl(req, res) {
  const a = await verifyCronAuth(req);
  if (!a.ok) return res.status(a.code).json({ ok: false, error: a.error });
  if (process.env.KFL_MANUAL_SYNC === '0') return res.status(200).json({ ok: true, disabled: true });
  if (!KV_URL || !KV_TOKEN) return res.status(503).json({ ok: false, error: 'kv_outage' });

  const started = Date.now();
  const keys = await kvScan('sheet:*');
  const apply = process.env.KFL_MANUAL_SYNC_CRON === '1';
  let scanned = 0, synced = 0, added = 0, repaired = 0, errors = 0, timedOut = false;
  for (const key of keys) {
    if (Date.now() - started > BUDGET_MS) { timedOut = true; break; }
    const userSub = key.replace(/^sheet:/, '');
    if (!userSub) continue;
    scanned++;
    try {
      const sheetRec = await kvGet(key);
      const userRec = (await kvGet(`user:${userSub}`)) || {};
      const spreadsheetId = sheetRec?.spreadsheetId || userRec.spreadsheetId;
      if (!spreadsheetId || (!userRec.refreshTokenEnvelope && !userRec.refreshToken)) continue;
      const out = await syncManualEdits({
        userRecord: { userSub, spreadsheetId, refreshTokenEnvelope: userRec.refreshTokenEnvelope || null, refreshToken: userRec.refreshToken || null },
        dryRun: !apply,
        repairsInDryRun: true, // formula-only template repairs always apply
      });
      if (out.ok && out.repaired) repaired += out.repaired;
      if (out.ok && apply && (out.restored || 0) > 0) { synced++; added += out.added?.length || 0; }
      if (out.ok && !apply && out.plan?.length) { synced++; added += out.plan.filter((p) => p.append).length; }
    } catch (e) {
      errors++;
      log.warn('cron.manual_sync.user_failed', { user: subHash ? subHash(userSub) : 'x', error: String(e.message || e).slice(0, 160) });
    }
  }
  log.info('cron.manual_sync.done', { apply, repaired, scanned, synced, added, errors, timedOut, ms: Date.now() - started });
  return res.status(200).json({ ok: true, apply, repaired, scanned, synced, added, errors, timedOut });
}

export default withRequestId(handlerImpl);
