import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  dispatchServerNotifications,
  getNotificationConfigStatus,
  verifyCronAuthorization,
} from '../../shared/idxFetcher.ts';

export const config = {
  maxDuration: 30,
};

function sendJson(res: ServerResponse, statusCode: number, payload: unknown) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: 'Method tidak diizinkan. Gunakan POST atau GET.' });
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
    const nowWib = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const result = await dispatchServerNotifications(
      `PILAR IDX — Uji Koneksi Alert Berhasil\nWaktu: ${nowWib} WIB\nStatus: Server Vercel & jalur failover siap mengirim sinyal swing, katalis korporasi, dan peringatan dini keluar.`
    );
    sendJson(res, 200, {
      ok: result.telegramSent || result.discordSent,
      ...result,
      configStatus: getNotificationConfigStatus(),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal mengirim uji alert';
    sendJson(res, 502, { ok: false, error: message });
  }
}
