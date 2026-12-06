import type { IncomingMessage, ServerResponse } from 'node:http';
import { discoverAcquisitionCandidates } from '../../shared/idxAcquisitionRadar.ts';
import {
  auditSingleStealthBase,
  scanStealthBaseRadar,
} from '../../shared/idxStealthBaseRadar.ts';

interface VercelRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
}

interface VercelResponse extends ServerResponse {
  status: (code: number) => VercelResponse;
  json: (body: unknown) => void;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const rawSymbol = req.query?.symbol;
    const symbolStr = Array.isArray(rawSymbol) ? rawSymbol[0] : rawSymbol;
    if (symbolStr && symbolStr.trim()) {
      const candidate = await auditSingleStealthBase(symbolStr.trim());
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ candidate });
      return;
    }

    const refreshParam = req.query?.refresh;
    const forceRefresh = refreshParam === '1' || refreshParam === 'true';
    const acq = await discoverAcquisitionCandidates(false).catch(() => null);
    const extraSymbols = (acq?.candidates ?? []).map((c) => c.symbol);

    const data = await scanStealthBaseRadar(forceRefresh, extraSymbols);
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=900');
    res.status(200).json(data);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal memindai Radar Stealth Base Mingguan 2-Tahap BEI.';
    res.status(400).json({ error: message });
  }
}
