import type {
  ConfluenceCheck,
  PreSurgeCandidate,
  PreSurgeDailyBar,
  PreSurgeDiscoverySource,
  PreSurgeGrade,
  PreSurgeRadarResponse,
  PreSurgeSubPattern,
} from './idxTypes.ts';
import { IDX_UNIVERSE, normalizeIdxSymbol, roundToBeiTick } from './idxUniverse.ts';

interface YahooCrumbSession {
  cookie: string;
  crumb: string;
  expiresAt: number;
}

interface DailyBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface FundamentalLite {
  sector: string | null;
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
  dividendYieldPct: number | null;
}

interface IntradayLastHourStats {
  lastHourVolSharePct: number | null;
  lastHourAction: string;
  rejectedLow: boolean;
  dumpedAtClose: boolean;
}

interface Stage1PreSurge {
  symbol: string;
  longName: string | null;
  bars: DailyBar[];
  ema20Series: Array<number | null>;
  last: DailyBar;
  changePct: number;
  subPattern: PreSurgeSubPattern;
  peakVol12d: number;
  peakVolDate: string;
  avgVol20d: number;
  avgValue20Idr: number;
  todayValueIdr: number;
  dryUpPct: number;
  volRatio20d: number;
  rsi14: number;
  ema20: number;
  ema50: number;
  support20: number;
  distToSupportPct: number;
  distToEma20Pct: number;
  floorDays: number;
  floorRange3dPct: number;
  clvPct: number;
  obvHolding: boolean;
  prelimScore: number;
}

interface ScreenerQuote {
  symbol?: string;
  regularMarketPrice?: number;
  regularMarketVolume?: number;
  averageDailyVolume3Month?: number;
  regularMarketChangePercent?: number;
}

const REQUEST_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
};

const PRE_SURGE_CACHE_TTL_MS = 4 * 60 * 1000; // 4 minutes (fresh enough for 15:00-15:45 WIB window)
let preSurgeCache: { data: PreSurgeRadarResponse; expiresAt: number } | null = null;
let lkgPreSurgeCache: PreSurgeRadarResponse | null = null;
let yahooSessionCache: YahooCrumbSession | null = null;

function extractRawNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val && typeof val === 'object' && 'raw' in val) {
    const raw = (val as { raw?: unknown }).raw;
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  }
  return null;
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 6500,
  extraHeaders?: Record<string, string>
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      headers: { ...REQUEST_HEADERS, ...(extraHeaders ?? {}) },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function getYahooCrumbSession(): Promise<YahooCrumbSession | null> {
  if (yahooSessionCache && yahooSessionCache.expiresAt > Date.now()) {
    return yahooSessionCache;
  }
  try {
    const cookieRes = await fetchWithTimeout('https://fc.yahoo.com', 5000);
    const setCookies =
      typeof cookieRes.headers.getSetCookie === 'function'
        ? cookieRes.headers.getSetCookie()
        : (cookieRes.headers.get('set-cookie') ?? '').split(/,(?=[^;]+=[^;]+)/);

    const cookieHeader = setCookies
      .map((c) => c.split(';')[0]?.trim())
      .filter(Boolean)
      .join('; ');

    if (!cookieHeader) return null;

    const crumbRes = await fetchWithTimeout(
      'https://query1.finance.yahoo.com/v1/test/getcrumb',
      5000,
      { Cookie: cookieHeader }
    );
    if (!crumbRes.ok) return null;
    const crumb = (await crumbRes.text()).trim();
    if (!crumb || crumb.length > 40 || crumb.includes('<')) return null;

    yahooSessionCache = {
      cookie: cookieHeader,
      crumb,
      expiresAt: Date.now() + 20 * 60 * 1000,
    };
    return yahooSessionCache;
  } catch {
    return null;
  }
}

function calculateEmaSeries(values: number[], period: number): Array<number | null> {
  const result: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return result;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  result[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    result[i] = prev;
  }
  return result;
}

function calculateRsi14(closes: number[]): number {
  if (closes.length < 15) return 50;
  let gain = 0;
  let loss = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gain += diff;
    else loss -= diff;
  }
  if (loss === 0) return 100;
  const rs = gain / 14 / (loss / 14);
  return Number((100 - 100 / (1 + rs)).toFixed(1));
}

async function fetchYahooDaily3m(
  symbol: string
): Promise<{ bars: DailyBar[]; longName: string | null } | null> {
  const endpoints = [
    `https://query2.finance.yahoo.com/v8/finance/chart/${symbol}.JK?range=3mo&interval=1d`,
    `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}.JK?range=3mo&interval=1d`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(url, 6000);
      if (!res.ok) continue;
      const json = (await res.json()) as {
        chart?: {
          result?: Array<{
            meta?: { longName?: string; shortName?: string };
            timestamp?: number[];
            indicators?: {
              quote?: Array<{
                open?: Array<number | null>;
                high?: Array<number | null>;
                low?: Array<number | null>;
                close?: Array<number | null>;
                volume?: Array<number | null>;
              }>;
            };
          }>;
        };
      };
      const result = json.chart?.result?.[0];
      const ts = result?.timestamp ?? [];
      const q = result?.indicators?.quote?.[0];
      if (!q || ts.length < 25) continue;

      const bars: DailyBar[] = [];
      for (let i = 0; i < ts.length; i++) {
        const c = q.close?.[i];
        if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
        const o = typeof q.open?.[i] === 'number' && q.open[i]! > 0 ? q.open[i]! : c;
        const h = typeof q.high?.[i] === 'number' && q.high[i]! > 0 ? q.high[i]! : Math.max(o, c);
        const l = typeof q.low?.[i] === 'number' && q.low[i]! > 0 ? q.low[i]! : Math.min(o, c);
        const v = typeof q.volume?.[i] === 'number' && q.volume[i]! >= 0 ? q.volume[i]! : 0;
        const d = new Date((ts[i] + 7 * 3600) * 1000).toISOString().slice(0, 10);
        // Deduplicate same-date intraday bar if Yahoo returns duplicate tail
        if (bars.length > 0 && bars[bars.length - 1].date === d) {
          bars[bars.length - 1] = {
            date: d,
            open: Math.round(o),
            high: Math.round(h),
            low: Math.round(l),
            close: Math.round(c),
            volume: Math.round(v),
          };
        } else {
          bars.push({
            date: d,
            open: Math.round(o),
            high: Math.round(h),
            low: Math.round(l),
            close: Math.round(c),
            volume: Math.round(v),
          });
        }
      }
      if (bars.length >= 25) {
        return {
          bars,
          longName: result?.meta?.longName ?? result?.meta?.shortName ?? null,
        };
      }
    } catch {
      // try next mirror
    }
  }
  return null;
}

