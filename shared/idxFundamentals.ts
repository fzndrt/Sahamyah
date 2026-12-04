import type { StockFundamentals } from './idxTypes.ts';

const YAHOO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface YahooSession {
  cookie: string;
  crumb: string;
  expiresAt: number;
}

interface FundamentalCacheEntry {
  data: Map<string, StockFundamentals>;
  fetchedAt: number;
}

const SESSION_TTL_MS = 25 * 60 * 1000; // 25 minutes
const FUNDAMENTAL_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours (fundamentals change quarterly)

let cachedSession: YahooSession | null = null;
let cachedUniverseFundamentals: FundamentalCacheEntry | null = null;

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

async function getYahooSession(forceNew = false): Promise<YahooSession | null> {
  if (!forceNew && cachedSession && Date.now() < cachedSession.expiresAt) {
    return cachedSession;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const r1 = await fetch('https://fc.yahoo.com', {
      signal: controller.signal,
      headers: { 'User-Agent': YAHOO_UA },
      redirect: 'manual',
    });
    const setCookies =
      typeof r1.headers.getSetCookie === 'function'
        ? r1.headers.getSetCookie()
        : [r1.headers.get('set-cookie')].filter((x): x is string => Boolean(x));
    const cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    if (!cookie) return null;

    const r2 = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
      signal: controller.signal,
      headers: { 'User-Agent': YAHOO_UA, Cookie: cookie },
    });
    if (!r2.ok) return null;
    const crumb = (await r2.text()).trim();
    if (!crumb || crumb.length > 64 || crumb.includes('<')) return null;

    cachedSession = {
      cookie,
      crumb,
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
    return cachedSession;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface YahooQuoteRaw {
  symbol?: string;
  regularMarketPrice?: number;
  trailingPE?: number;
  forwardPE?: number;
  priceToBook?: number;
  epsTrailingTwelveMonths?: number;
  bookValue?: number;
  trailingAnnualDividendYield?: number;
  dividendYield?: number;
  marketCap?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
}

function mapQuoteToBaseFundamental(q: YahooQuoteRaw): StockFundamentals {
  const price = isFiniteNum(q.regularMarketPrice) ? q.regularMarketPrice : null;
  const peRatio =
    isFiniteNum(q.trailingPE) && q.trailingPE > 0 && q.trailingPE < 500
      ? Number(q.trailingPE.toFixed(2))
      : null;
  const forwardPe =
    isFiniteNum(q.forwardPE) && q.forwardPE > 0 && q.forwardPE < 500
      ? Number(q.forwardPE.toFixed(2))
      : null;
  const pbvRatio =
    isFiniteNum(q.priceToBook) && q.priceToBook > 0 && q.priceToBook < 100
      ? Number(q.priceToBook.toFixed(2))
      : null;
  const epsTtm = isFiniteNum(q.epsTrailingTwelveMonths)
    ? Number(q.epsTrailingTwelveMonths.toFixed(2))
    : null;
  const bookValuePerShare =
    isFiniteNum(q.bookValue) && q.bookValue > 0 ? Number(q.bookValue.toFixed(2)) : null;

  // Implied ROE = EPS / BVPS * 100% (refined later by financialData.returnOnEquity for top candidates)
  let roePct: number | null = null;
  if (epsTtm !== null && bookValuePerShare !== null && bookValuePerShare > 0) {
    const rawRoe = (epsTtm / bookValuePerShare) * 100;
    if (rawRoe > -200 && rawRoe < 250) {
      roePct = Number(rawRoe.toFixed(1));
    }
  }

  let dividendYieldPct: number | null = null;
  if (isFiniteNum(q.trailingAnnualDividendYield) && q.trailingAnnualDividendYield >= 0) {
    const rawDiv =
      q.trailingAnnualDividendYield > 1
        ? q.trailingAnnualDividendYield
        : q.trailingAnnualDividendYield * 100;
    if (rawDiv <= 40) dividendYieldPct = Number(rawDiv.toFixed(2));
  } else if (isFiniteNum(q.dividendYield) && q.dividendYield >= 0) {
    const rawDiv = q.dividendYield > 1 ? q.dividendYield : q.dividendYield * 100;
    if (rawDiv <= 40) dividendYieldPct = Number(rawDiv.toFixed(2));
  }

  const fiftyTwoWeekHigh =
    isFiniteNum(q.fiftyTwoWeekHigh) && q.fiftyTwoWeekHigh > 0 ? q.fiftyTwoWeekHigh : null;
  const fiftyTwoWeekLow =
    isFiniteNum(q.fiftyTwoWeekLow) && q.fiftyTwoWeekLow > 0 ? q.fiftyTwoWeekLow : null;
  const discountFrom52wHighPct =
    price !== null && fiftyTwoWeekHigh !== null && fiftyTwoWeekHigh > 0
      ? Number((((fiftyTwoWeekHigh - price) / fiftyTwoWeekHigh) * 100).toFixed(1))
      : null;

  return {
    peRatio,
    forwardPe,
    pbvRatio,
    epsTtm,
    bookValuePerShare,
    roePct,
    derRatio: null,
    netMarginPct: null,
    operatingMarginPct: null,
    dividendYieldPct,
    revenueGrowthPct: null,
    earningsGrowthPct: null,
    freeCashFlowIdr: null,
    marketCapIdr: isFiniteNum(q.marketCap) && q.marketCap > 0 ? q.marketCap : null,
    fiftyTwoWeekHigh,
    fiftyTwoWeekLow,
    discountFrom52wHighPct,
    enriched: false,
  };
}

async function enrichWithFinancialData(
  yahooTicker: string,
  base: StockFundamentals,
  session: YahooSession
): Promise<StockFundamentals> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      yahooTicker
    )}?modules=financialData&crumb=${encodeURIComponent(session.crumb)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': YAHOO_UA, Cookie: session.cookie },
    });
    if (!res.ok) return base;
    const json = (await res.json()) as {
      quoteSummary?: {
        result?: Array<{
          financialData?: {
            returnOnEquity?: { raw?: number };
            debtToEquity?: { raw?: number };
            profitMargins?: { raw?: number };
            operatingMargins?: { raw?: number };
            revenueGrowth?: { raw?: number };
            earningsGrowth?: { raw?: number };
            freeCashflow?: { raw?: number };
          };
        }>;
      };
    };

    const fd = json.quoteSummary?.result?.[0]?.financialData;
    if (!fd) return base;

    const realRoe = isFiniteNum(fd.returnOnEquity?.raw)
      ? Number((fd.returnOnEquity!.raw! * 100).toFixed(1))
      : base.roePct;
    // Yahoo reports debtToEquity as percentage (e.g. 84 means 0.84x)
    const derRatio = isFiniteNum(fd.debtToEquity?.raw)
      ? Number((fd.debtToEquity!.raw! / 100).toFixed(2))
      : null;
    const netMarginPct = isFiniteNum(fd.profitMargins?.raw)
      ? Number((fd.profitMargins!.raw! * 100).toFixed(1))
      : null;
    const operatingMarginPct = isFiniteNum(fd.operatingMargins?.raw)
      ? Number((fd.operatingMargins!.raw! * 100).toFixed(1))
      : null;
    const revenueGrowthPct = isFiniteNum(fd.revenueGrowth?.raw)
      ? Number((fd.revenueGrowth!.raw! * 100).toFixed(1))
      : null;
    const earningsGrowthPct = isFiniteNum(fd.earningsGrowth?.raw)
      ? Number((fd.earningsGrowth!.raw! * 100).toFixed(1))
      : null;
    const freeCashFlowIdr = isFiniteNum(fd.freeCashflow?.raw) ? fd.freeCashflow!.raw! : null;

    return {
      ...base,
      roePct: realRoe,
      derRatio,
      netMarginPct,
      operatingMarginPct,
      revenueGrowthPct,
      earningsGrowthPct,
      freeCashFlowIdr,
      enriched: true,
    };
  } catch {
    return base;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchUniverseFundamentals(
  yahooTickers: string[],
  forceRefresh = false
): Promise<Map<string, StockFundamentals>> {
  if (
    !forceRefresh &&
    cachedUniverseFundamentals &&
    Date.now() - cachedUniverseFundamentals.fetchedAt < FUNDAMENTAL_TTL_MS &&
    cachedUniverseFundamentals.data.size > 0
  ) {
    return cachedUniverseFundamentals.data;
  }

  try {
    let session = await getYahooSession(false);
    if (!session) {
      return cachedUniverseFundamentals?.data ?? new Map();
    }

    const fetchBatch = async (s: YahooSession) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const symbols = yahooTickers.join(',');
        const url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(
          symbols
        )}&crumb=${encodeURIComponent(s.crumb)}`;
        return await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': YAHOO_UA, Cookie: s.cookie },
        });
      } finally {
        clearTimeout(timer);
      }
    };

    let res = await fetchBatch(session);
    if (res.status === 401 || res.status === 403) {
      session = await getYahooSession(true);
      if (session) res = await fetchBatch(session);
    }

    if (!res.ok || !session) {
      return cachedUniverseFundamentals?.data ?? new Map();
    }

    const json = (await res.json()) as {
      quoteResponse?: { result?: YahooQuoteRaw[] };
    };
    const rows = json.quoteResponse?.result ?? [];
    const map = new Map<string, StockFundamentals>();

    for (const row of rows) {
      if (!row.symbol) continue;
      map.set(row.symbol.toUpperCase(), mapQuoteToBaseFundamental(row));
    }

    // Select top ~46 value/growth/multi-bagger candidates to enrich with DER, NPM, OPM, Revenue/Earnings Growth, FCF
    const shortlist = Array.from(map.entries())
      .filter(([, f]) => {
        const valueOrGrowth =
          f.peRatio !== null &&
          f.peRatio > 0 &&
          f.peRatio <= 30 &&
          f.roePct !== null &&
          f.roePct >= 8 &&
          (f.marketCapIdr ?? 0) >= 400_000_000_000;
        const nearHighMomentum =
          f.discountFrom52wHighPct !== null &&
          f.discountFrom52wHighPct <= 20 &&
          (f.marketCapIdr ?? 0) >= 400_000_000_000;
        return valueOrGrowth || nearHighMomentum;
      })
      .sort((a, b) => (b[1].roePct ?? -999) - (a[1].roePct ?? -999))
      .slice(0, 46);

    // Enrich in parallel batches of 12 (~350-500ms total)
    for (let i = 0; i < shortlist.length; i += 12) {
      const chunk = shortlist.slice(i, i + 12);
      const enrichedChunk = await Promise.all(
        chunk.map(async ([ticker, base]) => {
          const updated = await enrichWithFinancialData(ticker, base, session!);
          return [ticker, updated] as const;
        })
      );
      for (const [ticker, updated] of enrichedChunk) {
        map.set(ticker, updated);
      }
    }

    if (map.size > 0) {
      cachedUniverseFundamentals = {
        data: map,
        fetchedAt: Date.now(),
      };
    }

    return map;
  } catch {
    return cachedUniverseFundamentals?.data ?? new Map();
  }
}

export async function fetchSingleFundamental(
  yahooTicker: string
): Promise<StockFundamentals | null> {
  const key = yahooTicker.toUpperCase();
  if (
    cachedUniverseFundamentals &&
    Date.now() - cachedUniverseFundamentals.fetchedAt < FUNDAMENTAL_TTL_MS
  ) {
    const existing = cachedUniverseFundamentals.data.get(key);
    if (existing && existing.enriched) return existing;
  }

  try {
    const session = await getYahooSession(false);
    if (!session) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let base: StockFundamentals | null = null;
    try {
      const url = `https://query2.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(
        key
      )}&crumb=${encodeURIComponent(session.crumb)}`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': YAHOO_UA, Cookie: session.cookie },
      });
      if (res.ok) {
        const json = (await res.json()) as {
          quoteResponse?: { result?: YahooQuoteRaw[] };
        };
        const row = json.quoteResponse?.result?.[0];
        if (row) base = mapQuoteToBaseFundamental(row);
      }
    } finally {
      clearTimeout(timer);
    }

    if (!base) return null;
    return await enrichWithFinancialData(key, base, session);
  } catch {
    return null;
  }
}
