import type {
  ConfluenceCheck,
  DistributionStatus,
  MarketRegimeGate,
  MarketRegimeMode,
  PreSurgeBacktestStats,
  PreSurgeCandidate,
  PreSurgeDailyBar,
  PreSurgeDiscoverySource,
  PreSurgeGrade,
  PreSurgeRadarResponse,
  PreSurgeSubPattern,
  StockSpecies,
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
  insidersPct: number | null;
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
  ema10: number;
  ema20: number;
  ema50: number;
  support20: number;
  distToSupportPct: number;
  distToEma20Pct: number;
  floorDays: number;
  floorRange3dPct: number;
  clvPct: number;
  clvHighCount10d: number;
  gain15dPct: number;
  gain20dLowPct: number;
  low3d: number;
  isVolumeChurning: boolean;
  isEma10Breakdown: boolean;
  obvHolding: boolean;
  rocketAwakeningVolX: number | null;
  rocketDaysSinceAwakening: number | null;
  rocketIgnLow: number | null;
  greenStreakDays: number;
  sympathyGroupName: string | null;
  sympathyLeaderSymbol: string | null;
  sympathyLeaderChangePct: number | null;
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

const CONGLOMERATE_SYMBOLS = new Set([
  'PTRO', 'BREN', 'PANI', 'TPIA', 'CUAN', 'RAJA', 'BRPT', 'CBDK', 'DSSA', 'AMMN',
  'GOTO', 'BUKA', 'MGLV', 'COIN', 'WIFI', 'INET', 'DCII', 'MLPT', 'DATA', 'RATU',
  'BUMI', 'BRMS', 'DEWA', 'ENRG', 'VKTR', 'SGER', 'MNCN', 'BHIT', 'KPIG', 'PACK',
]);

const BIG_CAP_CORE_SYMBOLS = new Set([
  'BBCA', 'BBRI', 'BMRI', 'BBNI', 'BRIS', 'TLKM', 'ASII', 'ICBP', 'INDF', 'KLBF',
  'UNVR', 'CPIN', 'AMRT', 'MYOR', 'HEAL', 'MIKA', 'ISAT', 'EXCL', 'JSMR', 'TOWR',
  'MTEL', 'MAPI', 'ACES', 'AVIA', 'AUTO', 'SMSM', 'SCMA', 'SIDO', 'BYAN',
]);

const CYCLICAL_COMMODITY_SYMBOLS = new Set([
  'ADRO', 'AADI', 'PTBA', 'ITMG', 'HRUM', 'INDY', 'DOID', 'ANTM', 'INCO', 'MDKA',
  'MBMA', 'NCKL', 'TINS', 'MEDC', 'ELSA', 'PGAS', 'AKRA', 'LSIP', 'AALI', 'TAPG',
  'DSNG', 'BSDE', 'CTRA', 'PWON', 'SMRA', 'DMAS', 'PGEO', 'INTP', 'SMGR', 'INKP',
  'TKIM', 'GJTL', 'ESSA', 'SRTG', 'UNTR', 'JPFA', 'BYAN',
]);

interface ConglomerateGroupDef {
  groupName: string;
  members: string[];
}

const CONGLOMERATE_GROUPS: ConglomerateGroupDef[] = [
  { groupName: 'Grup Happy Hapsoro', members: ['RATU', 'RAJA', 'MINA', 'BUVA', 'SINI', 'PSKT'] },
  { groupName: 'Grup Prajogo (Barito)', members: ['BREN', 'PTRO', 'CUAN', 'TPIA', 'BRPT', 'CDIA'] },
  { groupName: 'Grup Bakrie', members: ['BUMI', 'BRMS', 'DEWA', 'ENRG', 'VKTR'] },
  { groupName: 'Grup Aguan / Salim (PIK)', members: ['PANI', 'CBDK', 'INDF', 'ICBP', 'IMAS'] },
  { groupName: 'Grup Sinarmas', members: ['DSSA', 'INKP', 'TKIM', 'BSDE', 'DMAS', 'SMMA'] },
  { groupName: 'Grup Boy Thohir / Adaro', members: ['ADRO', 'AADI', 'ADMR', 'MDKA', 'MBMA', 'SRTG', 'ESSA'] },
  { groupName: 'Grup Emtek', members: ['EMTK', 'SCMA', 'BUKA', 'SAME'] },
  { groupName: 'Grup MNC', members: ['MNCN', 'BMTR', 'BHIT', 'KPIG', 'MSIN'] },
  { groupName: 'Grup Astra', members: ['ASII', 'UNTR', 'AUTO', 'AALI'] },
];

function findConglomerateGroupsForSymbol(symbol: string): ConglomerateGroupDef[] {
  return CONGLOMERATE_GROUPS.filter((g) => g.members.includes(symbol));
}

async function fetchYahooSymbolDaily(
  yahooTicker: string,
  range: '1mo' | '1y' = '1y'
): Promise<{ bars: DailyBar[]; longName: string | null } | null> {
  const encoded = encodeURIComponent(yahooTicker);
  const endpoints = [
    `https://query2.finance.yahoo.com/v8/finance/chart/${encoded}?range=${range}&interval=1d`,
    `https://query1.finance.yahoo.com/v8/finance/chart/${encoded}?range=${range}&interval=1d`,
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
      if (!q || ts.length < 5) continue;

      const isRawDecimal = yahooTicker === '^JKSE' || yahooTicker === 'IDR=X';
      const bars: DailyBar[] = [];
      for (let i = 0; i < ts.length; i++) {
        const c = q.close?.[i];
        if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
        const o = typeof q.open?.[i] === 'number' && q.open[i]! > 0 ? q.open[i]! : c;
        const h = typeof q.high?.[i] === 'number' && q.high[i]! > 0 ? q.high[i]! : Math.max(o, c);
        const l = typeof q.low?.[i] === 'number' && q.low[i]! > 0 ? q.low[i]! : Math.min(o, c);
        const v = typeof q.volume?.[i] === 'number' && q.volume[i]! >= 0 ? q.volume[i]! : 0;
        const d = new Date((ts[i] + 7 * 3600) * 1000).toISOString().slice(0, 10);
        const bar: DailyBar = {
          date: d,
          open: isRawDecimal ? Number(o.toFixed(2)) : Math.round(o),
          high: isRawDecimal ? Number(h.toFixed(2)) : Math.round(h),
          low: isRawDecimal ? Number(l.toFixed(2)) : Math.round(l),
          close: isRawDecimal ? Number(c.toFixed(2)) : Math.round(c),
          volume: Math.round(v),
        };
        if (bars.length > 0 && bars[bars.length - 1].date === d) {
          bars[bars.length - 1] = bar;
        } else {
          bars.push(bar);
        }
      }
      if (bars.length >= 5) {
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

async function fetchYahooDaily3m(
  symbol: string
): Promise<{ bars: DailyBar[]; longName: string | null } | null> {
  // Fetch 1-year daily bars (~240 sessions) for exact same latency while unlocking genuine 1-year per-stock backtesting
  const res = await fetchYahooSymbolDaily(`${symbol}.JK`, '1y');
  if (!res || res.bars.length < 25) return null;
  return res;
}

async function fetchMarketRegimeGate(): Promise<MarketRegimeGate> {
  const defaultGate: MarketRegimeGate = {
    mode: 'SELEKTIF',
    modeLabel: 'MODE SELEKTIF (Porsi 75%)',
    ihsgClose: null,
    ihsgChangePct: null,
    ihsgReturn5dPct: null,
    ihsgAboveEma20: null,
    usdIdr: null,
    usdIdrChangePct: null,
    sizeMultiplier: 0.75,
    minProbabilityThreshold: 65,
    actionSummary:
      'Data IHSG sedang sinkron — tetap selektif pada kandidat probabilitas >= 65% dan cek Broker Summary sebelum masuk.',
  };

  try {
    const [ihsgRes, fxRes] = await Promise.all([
      fetchYahooSymbolDaily('^JKSE', '1y'),
      fetchYahooSymbolDaily('IDR=X', '1mo'),
    ]);

    let ihsgClose: number | null = null;
    let ihsgChangePct: number | null = null;
    let ihsgReturn5dPct: number | null = null;
    let ihsgAboveEma20: boolean | null = null;

    if (ihsgRes && ihsgRes.bars.length >= 22) {
      const bars = ihsgRes.bars;
      const last = bars[bars.length - 1];
      const prev = bars[bars.length - 2];
      const prev5 = bars[Math.max(0, bars.length - 6)];
      const ema20Series = calculateEmaSeries(
        bars.map((b) => b.close),
        20
      );
      const ema20 = ema20Series[ema20Series.length - 1] ?? last.close;
      ihsgClose = Number(last.close.toFixed(1));
      ihsgChangePct =
        prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;
      ihsgReturn5dPct =
        prev5.close > 0 ? Number((((last.close - prev5.close) / prev5.close) * 100).toFixed(2)) : 0;
      ihsgAboveEma20 = last.close >= ema20;
    }

    let usdIdr: number | null = null;
    let usdIdrChangePct: number | null = null;
    if (fxRes && fxRes.bars.length >= 2) {
      const lastFx = fxRes.bars[fxRes.bars.length - 1];
      const prevFx = fxRes.bars[fxRes.bars.length - 2];
      usdIdr = Math.round(lastFx.close);
      usdIdrChangePct =
        prevFx.close > 0
          ? Number((((lastFx.close - prevFx.close) / prevFx.close) * 100).toFixed(2))
          : 0;
    }

    const isDefensive =
      (ihsgChangePct !== null && ihsgChangePct <= -1.0) ||
      (ihsgAboveEma20 === false &&
        ((ihsgChangePct !== null && ihsgChangePct <= -0.45) ||
          (ihsgReturn5dPct !== null && ihsgReturn5dPct <= -1.6) ||
          (usdIdrChangePct !== null && usdIdrChangePct >= 0.55)));

    const isAggressive =
      ihsgAboveEma20 === true &&
      (ihsgChangePct === null || ihsgChangePct >= -0.25) &&
      (ihsgReturn5dPct === null || ihsgReturn5dPct >= -0.5) &&
      (usdIdrChangePct === null || usdIdrChangePct <= 0.45);

    const mode: MarketRegimeMode = isDefensive
      ? 'DEFENSIF_TAHAN_CASH'
      : isAggressive
        ? 'AGRESIF'
        : 'SELEKTIF';

    if (mode === 'DEFENSIF_TAHAN_CASH') {
      return {
        mode,
        modeLabel: 'DEFENSIF — KURANGI PORSI 50% / TAHAN CASH',
        ihsgClose,
        ihsgChangePct,
        ihsgReturn5dPct,
        ihsgAboveEma20,
        usdIdr,
        usdIdrChangePct,
        sizeMultiplier: 0.5,
        minProbabilityThreshold: 70,
        actionSummary:
          'IHSG sedang tertekan di bawah EMA20 / melemah. Hanya masuk kandidat Probabilitas >= 70% yang melawan arus (RS positif) dengan ukuran lot dipotong 50%.',
      };
    }
    if (mode === 'AGRESIF') {
      return {
        mode,
        modeLabel: 'AGRESIF TERUKUR (Porsi Normal 100%)',
        ihsgClose,
        ihsgChangePct,
        ihsgReturn5dPct,
        ihsgAboveEma20,
        usdIdr,
        usdIdrChangePct,
        sizeMultiplier: 1.0,
        minProbabilityThreshold: 60,
        actionSummary:
          'IHSG di atas EMA20 & Rupiah terkendali. Peluang breakout 1–2 hari (Probabilitas >= 60%) layak dieksekusi dengan porsi normal sesuai spesies saham.',
      };
    }
    return {
      mode,
      modeLabel: 'SELEKTIF (Porsi 75%)',
      ihsgClose,
      ihsgChangePct,
      ihsgReturn5dPct,
      ihsgAboveEma20,
      usdIdr,
      usdIdrChangePct,
      sizeMultiplier: 0.75,
      minProbabilityThreshold: 65,
      actionSummary:
        'IHSG bergerak campuran/sideways. Fokus hanya pada saham Probabilitas >= 65% dengan backtest 1 tahun positif & konfirmasi akumulasi broker.',
    };
  } catch {
    return defaultGate;
  }
}

function classifyStockSpecies(
  symbol: string,
  sector: string,
  avgValue20Idr: number,
  bars: DailyBar[]
): {
  species: StockSpecies;
  speciesLabel: string;
  speciesPlaybook: string;
  maxAllocationPct: number;
} {
  const recent20 = bars.slice(-20);
  const avgRange20dPct =
    recent20.reduce(
      (s, b) => s + (b.low > 0 ? ((b.high - b.low) / b.low) * 100 : 0),
      0
    ) / Math.max(recent20.length, 1);
  const sec = sector.toLowerCase();

  if (CONGLOMERATE_SYMBOLS.has(symbol)) {
    return {
      species: 'KONGLOMERASI_NARASI',
      speciesLabel: 'Konglomerasi & Narasi',
      speciesPlaybook:
        'Digerakkan grup pemilik & aksi korporasi. Ikuti awal breakout/pullback EMA20, hindari FOMO setelah naik terlalu tinggi, kawal ketat dengan trailing stop.',
      maxAllocationPct: 12,
    };
  }
  if (BIG_CAP_CORE_SYMBOLS.has(symbol) || avgValue20Idr >= 55_000_000_000) {
    return {
      species: 'BIG_CAP_INSTITUSI',
      speciesLabel: 'Big Cap & Institusi',
      speciesPlaybook:
        'Digerakkan arus asing (Foreign Flow) & institusi. Gerak lebih stabil dan patuh support/EMA20 — cocok porsi lebih besar dengan target swing realistis.',
      maxAllocationPct: 20,
    };
  }
  if (
    CYCLICAL_COMMODITY_SYMBOLS.has(symbol) ||
    /energi|energy|tambang|batu bara|mining|basic|material|properti|real estate|perkebunan|cpo|minyak/i.test(
      sec
    )
  ) {
    return {
      species: 'SIKLIKAL_KOMODITAS',
      speciesLabel: 'Siklikal & Komoditas',
      speciesPlaybook:
        'Sensitif terhadap harga komoditas global & suku bunga. Konfirmasi tren komoditas acuan sebelum masuk; sangat efektif di fase jenuh jual & awal reversal.',
      maxAllocationPct: 15,
    };
  }
  if (avgValue20Idr < 15_000_000_000 || avgRange20dPct >= 5.0) {
    return {
      species: 'LAPIS_3_MOMENTUM',
      speciesLabel: 'Lapis 3 / Momentum Cepat',
      speciesPlaybook:
        'Digerakkan operator/bandar lokal bervolatilitas tinggi. WAJIB porsi kecil (maks 6% modal), ambil untung cepat 1–2 hari, dan Cut Loss disiplin tanpa tawar-menawar.',
      maxAllocationPct: 6,
    };
  }
  return {
    species: 'SIKLIKAL_KOMODITAS',
    speciesLabel: 'Mid-Cap Aktif BEI',
    speciesPlaybook:
      'Saham menengah aktif BEI. Gunakan konfirmasi Broker Summary sore (15:30 WIB) dan bagi penjualan bertahap di TP1 dan TP2.',
    maxAllocationPct: 12,
  };
}

function runPerStock1YearBacktest(
  bars: DailyBar[],
  ema20Series: Array<number | null>,
  subPattern: PreSurgeSubPattern
): PreSurgeBacktestStats {
  const empty: PreSurgeBacktestStats = {
    sampleCount: 0,
    winRate2dPct: 0,
    avgMaxGain2dPct: 0,
    avgMaxDrawdown2dPct: 0,
    expectancyPct: 0,
    qualityTag: 'SAMPEL_SEDIKIT',
  };
  if (bars.length < 40 || subPattern === 'ALARM_DISTRIBUSI') return empty;

  const closes = bars.map((b) => b.close);
  const ema10Series = calculateEmaSeries(closes, 10);
  let sampleCount = 0;
  let wins = 0;
  let sumMaxGain = 0;
  let sumMaxDd = 0;
  let sumNetRet = 0;
  let lastTriggerIdx = -5;

  // Walk forward from bar 22 to bars.length - 3 (strictly no lookahead!)
  for (let i = 22; i < bars.length - 2; i++) {
    if (i - lastTriggerIdx <= 2) continue; // Avoid counting same multi-day cluster twice

    const cur = bars[i];
    const prev = bars[i - 1];
    const minPriceBt = subPattern === 'ROKET_BANGUN' ? 32 : 60;
    if (prev.close <= 0 || cur.close < minPriceBt) continue;

    const chg = ((cur.close - prev.close) / prev.close) * 100;
    const prev20 = bars.slice(i - 20, i);
    const avgVol20 = prev20.reduce((s, b) => s + b.volume, 0) / 20;
    if (avgVol20 <= 0) continue;
    const volRatio = cur.volume / avgVol20;
    const rangeDay = cur.high - cur.low;
    const clv = rangeDay > 0 ? ((cur.close - cur.low) / rangeDay) * 100 : 50;

    let matched = false;
    if (subPattern === 'ROKET_BANGUN') {
      const prevAvgVal = prev20.reduce((s, b) => s + b.volume * b.close, 0) / 20;
      matched =
        prevAvgVal <= 3_000_000_000 &&
        chg >= 4.5 &&
        clv >= 55 &&
        volRatio >= 3.0 &&
        cur.volume * cur.close >= 200_000_000;
    } else if (subPattern === 'KEREK_PELAN') {
      const e10 = ema10Series[i] ?? cur.close;
      const e20 = ema20Series[i] ?? cur.close;
      const prior8 = bars.slice(i - 8, i);
      const clvHighPrior = prior8.filter((b) => {
        const rg = b.high - b.low;
        return rg > 0 ? ((b.close - b.low) / rg) * 100 >= 65 : true;
      }).length;
      matched =
        cur.close >= e10 * 0.99 &&
        e10 >= e20 * 0.995 &&
        chg >= 0.4 &&
        chg <= 8.5 &&
        clv >= 65 &&
        clvHighPrior >= 4;
    } else if (subPattern === 'ESKALASI_BREAKOUT') {
      const prev2 = bars[i - 2];
      const prevChg = prev2 && prev2.close > 0 ? ((prev.close - prev2.close) / prev2.close) * 100 : 0;
      const e10 = ema10Series[i] ?? cur.close;
      const e20 = ema20Series[i] ?? cur.close;
      matched =
        cur.close >= e10 * 0.995 &&
        e10 >= e20 * 0.99 &&
        chg >= 2.0 &&
        chg <= 14.5 &&
        prevChg > 0 &&
        clv >= 70 &&
        volRatio >= 1.25;
    } else if (subPattern === 'REVERSAL_SAPU_LANTAI') {
      const prevRsi = calculateRsi14(closes.slice(0, i));
      const volVsPrev = prev.volume > 0 ? cur.volume / prev.volume : 0;
      matched =
        prevRsi <= 36 &&
        chg >= 2.0 &&
        chg <= 15.0 &&
        clv >= 60 &&
        volRatio >= 2.2 &&
        volVsPrev >= 1.8;
    } else if (subPattern === 'SIMPATI_GRUP') {
      const peak12 = Math.max(...bars.slice(Math.max(0, i - 12), i).map((b) => b.volume));
      const dryUp = peak12 > 0 ? (1 - cur.volume / peak12) * 100 : 0;
      const win20Low = Math.min(...bars.slice(i - 19, i + 1).map((b) => b.low));
      const distSup = win20Low > 0 ? ((cur.close - win20Low) / win20Low) * 100 : 100;
      matched =
        chg >= -3.5 &&
        chg <= 3.5 &&
        (distSup <= 6.0 || dryUp >= 65);
    } else if (subPattern === 'IGNITION_1_2H') {
      const volVsPrev = prev.volume > 0 ? cur.volume / prev.volume : 0;
      const ema20 = ema20Series[i] ?? cur.close;
      const win20Low = Math.min(...bars.slice(i - 19, i + 1).map((b) => b.low));
      const prevDistSup = win20Low > 0 ? ((prev.close - win20Low) / win20Low) * 100 : 100;
      matched =
        chg >= 2.0 &&
        chg <= 15.0 &&
        clv >= 55 &&
        volRatio >= 1.15 &&
        volVsPrev >= 1.4 &&
        (prevDistSup <= 15 || prev.close <= ema20 * 1.05);
    } else if (subPattern === 'VOLUME_DRY_UP') {
      const peak12 = Math.max(...bars.slice(Math.max(0, i - 12), i).map((b) => b.volume));
      const dryUp = peak12 > 0 ? (1 - cur.volume / peak12) * 100 : 0;
      matched =
        peak12 >= avgVol20 * 1.65 &&
        dryUp >= 65 &&
        volRatio > 0.05 &&
        volRatio <= 0.65 &&
        chg >= -3.5 &&
        chg <= 3.0 &&
        clv >= 32;
    } else {
      const rsi = calculateRsi14(closes.slice(0, i + 1));
      const win20Low = Math.min(...bars.slice(i - 19, i + 1).map((b) => b.low));
      const distSup = win20Low > 0 ? ((cur.close - win20Low) / win20Low) * 100 : 100;
      matched = rsi <= 31 && distSup <= 3.5 && chg >= -2.5 && chg <= 3.0;
    }

    if (!matched) continue;
    lastTriggerIdx = i;
    sampleCount++;

    const next1 = bars[i + 1];
    const next2 = bars[i + 2];
    const maxHigh2d = Math.max(next1.high, next2.high);
    const minLow2d = Math.min(next1.low, next2.low);
    const maxGainPct = ((maxHigh2d - cur.close) / cur.close) * 100;
    const maxDdPct = ((minLow2d - cur.close) / cur.close) * 100;

    // Realistic 1-2 day win condition: reached >= +2.5% before hitting -3.5% stop
    const next1Gain = ((next1.high - cur.close) / cur.close) * 100;
    const next1Dd = ((next1.low - cur.close) / cur.close) * 100;
    const next2Gain = ((next2.high - cur.close) / cur.close) * 100;
    const isWin = next1Gain >= 2.5 || (next1Dd > -3.5 && next2Gain >= 2.5);

    if (isWin) wins++;
    sumMaxGain += maxGainPct;
    sumMaxDd += maxDdPct;
    // Net realistic outcome capped at TP2 (+7.5%) / CL (-3.8%) minus 0.4% BEI round-trip fee
    const realized = isWin
      ? Math.min(Math.max(maxGainPct * 0.72, 2.5), 7.5) - 0.4
      : Math.max(((next2.close - cur.close) / cur.close) * 100, -3.8) - 0.4;
    sumNetRet += realized;
  }

  if (sampleCount === 0) return empty;

  const winRate2dPct = Math.round((wins / sampleCount) * 100);
  const avgMaxGain2dPct = Number((sumMaxGain / sampleCount).toFixed(1));
  const avgMaxDrawdown2dPct = Number((sumMaxDd / sampleCount).toFixed(1));
  const expectancyPct = Number((sumNetRet / sampleCount).toFixed(2));

  let qualityTag: PreSurgeBacktestStats['qualityTag'] = 'SAMPEL_SEDIKIT';
  if (sampleCount >= 3) {
    if (winRate2dPct >= 60 && expectancyPct >= 0.4) {
      qualityTag = 'TERUJI_TINGGI';
    } else if (winRate2dPct >= 45 && expectancyPct >= -0.2) {
      qualityTag = 'CUKUP_TERUJI';
    } else {
      qualityTag = 'RAWAN_FAKEOUT';
    }
  }

  return {
    sampleCount,
    winRate2dPct,
    avgMaxGain2dPct,
    avgMaxDrawdown2dPct,
    expectancyPct,
    qualityTag,
  };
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
    insidersPct: null,
  };
  if (!session) return empty;
  try {
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${symbol}.JK?modules=defaultKeyStatistics,financialData,summaryDetail,assetProfile,majorHoldersBreakdown&crumb=${encodeURIComponent(session.crumb)}`;
    const res = await fetchWithTimeout(url, 5500, { Cookie: session.cookie });
    if (!res.ok) return empty;
    const json = (await res.json()) as {
      quoteSummary?: {
        result?: Array<{
          defaultKeyStatistics?: Record<string, unknown>;
          financialData?: Record<string, unknown>;
          summaryDetail?: Record<string, unknown>;
          majorHoldersBreakdown?: Record<string, unknown>;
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
    const rawInsiders =
      extractRawNumber(r.majorHoldersBreakdown?.insidersPercentHeld) ??
      extractRawNumber(r.defaultKeyStatistics?.heldPercentInsiders);
    return {
      sector: r.assetProfile?.sector ?? null,
      peRatio: pe !== null ? Number(pe.toFixed(2)) : null,
      pbvRatio: pbv !== null ? Number(pbv.toFixed(2)) : null,
      roePct: roe !== null ? Number((roe * 100).toFixed(1)) : null,
      dividendYieldPct: div !== null ? Number((div * 100).toFixed(2)) : null,
      insidersPct: rawInsiders !== null ? Number((rawInsiders * 100).toFixed(1)) : null,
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

  // Query BEI stocks:
  // (1) live green ignitions +1.8%..+14.5% today
  // (2) quiet dry-up pullbacks
  // (3) sleeping BEI micro-liquidity shells waking up (Rp 32..1,500 — empirical MGLV/PACK/PGUN/CBRE DNA!)
  // (4) controlled slow-grind daily climbers (Pola DEWI: steady green +0.3%..+14% with active turnover)
  // (5) high-volume distribution / churning check
  const [liveIgnitions, highAvgVol, rocketAwakenings, slowGrindClimbers, distributionWatch] =
    await Promise.all([
      postScreen({
        size: 55,
        offset: 0,
        sortField: 'dayvolume',
        sortType: 'DESC',
        quoteType: 'EQUITY',
        query: {
          operator: 'AND',
          operands: [
            { operator: 'eq', operands: ['region', 'id'] },
            { operator: 'btwn', operands: ['intradayprice', 60, 50000] },
            { operator: 'gt', operands: ['dayvolume', 1_000_000] },
            { operator: 'btwn', operands: ['percentchange', 1.8, 15.0] },
          ],
        },
      }),
      postScreen({
        size: 55,
        offset: 0,
        sortField: 'avgdailyvol3m',
        sortType: 'DESC',
        quoteType: 'EQUITY',
        query: {
          operator: 'AND',
          operands: [
            { operator: 'eq', operands: ['region', 'id'] },
            { operator: 'btwn', operands: ['intradayprice', 60, 50000] },
            { operator: 'gt', operands: ['avgdailyvol3m', 2_000_000] },
            { operator: 'btwn', operands: ['percentchange', -3.5, 3.5] },
          ],
        },
      }),
      postScreen({
        size: 60,
        offset: 0,
        sortField: 'percentchange',
        sortType: 'DESC',
        quoteType: 'EQUITY',
        query: {
          operator: 'AND',
          operands: [
            { operator: 'eq', operands: ['region', 'id'] },
            { operator: 'btwn', operands: ['intradayprice', 32, 2500] },
            { operator: 'gt', operands: ['dayvolume', 300_000] },
            { operator: 'btwn', operands: ['percentchange', 4.5, 35] },
          ],
        },
      }),
      postScreen({
        size: 55,
        offset: 0,
        sortField: 'percentchange',
        sortType: 'DESC',
        quoteType: 'EQUITY',
        query: {
          operator: 'AND',
          operands: [
            { operator: 'eq', operands: ['region', 'id'] },
            { operator: 'btwn', operands: ['intradayprice', 60, 50000] },
            { operator: 'gt', operands: ['dayvolume', 400_000] },
            { operator: 'btwn', operands: ['percentchange', 0.3, 15.0] },
          ],
        },
      }),
      postScreen({
        size: 35,
        offset: 0,
        sortField: 'dayvolume',
        sortType: 'DESC',
        quoteType: 'EQUITY',
        query: {
          operator: 'AND',
          operands: [
            { operator: 'eq', operands: ['region', 'id'] },
            { operator: 'btwn', operands: ['intradayprice', 60, 50000] },
            { operator: 'gt', operands: ['dayvolume', 3_000_000] },
            { operator: 'btwn', operands: ['percentchange', -15, 2.5] },
          ],
        },
      }),
    ]);

  const ranked = new Map<string, number>();
  for (const q of [
    ...liveIgnitions,
    ...highAvgVol,
    ...rocketAwakenings,
    ...slowGrindClimbers,
    ...distributionWatch,
  ]) {
    const rawSym = q.symbol ?? '';
    if (!rawSym.endsWith('.JK')) continue;
    const sym = normalizeIdxSymbol(rawSym.replace(/\.JK$/i, ''));
    if (!sym || sym.length !== 4 || excludeSet.has(sym)) continue;
    const price = q.regularMarketPrice ?? 0;
    const vol = q.regularMarketVolume ?? 0;
    const avg3m = q.averageDailyVolume3Month ?? 0;
    const chg = q.regularMarketChangePercent ?? 0;
    const todayVal = vol * price;
    const avgVal = avg3m * price;
    const volBoost = avg3m > 0 ? vol / avg3m : 1;

    const isRocketShell =
      price >= 32 &&
      price <= 2500 &&
      chg >= 4.5 &&
      todayVal >= 200_000_000 &&
      avgVal <= 3_000_000_000 &&
      volBoost >= 3.0;
    const isSlowGrindShell =
      price >= 60 &&
      price <= 50_000 &&
      chg >= 0.3 &&
      chg <= 15.0 &&
      todayVal >= 500_000_000 &&
      Math.max(avgVal, todayVal) >= 700_000_000;

    if (
      !isRocketShell &&
      !isSlowGrindShell &&
      (price < 60 || Math.max(avg3m, vol) * price < 1_000_000_000)
    ) {
      continue;
    }

    const isLiveIgnition = chg >= 1.8 && chg <= 14.5 && todayVal >= 1_000_000_000;
    const isDistSpike = chg <= -2.0 && volBoost >= 1.8 && todayVal >= 1_500_000_000;
    const score = isRocketShell
      ? 10 + Math.min(volBoost / 3, 5)
      : isDistSpike
        ? 8.5 + Math.min(volBoost, 4)
        : (isLiveIgnition
            ? 8 + Math.min(volBoost, 4)
            : isSlowGrindShell
              ? 7 + Math.min(volBoost, 3)
              : volBoost > 0.05 && volBoost <= 0.65
                ? 5
                : 1) + Math.min((Math.max(avg3m, vol) * price) / 5_000_000_000, 4);
    const prev = ranked.get(sym) ?? -1;
    if (score > prev) ranked.set(sym, score);
  }

  return Array.from(ranked.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 68)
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

interface GroupSympathyContext {
  groupName: string;
  leaderSymbol: string;
  leaderChangePct: number;
}

function evaluateStage1Daily(
  symbol: string,
  bars: DailyBar[],
  longName: string | null,
  forceInclude = false,
  sympathyContext?: GroupSympathyContext
): Stage1PreSurge | null {
  if (bars.length < 25) return null;

  const closes = bars.map((b) => b.close);
  const ema10Series = calculateEmaSeries(closes, 10);
  const ema20Series = calculateEmaSeries(closes, 20);
  const ema50Series = calculateEmaSeries(closes, Math.min(50, bars.length));

  const i = bars.length - 1;
  const last = bars[i];
  const prev = bars[i - 1];

  const { isIntradayPartial, volumeScale } = getWibSessionProgress(last.date);
  const effectiveTodayVol = Math.round(last.volume * volumeScale);

  const prev20 = bars.slice(Math.max(0, i - 20), i);
  const avgVol20d = prev20.reduce((s, b) => s + b.volume, 0) / Math.max(prev20.length, 1);
  const avgValue20Idr =
    prev20.reduce((s, b) => s + b.volume * b.close, 0) / Math.max(prev20.length, 1);
  const todayValueIdr = last.volume * last.close;
  const effectiveTodayValIdr = effectiveTodayVol * last.close;

  const changePct =
    prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;
  const volRatio20d = avgVol20d > 0 ? Number((effectiveTodayVol / avgVol20d).toFixed(2)) : 0;

  // --- SUB-POLA KHUSUS: KEBANGKITAN ROKET (DNA 10-SAHAM MGLV/JARR/PACK/PGUN/CBRE/MLPT/UDNG) ---
  let isRocketAwakening = false;
  let rocketAwakeningVolX: number | null = null;
  let rocketDaysSinceAwakening: number | null = null;
  let rocketIgnLow: number | null = null;

  const win60 = bars.slice(Math.max(0, i - 60), i + 1);
  const low60 = Math.min(...win60.map((b) => b.low));
  const gainFrom60dLowPct = low60 > 0 ? ((last.close - low60) / low60) * 100 : 999;

  if (
    last.close >= 32 &&
    last.close <= 2500 &&
    changePct >= -4.5 &&
    gainFrom60dLowPct <= 125 &&
    bars.length >= 26
  ) {
    const earliestK = Math.max(21, i - 5);
    for (let k = i; k >= earliestK; k--) {
      const prior20K = bars.slice(k - 20, k);
      const priorAvgVolK = prior20K.reduce((s, b) => s + b.volume, 0) / 20;
      const priorAvgValK = prior20K.reduce((s, b) => s + b.volume * b.close, 0) / 20;
      if (priorAvgVolK <= 0 || priorAvgValK > 2_500_000_000) continue;

      const barK = bars[k];
      const barKPrev = bars[k - 1];
      if (barKPrev.close <= 0) continue;

      const barKVol = k === i ? effectiveTodayVol : barK.volume;
      const barKVal = barKVol * barK.close;
      const barKChg = ((barK.close - barKPrev.close) / barKPrev.close) * 100;
      const barKRange = barK.high - barK.low;
      const barKClv = barKRange > 0 ? ((barK.close - barK.low) / barKRange) * 100 : 50;
      const barKVolX = barKVol / priorAvgVolK;

      if (barKChg < 4.5 || barKClv < 55 || barKVolX < 3.0 || barKVal < 200_000_000) {
        continue;
      }

      // 10/10 Empirical Anti-Dumping Law: EVERY session since awakening must close >= 95% of barK.low
      let heldAboveIgnLow = true;
      for (let m = k; m <= i; m++) {
        if (bars[m].close < barK.low * 0.95) {
          heldAboveIgnLow = false;
          break;
        }
      }
      if (!heldAboveIgnLow) continue;

      if (last.close > barK.close * 1.65) continue;

      isRocketAwakening = true;
      rocketAwakeningVolX = Number(barKVolX.toFixed(1));
      rocketDaysSinceAwakening = i - k;
      rocketIgnLow = barK.low;
      break;
    }
  }

  const ema10 = Math.round(ema10Series[i] ?? last.close);
  const ema20 = Math.round(ema20Series[i] ?? last.close);
  const ema50 = Math.round(ema50Series[i] ?? ema20);
  const rsi14 = calculateRsi14(closes);

  const win20 = bars.slice(Math.max(0, i - 19), i + 1);
  const support20 = Math.min(...win20.map((b) => b.low));
  const distToSupportPct =
    support20 > 0 ? Number((((last.close - support20) / support20) * 100).toFixed(1)) : 0;
  const distToEma20Pct =
    ema20 > 0 ? Number((((last.close - ema20) / ema20) * 100).toFixed(1)) : 0;

  const rangeDay = last.high - last.low;
  const clvPct = rangeDay > 0 ? Math.round(((last.close - last.low) / rangeDay) * 100) : 50;

  // --- DEWI-STYLE SLOW-GRIND MARKUP & DISTRIBUTION METRICS ---
  const last10Start = Math.max(1, i - 9);
  let clvHighCount10d = 0;
  let minChg10d = 0;
  for (let idx = last10Start; idx <= i; idx++) {
    const b = bars[idx];
    const pb = bars[idx - 1];
    const rg = b.high - b.low;
    const cLoc = rg > 0 ? ((b.close - b.low) / rg) * 100 : 50;
    if (cLoc >= 68) clvHighCount10d++;
    const dChg = pb.close > 0 ? ((b.close - pb.close) / pb.close) * 100 : 0;
    if (dChg < minChg10d) minChg10d = dChg;
  }

  let aboveEma10Count8d = 0;
  for (let idx = Math.max(0, i - 8); idx < i; idx++) {
    const e10Val = ema10Series[idx];
    if (e10Val && bars[idx].close >= e10Val * 0.99) aboveEma10Count8d++;
  }

  const bar15Ago = bars[Math.max(0, i - 15)];
  const gain15dPct =
    bar15Ago.close > 0 ? Number((((last.close - bar15Ago.close) / bar15Ago.close) * 100).toFixed(1)) : 0;
  const gain20dLowPct =
    support20 > 0 ? Number((((last.close - support20) / support20) * 100).toFixed(1)) : 0;
  const low3d = Math.min(...bars.slice(Math.max(0, i - 2), i + 1).map((b) => b.low));

  // Distribution Triggers (for daily traders: when to SELL before ARB!)
  const wasExtendedUp = gain20dLowPct >= 14 || gain15dPct >= 10;
  const isVolumeChurning =
    wasExtendedUp && volRatio20d >= 2.3 && clvPct <= 38 && effectiveTodayValIdr >= 1_000_000_000;
  const isEma10Breakdown =
    wasExtendedUp &&
    aboveEma10Count8d >= 5 &&
    (last.close < ema10 * 0.988 || last.close < low3d) &&
    changePct <= -2.2 &&
    volRatio20d >= 1.2 &&
    effectiveTodayValIdr >= 800_000_000;

  // DEWI Controlled Slow-Grind Markup (Tangga Kerek Pelan — price cap raised to Rp 50.000 so high-price runners like MGLV are never cut off)
  const isKerekPelan =
    last.close >= 65 &&
    last.close <= 50_000 &&
    avgValue20Idr >= 700_000_000 &&
    effectiveTodayValIdr >= 500_000_000 &&
    !isVolumeChurning &&
    !isEma10Breakdown &&
    last.close >= ema10 * 0.99 &&
    ema10 >= ema20 * 0.995 &&
    gain15dPct >= 3.0 &&
    gain15dPct <= 65.0 &&
    clvHighCount10d >= 5 &&
    minChg10d >= -4.8 &&
    changePct >= -1.5 &&
    changePct <= 14.5 &&
    clvPct >= 60 &&
    volRatio20d <= 4.0;

  // Standard anti-FCA / anti-illiquid-trap guard for regular liquid patterns
  const passesLiquidGuard =
    last.close >= 60 && avgValue20Idr >= 1_000_000_000 && effectiveTodayValIdr >= 220_000_000;
  const isDistributionAlarm = passesLiquidGuard && (isVolumeChurning || isEma10Breakdown);

  if (
    !forceInclude &&
    !isRocketAwakening &&
    !isKerekPelan &&
    !isDistributionAlarm &&
    !passesLiquidGuard
  ) {
    return null;
  }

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

  // Consecutive green closing streak & recent 3-day tight buyer control (Pola RATU & MGLV)
  let greenStreakDays = 0;
  for (let idx = i; idx >= Math.max(1, i - 7); idx--) {
    if (bars[idx].close > bars[idx - 1].close) greenStreakDays++;
    else break;
  }
  const last3AllHighClv = bars.slice(Math.max(0, i - 2), i + 1).every((b) => {
    const rg = b.high - b.low;
    return rg > 0 ? ((b.close - b.low) / rg) * 100 >= 78 : true;
  });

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

  // Floor-brake doji signature (Pola KBLV: halted selling at support with >=80% volume dry-up)
  const isFloorBrakeDoji =
    changePct >= -1.0 &&
    changePct <= 2.5 &&
    dryUpPct >= 80 &&
    volRatio20d > 0.05 &&
    volRatio20d <= 0.45 &&
    distToSupportPct <= 3.5 &&
    clvPct >= 35;

  // Anti falling-knife guard (exempts proven floor-brake doji up to -17% EMA20, still blocks real falling knives)
  const isFallingKnife =
    changePct <= -4.2 || (distToEma20Pct <= -14.0 && !(isFloorBrakeDoji && distToEma20Pct >= -17.0));

  // --- SUB-POLA BARU A: ESKALASI BREAKOUT (POLA RATU / MGLV — NAIK BERTINGKAT SEBELUM ARA) ---
  const isEskalasiBreakout =
    passesLiquidGuard &&
    !isDistributionAlarm &&
    last.close <= 50_000 &&
    effectiveTodayValIdr >= 1_500_000_000 &&
    greenStreakDays >= 2 &&
    changePct >= 2.0 &&
    changePct <= 14.5 &&
    clvPct >= 70 &&
    last.close >= ema10 * 0.995 &&
    ema10 >= ema20 * 0.99 &&
    rsi14 <= 78 &&
    gain15dPct <= 65 &&
    distToEma20Pct <= 22 &&
    (volRatio20d >= 1.5 || (greenStreakDays >= 3 && last3AllHighClv && volRatio20d >= 0.95));

  // --- SUB-POLA BARU B: REVERSAL SAPU LANTAI (POLA IDEA — KAPITULASI OVERSOLD -> LEDAKAN VOLUME HIJAU) ---
  const prevRsi14 = calculateRsi14(closes.slice(0, i));
  const prev2Rsi14 = i >= 2 ? calculateRsi14(closes.slice(0, i - 1)) : 50;
  const minPriorRsi = Math.min(prevRsi14, prev2Rsi14);
  const prev2Bar = i >= 2 ? bars[i - 2] : null;
  const prevChgPct =
    prev2Bar && prev2Bar.close > 0 ? ((prev.close - prev2Bar.close) / prev2Bar.close) * 100 : 0;
  const prevRange = prev.high - prev.low;
  const prevClvPct = prevRange > 0 ? ((prev.close - prev.low) / prevRange) * 100 : 50;
  const prevVolRatio20 = avgVol20d > 0 ? prev.volume / avgVol20d : 0;
  const prevEma20 = ema20Series[i - 1] ?? ema20;
  const prevDistEma20Pct = prevEma20 > 0 ? ((prev.close - prevEma20) / prevEma20) * 100 : 0;
  const volVsPrev = prev.volume > 0 ? effectiveTodayVol / prev.volume : 0;

  const hadPriorCapitulation = minPriorRsi <= 34 || prevDistEma20Pct <= -8.0;
  const isSweepDay0 =
    hadPriorCapitulation &&
    changePct >= 2.0 &&
    changePct <= 15.0 &&
    clvPct >= 60 &&
    volRatio20d >= 2.5 &&
    volVsPrev >= 2.0 &&
    effectiveTodayValIdr >= 2_000_000_000;
  const isSweepFollowThrough =
    prev2Rsi14 <= 34 &&
    prevChgPct >= 2.0 &&
    prevVolRatio20 >= 2.5 &&
    prevClvPct >= 55 &&
    changePct >= 2.5 &&
    changePct <= 14.5 &&
    clvPct >= 75 &&
    volRatio20d >= 1.2 &&
    last.close > prev.close &&
    effectiveTodayValIdr >= 2_000_000_000;
  const isReversalSapuLantai =
    passesLiquidGuard &&
    !isDistributionAlarm &&
    last.close <= 50_000 &&
    (isSweepDay0 || isSweepFollowThrough);

  // --- SUB-POLA BARU C: SIMPATI GRUP KONGLOMERAT (POLA RATU -> RAJA DI AREA SUPPORT) ---
  const isSimpatiGrup =
    Boolean(sympathyContext) &&
    passesLiquidGuard &&
    !isDistributionAlarm &&
    !isFallingKnife &&
    avgValue20Idr >= 2_000_000_000 &&
    changePct >= -3.5 &&
    changePct <= 4.0 &&
    distToEma20Pct <= 5.0 &&
    (distToSupportPct <= 6.0 || dryUpPct >= 65 || (distToEma20Pct >= -14.0 && distToEma20Pct <= 2.5));

  // --- SUB-POLA 0: IGNITION 1-2 HARI (MESIN BARU MENYALA HIJAU + VOLUME MELEDAK DARI LANTAI/PULLBACK) ---
  const prevDistSup =
    support20 > 0 ? ((prev.close - support20) / support20) * 100 : 100;
  const isIgnition12h =
    passesLiquidGuard &&
    !isDistributionAlarm &&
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
    passesLiquidGuard &&
    !isDistributionAlarm &&
    !isFallingKnife &&
    hadPriorSpike &&
    sharpDryUp &&
    brakingDrop &&
    nearEma20OrFloor &&
    rsi14 <= 64;

  // --- SUB-POLA 1B: TITIK JENUH LANTAI + VOLUME TAMPUNG SORE / DOJI REM JATUH (POLA HEAL / AUTO / KBLV) ---
  const isDeepOversoldFloor =
    passesLiquidGuard &&
    !isDistributionAlarm &&
    !isFallingKnife &&
    ((rsi14 <= 28 &&
      distToSupportPct <= 2.5 &&
      changePct >= -2.5 &&
      changePct <= 3.0 &&
      distToEma20Pct >= -13.0) ||
      (isFloorBrakeDoji && rsi14 <= 31 && distToEma20Pct >= -17.0));

  if (
    !isDistributionAlarm &&
    !isRocketAwakening &&
    !isKerekPelan &&
    !isEskalasiBreakout &&
    !isReversalSapuLantai &&
    !isSimpatiGrup &&
    !isIgnition12h &&
    !isDryUpMatch &&
    !isDeepOversoldFloor &&
    !forceInclude
  ) {
    return null;
  }

  // Choose primary sub-pattern (Distribution Alarm warns immediately; otherwise Rocket > Eskalasi > Reversal Sapu > Kerek > Simpati > Ignition)
  const subPattern: PreSurgeSubPattern = isDistributionAlarm
    ? 'ALARM_DISTRIBUSI'
    : isRocketAwakening
      ? 'ROKET_BANGUN'
      : isEskalasiBreakout
        ? 'ESKALASI_BREAKOUT'
        : isReversalSapuLantai
          ? 'REVERSAL_SAPU_LANTAI'
          : isKerekPelan
            ? 'KEREK_PELAN'
            : isSimpatiGrup
              ? 'SIMPATI_GRUP'
              : isIgnition12h
                ? 'IGNITION_1_2H'
                : isDeepOversoldFloor && (rsi14 <= 28 || isFloorBrakeDoji || !isDryUpMatch)
                  ? 'JENUH_TAMPUNG_SORE'
                  : 'VOLUME_DRY_UP';

  const prelimScore =
    subPattern === 'ALARM_DISTRIBUSI'
      ? 5 + (isVolumeChurning ? 3 : 0) + (isEma10Breakdown ? 3 : 0)
      : subPattern === 'ROKET_BANGUN'
        ? 7 +
          ((rocketAwakeningVolX ?? 0) >= 6 ? 2 : 1) +
          (clvPct >= 65 ? 2 : 1) +
          (obvHolding ? 1 : 0)
        : subPattern === 'ESKALASI_BREAKOUT'
          ? 7 +
            (greenStreakDays >= 3 ? 2 : 1) +
            (volRatio20d >= 2.0 ? 2 : 1) +
            (clvPct >= 85 ? 1 : 0)
          : subPattern === 'REVERSAL_SAPU_LANTAI'
            ? 7 +
              (volRatio20d >= 3.5 || prevVolRatio20 >= 3.5 ? 2 : 1) +
              (clvPct >= 75 ? 2 : 1)
            : subPattern === 'KEREK_PELAN'
              ? 6 +
                (clvHighCount10d >= 7 ? 3 : 2) +
                (clvPct >= 75 ? 2 : 1) +
                (obvHolding ? 1 : 0)
              : subPattern === 'SIMPATI_GRUP'
                ? 6 +
                  (distToSupportPct <= 3.0 ? 2 : 1) +
                  (dryUpPct >= 75 ? 2 : 1) +
                  ((sympathyContext?.leaderChangePct ?? 0) >= 5.0 ? 1 : 0)
                : subPattern === 'IGNITION_1_2H'
                  ? 6 +
                    (volRatio20d >= 1.8 ? 2 : 1) +
                    (clvPct >= 70 ? 2 : 1) +
                    (obvHolding ? 1 : 0)
                  : subPattern === 'VOLUME_DRY_UP'
                    ? (dryUpPct >= 80 ? 3 : 2) +
                      (floorDays >= 2 || Math.abs(distToEma20Pct) <= 2.0 ? 2 : 1) +
                      (obvHolding ? 1 : 0) +
                      (clvPct >= 45 ? 1 : 0)
                    : (rsi14 <= 25 || isFloorBrakeDoji ? 4 : 3) +
                      (distToSupportPct <= 2.0 ? 2 : 1) +
                      (volRatio20d >= 1.15 || dryUpPct >= 80 || floorDays >= 2 ? 2 : 0);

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
    ema10,
    ema20,
    ema50,
    support20,
    distToSupportPct,
    distToEma20Pct,
    floorDays,
    floorRange3dPct,
    clvPct,
    clvHighCount10d,
    gain15dPct,
    gain20dLowPct,
    low3d,
    isVolumeChurning,
    isEma10Breakdown,
    obvHolding,
    rocketAwakeningVolX,
    rocketDaysSinceAwakening,
    rocketIgnLow,
    greenStreakDays,
    sympathyGroupName: sympathyContext?.groupName ?? null,
    sympathyLeaderSymbol: sympathyContext?.leaderSymbol ?? null,
    sympathyLeaderChangePct: sympathyContext?.leaderChangePct ?? null,
    prelimScore,
  };
}

function finalizePreSurgeCandidate(
  s1: Stage1PreSurge,
  intra: IntradayLastHourStats,
  fund: FundamentalLite,
  discoverySource: PreSurgeDiscoverySource,
  marketRegime: MarketRegimeGate
): PreSurgeCandidate {
  const known = IDX_UNIVERSE.find((u) => u.symbol === s1.symbol);
  const sector = known?.sector ?? fund.sector ?? 'Bursa Efek Indonesia';
  const isProfitable =
    (fund.roePct !== null && fund.roePct > 0) ||
    (fund.peRatio !== null && fund.peRatio > 0 && fund.peRatio <= 35);
  const isLossMaker =
    (fund.roePct !== null && fund.roePct < 0) || (fund.peRatio !== null && fund.peRatio < 0);

  // 1. Classify BEI Stock Species & Compute 1-Year Empirical Backtest + RS vs IHSG
  const speciesInfo = classifyStockSpecies(s1.symbol, sector, s1.avgValue20Idr, s1.bars);
  const backtest1y = runPerStock1YearBacktest(s1.bars, s1.ema20Series, s1.subPattern);
  const bar5Ago = s1.bars[Math.max(0, s1.bars.length - 6)];
  const stockRet5dPct =
    bar5Ago && bar5Ago.close > 0
      ? Number((((s1.last.close - bar5Ago.close) / bar5Ago.close) * 100).toFixed(2))
      : 0;
  const relativeStrength5dVsIhsgPct =
    marketRegime.ihsgReturn5dPct !== null
      ? Number((stockRet5dPct - marketRegime.ihsgReturn5dPct).toFixed(1))
      : null;

  const win60Fin = s1.bars.slice(-60);
  const low60Fin = Math.min(...win60Fin.map((b) => b.low));
  const gain60FinPct =
    low60Fin > 0 ? Math.round(((s1.last.close - low60Fin) / low60Fin) * 100) : 0;

  // Real-time Distribution & Sell Alarm evaluation for EVERY candidate
  const distributionWarnings: string[] = [];
  if (s1.isVolumeChurning) {
    distributionWarnings.push(
      `Volume Churning (${s1.volRatio20d}x rata-rata) namun tutup lemah CLV ${s1.clvPct}% — ciri khas pengawal melepas barang ke ritel.`
    );
  }
  if (s1.isEma10Breakdown) {
    distributionWarnings.push(
      `Patah tangga EMA10 (Rp ${s1.ema10.toLocaleString('id-ID')}) dengan tekanan jual ${s1.changePct.toFixed(1)}% — pengawal terindikasi berhenti menjaga harga.`
    );
  }
  if (intra.dumpedAtClose) {
    distributionWarnings.push(
      'Guyuran akhir sesi (14:45–16:00 WIB) — hindari beli baru, waspadai kelanjutan distribusi besok pagi.'
    );
  }
  if (s1.volRatio20d >= 2.6 && s1.gain20dLowPct >= 18 && s1.clvPct < 65 && !s1.isVolumeChurning) {
    distributionWarnings.push(
      `Lonjakan transaksi ${s1.volRatio20d}x di harga tinggi (+${s1.gain20dLowPct.toFixed(0)}% dr 20H Low) — rawan transisi distribusi, wajib cek Broker Summary (YP/XL/PD).`
    );
  }
  if (
    fund.pbvRatio !== null &&
    fund.pbvRatio >= 3.0 &&
    fund.roePct !== null &&
    fund.roePct < 8 &&
    s1.gain20dLowPct >= 15
  ) {
    distributionWarnings.push(
      `Valuasi sudah mahal (PBV ${fund.pbvRatio.toFixed(1)}x, ROE ${fund.roePct.toFixed(1)}%) — murni tarikan pengawal/repo, WAJIB jual begitu tangga EMA10 patah.`
    );
  }

  const sellTriggerPrice = Math.max(
    1,
    roundToBeiTick(Math.min(s1.ema10, s1.low3d, s1.last.close * 0.96), 'floor')
  );

  const distributionStatus: DistributionStatus =
    s1.subPattern === 'ALARM_DISTRIBUSI' ||
    s1.isVolumeChurning ||
    s1.isEma10Breakdown ||
    (intra.dumpedAtClose && s1.gain20dLowPct >= 12)
      ? 'SIAP_JUAL_DISTRIBUSI'
      : distributionWarnings.length > 0
        ? 'WASPADA_CHURNING'
        : 'AMAN_DIKEREK';

  const distributionLabel =
    distributionStatus === 'SIAP_JUAL_DISTRIBUSI'
      ? 'WAJIB JUAL — INDIKASI DISTRIBUSI'
      : distributionStatus === 'WASPADA_CHURNING'
        ? 'WASPADA CHURNING — KAWAL KETAT EMA10'
        : 'AMAN DIKEREK — BELUM ADA JEJAK GUYURAN';

  let checks: ConfluenceCheck[];
  if (s1.subPattern === 'ALARM_DISTRIBUSI') {
    checks = [
      {
        label: '1. Pemicu Distribusi Aktif (Volume Churning / Patah Tangga EMA10)',
        passed: s1.isVolumeChurning || s1.isEma10Breakdown,
        detail: s1.isVolumeChurning
          ? `Volume meledak ${s1.volRatio20d}x namun gagal bertahan di atas (CLV hanya ${s1.clvPct}%) — barang sedang dilepas di harga tinggi.`
          : `Tutup patah di bawah tangga EMA10 (Rp ${s1.ema10.toLocaleString('id-ID')}) dengan volume ${s1.volRatio20d}x.`,
      },
      {
        label: '2. Posisi Harga Sudah Tinggi (+14% atau Lebih dari Dasar 20H)',
        passed: s1.gain20dLowPct >= 14,
        detail: `Sudah naik +${s1.gain20dLowPct.toFixed(1)}% dari Low 20H — zona empuk pengawal/bandar mengambil untung.`,
      },
      {
        label: '3. Dominasi Pembeli Melemah & Tekanan Jual Akhir Sesi',
        passed: s1.clvPct <= 45 || intra.dumpedAtClose,
        detail: `CLV harian turun ke ${s1.clvPct}% · ${intra.lastHourAction}.`,
      },
      {
        label: '4. Risiko Valuasi / Float Pengendali (Rawan ARB Jika Ditinggal)',
        passed: (fund.pbvRatio ?? 0) >= 2.5 || (fund.insidersPct ?? 0) >= 50,
        detail: `PBV ${fund.pbvRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}% · Insider ${fund.insidersPct?.toFixed(0) ?? '-'}%.`,
      },
      {
        label: `5. Batas Keluar Paksa Harian (Jual di Bawah Rp ${sellTriggerPrice.toLocaleString('id-ID')})`,
        passed: true,
        detail: `Jika sudah punya barang: SEGERA amankan profit/jual. Cek Broker Summary — jika broker pengawal net sell ke ritel YP/XL/PD, jangan pernah hold/average down.`,
      },
    ];
  } else if (s1.subPattern === 'ROKET_BANGUN') {
    const tightInsider = fund.insidersPct !== null && fund.insidersPct >= 50;
    const heldFloor =
      s1.rocketIgnLow !== null && s1.last.close >= s1.rocketIgnLow * 0.95 && s1.changePct >= -4.5;
    checks = [
      {
        label: '1. Ledakan Kebangkitan dari Tidur (Vol >= 3,2x & Nilai >= Rp 200 Jt)',
        passed: (s1.rocketAwakeningVolX ?? 0) >= 3.2,
        detail: `Bangun dari tidur (rata-rata Rp ${Math.round(s1.avgValue20Idr / 1e6).toLocaleString('id-ID')} Jt/hr) dengan ledakan volume ${s1.rocketAwakeningVolX ?? s1.volRatio20d}x.`,
      },
      {
        label: '2. Kepemilikan Insider Ketat >= 50% (Float Tipis Ala MGLV/PACK/PGUN/CBRE)',
        passed: tightInsider,
        detail:
          fund.insidersPct !== null
            ? `Insider memegang ${fund.insidersPct.toFixed(1)}% saham (${tightInsider ? 'float publik tipis, mudah dikunci pengendali' : 'float publik cukup lebar — ekstra waspada distribusi'}).`
            : 'Data kepemilikan insider belum tersedia — cek komposisi pemegang saham di IDX/KSEI sebelum masuk.',
      },
      {
        label: '3. Hukum Anti-Dumping 10/10 (Bertahan >= 95% Low Hari Bangun)',
        passed: heldFloor,
        detail: s1.rocketIgnLow
          ? `Lantai Low hari bangun Rp ${s1.rocketIgnLow.toLocaleString('id-ID')} masih utuh dijaga (tidak langsung diguyur balik ke harga tidur).`
          : 'Memantau keutuhan lantai hari kebangkitan.',
      },
      {
        label: '4. Masih Fase Awal Lepas Landas (H+0..H+5, Belum Parabolik > +120%)',
        passed: (s1.rocketDaysSinceAwakening ?? 99) <= 5 && gain60FinPct <= 120,
        detail: `Hari ke-H+${s1.rocketDaysSinceAwakening ?? 0} sejak bangun · Baru +${gain60FinPct}% dari dasar 60 hari (ruang asimetris masih terbuka).`,
      },
      {
        label: '5. Tidak Diguyur Akhir Sesi & Arus OBV Mengunci Barang',
        passed: !intra.dumpedAtClose && (s1.obvHolding || s1.clvPct >= 60),
        detail: `CLV ${s1.clvPct}% · OBV ${s1.obvHolding ? 'mengunci akumulasi' : 'netral'} · ${intra.lastHourAction}.`,
      },
    ];
  } else if (s1.subPattern === 'KEREK_PELAN') {
    const tightInsider = fund.insidersPct !== null && fund.insidersPct >= 50;
    const markingCloseActive = s1.clvHighCount10d >= 5 && s1.clvPct >= 65;
    checks = [
      {
        label: `1. Jejak Kerek Pelan & Kunci Closing (CLV >= 68% di ${s1.clvHighCount10d}/10 Sesi)`,
        passed: markingCloseActive,
        detail: `${s1.clvHighCount10d} dari 10 sesi terakhir ditutup di area High (hari ini CLV ${s1.clvPct}%) — ciri khas pengawal/repo menjaga tangga harga.`,
      },
      {
        label: '2. Tangga Tren Rapi di Atas EMA10 & EMA20 (Tanpa Banting Mendadak)',
        passed: s1.last.close >= s1.ema10 * 0.99 && s1.ema10 >= s1.ema20,
        detail: `Naik terukur +${s1.gain15dPct.toFixed(1)}% dalam 15 sesi di atas tangga EMA10 (Rp ${s1.ema10.toLocaleString('id-ID')}) dan EMA20 (Rp ${s1.ema20.toLocaleString('id-ID')}).`,
      },
      {
        label: '3. Struktur Barang Terkunci & Volume Masih Terkendali',
        passed: (tightInsider || s1.obvHolding) && s1.volRatio20d <= 3.5,
        detail: `Insider ${fund.insidersPct !== null ? `${fund.insidersPct.toFixed(1)}%` : 'N/A'} · Rata-rata transaksi Rp ${(s1.avgValue20Idr / 1e9).toFixed(1)} M/hr (Vol hari ini ${s1.volRatio20d}x — belum euforia blow-off).`,
      },
      {
        label: '4. Belum Masuk Fase Distribusi (Anti-Churning & Tidak Diguyur Sore)',
        passed: distributionStatus === 'AMAN_DIKEREK' && !intra.dumpedAtClose,
        detail: `${distributionLabel} · ${intra.lastHourAction}.`,
      },
      {
        label: `5. Batas Jual Wajib Harian Jelas (EMA10: Rp ${sellTriggerPrice.toLocaleString('id-ID')})`,
        passed: s1.last.close > sellTriggerPrice,
        detail: `Selama tidak tutup di bawah Rp ${sellTriggerPrice.toLocaleString('id-ID')} & broker pengawal tidak net sell ke ritel YP/XL, saham masih berpotensi dikerek harian (+4%..+8%).`,
      },
    ];
  } else if (s1.subPattern === 'ESKALASI_BREAKOUT') {
    checks = [
      {
        label: `1. Eskalasi Hijau Bertingkat (${s1.greenStreakDays} Hari Beruntun, CLV ${s1.clvPct}%)`,
        passed: s1.greenStreakDays >= 2 && s1.changePct >= 2.0 && s1.clvPct >= 70,
        detail: `Menguat ${s1.greenStreakDays} sesi beruntun (+${s1.changePct.toFixed(1)}% hari ini, CLV ${s1.clvPct}%) — ciri khas akumulasi bertingkat sebelum akselerasi ARA (pola RATU/MGLV).`,
      },
      {
        label: '2. Volume Aktif Konsisten & Likuiditas Tebal (>= Rp 1,5 M)',
        passed: s1.volRatio20d >= 1.5 || (s1.greenStreakDays >= 3 && s1.volRatio20d >= 0.95),
        detail: `Volume ${s1.volRatio20d.toFixed(2)}x rata-rata 20H (transaksi hari ini Rp ${(s1.todayValueIdr / 1e9).toFixed(1)} M) — pembeli mendominasi tanpa kehabisan tenaga.`,
      },
      {
        label: '3. Struktur Tren Rapi di Atas Tangga EMA10 & EMA20',
        passed: s1.last.close >= s1.ema10 * 0.995 && s1.ema10 >= s1.ema20 * 0.99,
        detail: `Harga Rp ${s1.last.close.toLocaleString('id-ID')} di atas EMA10 (Rp ${s1.ema10.toLocaleString('id-ID')}) & EMA20 (Rp ${s1.ema20.toLocaleString('id-ID')}).`,
      },
      {
        label: '4. Belum Blow-Off / Belum Terlalu Jauh dari Base (RSI <= 78 & 15H <= +65%)',
        passed: s1.rsi14 <= 78 && s1.gain15dPct <= 65 && !intra.dumpedAtClose,
        detail: `RSI14 ${s1.rsi14} · Gain 15H +${s1.gain15dPct.toFixed(1)}% · ${intra.lastHourAction}.`,
      },
      {
        label: '5. Status Distribusi Aman & Backtest 1 Tahun Mendukung',
        passed: distributionStatus !== 'SIAP_JUAL_DISTRIBUSI' && backtest1y.qualityTag !== 'RAWAN_FAKEOUT',
        detail: `${distributionLabel}${backtest1y.sampleCount >= 3 ? ` · BT 1Th WR ${backtest1y.winRate2dPct}% (${backtest1y.sampleCount}x)` : ''}.`,
      },
    ];
  } else if (s1.subPattern === 'REVERSAL_SAPU_LANTAI') {
    checks = [
      {
        label: '1. Reversal Kapitulasi dari Zona Oversold (Pola IDEA)',
        passed: s1.changePct >= 2.0 && s1.clvPct >= 60,
        detail: `Berbalik kuat +${s1.changePct.toFixed(1)}% (CLV ${s1.clvPct}%) setelah fase tekanan/oversold tajam — tanda barang mulai disapu balik dari lantai.`,
      },
      {
        label: '2. Ledakan Volume Sapu Lantai (>= 1,5x s/d 2,5x+ Rata-Rata 20H)',
        passed: s1.volRatio20d >= 1.2 && s1.todayValueIdr >= 2_000_000_000,
        detail: `Volume ${s1.volRatio20d.toFixed(2)}x rata-rata 20H dengan nilai transaksi Rp ${(s1.todayValueIdr / 1e9).toFixed(1)} M.`,
      },
      {
        label: '3. Tidak Diguyur di Jam Terakhir & Dominasi Pembeli Kuat',
        passed: !intra.dumpedAtClose && s1.clvPct >= 60,
        detail: `CLV ${s1.clvPct}% · ${intra.lastHourAction}.`,
      },
      {
        label: '4. Ruang Pantulan Masih Terbuka (Belum Overbought)',
        passed: s1.rsi14 <= 65 && s1.distToEma20Pct <= 10,
        detail: `RSI14 ${s1.rsi14} · Jarak EMA20 ${s1.distToEma20Pct >= 0 ? '+' : ''}${s1.distToEma20Pct.toFixed(1)}%.`,
      },
      {
        label: '5. Likuiditas Aktif & Anti-Fakeout Historis',
        passed: s1.avgValue20Idr >= 1_000_000_000 && backtest1y.qualityTag !== 'RAWAN_FAKEOUT',
        detail: `Rata-rata transaksi Rp ${(s1.avgValue20Idr / 1e9).toFixed(1)} M/hr${backtest1y.sampleCount >= 3 ? ` · BT 1Th WR ${backtest1y.winRate2dPct}% (${backtest1y.sampleCount}x)` : ''}.`,
      },
    ];
  } else if (s1.subPattern === 'SIMPATI_GRUP') {
    const leaderTxt = s1.sympathyLeaderSymbol
      ? `${s1.sympathyLeaderSymbol} (${(s1.sympathyLeaderChangePct ?? 0) >= 0 ? '+' : ''}${(s1.sympathyLeaderChangePct ?? 0).toFixed(1)}%)`
      : 'saham grup';
    checks = [
      {
        label: `1. Pemicu Grup Aktif: ${s1.sympathyGroupName ?? 'Grup Konglomerat'} (${leaderTxt} Breakout)`,
        passed: Boolean(s1.sympathyLeaderSymbol),
        detail: `Saudara/anak usaha satu grup (${leaderTxt}) sedang breakout kuat — berpotensi menarik efek simpati ke ${s1.symbol} dalam 1–2 hari.`,
      },
      {
        label: '2. Harga Masih Duduk Dekat Support / Belum Dikejar (Anti FOMO)',
        passed: s1.distToSupportPct <= 6.0 || s1.distToEma20Pct <= 2.5,
        detail: `Hanya +${s1.distToSupportPct.toFixed(1)}% dari Support 20H (Rp ${s1.support20.toLocaleString('id-ID')}) · Perubahan hari ini ${s1.changePct >= 0 ? '+' : ''}${s1.changePct.toFixed(1)}%.`,
      },
      {
        label: '3. Volume Mulai Kering / Siap Meledak Saat Simpati Masuk',
        passed: s1.dryUpPct >= 60 || s1.volRatio20d >= 0.7,
        detail: `Susut volume -${s1.dryUpPct}% dari puncak 12H (${s1.volRatio20d.toFixed(2)}x rata-rata 20H).`,
      },
      {
        label: '4. Likuiditas Besar (>= Rp 2 M/hr) & Tidak Diguyur Sore',
        passed: s1.avgValue20Idr >= 2_000_000_000 && !intra.dumpedAtClose,
        detail: `Rata-rata transaksi Rp ${(s1.avgValue20Idr / 1e9).toFixed(1)} M/hr · ${intra.lastHourAction}.`,
      },
      {
        label: '5. Bukan Fase Distribusi & Cut Loss Lantai Sangat Ketat',
        passed: distributionStatus !== 'SIAP_JUAL_DISTRIBUSI' && backtest1y.qualityTag !== 'RAWAN_FAKEOUT',
        detail: `Risiko terbatas dekat lantai Rp ${s1.support20.toLocaleString('id-ID')}${backtest1y.sampleCount >= 3 ? ` · BT 1Th WR ${backtest1y.winRate2dPct}%` : ''}.`,
      },
    ];
  } else if (s1.subPattern === 'IGNITION_1_2H') {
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
        label: '5. Bukti Historis 1 Tahun & Pengaman Fundamental',
        passed:
          backtest1y.qualityTag !== 'RAWAN_FAKEOUT' &&
          (isProfitable || backtest1y.qualityTag === 'TERUJI_TINGGI') &&
          s1.last.close >= 65,
        detail:
          backtest1y.sampleCount >= 3
            ? `Backtest 1Th: Win Rate ${backtest1y.winRate2dPct}% (${backtest1y.sampleCount} kejadian, ekspektasi ${backtest1y.expectancyPct >= 0 ? '+' : ''}${backtest1y.expectancyPct}%/trade)${isProfitable ? ` · PER ${fund.peRatio?.toFixed(1) ?? '-'}x` : ''}.`
            : isProfitable
              ? `PER ${fund.peRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}% · Sampel 1Th sedikit (${backtest1y.sampleCount}x).`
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
        label: '5. Bukti Historis 1 Tahun & Pengaman Fundamental',
        passed: isProfitable && backtest1y.qualityTag !== 'RAWAN_FAKEOUT',
        detail: isProfitable
          ? `PER ${fund.peRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}%${backtest1y.sampleCount >= 3 ? ` · Backtest 1Th WR ${backtest1y.winRate2dPct}% (${backtest1y.sampleCount}x)` : ''}.`
          : isLossMaker
            ? `Catatan spekulatif: ROE ${fund.roePct?.toFixed(1) ?? 'negatif'}% — wajib SL ketat di bawah lantai.`
            : 'Data fundamental parsial — prioritaskan disiplin Cut Loss lantai.',
      },
    ];
  } else {
    const isDojiFloorBrake =
      s1.changePct >= -1.0 &&
      s1.changePct <= 2.5 &&
      s1.dryUpPct >= 80 &&
      s1.distToSupportPct <= 3.5;
    const strongEveningAbsorption =
      (intra.lastHourVolSharePct !== null && intra.lastHourVolSharePct >= 28 && !intra.dumpedAtClose) ||
      s1.volRatio20d >= 1.2 ||
      s1.floorDays >= 2 ||
      isDojiFloorBrake;
    checks = [
      {
        label: '1. Titik Jenuh Jual (RSI <= 31) di Lantai Support',
        passed: s1.rsi14 <= 31 && s1.distToSupportPct <= 3.5,
        detail: `RSI14 ${s1.rsi14} (jenuh jual) · Hanya +${s1.distToSupportPct.toFixed(1)}% di atas support 20H (Rp ${s1.support20.toLocaleString('id-ID')}).`,
      },
      {
        label: '2. Penurunan Mengerem / Doji Rem Jatuh (Bukan Pisau Jatuh)',
        passed:
          (s1.changePct >= -2.5 && s1.distToEma20Pct >= -13.0) ||
          (isDojiFloorBrake && s1.distToEma20Pct >= -17.0),
        detail: `Hari ini ${s1.changePct >= 0 ? '+' : ''}${s1.changePct.toFixed(1)}% (${s1.distToEma20Pct.toFixed(1)}% vs EMA20) · Dry-Up -${s1.dryUpPct}% · Bertahan ${s1.floorDays} hari di lantai.`,
      },
      {
        label: '3. Volume Kering Ekstrem / Tampung Lantai Sore',
        passed: strongEveningAbsorption && !intra.dumpedAtClose,
        detail: `${intra.lastHourAction} · Vol harian ${s1.volRatio20d.toFixed(2)}x rata-rata${intra.lastHourVolSharePct !== null ? ` · Porsi jam terakhir ${intra.lastHourVolSharePct}%` : ''}.`,
      },
      {
        label: '4. Pengaman Fundamental / Doji Dry-Up Terverifikasi',
        passed: isProfitable || isDojiFloorBrake,
        detail: isProfitable
          ? `Fundamental menopang pantulan: PER ${fund.peRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}%${fund.dividendYieldPct ? ` · Div ${fund.dividendYieldPct.toFixed(1)}%` : ''}.`
          : isDojiFloorBrake
            ? `Pola Doji Rem Jatuh (-${s1.dryUpPct}% vol dry-up) di support — teknikal pantulan cepat, WAJIB CL ketat di bawah lantai.`
            : `Waspada: laba/ROE belum positif (${fund.roePct !== null ? `${fund.roePct}%` : 'N/A'}) — risiko jebol support lebih tinggi.`,
      },
      {
        label: '5. Bukti Historis Pantulan 1 Tahun & Likuiditas Aman',
        passed: s1.last.close >= 60 && s1.avgValue20Idr >= 1_000_000_000 && backtest1y.qualityTag !== 'RAWAN_FAKEOUT',
        detail: `Likuiditas Rp ${(s1.avgValue20Idr / 1e9).toFixed(1)} M/hari${backtest1y.sampleCount >= 3 ? ` · Backtest 1Th WR ${backtest1y.winRate2dPct}% (${backtest1y.sampleCount}x, rata-rata pantulan +${backtest1y.avgMaxGain2dPct}%)` : ''}.`,
      },
    ];
  }

  const score = checks.filter((c) => c.passed).length;

  // 2. Empirical Composite Win Probability (honestly calibrated 20%..85%)
  let prob =
    s1.subPattern === 'ALARM_DISTRIBUSI'
      ? 18
      : s1.subPattern === 'ESKALASI_BREAKOUT'
        ? 59
        : s1.subPattern === 'REVERSAL_SAPU_LANTAI'
          ? 57
          : s1.subPattern === 'SIMPATI_GRUP'
            ? 56
            : s1.subPattern === 'ROKET_BANGUN'
              ? 52
              : s1.subPattern === 'KEREK_PELAN'
                ? 56
                : s1.subPattern === 'IGNITION_1_2H'
                  ? 54
                  : s1.subPattern === 'JENUH_TAMPUNG_SORE'
                    ? 50
                    : 46;
  if (s1.subPattern !== 'ALARM_DISTRIBUSI') {
    prob += (score - 3) * 6;
    if (s1.subPattern === 'ESKALASI_BREAKOUT') {
      if (s1.greenStreakDays >= 3) prob += 5;
      if (s1.volRatio20d >= 2.0) prob += 4;
      if (s1.clvPct >= 85) prob += 3;
    }
    if (s1.subPattern === 'REVERSAL_SAPU_LANTAI') {
      if (s1.volRatio20d >= 3.0) prob += 5;
      if (s1.clvPct >= 80) prob += 4;
    }
    if (s1.subPattern === 'SIMPATI_GRUP') {
      if ((s1.sympathyLeaderChangePct ?? 0) >= 5.0) prob += 5;
      if (s1.distToSupportPct <= 3.0) prob += 4;
      if (s1.dryUpPct >= 75) prob += 3;
    }
    if (s1.subPattern === 'ROKET_BANGUN') {
      if (fund.insidersPct !== null && fund.insidersPct >= 50) prob += 7;
      else if (fund.insidersPct !== null && fund.insidersPct < 45) prob -= 8;
      if ((s1.rocketAwakeningVolX ?? 0) >= 5.0) prob += 5;
    }
    if (s1.subPattern === 'KEREK_PELAN') {
      if (s1.clvHighCount10d >= 7) prob += 6;
      if (fund.insidersPct !== null && fund.insidersPct >= 55) prob += 5;
      if (distributionStatus === 'WASPADA_CHURNING') prob -= 10;
    }
    if (backtest1y.sampleCount >= 3) {
      const btAdj = Math.max(-18, Math.min(18, (backtest1y.winRate2dPct - 50) * 0.45));
      prob += btAdj;
      if (backtest1y.qualityTag === 'RAWAN_FAKEOUT') prob -= 10;
      else if (backtest1y.qualityTag === 'TERUJI_TINGGI') prob += 4;
    }
    if (relativeStrength5dVsIhsgPct !== null) {
      if (relativeStrength5dVsIhsgPct >= 4) prob += 6;
      else if (relativeStrength5dVsIhsgPct >= 1) prob += 3;
      else if (relativeStrength5dVsIhsgPct <= -4) prob -= 5;
    }
    if (intra.dumpedAtClose) prob -= 18;
    else if (s1.clvPct >= 70 || intra.rejectedLow) prob += 4;
    if (isProfitable) prob += 3;
    if (marketRegime.mode === 'DEFENSIF_TAHAN_CASH') {
      prob -= (relativeStrength5dVsIhsgPct ?? 0) >= 4 ? 2 : 8;
    } else if (marketRegime.mode === 'AGRESIF') {
      prob += 3;
    }
  }
  const winProbabilityPct = Math.round(Math.max(18, Math.min(85, prob)));

  const isDistAlarm = s1.subPattern === 'ALARM_DISTRIBUSI';
  const isRocket = s1.subPattern === 'ROKET_BANGUN';
  const isKerek = s1.subPattern === 'KEREK_PELAN';
  const isEskalasi = s1.subPattern === 'ESKALASI_BREAKOUT';
  const isSapuLantai = s1.subPattern === 'REVERSAL_SAPU_LANTAI';
  const isSimpati = s1.subPattern === 'SIMPATI_GRUP';
  const isFloorBrakeOverride =
    s1.subPattern === 'JENUH_TAMPUNG_SORE' &&
    s1.dryUpPct >= 80 &&
    s1.changePct >= -1.0 &&
    s1.distToSupportPct <= 3.5;

  // Anti-Fakeout & Anti-Distribution Guard: Chronic fakeouts or active distribution CANNOT be SIAP_SORE
  const isChronicFakeout = backtest1y.qualityTag === 'RAWAN_FAKEOUT';
  const meetsRegimeProb = winProbabilityPct >= marketRegime.minProbabilityThreshold;
  const grade: PreSurgeGrade =
    !isDistAlarm &&
    distributionStatus !== 'SIAP_JUAL_DISTRIBUSI' &&
    !isChronicFakeout &&
    !intra.dumpedAtClose &&
    score >= 4 &&
    meetsRegimeProb &&
    (s1.subPattern !== 'JENUH_TAMPUNG_SORE' || isProfitable || isFloorBrakeOverride)
      ? 'SIAP_SORE'
      : 'PANTAU_1530';

  const gradeLabel = isDistAlarm
    ? 'ALARM JUAL — DISTRIBUSI'
    : isChronicFakeout
      ? 'WASPADA FAKEOUT (BT RENDAH)'
      : isRocket
        ? grade === 'SIAP_SORE'
          ? `ROKET BANGUN (${winProbabilityPct}%)`
          : `PANTAU ROKET (${winProbabilityPct}%)`
        : isEskalasi
          ? grade === 'SIAP_SORE'
            ? `ESKALASI SIAP (${winProbabilityPct}%)`
            : `PANTAU ESKALASI (${winProbabilityPct}%)`
          : isSapuLantai
            ? grade === 'SIAP_SORE'
              ? `SAPU LANTAI SIAP (${winProbabilityPct}%)`
              : `PANTAU REVERSAL (${winProbabilityPct}%)`
            : isSimpati
              ? grade === 'SIAP_SORE'
                ? `SIAGA SIMPATI GRUP (${winProbabilityPct}%)`
                : `PANTAU SIMPATI (${winProbabilityPct}%)`
              : isKerek
                ? grade === 'SIAP_SORE'
                  ? `KEREK PELAN AKTIF (${winProbabilityPct}%)`
                  : `PANTAU TANGGA (${winProbabilityPct}%)`
                : s1.subPattern === 'IGNITION_1_2H'
                  ? grade === 'SIAP_SORE'
                    ? `PROBABILITAS TINGGI (${winProbabilityPct}%)`
                    : `PANTAU MOMENTUM (${winProbabilityPct}%)`
                  : grade === 'SIAP_SORE'
                    ? `SIAP EKSEKUSI (${winProbabilityPct}%)`
                    : `PANTAU 15:30 (${winProbabilityPct}%)`;

  const subPatternLabel = isDistAlarm
    ? 'Alarm Jual · Indikasi Distribusi / Patah Tangga'
    : isRocket
      ? 'Kebangkitan Roket · Pola MGLV/PACK/CBRE'
      : isEskalasi
        ? `Eskalasi Breakout · Pola RATU/MGLV (${s1.greenStreakDays}H Hijau)`
        : isSapuLantai
          ? 'Reversal Sapu Lantai · Pola IDEA (Kapitulasi → Ledakan Vol)'
          : isSimpati
            ? `Simpati Grup Konglomerat · ${s1.sympathyGroupName ?? 'Efek Induk/Anak'}`
            : isKerek
              ? 'Tangga Kerek Pelan · Pola DEWI (Harian)'
              : s1.subPattern === 'IGNITION_1_2H'
                ? 'Peluang 1–2 Hari · Mesin Baru Menyala'
                : s1.subPattern === 'VOLUME_DRY_UP'
                  ? '1A · Volume Kering di Lantai'
                  : '1B · Jenuh Tampung Sore / Doji Rem Jatuh';

  const effectiveMaxAlloc = isDistAlarm
    ? 0
    : isRocket || isKerek || isSapuLantai
      ? 6
      : isEskalasi || isSimpati
        ? Math.min(10, speciesInfo.maxAllocationPct)
        : speciesInfo.maxAllocationPct;
  const effectivePlaybook = isDistAlarm
    ? 'JANGAN BELI BARU! Jika Anda memegang saham ini, segera amankan untung/jual sebelum antrean Bid dicabut atau ARB. Jangan pernah average down saat tangga EMA10 patah disertai volume besar.'
    : isRocket
      ? 'Taruhan asimetris ala MGLV/PACK/PGUN/CBRE: WAJIB porsi kecil (maks 5% modal). Cut Loss disiplin jika tutup di bawah Low hari bangun. Jual 30% di TP1 (+12%) untuk amankan modal, biarkan 70% dikawal Trailing Stop EMA10/EMA20 untuk tangkap potensi multi-bagger.'
      : isEskalasi
        ? 'Eskalasi Breakout bertingkat (pola RATU/MGLV): masuk terukur saat konsolidasi/sore tanpa kejar pucuk ARA, ambil profit bertahap di TP1 (+6,5% s/d +12%), dan kawal ketat Trailing Stop EMA10.'
        : isSapuLantai
          ? 'Reversal Sapu Lantai (pola IDEA): porsi taktis (maks 6% modal), wajib pasang Cut Loss ketat di bawah Low hari sapuan volume. Ambil cuan cepat 1–2 hari saat pantulan mendekati EMA20 / TP1 (+7%).'
          : isSimpati
            ? `Efek Simpati ${s1.sympathyGroupName ?? 'Grup Konglomerat'}: pantau pergerakan saudara/anak grup (${s1.sympathyLeaderSymbol ?? 'leader'}) di pembukaan esok hari. Beli dekat support dengan risiko sangat tipis (CL ketat di bawah support 20H) dan jual bertahap saat lonjakan simpati terjadi.`
            : isKerek
              ? 'Numpang kerek pelan ala DEWI (harian): WAJIB porsi kecil (maks 5% modal). Ambil cuan harian cepat +4% s/d +8%, JANGAN kejar pucuk saat volume mendadak meledak 3x+, dan SEGERA JUAL seluruhnya jika tutup di bawah tangga EMA10 atau broker pengawal net sell ke ritel (YP/XL/PD).'
              : speciesInfo.speciesPlaybook;

  const floorRef = Math.min(s1.last.low, s1.support20 > 0 ? Math.max(s1.support20, s1.last.close * 0.96) : s1.last.low);
  const entryAreaMin = roundToBeiTick(
    isKerek || isEskalasi ? Math.max(s1.ema10, s1.last.close * 0.985) : Math.min(s1.last.close, floorRef * 1.005),
    'floor'
  );
  const entryAreaMax = roundToBeiTick(s1.last.close * (isRocket || isEskalasi ? 1.02 : 1.01), 'ceil');
  const rocketFloorCl = (s1.rocketIgnLow ?? floorRef) * 0.95;
  const rawCutLoss = isRocket
    ? rocketFloorCl >= s1.last.close * 0.9
      ? Math.min(rocketFloorCl, s1.last.close * 0.94)
      : Math.max(s1.last.low * 0.97, s1.last.close * 0.92)
    : isKerek || isEskalasi || isDistAlarm
      ? Math.min(s1.ema10 * 0.985, s1.last.close * 0.955)
      : Math.min(floorRef * 0.975, s1.last.close * 0.97);
  const cutLoss = isRocket
    ? Math.max(1, roundToBeiTick(rawCutLoss, 'floor'))
    : Math.max(50, roundToBeiTick(rawCutLoss, 'floor'));
  const tp1 = roundToBeiTick(
    s1.last.close * (isRocket ? 1.12 : isEskalasi || isSapuLantai ? 1.07 : isSimpati ? 1.065 : isKerek ? 1.055 : 1.05),
    'ceil'
  );
  const tp2 = roundToBeiTick(
    s1.last.close * (isRocket ? 1.28 : isEskalasi || isSapuLantai ? 1.14 : isSimpati ? 1.12 : 1.095),
    'ceil'
  );
  const riskPct = Number((((s1.last.close - cutLoss) / Math.max(s1.last.close, 1)) * 100).toFixed(1));
  const rewardTp1Pct = Number((((tp1 - s1.last.close) / Math.max(s1.last.close, 1)) * 100).toFixed(1));

  const fundamentalNote = isDistAlarm
    ? `PBV ${fund.pbvRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}% · Insider ${fund.insidersPct?.toFixed(0) ?? '-'}% (Waspada Distribusi)`
    : isRocket || isKerek || isEskalasi
      ? `Insider ${fund.insidersPct !== null ? `${fund.insidersPct.toFixed(0)}%` : 'N/A'} · ${fund.pbvRatio !== null ? `PBV ${fund.pbvRatio.toFixed(1)}x` : isProfitable ? `PER ${fund.peRatio?.toFixed(1) ?? '-'}x` : 'Momentum Aktif'}`
      : isProfitable
        ? `PER ${fund.peRatio?.toFixed(1) ?? '-'}x · ROE ${fund.roePct?.toFixed(1) ?? '-'}%${fund.dividendYieldPct ? ` · Div ${fund.dividendYieldPct.toFixed(1)}%` : ''}`
        : isLossMaker
          ? `Spekulatif (ROE ${fund.roePct?.toFixed(1) ?? '-'}% — wajib SL ketat)`
          : 'Fundamental terbatas — disiplin SL lantai';

  const btHeadlineSuffix =
    backtest1y.sampleCount >= 3
      ? ` · Rekam jejak 1Th: ${backtest1y.winRate2dPct}% sukses dalam 1–2H (${backtest1y.sampleCount} kejadian).`
      : '';

  const headline = isDistAlarm
    ? `ALARM JUAL / DISTRIBUSI: ${distributionWarnings[0] ?? 'Tekanan jual meningkat di area tinggi.'} Batas keluar paksa di Rp ${sellTriggerPrice.toLocaleString('id-ID')}.`
    : isChronicFakeout
      ? `Peringatan akurasi: secara historis 1 tahun terakhir pola ini hanya sukses ${backtest1y.winRate2dPct}% (${backtest1y.sampleCount}x) — rawan sinyal palsu/guyuran, tunggu konfirmasi broker super kuat.`
      : isRocket
        ? `Saham tidur (rata-rata Rp ${Math.round(s1.avgValue20Idr / 1e6).toLocaleString('id-ID')} Jt/hr) bangun dengan ledakan volume ${s1.rocketAwakeningVolX ?? s1.volRatio20d}x (H+${s1.rocketDaysSinceAwakening ?? 0})${fund.insidersPct !== null ? `, float ketat Insider ${fund.insidersPct.toFixed(0)}%` : ''}, dan harga bertahan utuh di atas Low hari bangun.`
        : isEskalasi
          ? `Eskalasi Breakout ${s1.greenStreakDays} sesi hijau beruntun (+${s1.changePct.toFixed(1)}%, CLV ${s1.clvPct}%, Vol ${s1.volRatio20d.toFixed(2)}x) di atas tangga EMA10 Rp ${s1.ema10.toLocaleString('id-ID')} — pola pengumpulan bertingkat sebelum lonjakan besar${btHeadlineSuffix}`
          : isSapuLantai
            ? `Reversal Sapu Lantai (+${s1.changePct.toFixed(1)}%, CLV ${s1.clvPct}%, Vol ${s1.volRatio20d.toFixed(2)}x / Rp ${(s1.todayValueIdr / 1e9).toFixed(1)} M) setelah kapitulasi oversold — indikasi barang disapu balik oleh bandar${btHeadlineSuffix}`
            : isSimpati
              ? `Siaga Simpati ${s1.sympathyGroupName ?? 'Grup Konglomerat'}: ${s1.sympathyLeaderSymbol ?? 'leader'} sedang breakout (${(s1.sympathyLeaderChangePct ?? 0) >= 0 ? '+' : ''}${(s1.sympathyLeaderChangePct ?? 0).toFixed(1)}%), sementara ${s1.symbol} masih duduk dekat support (+${s1.distToSupportPct.toFixed(1)}%, dry-up -${s1.dryUpPct}%)${btHeadlineSuffix}`
              : isKerek
                ? `Tangga kerek pelan aktif (${s1.clvHighCount10d}/10 sesi dikunci dekat High, +${s1.gain15dPct.toFixed(1)}% dlm 15H) di atas EMA10 Rp ${s1.ema10.toLocaleString('id-ID')}${fund.insidersPct !== null ? ` · Insider ${fund.insidersPct.toFixed(0)}%` : ''} · Status: ${distributionLabel}.`
                : s1.subPattern === 'IGNITION_1_2H'
                  ? `Baru menyala ${s1.changePct >= 0 ? '+' : ''}${s1.changePct.toFixed(1)}% dengan volume ${s1.volRatio20d.toFixed(2)}x (CLV ${s1.clvPct}%) dari area dasar${btHeadlineSuffix}`
                  : s1.subPattern === 'VOLUME_DRY_UP'
                    ? `Volume menyusut -${s1.dryUpPct}% dari puncak ${s1.peakVolDate}, menahan lantai ${s1.floorDays} hari dekat ${Math.abs(s1.distToEma20Pct) <= 3.5 ? `EMA20 (Rp ${s1.ema20.toLocaleString('id-ID')})` : `support Rp ${s1.support20.toLocaleString('id-ID')}`}${btHeadlineSuffix}`
                    : `RSI jenuh jual (${s1.rsi14}) tepat +${s1.distToSupportPct.toFixed(1)}% di atas support Rp ${s1.support20.toLocaleString('id-ID')} (Dry-Up -${s1.dryUpPct}%) · ${intra.lastHourAction}${btHeadlineSuffix}`;

  const brokerChecklist = isDistAlarm
    ? `VERIFIKASI JUAL SEGERA: Cek Broker Summary hari ini — jika broker pengawal/pengendali berubah menjadi Top Net Seller sementara broker ritel (YP, XL, XC, PD) ramai menampung di Top Net Buyer, SEGERA JUAL seluruh posisi sebelum antrean Bid dicabut.`
    : isRocket
      ? `WAJIB porsi kecil (maks 5% modal): Cek Broker Summary sejak hari bangun — pastikan Top 1–3 Buyer konsisten menampung (bukan ritel YP/XL ramai-ramai). Jual 30% di TP1 (+12%), kawal sisa dengan Trailing EMA10/EMA20, dan Cut Loss tegas jika tutup di bawah Rp ${cutLoss.toLocaleString('id-ID')}.`
      : isEskalasi
        ? `Cek Broker Summary 3 hari terakhir: pastikan Top 1–3 Buyer konsisten akumulasi bersih (bukan ritel YP/XL ramai-ramai). Kawal profit bertahap di TP1 (+7%) dan pasang batas jual paksa jika patah EMA10 (Rp ${sellTriggerPrice.toLocaleString('id-ID')}).`
        : isSapuLantai
          ? `Cek Broker Summary hari sapuan: pastikan lonjakan volume dipimpin 1–3 broker besar/institusi menampung guyuran ritel. WAJIB Cut Loss tegas jika jebol di bawah Rp ${cutLoss.toLocaleString('id-ID')}.`
          : isSimpati
            ? `Pantau pembukaan ${s1.sympathyLeaderSymbol ?? 'leader grup'} esok pagi: jika ${s1.sympathyLeaderSymbol ?? 'leader'} lanjut hijau/ARA dan offer ${s1.symbol} mulai dimakan kanan (HAKA) dari support Rp ${s1.support20.toLocaleString('id-ID')}, peluang tarikan simpati sangat kuat.`
            : isKerek
              ? `Cek Broker Summary & Pre-Closing (15:45): pastikan 1–3 broker pengawal masih menjaga harga (belum net sell bersih ke ritel YP/XL/PD). Ambil cuan harian di TP1 (+5,5%), dan WAJIB JUAL seluruhnya jika patah EMA10 (Rp ${sellTriggerPrice.toLocaleString('id-ID')}) atau volume meledak 3x+ dengan ekor atas panjang.`
              : s1.subPattern === 'IGNITION_1_2H'
                ? `Cek Running Trade & Broker Summary: pastikan Top 3 Buyer sedang net buy bersih (bukan ritel YP/XL ramai-ramai) dan offer dimakan kanan (HAKA) di atas VWAP.`
                : s1.subPattern === 'VOLUME_DRY_UP'
                  ? `Cek Broker Summary sejak ${s1.peakVolDate}: pastikan top buyer saat lonjakan lalu BELUM distribusi dan mulai ada tampungan di lantai Rp ${entryAreaMin.toLocaleString('id-ID')}–${entryAreaMax.toLocaleString('id-ID')}.`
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
    sector,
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
    species: speciesInfo.species,
    speciesLabel: isDistAlarm
      ? 'Waspada Distribusi'
      : isRocket
        ? 'Roket Float Tipis'
        : isEskalasi
          ? 'Eskalasi Breakout'
          : isSapuLantai
            ? 'Reversal Sapu Lantai'
            : isSimpati
              ? s1.sympathyGroupName ?? 'Simpati Grup'
              : isKerek
                ? 'Kerek Pelan / Pengawal'
                : speciesInfo.speciesLabel,
    speciesPlaybook: effectivePlaybook,
    maxAllocationPct: effectiveMaxAlloc,
    relativeStrength5dVsIhsgPct,
    winProbabilityPct,
    backtest1y,
    insidersPct: fund.insidersPct,
    rocketAwakeningVolX: s1.rocketAwakeningVolX,
    rocketDaysSinceAwakening: s1.rocketDaysSinceAwakening,
    greenStreakDays: s1.greenStreakDays,
    sympathyGroupName: s1.sympathyGroupName,
    sympathyLeaderSymbol: s1.sympathyLeaderSymbol,
    sympathyLeaderChangePct: s1.sympathyLeaderChangePct,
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
    ema10: s1.ema10,
    ema20: s1.ema20,
    ema50: s1.ema50,
    support20: s1.support20,
    distToSupportPct: s1.distToSupportPct,
    distToEma20Pct: s1.distToEma20Pct,
    floorDays: s1.floorDays,
    floorRange3dPct: s1.floorRange3dPct,
    clvPct: s1.clvPct,
    clvHighCount10d: s1.clvHighCount10d,
    obvHolding: s1.obvHolding,
    distributionStatus,
    distributionLabel,
    distributionWarnings,
    sellTriggerPrice,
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

  const fallbackRegime: MarketRegimeGate = {
    mode: 'SELEKTIF',
    modeLabel: 'MODE SELEKTIF (Porsi 75%)',
    ihsgClose: null,
    ihsgChangePct: null,
    ihsgReturn5dPct: null,
    ihsgAboveEma20: null,
    usdIdr: null,
    usdIdrChangePct: null,
    sizeMultiplier: 0.75,
    minProbabilityThreshold: 65,
    actionSummary: 'Tetap selektif & cek Broker Summary sebelum masuk.',
  };

  try {
    const universeSet = new Set<string>(IDX_UNIVERSE.map((u) => u.symbol));
    const [session, marketRegime] = await Promise.all([
      getYahooCrumbSession(),
      fetchMarketRegimeGate(),
    ]);
    const dynamicSymbols = await discoverActiveBeiStocks(session, universeSet);
    const dynamicSet = new Set<string>(dynamicSymbols);
    const allSymbols = Array.from(new Set([...universeSet, ...dynamicSet]));

    // Stage 1: Fast parallel 1-year daily scan (18 concurrent) + keep bars in memory for zero-latency Group Sympathy
    const stage1List: Stage1PreSurge[] = [];
    const fetchedDailyMap = new Map<string, { bars: DailyBar[]; longName: string | null }>();
    const activeGroupLeaders = new Map<string, { symbol: string; changePct: number; score: number }>();

    for (let i = 0; i < allSymbols.length; i += 18) {
      const batch = allSymbols.slice(i, i + 18);
      const settled = await Promise.all(
        batch.map(async (sym) => {
          const data = await fetchYahooDaily3m(sym);
          if (!data) return null;
          fetchedDailyMap.set(sym, data);
          const evaluated = evaluateStage1Daily(sym, data.bars, data.longName, false);
          return { sym, data, evaluated };
        })
      );
      for (const row of settled) {
        if (!row) continue;
        if (row.evaluated) stage1List.push(row.evaluated);

        // Check if this stock is a breakout Conglomerate Group Leader (e.g. RATU breakout -> alert RAJA)
        const groups = findConglomerateGroupsForSymbol(row.sym);
        if (groups.length > 0 && row.data.bars.length >= 22) {
          const bars = row.data.bars;
          const last = bars[bars.length - 1];
          const prev = bars[bars.length - 2];
          const { volumeScale } = getWibSessionProgress(last.date);
          const effVol = last.volume * volumeScale;
          const prev20 = bars.slice(-21, -1);
          const avgVol20 = prev20.reduce((s, b) => s + b.volume, 0) / Math.max(prev20.length, 1);
          const volR = avgVol20 > 0 ? effVol / avgVol20 : 0;
          const chg = prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : 0;
          const clv = last.high > last.low ? ((last.close - last.low) / (last.high - last.low)) * 100 : 50;
          const effVal = effVol * last.close;
          const isBreakoutLeader =
            effVal >= 5_000_000_000 &&
            ((chg >= 4.0 && volR >= 1.5 && clv >= 70) ||
              (row.evaluated !== null &&
                (row.evaluated.subPattern === 'ESKALASI_BREAKOUT' ||
                  row.evaluated.subPattern === 'IGNITION_1_2H' ||
                  row.evaluated.subPattern === 'KEREK_PELAN') &&
                chg >= 2.5));
          if (isBreakoutLeader) {
            const leaderScore = chg * 2 + volR * 3;
            for (const g of groups) {
              const cur = activeGroupLeaders.get(g.groupName);
              if (!cur || leaderScore > cur.score) {
                activeGroupLeaders.set(g.groupName, {
                  symbol: row.sym,
                  changePct: Number(chg.toFixed(1)),
                  score: leaderScore,
                });
              }
            }
          }
        }
      }
    }

    // Stage 1B: Conglomerate Group Sympathy Pass (e.g. RATU breakout -> scan sibling/parent RAJA at support)
    if (activeGroupLeaders.size > 0) {
      const alreadyMatched = new Set(stage1List.map((s) => s.symbol));
      for (const group of CONGLOMERATE_GROUPS) {
        const leader = activeGroupLeaders.get(group.groupName);
        if (!leader) continue;
        for (const member of group.members) {
          if (member === leader.symbol || alreadyMatched.has(member)) continue;
          const dailyData = fetchedDailyMap.get(member);
          if (!dailyData) continue;
          const sympCandidate = evaluateStage1Daily(
            member,
            dailyData.bars,
            dailyData.longName,
            false,
            {
              groupName: group.groupName,
              leaderSymbol: leader.symbol,
              leaderChangePct: leader.changePct,
            }
          );
          if (sympCandidate && sympCandidate.subPattern === 'SIMPATI_GRUP') {
            stage1List.push(sympCandidate);
            alreadyMatched.add(member);
          }
        }
      }
    }

    // Prioritize ROKET_BANGUN, ESKALASI_BREAKOUT, REVERSAL_SAPU_LANTAI, KEREK_PELAN, SIMPATI_GRUP, IGNITION_1_2H, JENUH_TAMPUNG_SORE, VOLUME_DRY_UP, ALARM_DISTRIBUSI
    const patRank: Record<PreSurgeSubPattern, number> = {
      ROKET_BANGUN: 8,
      ESKALASI_BREAKOUT: 7,
      REVERSAL_SAPU_LANTAI: 6,
      KEREK_PELAN: 5,
      SIMPATI_GRUP: 4,
      IGNITION_1_2H: 3,
      JENUH_TAMPUNG_SORE: 2,
      VOLUME_DRY_UP: 1,
      ALARM_DISTRIBUSI: 0,
    };
    stage1List.sort((a, b) => {
      const pDiff = patRank[b.subPattern] - patRank[a.subPattern];
      if (pDiff !== 0) return pDiff;
      if (b.prelimScore !== a.prelimScore) return b.prelimScore - a.prelimScore;
      return b.volRatio20d - a.volRatio20d;
    });
    const rocketStage1 = stage1List.filter((s) => s.subPattern === 'ROKET_BANGUN').slice(0, 5);
    const eskalasiStage1 = stage1List.filter((s) => s.subPattern === 'ESKALASI_BREAKOUT').slice(0, 6);
    const sapuStage1 = stage1List.filter((s) => s.subPattern === 'REVERSAL_SAPU_LANTAI').slice(0, 5);
    const simpatiStage1 = stage1List.filter((s) => s.subPattern === 'SIMPATI_GRUP').slice(0, 4);
    const kerekStage1 = stage1List.filter((s) => s.subPattern === 'KEREK_PELAN').slice(0, 5);
    const distStage1 = stage1List.filter((s) => s.subPattern === 'ALARM_DISTRIBUSI').slice(0, 5);
    const otherStage1 = stage1List
      .filter(
        (s) =>
          s.subPattern !== 'ROKET_BANGUN' &&
          s.subPattern !== 'ESKALASI_BREAKOUT' &&
          s.subPattern !== 'REVERSAL_SAPU_LANTAI' &&
          s.subPattern !== 'SIMPATI_GRUP' &&
          s.subPattern !== 'KEREK_PELAN' &&
          s.subPattern !== 'ALARM_DISTRIBUSI'
      )
      .slice(0, 10);
    const topStage1 = [
      ...rocketStage1,
      ...eskalasiStage1,
      ...sapuStage1,
      ...simpatiStage1,
      ...kerekStage1,
      ...otherStage1,
      ...distStage1,
    ];

    // Stage 2: Enrich top candidates with live 15m last-hour volume share, 1Y backtest & fundamentals/insiders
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
          return finalizePreSurgeCandidate(s1, intra, fund, source, marketRegime);
        })
      );
      candidates.push(...enriched);
    }

    // Sort: Non-distribution & Non-fakeout first > SIAP_SORE first > highest winProbabilityPct > pattern rank
    candidates.sort((a, b) => {
      const aDist = a.subPattern === 'ALARM_DISTRIBUSI' ? 1 : 0;
      const bDist = b.subPattern === 'ALARM_DISTRIBUSI' ? 1 : 0;
      if (aDist !== bDist) return aDist - bDist;
      const aFake = a.backtest1y.qualityTag === 'RAWAN_FAKEOUT' ? 1 : 0;
      const bFake = b.backtest1y.qualityTag === 'RAWAN_FAKEOUT' ? 1 : 0;
      if (aFake !== bFake) return aFake - bFake;
      if (a.grade !== b.grade) return a.grade === 'SIAP_SORE' ? -1 : 1;
      if (b.winProbabilityPct !== a.winProbabilityPct) {
        return b.winProbabilityPct - a.winProbabilityPct;
      }
      const pDiff = patRank[b.subPattern] - patRank[a.subPattern];
      if (pDiff !== 0) return pDiff;
      return b.volRatio20d - a.volRatio20d;
    });

    const response: PreSurgeRadarResponse = {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      provider:
        'Yahoo Finance 1Y Daily + 15m + Backtest 1Th + Eskalasi Breakout + Sapu Lantai + Simpati Grup + Roket Bangun + Kerek Pelan',
      totalScanned: allSymbols.length,
      dynamicScannedCount: dynamicSymbols.length,
      marketRegime,
      summary: {
        totalDetected: candidates.length,
        readySoreCount: candidates.filter((c) => c.grade === 'SIAP_SORE').length,
        watch1530Count: candidates.filter((c) => c.grade === 'PANTAU_1530').length,
        rocketAwakeningCount: candidates.filter((c) => c.subPattern === 'ROKET_BANGUN').length,
        kerekPelanCount: candidates.filter((c) => c.subPattern === 'KEREK_PELAN').length,
        eskalasiBreakoutCount: candidates.filter((c) => c.subPattern === 'ESKALASI_BREAKOUT').length,
        reversalSapuLantaiCount: candidates.filter((c) => c.subPattern === 'REVERSAL_SAPU_LANTAI').length,
        simpatiGrupCount: candidates.filter((c) => c.subPattern === 'SIMPATI_GRUP').length,
        ignition12hCount: candidates.filter((c) => c.subPattern === 'IGNITION_1_2H').length,
        volumeDryUpCount: candidates.filter((c) => c.subPattern === 'VOLUME_DRY_UP').length,
        jenuhTampungCount: candidates.filter((c) => c.subPattern === 'JENUH_TAMPUNG_SORE').length,
        alarmDistribusiCount: candidates.filter(
          (c) =>
            c.subPattern === 'ALARM_DISTRIBUSI' || c.distributionStatus === 'SIAP_JUAL_DISTRIBUSI'
        ).length,
        highProbCount: candidates.filter(
          (c) =>
            c.subPattern !== 'ALARM_DISTRIBUSI' &&
            c.distributionStatus !== 'SIAP_JUAL_DISTRIBUSI' &&
            c.winProbabilityPct >= marketRegime.minProbabilityThreshold &&
            c.backtest1y.qualityTag !== 'RAWAN_FAKEOUT'
        ).length,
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
      provider: 'Yahoo Finance 1Y Daily + 15m',
      totalScanned: IDX_UNIVERSE.length,
      dynamicScannedCount: 0,
      marketRegime: fallbackRegime,
      summary: {
        totalDetected: 0,
        readySoreCount: 0,
        watch1530Count: 0,
        rocketAwakeningCount: 0,
        kerekPelanCount: 0,
        eskalasiBreakoutCount: 0,
        reversalSapuLantaiCount: 0,
        simpatiGrupCount: 0,
        ignition12hCount: 0,
        volumeDryUpCount: 0,
        jenuhTampungCount: 0,
        alarmDistribusiCount: 0,
        highProbCount: 0,
      },
      candidates: [],
    };
  }
}

export async function auditSinglePreSurgeSymbol(rawSymbol: string): Promise<PreSurgeCandidate> {
  const symbol = normalizeIdxSymbol(rawSymbol);
  if (!symbol) {
    throw new Error('Kode saham IDX tidak valid. Masukkan 4 huruf (contoh: PTRO, BELL, HEAL, BMRI).');
  }
  const [daily, session, marketRegime] = await Promise.all([
    fetchYahooDaily3m(symbol),
    getYahooCrumbSession(),
    fetchMarketRegimeGate(),
  ]);
  if (!daily || daily.bars.length < 25) {
    throw new Error(`Data harian 1 tahun untuk saham ${symbol} tidak tersedia di BEI.`);
  }
  const s1 = evaluateStage1Daily(symbol, daily.bars, daily.longName, true);
  if (!s1) {
    throw new Error(`Data saham ${symbol} belum cukup untuk evaluasi Peluang Naik 1–2 Hari.`);
  }
  const [intra, fund] = await Promise.all([
    fetchIntradayLastHourStats(symbol, s1.last.date),
    fetchFundamentalLite(symbol, session),
  ]);
  return finalizePreSurgeCandidate(s1, intra, fund, 'AUDIT_MANUAL', marketRegime);
}