/**
 * Inspects the latest trading session's 15-minute bars (specifically >= 14:45 WIB)
 * to measure last-hour volume accumulation (like HEAL 41%) and rejection bounces (like COIN/DGNS).
 */
async function fetchIntradayLastHourStats(
  symbol: string,
  targetDate: string
): Promise<IntradayLastHourStats> {
  const fallback: IntradayLastHourStats = {
    lastHourVolSharePct: null,
    lastHourAction: 'Menunggu sesi sore 14:45–15:50 WIB',
    rejectedLow: false,
    dumpedAtClose: false,
  };
  try {
    const url = `https://query2.finance.yahoo.com/v8/finance/chart/${symbol}.JK?range=5d&interval=15m`;
    const res = await fetchWithTimeout(url, 5500);
    if (!res.ok) return fallback;
    const json = (await res.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };
    const result = json.chart?.result?.[0];
    const ts = result?.timestamp ?? [];
    const q = result?.indicators?.quote?.[0];
    if (!q || ts.length === 0) return fallback;

    const bars = ts
      .map((t, i) => {
        const iso = new Date((t + 7 * 3600) * 1000).toISOString();
        return {
          dt: iso.slice(0, 10),
          tm: iso.slice(11, 16),
          o: q.open?.[i] ?? null,
          h: q.high?.[i] ?? null,
          l: q.low?.[i] ?? null,
          c: q.close?.[i] ?? null,
          v: q.volume?.[i] ?? 0,
        };
      })
      .filter((b) => b.c != null && b.c > 0);

    // Pick targetDate if it already has >= 14:45 bars, otherwise fall back to the latest completed session with >= 14:45 bars
    let sessionDate = targetDate;
    let dayBars = bars.filter((b) => b.dt === sessionDate);
    let lastHrBars = dayBars.filter((b) => b.tm >= '14:45');

    if (lastHrBars.length === 0) {
      const uniqueDates = Array.from(new Set(bars.map((b) => b.dt))).sort();
      for (let idx = uniqueDates.length - 1; idx >= 0; idx--) {
        const candidateDate = uniqueDates[idx];
        const candidateBars = bars.filter((b) => b.dt === candidateDate);
        const candidateLastHr = candidateBars.filter((b) => b.tm >= '14:45');
        if (candidateLastHr.length > 0) {
          sessionDate = candidateDate;
          dayBars = candidateBars;
          lastHrBars = candidateLastHr;
          break;
        }
      }
    }

    if (dayBars.length === 0 || lastHrBars.length === 0) return fallback;

    const totalV = dayBars.reduce((s, b) => s + (b.v ?? 0), 0);
    const lastHrV = lastHrBars.reduce((s, b) => s + (b.v ?? 0), 0);
    const sharePct = totalV > 0 ? Math.round((lastHrV / totalV) * 100) : 0;

    const firstLastHr = lastHrBars[0];
    const finalBar = lastHrBars[lastHrBars.length - 1];
    const minLastHrLow = Math.min(...lastHrBars.map((b) => b.l ?? b.c!));
    const maxLastHrHigh = Math.max(...lastHrBars.map((b) => b.h ?? b.c!));
    const finalClose = finalBar.c!;
    const firstOpen = firstLastHr.o ?? firstLastHr.c!;

    const rejectedLow =
      minLastHrLow > 0 && finalClose > minLastHrLow && (finalClose - minLastHrLow) / minLastHrLow >= 0.005;
    const dumpedAtClose =
      firstOpen > 0 && (finalClose - firstOpen) / firstOpen <= -0.02 && finalClose <= minLastHrLow * 1.003;

    const suffix = sessionDate !== targetDate ? ` (${sessionDate.slice(5)})` : '';
    let lastHourAction = `Tenang menahan lantai${suffix}`;
    if (dumpedAtClose) {
      lastHourAction = `Waspada guyuran akhir sesi${suffix}`;
    } else if (sharePct >= 30 && !dumpedAtClose) {
      lastHourAction = `Tampung tebal jam terakhir (${sharePct}% vol harian)${suffix}`;
    } else if (rejectedLow) {
      lastHourAction = `Sempat ditekan ke Rp ${Math.round(minLastHrLow).toLocaleString('id-ID')} lalu ditarik balik${suffix}`;
    } else if (finalClose >= maxLastHrHigh * 0.995) {
      lastHourAction = `Ditutup rapat di atas area sore${suffix}`;
    }

    return {
      lastHourVolSharePct: sharePct,
      lastHourAction,
      rejectedLow,
      dumpedAtClose,
    };
  } catch {
    return fallback;
  }
}

