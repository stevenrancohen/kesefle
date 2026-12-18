// api/sheet/sync-manual.js
//
// Turns numbers a user typed straight into their dashboard cells into real
// 'תנועות' rows and puts the formulas back (see lib/manual-sync.js).
//
// POST /api/sheet/sync-manual            { dryRun?: boolean }
//   Auth: requireAuth (session cookie or Bearer) -> runs on THAT user's sheet.
// Called by /dashboard and /account on load, and by the "סנכרן הזנות ידניות"
// button. Cheap when there is nothing to do: one metadata GET + one batchGet.
// Kill switch: env KFL_MANUAL_SYNC=0.

import { withRequestId, log } from '../../lib/log.js';
import { withRateLimit, rateLimitId } from '../../lib/ratelimit.js';
import { requireAuth } from '../../lib/auth.js';
import { syncManualEdits } from '../../lib/manual-sync.js';

const KV_URL = process.env.KV_REST_API_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN;

async function kvGet(key) {
  if (!KV_URL || !KV_TOKEN) return null;
  try {
    const r = await fetch(`${KV_URL}/get/${encodeURIComponent(key)}`, { headers: { Authorization: `Bearer ${KV_TOKEN}` } });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.result ? JSON.parse(j.result) : null;
  } catch (_e) { return null; }
}

async function handlerImpl(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }
  if (process.env.KFL_MANUAL_SYNC === '0') return res.status(200).json({ ok: true, disabled: true, added: [] });

  const userSub = req.user?.sub;
  if (!userSub) return res.status(401).json({ ok: false, error: 'no_user_sub' });

  const lim = await rateLimitId(userSub, { key: 'manual_sync_user', limit: 30, windowSec: 600 });
  if (!lim.ok) return res.status(429).json({ ok: false, error: 'rate_limited', retryAfter: lim.retryAfter });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};

  const sheetRec = await kvGet(`sheet:${userSub}`);
  const userRec = (await kvGet(`user:${userSub}`)) || {};
  const spreadsheetId = sheetRec?.spreadsheetId || userRec.spreadsheetId || null;
  if (!spreadsheetId) return res.status(409).json({ ok: false, error: 'no_sheet_provisioned' });
  if (!userRec.refreshTokenEnvelope && !userRec.refreshToken) return res.status(409).json({ ok: false, error: 'reauth_required' });

  try {
    const out = await syncManualEdits({
      userRecord: { userSub, spreadsheetId, refreshTokenEnvelope: userRec.refreshTokenEnvelope || null, refreshToken: userRec.refreshToken || null },
      dryRun: !!body.dryRun,
    });
    if (out.added?.length || out.restored) log.info('manual_sync.ok', { reqId: req.reqId, userSub, added: out.added?.length || 0, restored: out.restored || 0 });
    return res.status(200).json(out);
  } catch (e) {
    log.warn('manual_sync.failed', { reqId: req.reqId, userSub, error: String(e.message || e).slice(0, 200) });
    return res.status(502).json({ ok: false, error: 'sync_failed' });
  }
}

export default withRequestId(
  withRateLimit({ key: 'manual_sync', limit: 120, windowSec: 60 })(requireAuth(handlerImpl))
);
