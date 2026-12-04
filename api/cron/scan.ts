import { executeCronScan, verifyCronAuthorization } from '../../shared/idxFetcher.ts';

interface VercelReq {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (body: unknown) => void;
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed' });
    return;
  }

  if (!verifyCronAuthorization(req.headers)) {
    res.status(401).json({
      ok: false,
      error: 'Unauthorized. Sertakan header Authorization: Bearer <CRON_SECRET>.',
    });
    return;
  }

  try {
    const rawMode = Array.isArray(req.query?.mode) ? req.query?.mode[0] : req.query?.mode;
    const rawForceDaily = Array.isArray(req.query?.forceDaily)
      ? req.query?.forceDaily[0]
      : req.query?.forceDaily;
    const mode = rawMode === 'intraday' ? 'intraday' : 'full';
    const forceDaily = rawForceDaily === '1' || rawForceDaily === 'true';

    const report = await executeCronScan({ mode, forceDaily });
    res.status(200).json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan cron scan IDX';
    res.status(502).json({ ok: false, error: message });
  }
}