async function fetchFundamentalLite(
  symbol: string,
  session: YahooCrumbSession | null
): Promise<FundamentalLite> {
  const empty: FundamentalLite = {
    sector: null,
    peRatio: null,
    pbvRatio: null,
    roePct: null,
    dividendYieldPct: null,
  };
  if (!session) return empty;
  try {
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${symbol}.JK?modules=defaultKeyStatistics,financialData,summaryDetail,assetProfile&crumb=${encodeURIComponent(session.crumb)}`;
    const res = await fetchWithTimeout(url, 5500, { Cookie: session.cookie });
    if (!res.ok) return empty;
    const json = (await res.json()) as {
      quoteSummary?: {
        result?: Array<{
          defaultKeyStatistics?: Record<string, unknown>;
          financialData?: Record<string, unknown>;
          summaryDetail?: Record<string, unknown>;
          assetProfile?: { sector?: string };
        }>;
      };
    };
    const r = json.quoteSummary?.result?.[0];
    if (!r) return empty;
    const pe = extractRawNumber(r.summaryDetail?.trailingPE);
    const pbv = extractRawNumber(r.defaultKeyStatistics?.priceToBook);
    const roe = extractRawNumber(r.financialData?.returnOnEquity);
    const div = extractRawNumber(r.summaryDetail?.dividendYield);
    return {
      sector: r.assetProfile?.sector ?? null,
      peRatio: pe !== null ? Number(pe.toFixed(2)) : null,
      pbvRatio: pbv !== null ? Number(pbv.toFixed(2)) : null,
      roePct: roe !== null ? Number((roe * 100).toFixed(1)) : null,
      dividendYieldPct: div !== null ? Number((div * 100).toFixed(2)) : null,
    };
  } catch {
    return empty;
  }
}

/**
 * Discovers active mid/small-cap BEI stocks outside the 108 core list (like COIN, DGNS, KDTN)
 * with real liquidity (anti-FCA >= Rp 60, decent volume) so Pola 1 catches them before they pop.
 */
async function discoverActiveBeiStocks(
  session: YahooCrumbSession | null,
  excludeSet: Set<string>
): Promise<string[]> {
  if (!session) return [];
  const postScreen = async (body: Record<string, unknown>): Promise<ScreenerQuote[]> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const url = `https://query2.finance.yahoo.com/v1/finance/screener?crumb=${encodeURIComponent(session.crumb)}`;
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          ...REQUEST_HEADERS,
          Cookie: session.cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) return [];
      const json = (await res.json()) as {
        finance?: { result?: Array<{ quotes?: ScreenerQuote[] }> };
      };
      return json.finance?.result?.[0]?.quotes ?? [];
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };

  // Query actively traded non-gocap IDX stocks: (1) live green ignitions +2%..+14% today, (2) quiet dry-up pullbacks
  const [liveIgnitions, highAvgVol] = await Promise.all([
    postScreen({
      size: 50,
      offset: 0,
      sortField: 'dayvolume',
      sortType: 'DESC',
      quoteType: 'EQUITY',
      query: {
        operator: 'AND',
        operands: [
          { operator: 'eq', operands: ['region', 'id'] },
          { operator: 'btwn', operands: ['intradayprice', 65, 5000] },
          { operator: 'gt', operands: ['dayvolume', 1_500_000] },
          { operator: 'btwn', operands: ['percentchange', 1.8, 14.5] },
        ],
      },
    }),
    postScreen({
      size: 50,
      offset: 0,
      sortField: 'avgdailyvol3m',
      sortType: 'DESC',
      quoteType: 'EQUITY',
      query: {
        operator: 'AND',
        operands: [
          { operator: 'eq', operands: ['region', 'id'] },
          { operator: 'btwn', operands: ['intradayprice', 65, 3000] },
          { operator: 'gt', operands: ['avgdailyvol3m', 3_000_000] },
          { operator: 'btwn', operands: ['percentchange', -3.5, 3.5] },
        ],
      },
    }),
  ]);

  const ranked = new Map<string, number>();
  for (const q of [...liveIgnitions, ...highAvgVol]) {
    const rawSym = q.symbol ?? '';
    if (!rawSym.endsWith('.JK')) continue;
    const sym = normalizeIdxSymbol(rawSym.replace(/\.JK$/i, ''));
    if (!sym || sym.length !== 4 || excludeSet.has(sym)) continue;
    const price = q.regularMarketPrice ?? 0;
    const vol = q.regularMarketVolume ?? 0;
    const avg3m = q.averageDailyVolume3Month ?? 0;
    const chg = q.regularMarketChangePercent ?? 0;
    if (price < 65 || Math.max(avg3m, vol) * price < 1_000_000_000) continue;
    const volBoost = avg3m > 0 ? vol / avg3m : 1;
    const isLiveIgnition = chg >= 1.8 && chg <= 14.5 && vol * price >= 1_000_000_000;
    const score =
      (isLiveIgnition ? 8 + Math.min(volBoost, 4) : volBoost > 0.05 && volBoost <= 0.65 ? 5 : 1) +
      Math.min((Math.max(avg3m, vol) * price) / 5_000_000_000, 4);
    const prev = ranked.get(sym) ?? -1;
    if (score > prev) ranked.set(sym, score);
  }

  return Array.from(ranked.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 44)
    .map(([sym]) => sym);
}

function getWibSessionProgress(barDate: string): { isIntradayPartial: boolean; volumeScale: number } {
  const now = new Date();
  const wibIso = new Date(now.getTime() + 7 * 3600 * 1000).toISOString();
  const todayWib = wibIso.slice(0, 10);
  if (barDate !== todayWib) {
    return { isIntradayPartial: false, volumeScale: 1 };
  }
  const hh = Number(wibIso.slice(11, 13));
  const mm = Number(wibIso.slice(14, 16));
  const minsOfDay = hh * 60 + mm;

  // BEI trading hours: 09:00-12:00 (180m) + 13:30-16:00 (150m) = 330 total mins
  if (minsOfDay >= 16 * 60) {
    return { isIntradayPartial: false, volumeScale: 1 };
  }
  let elapsed = 0;
  if (minsOfDay <= 9 * 60) {
    elapsed = 15;
  } else if (minsOfDay <= 12 * 60) {
    elapsed = minsOfDay - 9 * 60;
  } else if (minsOfDay < 13 * 60 + 30) {
    elapsed = 180;
  } else {
    elapsed = 180 + (minsOfDay - (13 * 60 + 30));
  }
  const safeElapsed = Math.max(20, Math.min(330, elapsed));
  return {
    isIntradayPartial: safeElapsed < 315,
    volumeScale: Number((330 / safeElapsed).toFixed(2)),
  };
}

