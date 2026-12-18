import { discoverAcquisitionCandidates } from '../../shared/idxAcquisitionRadar.ts';
import { scanDisclosureImpactRadar } from '../../shared/idxDisclosureRadar.ts';
import {
  auditSingleHundredXSymbol,
  scanHundredXRadar,
} from '../../shared/idxHundredXRadar.ts';
import { scanStealthBaseRadar } from '../../shared/idxStealthBaseRadar.ts';

interface VercelReq {
  method?: string;
  query: Record<string, string | string[] | undefined>;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  try {
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
    if (rawSymbol) {
      const candidate = await auditSingleHundredXSymbol(rawSymbol);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ candidate });
      return;
    }

    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const [disclosureData, acquisitionData, stealthData] = await Promise.all([
      scanDisclosureImpactRadar(false).catch(() => null),
      discoverAcquisitionCandidates(false).catch(() => null),
      scanStealthBaseRadar(false).catch(() => null),
    ]);
    const result = await scanHundredXRadar({
      forceRefresh: force,
      disclosureData,
      acquisitionData,
      stealthData,
    });
    res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=600');
    res.status(200).json(result);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal memindai Radar Pemburu 100x Micro-Cap Transformasi BEI';
    res.status(400).json({ error: message });
  }
}
