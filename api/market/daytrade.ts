import { auditCustomDayTradeSymbols, scanIntradayDayTrade } from '../../shared/idxDayTrade.ts';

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
    const rawSymbols = Array.isArray(req.query.symbols)
      ? req.query.symbols.join(',')
      : req.query.symbols ?? '';
    const customList = rawSymbols
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (customList.length > 0) {
      const result = await auditCustomDayTradeSymbols(customList);
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(result);
      return;
    }

    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const result = await scanIntradayDayTrade(force);
    res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
    res.status(200).json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memindai radar day trader 5m';
    res.status(502).json({ error: message });
  }
}