function evaluateStage1Daily(
  symbol: string,
  bars: DailyBar[],
  longName: string | null,
  forceInclude = false
): Stage1PreSurge | null {
  if (bars.length < 25) return null;

  const closes = bars.map((b) => b.close);
  const ema20Series = calculateEmaSeries(closes, 20);
  const ema50Series = calculateEmaSeries(closes, Math.min(50, bars.length));

  const i = bars.length - 1;
  const last = bars[i];
  const prev = bars[i - 1];

  // Hard anti-FCA / anti-gocap guard (unless manual audit)
  if (!forceInclude && last.close < 60) return null;

  const { isIntradayPartial, volumeScale } = getWibSessionProgress(last.date);
  const effectiveTodayVol = Math.round(last.volume * volumeScale);

  const prev20 = bars.slice(Math.max(0, i - 20), i);
  const avgVol20d = prev20.reduce((s, b) => s + b.volume, 0) / Math.max(prev20.length, 1);
  const avgValue20Idr =
    prev20.reduce((s, b) => s + b.volume * b.close, 0) / Math.max(prev20.length, 1);
  const todayValueIdr = last.volume * last.close;
  const effectiveTodayValIdr = effectiveTodayVol * last.close;

  // Hard anti-illiquid-trap guard (blocks SOSS/BESS micro-transactions Rp 10-30 juta!)
  if (!forceInclude && (avgValue20Idr < 1_000_000_000 || effectiveTodayValIdr < 220_000_000)) {
    return null;
  }

  const changePct =
    prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;
  const volRatio20d = avgVol20d > 0 ? Number((effectiveTodayVol / avgVol20d).toFixed(2)) : 0;

  // Peak volume in preceding 2..12 trading days (the "prior spike / bandar entry" signature of COIN/DGNS/KDTN)
  const spikeWindow = bars.slice(Math.max(0, i - 12), i);
  let peakVol12d = 0;
  let peakVolDate = prev.date;
  for (const b of spikeWindow) {
    if (b.volume > peakVol12d) {
      peakVol12d = b.volume;
      peakVolDate = b.date;
    }
  }
  const dryUpPct =
    peakVol12d > 0
      ? Number(Math.max(0, Math.min(99, (1 - effectiveTodayVol / peakVol12d) * 100)).toFixed(0))
      : 0;
  const prevDryUpPct =
    peakVol12d > 0
      ? Number(Math.max(0, Math.min(99, (1 - prev.volume / peakVol12d) * 100)).toFixed(0))
      : 0;

  const ema20 = Math.round(ema20Series[i] ?? last.close);
  const ema50 = Math.round(ema50Series[i] ?? ema20);
  const rsi14 = calculateRsi14(closes);

  const win20 = bars.slice(Math.max(0, i - 19), i + 1);
  const support20 = Math.min(...win20.map((b) => b.low));
  const distToSupportPct =
    support20 > 0 ? Number((((last.close - support20) / support20) * 100).toFixed(1)) : 0;
  const distToEma20Pct =
    ema20 > 0 ? Number((((last.close - ema20) / ema20) * 100).toFixed(1)) : 0;

  // Measure multi-day flat floor (like COIN 3 days at 330-332 or HEAL 3 days at 448-450)
  const last3 = bars.slice(Math.max(0, i - 2), i + 1);
  const closeMin3 = Math.min(...last3.map((b) => b.close));
  const closeMax3 = Math.max(...last3.map((b) => b.close));
  const floorRange3dPct =
    closeMin3 > 0 ? Number((((closeMax3 - closeMin3) / closeMin3) * 100).toFixed(1)) : 0;

  let floorDays = 1;
  for (let idx = i - 1; idx >= Math.max(0, i - 5); idx--) {
    const diffPct = Math.abs((bars[idx].close - last.close) / Math.max(last.close, 1)) * 100;
    if (diffPct <= 2.2) floorDays++;
    else break;
  }

  const rangeDay = last.high - last.low;
  const clvPct = rangeDay > 0 ? Math.round(((last.close - last.low) / rangeDay) * 100) : 50;

  // Check if OBV over the last 10 sessions is still holding positive / above its 10d floor (prior buyer still inside)
  let obv = 0;
  const obvArr: number[] = [0];
  for (let idx = 1; idx < bars.length; idx++) {
    if (bars[idx].close > bars[idx - 1].close) obv += bars[idx].volume;
    else if (bars[idx].close < bars[idx - 1].close) obv -= bars[idx].volume;
    obvArr.push(obv);
  }
  const obvNow = obvArr[obvArr.length - 1];
  const obv12Ago = obvArr[Math.max(0, obvArr.length - 13)];
  const obvHolding = obvNow >= obv12Ago * 0.98;

  // Anti falling-knife guard (rejects PANI -6.8% / -19% below EMA20, SMIL -6.9% / -16% below EMA20)
  const isFallingKnife = changePct <= -4.2 || distToEma20Pct <= -14.0;

  // --- SUB-POLA 0 (HIGHEST PRIORITY): IGNITION 1-2 HARI (MESIN BARU MENYALA HIJAU + VOLUME MELEDAK DARI LANTAI/PULLBACK) ---
  // Catches real live turns like PTRO / COIN / DGNS / HEAL AS SOON AS money pours in, eliminating 196 sleeping clones!
  const prevDistSup =
    support20 > 0 ? ((prev.close - support20) / support20) * 100 : 100;
  const volVsPrev = prev.volume > 0 ? effectiveTodayVol / prev.volume : 0;
  const isIgnition12h =
    changePct >= 2.0 &&
    changePct <= 14.5 &&
    clvPct >= 55 &&
    volRatio20d >= 1.15 &&
    volVsPrev >= 1.45 &&
    effectiveTodayValIdr >= 1_500_000_000 &&
    rsi14 >= 35 &&
    rsi14 <= 72 &&
    (prevDistSup <= 14 || prev.close <= ema20 * 1.04 || prevDryUpPct >= 40);

  // --- SUB-POLA 1A: VOLUME DRY-UP KETAT 70%-95% DI LANTAI / EMA20 (POLA COIN / DGNS / KDTN) ---
  // Tightened so sleepy blue chips without a real prior bandar spike no longer flood the list
  const hadPriorSpike =
    peakVol12d >= avgVol20d * 1.75 &&
    peakVol12d >= effectiveTodayVol * 3.5 &&
    avgValue20Idr >= 1_500_000_000;
  const sharpDryUp =
    dryUpPct >= 70 &&
    volRatio20d > 0.05 &&
    volRatio20d <= 0.62 &&
    (!isIntradayPartial || prevDryUpPct >= 50);
  const brakingDrop = changePct >= -3.2 && changePct <= 3.0 && clvPct >= 35;
  const nearEma20OrFloor =
    (distToEma20Pct >= -3.5 && distToEma20Pct <= 4.0) ||
    (floorRange3dPct <= 3.0 && floorDays >= 2) ||
    distToSupportPct <= 4.5;

  const isDryUpMatch =
    !isFallingKnife && hadPriorSpike && sharpDryUp && brakingDrop && nearEma20OrFloor && rsi14 <= 64;

  // --- SUB-POLA 1B: TITIK JENUH LANTAI + VOLUME TAMPUNG SORE (POLA HEAL / AUTO / DMAS) ---
  const isDeepOversoldFloor =
    !isFallingKnife &&
    rsi14 <= 28 &&
    distToSupportPct <= 2.5 &&
    changePct >= -2.5 &&
    changePct <= 3.0 &&
    distToEma20Pct >= -13.0;

  if (!isIgnition12h && !isDryUpMatch && !isDeepOversoldFloor && !forceInclude) return null;

  // Choose primary sub-pattern (Live Ignition 1-2H takes top priority!)
  const subPattern: PreSurgeSubPattern = isIgnition12h
    ? 'IGNITION_1_2H'
    : isDeepOversoldFloor && (rsi14 <= 25 || !isDryUpMatch)
      ? 'JENUH_TAMPUNG_SORE'
      : 'VOLUME_DRY_UP';

  const prelimScore =
    subPattern === 'IGNITION_1_2H'
      ? 6 +
        (volRatio20d >= 1.8 ? 2 : 1) +
        (clvPct >= 70 ? 2 : 1) +
        (obvHolding ? 1 : 0)
      : subPattern === 'VOLUME_DRY_UP'
        ? (dryUpPct >= 80 ? 3 : 2) +
          (floorDays >= 2 || Math.abs(distToEma20Pct) <= 2.0 ? 2 : 1) +
          (obvHolding ? 1 : 0) +
          (clvPct >= 45 ? 1 : 0)
        : (rsi14 <= 23 ? 4 : 3) +
          (distToSupportPct <= 1.5 ? 2 : 1) +
          (volRatio20d >= 1.15 || floorDays >= 2 ? 2 : 0);

  return {
    symbol,
    longName,
    bars,
    ema20Series,
    last,
    changePct,
    subPattern,
    peakVol12d,
    peakVolDate,
    avgVol20d,
    avgValue20Idr,
    todayValueIdr,
    dryUpPct,
    volRatio20d,
    rsi14,
    ema20,
    ema50,
    support20,
    distToSupportPct,
    distToEma20Pct,
    floorDays,
    floorRange3dPct,
    clvPct,
    obvHolding,
    prelimScore,
  };
}

