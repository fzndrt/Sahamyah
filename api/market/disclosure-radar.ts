import { scanDisclosureImpactRadar } from '../../shared/idxDisclosureRadar.ts';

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
    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const result = await scanDisclosureImpactRadar(force);
    res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=600');
    res.status(200).json(result);
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : 'Gagal memindai katalis keterbukaan informasi penggerek harga BEI';
    res.status(502).json({ error: message });
  }
}
