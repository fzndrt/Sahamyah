import { fetchIpoAnalysis } from '../../shared/idxFetcher.ts';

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
    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol : '';
    const ipoPriceRaw = typeof req.query.ipoPrice === 'string' ? Number(req.query.ipoPrice) : NaN;
    const ipoSharesMillionRaw =
      typeof req.query.ipoSharesMillion === 'string' ? Number(req.query.ipoSharesMillion) : NaN;

    const report = await fetchIpoAnalysis(rawSymbol, {
      ipoPrice: Number.isFinite(ipoPriceRaw) && ipoPriceRaw > 0 ? ipoPriceRaw : undefined,
      ipoShares:
        Number.isFinite(ipoSharesMillionRaw) && ipoSharesMillionRaw > 0
          ? Math.round(ipoSharesMillionRaw * 1_000_000)
          : undefined,
    });

    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
    res.status(200).json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menganalisis emiten IPO IDX';
    res.status(400).json({ error: message });
  }
}