function finalizePreSurgeCandidate(
  s1: Stage1PreSurge,
  intra: IntradayLastHourStats,
  fund: FundamentalLite,
  discoverySource: PreSurgeDiscoverySource
): PreSurgeCandidate {
  const known = IDX_UNIVERSE.find((u) => u.symbol === s1.symbol);
  const isProfitable =
    (fund.roePct !== null && fund.roePct > 0) ||
    (fund.peRatio !== null && fund.peRatio > 0 && fund.peRatio <= 35);
  const isLossMaker =
    (fund.roePct !== null && fund.roePct < 0) || (fund.peRatio !== null && fund.peRatio < 0);

  let checks: ConfluenceCheck[];
  if (s1.subPattern === 'IGNITION_1_2H') {
    checks = [
      {
        label: '1. Mesin Baru Menyala Hijau (+2% s/d +14,5%, Belum Pucuk ARA)',
        passed: s1.changePct >= 2.0 && s1.changePct <= 14.5,
        detail: `Menguat ${s1.changePct >= 0 ? '+' : ''}${s1.changePct.toFixed(1)}% hari ini dengan ruang kenaikan lanjutan 1–2 hari masih terbuka.`,
      },
      {
        label: '2. Ledakan Volume Nyata (>= 1,15x Rata-Rata 20H & Lampaui Kemarin)',
        passed: s1.volRatio20d >= 1.15,
        detail: `Proyeksi volume ${s1.volRatio20d.toFixed(2)}x rata-rata 20 hari (likuiditas aktif Rp ${(s1.avgValue20Idr / 1e9).toFixed(1)} M/hari).`,
      },
      {
        label: '3. Dominasi Pembeli Kuat (CLV >= 55%, Tidak Diguyur di Atas)',
        passed: s1.clvPct >= 55 && !intra.dumpedAtClose,
        detail: `Harga bertahan di ${s1.clvPct}% rentang harian · ${intra.lastHourAction}.`,
      },
      {
        label: '4. Muncul dari Area Lantai / Pullback (RSI <= 72, Belum Overbought)',
        passed: s1.rsi14 <= 72 && s1.obvHolding,
        detail: `RSI14 ${s1.rsi14} · Jarak EMA20 ${s1.distToEma20Pct >= 0 ? '+' : ''}${s1.distToEma20Pct.toFixed(1)}% · OBV ${s1.obvHolding ? 'mendukung akumulasi' : 'netral'}.`,
      },
      {
        label: '5. Pengaman Fundamental & Anti-FCA (>= Rp 65)',
        passed: isProfitable && s1.last.close >= 65,
        detail: isProfitable
          ? `PER ${fund.peRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}%${fund.dividendYieldPct ? ` · Div ${fund.dividendYieldPct.toFixed(1)}%` : ''}.`
          : 'Momentum teknikal jangka pendek (1–2 hari) — wajib disiplin Cut Loss ketat di bawah low hari ini.',
      },
    ];
  } else if (s1.subPattern === 'VOLUME_DRY_UP') {
    checks = [
      {
        label: '1. Volume Menyusut Tajam (Dry-Up >= 70% dari Puncak 12 Hari)',
        passed: s1.dryUpPct >= 70 && s1.volRatio20d <= 0.62,
        detail: `Volume susut -${s1.dryUpPct}% dari puncak ${s1.peakVolDate} (${s1.volRatio20d.toFixed(2)}x rata-rata 20H) — penjual mulai kehabisan barang.`,
      },
      {
        label: '2. Harga Mengerem & Menjaga Lantai / EMA20 (Anti Pisau Jatuh)',
        passed: s1.changePct >= -3.2 && (Math.abs(s1.distToEma20Pct) <= 4.0 || s1.floorDays >= 2 || s1.distToSupportPct <= 4.5),
        detail: `Perubahan ${s1.changePct >= 0 ? '+' : ''}${s1.changePct.toFixed(1)}% · Jarak EMA20 ${s1.distToEma20Pct >= 0 ? '+' : ''}${s1.distToEma20Pct.toFixed(1)}% · Lantai bertahan ${s1.floorDays} hari (rentang 3H ${s1.floorRange3dPct}%).`,
      },
      {
        label: '3. Jejak Jam Terakhir (14:45–16:00) Tidak Diguyur',
        passed: !intra.dumpedAtClose && (intra.rejectedLow || s1.clvPct >= 35 || (intra.lastHourVolSharePct ?? 0) >= 15),
        detail: `${intra.lastHourAction}${intra.lastHourVolSharePct !== null ? ` · Porsi vol sore ${intra.lastHourVolSharePct}%` : ''}.`,
      },
      {
        label: '4. Arus Akumulasi Sebelumnya Masih Bertahan (OBV / Likuiditas Aktif)',
        passed: s1.obvHolding && s1.avgValue20Idr >= 1_500_000_000,
        detail: `OBV 12H ${s1.obvHolding ? 'masih bertahan (indikasi pengumpul belum keluar)' : 'mulai melandai'} · Rata-rata transaksi Rp ${(s1.avgValue20Idr / 1e9).toFixed(1)} M/hari.`,
      },
      {
        label: '5. Pengaman Fundamental (Perusahaan Untung & Tidak FCA)',
        passed: isProfitable,
        detail: isProfitable
          ? `PER ${fund.peRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}%${fund.dividendYieldPct ? ` · Div ${fund.dividendYieldPct.toFixed(1)}%` : ''}.`
          : isLossMaker
            ? `Catatan spekulatif: ROE ${fund.roePct?.toFixed(1) ?? 'negatif'}% (seperti pola COIN) — wajib SL ketat di bawah lantai.`
            : 'Data fundamental parsial — prioritaskan disiplin Cut Loss lantai.',
      },
    ];
  } else {
    const strongEveningAbsorption =
      (intra.lastHourVolSharePct !== null && intra.lastHourVolSharePct >= 28 && !intra.dumpedAtClose) ||
      s1.volRatio20d >= 1.2 ||
      s1.floorDays >= 2;
    checks = [
      {
        label: '1. Titik Jenuh Jual Ekstrem (RSI <= 28) di Lantai Support',
        passed: s1.rsi14 <= 28 && s1.distToSupportPct <= 2.5,
        detail: `RSI14 ${s1.rsi14} (jenuh jual) · Hanya +${s1.distToSupportPct.toFixed(1)}% di atas support 20H (Rp ${s1.support20.toLocaleString('id-ID')}).`,
      },
      {
        label: '2. Penurunan Mulai Mengerem (Bukan Pisau Jatuh)',
        passed: s1.changePct >= -2.5 && s1.distToEma20Pct >= -13.0,
        detail: `Hari ini ${s1.changePct >= 0 ? '+' : ''}${s1.changePct.toFixed(1)}% (${s1.distToEma20Pct.toFixed(1)}% vs EMA20) · Bertahan ${s1.floorDays} hari di area lantai.`,
      },
      {
        label: '3. Penumpukan Volume Sore / Tampung Lantai (Pola HEAL / AUTO)',
        passed: strongEveningAbsorption && !intra.dumpedAtClose,
        detail: `${intra.lastHourAction} · Vol harian ${s1.volRatio20d.toFixed(2)}x rata-rata${intra.lastHourVolSharePct !== null ? ` · Porsi jam terakhir ${intra.lastHourVolSharePct}%` : ''}.`,
      },
      {
        label: '4. Pengaman Fundamental Sehat (Anti Jebakan Saham Rugi)',
        passed: isProfitable,
        detail: isProfitable
          ? `Fundamental menopang pantulan: PER ${fund.peRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}%${fund.dividendYieldPct ? ` · Div ${fund.dividendYieldPct.toFixed(1)}%` : ''}.`
          : `Waspada: laba/ROE belum positif (${fund.roePct !== null ? `${fund.roePct}%` : 'N/A'}) — risiko jebol support lebih tinggi.`,
      },
      {
        label: '5. Likuiditas Aman & Bukan Papan FCA',
        passed: s1.last.close >= 60 && s1.avgValue20Idr >= 1_500_000_000,
        detail: `Harga Rp ${s1.last.close.toLocaleString('id-ID')} · Rata-rata transaksi Rp ${(s1.avgValue20Idr / 1e9).toFixed(1)} M/hari.`,
      },
    ];
  }

  const score = checks.filter((c) => c.passed).length;
  const grade: PreSurgeGrade =
    score >= 4 && !intra.dumpedAtClose && (s1.subPattern !== 'JENUH_TAMPUNG_SORE' || isProfitable)
      ? 'SIAP_SORE'
      : 'PANTAU_1530';
  const gradeLabel =
    s1.subPattern === 'IGNITION_1_2H'
      ? grade === 'SIAP_SORE'
        ? 'PELUANG TINGGI 1–2 HARI'
        : 'PANTAU MOMENTUM'
      : grade === 'SIAP_SORE'
        ? 'SIAP BELI SORE (15:30)'
        : 'PANTAU CEK BROKER 15:30';

  const subPatternLabel =
    s1.subPattern === 'IGNITION_1_2H'
      ? 'Peluang 1–2 Hari · Mesin Baru Menyala (Pola PTRO/COIN)'
      : s1.subPattern === 'VOLUME_DRY_UP'
        ? '1A · Volume Kering di Lantai (Pola COIN/DGNS)'
        : '1B · Jenuh Tampung Sore (Pola HEAL/AUTO)';

  const floorRef = Math.min(s1.last.low, s1.support20 > 0 ? Math.max(s1.support20, s1.last.close * 0.96) : s1.last.low);
  const entryAreaMin = roundToBeiTick(Math.min(s1.last.close, floorRef * 1.005), 'floor');
  const entryAreaMax = roundToBeiTick(s1.last.close * 1.01, 'ceil');
  const rawCutLoss = Math.min(floorRef * 0.975, s1.last.close * 0.97);
  const cutLoss = Math.max(50, roundToBeiTick(rawCutLoss, 'floor'));
  const tp1 = roundToBeiTick(s1.last.close * 1.05, 'ceil');
  const tp2 = roundToBeiTick(s1.last.close * 1.095, 'ceil');
  const riskPct = Number((((s1.last.close - cutLoss) / Math.max(s1.last.close, 1)) * 100).toFixed(1));
  const rewardTp1Pct = Number((((tp1 - s1.last.close) / Math.max(s1.last.close, 1)) * 100).toFixed(1));

  const fundamentalNote = isProfitable
    ? `PER ${fund.peRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}%${fund.dividendYieldPct ? ` · Div ${fund.dividendYieldPct.toFixed(1)}%` : ''}`
    : isLossMaker
      ? `Spekulatif (ROE ${fund.roePct?.toFixed(1) ?? '-'}% — wajib SL ketat)`
      : 'Fundamental terbatas — disiplin SL lantai';

  const headline =
    s1.subPattern === 'IGNITION_1_2H'
      ? `Baru menyala ${s1.changePct >= 0 ? '+' : ''}${s1.changePct.toFixed(1)}% dengan lonjakan volume ${s1.volRatio20d.toFixed(2)}x (CLV ${s1.clvPct}%) dari area dasar — peluang lanjut 1–2 hari.`
      : s1.subPattern === 'VOLUME_DRY_UP'
        ? `Volume menyusut -${s1.dryUpPct}% dari puncak ${s1.peakVolDate}, harga menahan lantai ${s1.floorDays} hari dekat ${Math.abs(s1.distToEma20Pct) <= 3.5 ? `EMA20 (Rp ${s1.ema20.toLocaleString('id-ID')})` : `support Rp ${s1.support20.toLocaleString('id-ID')}`}.`
        : `RSI jenuh jual (${s1.rsi14}) tepat +${s1.distToSupportPct.toFixed(1)}% di atas support Rp ${s1.support20.toLocaleString('id-ID')} · ${intra.lastHourAction}.`;

  const brokerChecklist =
    s1.subPattern === 'IGNITION_1_2H'
      ? `Cek Running Trade & Broker Summary: pastikan Top 3 Buyer sedang net buy bersih (bukan broker ritel saja) dan harga bertahan di atas VWAP tanpa guyuran.`
      : s1.subPattern === 'VOLUME_DRY_UP'
        ? `Cek Broker Summary sejak ${s1.peakVolDate}: pastikan top buyer saat lonjakan lalu BELUM distribusi dan mulai ada tampungan tipis di lantai Rp ${entryAreaMin.toLocaleString('id-ID')}–${entryAreaMax.toLocaleString('id-ID')}.`
        : `Cek Orderbook & Broker Summary jam 15:30: pastikan Bid di Rp ${s1.support20.toLocaleString('id-ID')}–${s1.last.close.toLocaleString('id-ID')} tebal menahan guyuran dan broker institusi/asing mulai net buy.`;

  const recentBars: PreSurgeDailyBar[] = s1.bars.slice(-12).map((b, idx, arr) => {
    const offset = s1.bars.length - arr.length + idx;
    const e20 = s1.ema20Series[offset];
    return {
      date: b.date,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      ema20: e20 !== null ? Math.round(e20) : null,
    };
  });

  return {
    symbol: s1.symbol,
    name: known?.name ?? s1.longName ?? `PT ${s1.symbol} Tbk`,
    sector: known?.sector ?? fund.sector ?? 'Bursa Efek Indonesia',
    lastDate: s1.last.date,
    lastPrice: s1.last.close,
    changePct: s1.changePct,
    subPattern: s1.subPattern,
    subPatternLabel,
    grade,
    gradeLabel,
    discoverySource,
    score,
    totalChecks: checks.length,
    checks,
    peakVol12d: s1.peakVol12d,
    peakVolDate: s1.peakVolDate,
    todayVol: s1.last.volume,
    avgVol20d: Math.round(s1.avgVol20d),
    avgValue20Idr: Math.round(s1.avgValue20Idr),
    todayValueIdr: Math.round(s1.todayValueIdr),
    dryUpPct: s1.dryUpPct,
    volRatio20d: s1.volRatio20d,
    lastHourVolSharePct: intra.lastHourVolSharePct,
    lastHourAction: intra.lastHourAction,
    rsi14: s1.rsi14,
    ema20: s1.ema20,
    ema50: s1.ema50,
    support20: s1.support20,
    distToSupportPct: s1.distToSupportPct,
    distToEma20Pct: s1.distToEma20Pct,
    floorDays: s1.floorDays,
    floorRange3dPct: s1.floorRange3dPct,
    clvPct: s1.clvPct,
    obvHolding: s1.obvHolding,
    peRatio: fund.peRatio,
    pbvRatio: fund.pbvRatio,
    roePct: fund.roePct,
    dividendYieldPct: fund.dividendYieldPct,
    fundamentalNote,
    entryAreaMin,
    entryAreaMax,
    cutLoss,
    tp1,
    tp2,
    riskPct,
    rewardTp1Pct,
    lotCostIdr: s1.last.close * 100,
    headline,
    brokerChecklist,
    recentBars,
  };
}

