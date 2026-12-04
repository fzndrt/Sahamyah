import {
  auditSingleAcquisitionCandidate,
  discoverAcquisitionCandidates,
} from '../../shared/idxAcquisitionRadar.ts';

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
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const rawSymbol = Array.isArray(req.query.symbol)
      ? req.query.symbol[0]
      : req.query.symbol ?? '';

    if (rawSymbol.trim()) {
      const candidate = await auditSingleAcquisitionCandidate(rawSymbol.trim());
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({ candidate });
      return;
    }

    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const result = await discoverAcquisitionCandidates(force);
    res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=600');
    res.status(200).json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Gagal memindai radar dini akuisisi / backdoor BEI';
    res.status(400).json({ error: message });
  }
}
