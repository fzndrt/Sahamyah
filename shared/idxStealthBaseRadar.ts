import type {
  ConfluenceCheck,
  StealthBaseBucket,
  StealthBaseCandidate,
  StealthBaseRadarResponse,
  StealthBaseStatus,
} from './idxTypes.ts';
import { IDX_UNIVERSE, normalizeIdxSymbol, roundToBeiTick } from './idxUniverse.ts';

interface WeeklyBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface YahooCrumbSession {
  cookie: string;
  crumb: string;
  expiresAt: number;
}

interface Stage2CompanyMeta {
  sector: string | null;
  marketCapIdr: number | null;
  insiderPct: number | null;
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
  derRatio: number | null;
  revenueGrowthPct: number | null;
  earningsGrowthPct: number | null;
  dividendYieldPct: number | null;
}

const REQUEST_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Accept: 'application/json,text/plain,*/*',
};

const STEALTH_CACHE_TTL_MS = 12 * 60 * 1000; // 12 minutes (weekly structure changes slowly)
let stealthCache: { data: StealthBaseRadarResponse; expiresAt: number } | null = null;
let lkgStealthCache: StealthBaseRadarResponse | null = null;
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
  timeoutMs = 7000,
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

async function fetchYahoo2yWeekly(
  symbol: string
): Promise<{ bars: WeeklyBar[]; longName: string | null } | null> {
  const endpoints = [
    `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}.JK?range=2y&interval=1wk`,
    `https://query2.finance.yahoo.com/v8/finance/chart/${symbol}.JK?range=2y&interval=1wk`,
  ];
  for (const url of endpoints) {
    try {
      const res = await fetchWithTimeout(url, 6500);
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
      if (!q || ts.length < 30) continue;

      const bars: WeeklyBar[] = [];
      for (let i = 0; i < ts.length; i++) {
        const c = q.close?.[i];
        if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
        const o = typeof q.open?.[i] === 'number' && q.open[i]! > 0 ? q.open[i]! : c;
        const h = typeof q.high?.[i] === 'number' && q.high[i]! > 0 ? q.high[i]! : Math.max(o, c);
        const l = typeof q.low?.[i] === 'number' && q.low[i]! > 0 ? q.low[i]! : Math.min(o, c);
        const v = typeof q.volume?.[i] === 'number' && q.volume[i]! >= 0 ? q.volume[i]! : 0;
        bars.push({
          date: new Date(ts[i] * 1000).toISOString().slice(0, 10),
          open: Math.round(o),
          high: Math.round(h),
          low: Math.round(l),
          close: Math.round(c),
          volume: Math.round(v),
        });
      }
      if (bars.length >= 30) {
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

async function fetchStage2Meta(
  symbol: string,
  session: YahooCrumbSession | null
): Promise<Stage2CompanyMeta> {
  const empty: Stage2CompanyMeta = {
    sector: null,
    marketCapIdr: null,
    insiderPct: null,
    peRatio: null,
    pbvRatio: null,
    roePct: null,
    derRatio: null,
    revenueGrowthPct: null,
    earningsGrowthPct: null,
    dividendYieldPct: null,
  };
  if (!session) return empty;
  try {
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${symbol}.JK?modules=price,defaultKeyStatistics,financialData,summaryDetail,majorHoldersBreakdown,assetProfile&crumb=${encodeURIComponent(session.crumb)}`;
    const res = await fetchWithTimeout(url, 6000, { Cookie: session.cookie });
    if (!res.ok) return empty;
    const json = (await res.json()) as {
      quoteSummary?: {
        result?: Array<{
          price?: Record<string, unknown>;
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

    const marketCapIdr =
      extractRawNumber(r.price?.marketCap) ?? extractRawNumber(r.summaryDetail?.marketCap);
    const insRaw =
      extractRawNumber(r.majorHoldersBreakdown?.insidersPercentHeld) ??
      extractRawNumber(r.defaultKeyStatistics?.heldPercentInsiders);
    const peRatio = extractRawNumber(r.summaryDetail?.trailingPE);
    const pbvRatio = extractRawNumber(r.defaultKeyStatistics?.priceToBook);
    const roeRaw = extractRawNumber(r.financialData?.returnOnEquity);
    const dteRaw = extractRawNumber(r.financialData?.debtToEquity);
    const revGrowthRaw = extractRawNumber(r.financialData?.revenueGrowth);
    const earnGrowthRaw = extractRawNumber(r.financialData?.earningsGrowth);
    const divYieldRaw = extractRawNumber(r.summaryDetail?.dividendYield);

    return {
      sector: r.assetProfile?.sector ?? null,
      marketCapIdr,
      insiderPct: insRaw !== null ? Number((insRaw * 100).toFixed(1)) : null,
      peRatio: peRatio !== null ? Number(peRatio.toFixed(2)) : null,
      pbvRatio: pbvRatio !== null ? Number(pbvRatio.toFixed(2)) : null,
      roePct: roeRaw !== null ? Number((roeRaw * 100).toFixed(1)) : null,
      derRatio: dteRaw !== null ? Number((dteRaw / 100).toFixed(2)) : null,
      revenueGrowthPct: revGrowthRaw !== null ? Number((revGrowthRaw * 100).toFixed(1)) : null,
      earningsGrowthPct: earnGrowthRaw !== null ? Number((earnGrowthRaw * 100).toFixed(1)) : null,
      dividendYieldPct: divYieldRaw !== null ? Number((divYieldRaw * 100).toFixed(2)) : null,
    };
  } catch {
    return empty;
  }
}

interface Stage1Metrics {
  symbol: string;
  longName: string | null;
  bars: WeeklyBar[];
  last: WeeklyBar;
  prev: WeeklyBar;
  changePct: number;
  ema10w: number;
  ema20w: number;
  ema20wSeries: Array<number | null>;
  volSurge4wVs20w: number;
  upDownVolRatio8w: number;
  low52w: number;
  high52w: number;
  gainFrom52wLowPct: number;
  ret20wPct: number;
  status: StealthBaseStatus | null;
  stage1Checks: ConfluenceCheck[];
  stage1Score: number;
}

function evaluateStage1Weekly(
  symbol: string,
  bars: WeeklyBar[],
  longName: string | null,
  forceInclude = false
): Stage1Metrics | null {
  if (bars.length < 30) return null;

  const closes = bars.map((b) => b.close);
  const ema10wSeries = calculateEmaSeries(closes, 10);
  const ema20wSeries = calculateEmaSeries(closes, 20);

  const i = bars.length - 1;
  const last = bars[i];
  const prev = bars[i - 1];
  const ema10w = Math.round(ema10wSeries[i] ?? last.close);
  const ema20w = Math.round(ema20wSeries[i] ?? last.close);

  // Exact backtested weekly stealth-base metrics (tested on MGLV, PACK, KARW, DNET, CPIN, UNTR)
  const vol4 = bars.slice(i - 3, i + 1).reduce((s, x) => s + x.volume, 0) / 4;
  const volPrev20 = bars.slice(i - 23, i - 3).reduce((s, x) => s + x.volume, 0) / 20;
  const volSurge4wVs20w = volPrev20 > 0 ? Number((vol4 / volPrev20).toFixed(2)) : 0;

  let upV = 0;
  let dnV = 0;
  for (let j = i - 7; j <= i; j++) {
    if (bars[j].close >= bars[j - 1].close) upV += bars[j].volume;
    else dnV += bars[j].volume;
  }
  const rawUdRatio = dnV > 0 ? upV / dnV : upV > 0 ? 15 : 0;
  const upDownVolRatio8w = Number(Math.min(rawUdRatio, 25).toFixed(2));

  const winStart = Math.max(0, i - 52);
  let low52w = Infinity;
  let high52w = 0;
  for (let j = winStart; j <= i; j++) {
    if (bars[j].low < low52w) low52w = bars[j].low;
    if (bars[j].high > high52w) high52w = bars[j].high;
  }
  const gainFrom52wLowPct =
    low52w > 0 ? Number((((last.close - low52w) / low52w) * 100).toFixed(1)) : 0;
  const close20wAgo = bars[i - 20]?.close ?? last.close;
  const ret20wPct =
    close20wAgo > 0 ? Number((((last.close - close20wAgo) / close20wAgo) * 100).toFixed(1)) : 0;
  const changePct =
    prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;

  // Check if strict trigger fired either this week OR within the last 2 weeks (so fresh weekly breakouts stay visible)
  let recentActiveTrigger = false;
  for (let idx = Math.max(26, i - 2); idx <= i; idx++) {
    const v4 = bars.slice(idx - 3, idx + 1).reduce((s, x) => s + x.volume, 0) / 4;
    const vp20 = bars.slice(idx - 23, idx - 3).reduce((s, x) => s + x.volume, 0) / 20;
    if (vp20 <= 0) continue;
    const vs = v4 / vp20;
    let u = 0;
    let d = 0;
    for (let j = idx - 7; j <= idx; j++) {
      if (bars[j].close >= bars[j - 1].close) u += bars[j].volume;
      else d += bars[j].volume;
    }
    const ud = d > 0 ? u / d : u > 0 ? 15 : 0;
    const e10 = ema10wSeries[idx] ?? bars[idx].close;
    const e20 = ema20wSeries[idx] ?? bars[idx].close;
    let l52 = Infinity;
    for (let j = Math.max(0, idx - 52); j <= idx; j++) {
      if (bars[j].low < l52) l52 = bars[j].low;
    }
    const gLow = l52 > 0 ? ((bars[idx].close - l52) / l52) * 100 : 0;
    const r20 = bars[idx - 20]?.close
      ? ((bars[idx].close - bars[idx - 20].close) / bars[idx - 20].close) * 100
      : 0;
    if (
      vs >= 1.8 &&
      ud >= 1.6 &&
      bars[idx].close > e10 &&
      bars[idx].close >= e20 &&
      gLow >= 8 &&
      gLow <= 95 &&
      r20 >= 5 &&
      r20 <= 95
    ) {
      recentActiveTrigger = true;
      break;
    }
  }

  // Current week must still respect weekly EMA20 structure for an active trigger
  const volWakeOk = volSurge4wVs20w >= 1.8;
  const udAccumOk = upDownVolRatio8w >= 1.6;
  const trendOk = last.close > ema10w && last.close >= ema20w;
  const baseZoneOk = gainFrom52wLowPct >= 8 && gainFrom52wLowPct <= 95 && ret20wPct >= 3 && ret20wPct <= 95;

  const isActive = recentActiveTrigger && last.close >= ema20w;
  const isWatchBase =
    !isActive &&
    volSurge4wVs20w >= 1.35 &&
    upDownVolRatio8w >= 1.3 &&
    last.close >= ema20w * 0.97 &&
    gainFrom52wLowPct >= 4 &&
    gainFrom52wLowPct <= 95 &&
    ret20wPct >= -5 &&
    ret20wPct <= 85;

  const status: StealthBaseStatus | null = isActive
    ? 'TRIGGER_AKTIF'
    : isWatchBase
      ? 'SIAGA_BASE'
      : null;

  if (!status && !forceInclude) return null;

  const stage1Checks: ConfluenceCheck[] = [
    {
      label: '1. Volume Bangun dari Tidur (Vol 4M >= 1,8x Rata-Rata 20M)',
      passed: volWakeOk,
      detail: `Volume rata-rata 4 minggu ${volSurge4wVs20w.toFixed(2)}x dibanding 20 minggu sebelumnya.`,
    },
    {
      label: '2. Dominasi Akumulasi Mingguan (Up/Down Volume 8M >= 1,6x)',
      passed: udAccumOk,
      detail: `Rasio volume minggu naik vs minggu turun (8 minggu): ${upDownVolRatio8w.toFixed(2)}x.`,
    },
    {
      label: '3. Struktur Tren Mingguan Aktif (Di Atas EMA10 & EMA20 Mingguan)',
      passed: trendOk,
      detail: `Harga Rp ${last.close.toLocaleString('id-ID')} vs EMA10M Rp ${ema10w.toLocaleString('id-ID')} & EMA20M Rp ${ema20w.toLocaleString('id-ID')}.`,
    },
    {
      label: '4. Masih di Zona Dasar (+8% s/d +95% dari 52W Low, Belum Parabolik)',
      passed: baseZoneOk,
      detail: `Posisi +${gainFrom52wLowPct.toFixed(1)}% dari 52W Low (Rp ${low52w.toLocaleString('id-ID')}) · Return 20M: ${ret20wPct >= 0 ? '+' : ''}${ret20wPct.toFixed(1)}%.`,
    },
  ];

  return {
    symbol,
    longName,
    bars,
    last,
    prev,
    changePct,
    ema10w,
    ema20w,
    ema20wSeries,
    volSurge4wVs20w,
    upDownVolRatio8w,
    low52w,
    high52w,
    gainFrom52wLowPct,
    ret20wPct,
    status,
    stage1Checks,
    stage1Score: stage1Checks.filter((c) => c.passed).length,
  };
}

function classifyStage2Fuel(
  s1: Stage1Metrics,
  meta: Stage2CompanyMeta,
  hasCorporateNews: boolean
): StealthBaseCandidate {
  const known = IDX_UNIVERSE.find((u) => u.symbol === s1.symbol);
  const marketCapTrillionIdr =
    meta.marketCapIdr !== null ? Number((meta.marketCapIdr / 1e12).toFixed(2)) : null;

  // --- STAGE 2 FUEL SEPARATOR (Prevents normal swing/dividend stocks from mixing with multi-baggers!) ---
  const isSmallShellCap = marketCapTrillionIdr !== null && marketCapTrillionIdr <= 5.0;
  const isTightInsider = meta.insiderPct !== null && meta.insiderPct >= 55;
  const isBackdoorShell =
    (isSmallShellCap && (isTightInsider || hasCorporateNews)) ||
    (hasCorporateNews && (marketCapTrillionIdr === null || marketCapTrillionIdr <= 10));

  const hasGrowthAcceleration =
    (meta.revenueGrowthPct !== null && meta.revenueGrowthPct >= 10) ||
    (meta.earningsGrowthPct !== null && meta.earningsGrowthPct >= 15);
  const hasHealthyProfit = meta.roePct !== null && meta.roePct >= 12;
  const hasReasonableVal =
    (meta.peRatio !== null && meta.peRatio > 0 && meta.peRatio <= 24) ||
    (meta.pbvRatio !== null && meta.pbvRatio > 0 && meta.pbvRatio <= 2.5);
  const hasSafeDebt = meta.derRatio === null || meta.derRatio <= 1.5;

  const isCompounderFundamental =
    hasGrowthAcceleration && hasHealthyProfit && hasReasonableVal && hasSafeDebt;

  let bucket: StealthBaseBucket;
  let bucketLabel: string;
  let stage2Reason: string;
  let actionGuide: string;

  if (isBackdoorShell && !isCompounderFundamental) {
    bucket = 'BACKDOOR_CANGKANG';
    bucketLabel = 'Keranjang A: Calon Cangkang / Backdoor (Pola MGLV/PACK/DNET)';
    stage2Reason = `MCap kecil (${marketCapTrillionIdr !== null ? `Rp ${marketCapTrillionIdr.toFixed(2)} T` : 'N/A'}) · Insider ${meta.insiderPct !== null ? `${meta.insiderPct.toFixed(1)}%` : 'N/A'}${hasCorporateNews ? ' · Ada berita aksi korporasi aktif' : ' · Pra-berita (cek Broker Summary & KSEI >=5%)'}.`;
    actionGuide =
      'Porsi spekulatif kecil (maks 2–5% modal). Wajib cek transaksi Pasar Negosiasi / KSEI di sekuritas dan pasang Cut Loss ketat di bawah base mingguan.';
  } else if (isCompounderFundamental) {
    bucket = 'COMPOUNDER_FUNDAMENTAL';
    bucketLabel = 'Keranjang B: Calon Compounder Fundamental (Pola CPIN/UNTR Awal)';
    stage2Reason = `Laba & bisnis bertumbuh (Rev ${meta.revenueGrowthPct !== null ? `${meta.revenueGrowthPct > 0 ? '+' : ''}${meta.revenueGrowthPct}%` : 'N/A'}, Laba ${meta.earningsGrowthPct !== null ? `${meta.earningsGrowthPct > 0 ? '+' : ''}${meta.earningsGrowthPct}%` : 'N/A'}) · ROE ${meta.roePct?.toFixed(1) ?? '-'}% · PER ${meta.peRatio?.toFixed(1) ?? '-'}x · DER ${meta.derRatio?.toFixed(2) ?? '-'}x.`;
    actionGuide =
      'Layak dikawal jangka menengah–panjang bertahap. Tahan selama tren mingguan di atas EMA20 Mingguan dan pertumbuhan laba kuartalan terjaga.';
  } else {
    bucket = 'SWING_BIASA';
    bucketLabel = 'Keranjang C: Saham Swing Biasa (Bukan Multi-Bagger)';
    const reasons: string[] = [];
    if (marketCapTrillionIdr !== null && marketCapTrillionIdr > 5) {
      reasons.push(`MCap besar Rp ${marketCapTrillionIdr.toFixed(1)} T (bukan cangkang kecil)`);
    }
    if (!hasGrowthAcceleration) {
      reasons.push('belum ada lompatan omzet/laba kuat');
    }
    if (!hasHealthyProfit) {
      reasons.push(`ROE ${meta.roePct !== null ? `${meta.roePct.toFixed(1)}%` : 'belum kuat'}`);
    }
    stage2Reason = `Volume mingguan bangun, tetapi dipisahkan ke Swing Biasa karena ${reasons.join(', ') || 'tidak memenuhi syarat bahan bakar Keranjang A maupun B'}.`;
    actionGuide =
      'Perlakukan sebagai swing biasa (target realistis +10% s/d +25%, bukan ditahan berharap jadi 10-bagger). Disiplin trailing stop.';
  }

  const recentLow8w = Math.min(...s1.bars.slice(-8).map((b) => b.low));
  const trailingStopWeeklyEma20 = roundToBeiTick(s1.ema20w * 0.98, 'floor');
  const cutLossBase = roundToBeiTick(Math.min(recentLow8w * 0.98, s1.ema20w * 0.94), 'floor');

  const status: StealthBaseStatus = s1.status ?? 'SIAGA_BASE';
  const statusLabel =
    s1.status === 'TRIGGER_AKTIF'
      ? 'Trigger Aktif (Volume Bangun)'
      : s1.status === 'SIAGA_BASE'
        ? 'Siaga Base (Mulai Menggeliat)'
        : 'Belum Memenuhi Tahap 1';

  return {
    symbol: s1.symbol,
    name: known?.name ?? s1.longName ?? `PT ${s1.symbol} Tbk`,
    sector: known?.sector ?? meta.sector ?? 'Bursa Efek Indonesia',
    lastDate: s1.last.date,
    lastPrice: s1.last.close,
    changePct: s1.changePct,
    status,
    statusLabel,
    bucket,
    bucketLabel,
    volSurge4wVs20w: s1.volSurge4wVs20w,
    upDownVolRatio8w: s1.upDownVolRatio8w,
    ema10w: s1.ema10w,
    ema20w: s1.ema20w,
    low52w: s1.low52w,
    high52w: s1.high52w,
    gainFrom52wLowPct: s1.gainFrom52wLowPct,
    ret20wPct: s1.ret20wPct,
    marketCapTrillionIdr,
    insiderPct: meta.insiderPct,
    peRatio: meta.peRatio,
    pbvRatio: meta.pbvRatio,
    roePct: meta.roePct,
    derRatio: meta.derRatio,
    revenueGrowthPct: meta.revenueGrowthPct,
    earningsGrowthPct: meta.earningsGrowthPct,
    dividendYieldPct: meta.dividendYieldPct,
    hasCorporateNews,
    stage1Score: s1.stage1Score,
    stage1Total: s1.stage1Checks.length,
    stage1Checks: s1.stage1Checks,
    stage2Reason,
    actionGuide,
    trailingStopWeeklyEma20,
    cutLossBase,
    weeklyCloses: s1.bars.slice(-52).map((b, idx, arr) => {
      const offset = s1.bars.length - arr.length + idx;
      const e20 = s1.ema20wSeries[offset];
      return {
        date: b.date,
        close: b.close,
        ema20w: e20 !== null ? Math.round(e20) : null,
        volume: b.volume,
      };
    }),
  };
}

export async function scanStealthBaseRadar(
  forceRefresh = false,
  extraCorporateSymbols: string[] = []
): Promise<StealthBaseRadarResponse> {
  if (!forceRefresh && stealthCache && stealthCache.expiresAt > Date.now()) {
    return { ...stealthCache.data, cached: true };
  }

  try {
    const corpSet = new Set(
      extraCorporateSymbols.map((s) => normalizeIdxSymbol(s)).filter(Boolean) as string[]
    );
    const symbolSet = new Set<string>(IDX_UNIVERSE.map((u) => u.symbol));
    for (const s of corpSet) symbolSet.add(s);
    const allSymbols = Array.from(symbolSet);

    // Stage 1: Fast parallel weekly scan across universe (16 concurrent)
    const stage1Survivors: Stage1Metrics[] = [];
    for (let i = 0; i < allSymbols.length; i += 16) {
      const batch = allSymbols.slice(i, i + 16);
      const settled = await Promise.all(
        batch.map(async (sym) => {
          const data = await fetchYahoo2yWeekly(sym);
          if (!data) return null;
          return evaluateStage1Weekly(sym, data.bars, data.longName, false);
        })
      );
      for (const item of settled) {
        if (item) stage1Survivors.push(item);
      }
    }

    // Prioritize Active Triggers first, then strongest Siaga Base, capped to top 18 for fast Stage-2 enrichment
    stage1Survivors.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'TRIGGER_AKTIF' ? -1 : 1;
      if (b.stage1Score !== a.stage1Score) return b.stage1Score - a.stage1Score;
      return b.volSurge4wVs20w - a.volSurge4wVs20w;
    });
    const topStage1 = stage1Survivors.slice(0, 18);

    // Stage 2: Enrich survivors with MCap, Insider %, Revenue/Earnings Growth, ROE, PER, DER
    const session = await getYahooCrumbSession();
    const candidates: StealthBaseCandidate[] = [];
    for (let i = 0; i < topStage1.length; i += 8) {
      const batch = topStage1.slice(i, i + 8);
      const enriched = await Promise.all(
        batch.map(async (s1) => {
          const meta = await fetchStage2Meta(s1.symbol, session);
          return classifyStage2Fuel(s1, meta, corpSet.has(s1.symbol));
        })
      );
      candidates.push(...enriched);
    }

    const bucketRank: Record<StealthBaseBucket, number> = {
      BACKDOOR_CANGKANG: 3,
      COMPOUNDER_FUNDAMENTAL: 2,
      SWING_BIASA: 1,
    };

    candidates.sort((a, b) => {
      if (a.status !== b.status) return a.status === 'TRIGGER_AKTIF' ? -1 : 1;
      const bDiff = bucketRank[b.bucket] - bucketRank[a.bucket];
      if (bDiff !== 0) return bDiff;
      return b.volSurge4wVs20w - a.volSurge4wVs20w;
    });

    const response: StealthBaseRadarResponse = {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      provider: 'Yahoo Finance 2Y Weekly (Tahap 1) + Fundamental & Ownership Separator (Tahap 2)',
      totalScanned: allSymbols.length,
      summary: {
        activeTriggerCount: candidates.filter((c) => c.status === 'TRIGGER_AKTIF').length,
        watchBaseCount: candidates.filter((c) => c.status === 'SIAGA_BASE').length,
        backdoorBucketCount: candidates.filter((c) => c.bucket === 'BACKDOOR_CANGKANG').length,
        compounderBucketCount: candidates.filter((c) => c.bucket === 'COMPOUNDER_FUNDAMENTAL').length,
        swingBucketCount: candidates.filter((c) => c.bucket === 'SWING_BIASA').length,
      },
      candidates,
    };

    stealthCache = { data: response, expiresAt: Date.now() + STEALTH_CACHE_TTL_MS };
    lkgStealthCache = response;
    return response;
  } catch {
    if (lkgStealthCache) {
      return { ...lkgStealthCache, cached: true, stale: true };
    }
    return {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: true,
      provider: 'Yahoo Finance Weekly',
      totalScanned: IDX_UNIVERSE.length,
      summary: {
        activeTriggerCount: 0,
        watchBaseCount: 0,
        backdoorBucketCount: 0,
        compounderBucketCount: 0,
        swingBucketCount: 0,
      },
      candidates: [],
    };
  }
}

export async function auditSingleStealthBase(
  rawSymbol: string
): Promise<StealthBaseCandidate> {
  const symbol = normalizeIdxSymbol(rawSymbol);
  if (!symbol) {
    throw new Error('Kode saham IDX tidak valid. Masukkan 4 huruf (contoh: ACES, PACK, UNTR).');
  }
  const [weekly, session] = await Promise.all([
    fetchYahoo2yWeekly(symbol),
    getYahooCrumbSession(),
  ]);
  if (!weekly || weekly.bars.length < 30) {
    throw new Error(`Data mingguan 2 tahun untuk saham ${symbol} tidak tersedia di BEI.`);
  }
  const s1 = evaluateStage1Weekly(symbol, weekly.bars, weekly.longName, true);
  if (!s1) {
    throw new Error(`Data mingguan ${symbol} belum cukup untuk evaluasi Stealth Base.`);
  }
  const meta = await fetchStage2Meta(symbol, session);
  return classifyStage2Fuel(s1, meta, false);
}