export async function scanPreSurgeAfternoonRadar(
  forceRefresh = false
): Promise<PreSurgeRadarResponse> {
  if (!forceRefresh && preSurgeCache && preSurgeCache.expiresAt > Date.now()) {
    return { ...preSurgeCache.data, cached: true };
  }

  try {
    const universeSet = new Set<string>(IDX_UNIVERSE.map((u) => u.symbol));
    const session = await getYahooCrumbSession();
    const dynamicSymbols = await discoverActiveBeiStocks(session, universeSet);
    const dynamicSet = new Set<string>(dynamicSymbols);
    const allSymbols = Array.from(new Set([...universeSet, ...dynamicSet]));

    // Stage 1: Fast parallel 3-month daily scan (18 concurrent)
    const stage1List: Stage1PreSurge[] = [];
    for (let i = 0; i < allSymbols.length; i += 18) {
      const batch = allSymbols.slice(i, i + 18);
      const settled = await Promise.all(
        batch.map(async (sym) => {
          const data = await fetchYahooDaily3m(sym);
          if (!data) return null;
          return evaluateStage1Daily(sym, data.bars, data.longName, false);
        })
      );
      for (const item of settled) {
        if (item) stage1List.push(item);
      }
    }

    // Prioritize live IGNITION_1_2H first, then JENUH_TAMPUNG_SORE, then strictest VOLUME_DRY_UP
    const patRank: Record<PreSurgeSubPattern, number> = {
      IGNITION_1_2H: 3,
      JENUH_TAMPUNG_SORE: 2,
      VOLUME_DRY_UP: 1,
    };
    stage1List.sort((a, b) => {
      const pDiff = patRank[b.subPattern] - patRank[a.subPattern];
      if (pDiff !== 0) return pDiff;
      if (b.prelimScore !== a.prelimScore) return b.prelimScore - a.prelimScore;
      return b.volRatio20d - a.volRatio20d;
    });
    const topStage1 = stage1List.slice(0, 18);

    // Stage 2: Enrich top candidates with live 15m last-hour volume share & fundamentals
    const candidates: PreSurgeCandidate[] = [];
    for (let i = 0; i < topStage1.length; i += 8) {
      const batch = topStage1.slice(i, i + 8);
      const enriched = await Promise.all(
        batch.map(async (s1) => {
          const [intra, fund] = await Promise.all([
            fetchIntradayLastHourStats(s1.symbol, s1.last.date),
            fetchFundamentalLite(s1.symbol, session),
          ]);
          const source: PreSurgeDiscoverySource = dynamicSet.has(s1.symbol)
            ? 'ACTIVE_BEI_SCAN'
            : 'UNIVERSE_108';
          return finalizePreSurgeCandidate(s1, intra, fund, source);
        })
      );
      candidates.push(...enriched);
    }

    // Sort: SIAP_SORE first, then IGNITION_1_2H > JENUH_TAMPUNG_SORE > VOLUME_DRY_UP, then highest score
    candidates.sort((a, b) => {
      if (a.grade !== b.grade) return a.grade === 'SIAP_SORE' ? -1 : 1;
      const pDiff = patRank[b.subPattern] - patRank[a.subPattern];
      if (pDiff !== 0) return pDiff;
      if (b.score !== a.score) return b.score - a.score;
      return b.volRatio20d - a.volRatio20d;
    });

    const response: PreSurgeRadarResponse = {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      provider:
        'Yahoo Finance 3M Daily + Intraday 15m (Ignition 1–2H, Volume Kering & Jenuh Tampung) + Scanner Aktif BEI',
      totalScanned: allSymbols.length,
      dynamicScannedCount: dynamicSymbols.length,
      summary: {
        totalDetected: candidates.length,
        readySoreCount: candidates.filter((c) => c.grade === 'SIAP_SORE').length,
        watch1530Count: candidates.filter((c) => c.grade === 'PANTAU_1530').length,
        ignition12hCount: candidates.filter((c) => c.subPattern === 'IGNITION_1_2H').length,
        volumeDryUpCount: candidates.filter((c) => c.subPattern === 'VOLUME_DRY_UP').length,
        jenuhTampungCount: candidates.filter((c) => c.subPattern === 'JENUH_TAMPUNG_SORE').length,
      },
      candidates,
    };

    preSurgeCache = { data: response, expiresAt: Date.now() + PRE_SURGE_CACHE_TTL_MS };
    lkgPreSurgeCache = response;
    return response;
  } catch {
    if (lkgPreSurgeCache) {
      return { ...lkgPreSurgeCache, cached: true, stale: true };
    }
    return {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: true,
      provider: 'Yahoo Finance Daily + 15m',
      totalScanned: IDX_UNIVERSE.length,
      dynamicScannedCount: 0,
      summary: {
        totalDetected: 0,
        readySoreCount: 0,
        watch1530Count: 0,
        ignition12hCount: 0,
        volumeDryUpCount: 0,
        jenuhTampungCount: 0,
      },
      candidates: [],
    };
  }
}

export async function auditSinglePreSurgeSymbol(rawSymbol: string): Promise<PreSurgeCandidate> {
  const symbol = normalizeIdxSymbol(rawSymbol);
  if (!symbol) {
    throw new Error('Kode saham IDX tidak valid. Masukkan 4 huruf (contoh: COIN, DGNS, HEAL, AUTO).');
  }
  const [daily, session] = await Promise.all([
    fetchYahooDaily3m(symbol),
    getYahooCrumbSession(),
  ]);
  if (!daily || daily.bars.length < 25) {
    throw new Error(`Data harian 3 bulan untuk saham ${symbol} tidak tersedia di BEI.`);
  }
  const s1 = evaluateStage1Daily(symbol, daily.bars, daily.longName, true);
  if (!s1) {
    throw new Error(`Data saham ${symbol} belum cukup untuk evaluasi Pola 1 Pra-Lonjakan Sore.`);
  }
  const [intra, fund] = await Promise.all([
    fetchIntradayLastHourStats(symbol, s1.last.date),
    fetchFundamentalLite(symbol, session),
  ]);
  return finalizePreSurgeCandidate(s1, intra, fund, 'AUDIT_MANUAL');
}
