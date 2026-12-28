import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildCompactCronResponse,
  executeCronScan,
  verifyCronAuthorization,
} from '../../shared/idxFetcher.ts';

export const config = {
  maxDuration: 60,
};

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method tidak diizinkan. Gunakan GET atau POST.' });
    return;
  }

  if (!verifyCronAuthorization(req.headers)) {
    sendJson(res, 401, {
      ok: false,
      error: 'Unauthorized. Sertakan header Authorization: Bearer <CRON_SECRET>.',
    });
    return;
  }

  try {
    const parsed = new URL(req.url || '/api/cron/scan', 'https://pilar-idx.local');
    const mode = parsed.searchParams.get('mode') === 'intraday' ? 'intraday' : 'full';
    const forceDaily =
      parsed.searchParams.get('forceDaily') === '1' ||
      parsed.searchParams.get('forceDaily') === 'true';
    const verbose =
      parsed.searchParams.get('verbose') === '1' ||
      parsed.searchParams.get('verbose') === 'true';

    const report = await executeCronScan({ mode, forceDaily });
    sendJson(res, 200, verbose ? report : buildCompactCronResponse(report, mode));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan cron scan IDX';
    sendJson(res, 502, { ok: false, error: message });
  }
}
