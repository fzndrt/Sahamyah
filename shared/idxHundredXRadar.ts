import type {
  AcquisitionRadarResponse,
  ConfluenceCheck,
  DisclosureRadarResponse,
  HundredXCandidate,
  HundredXRadarResponse,
  HundredXVerdict,
  MultiDayPersistenceMetrics,
  MultiDayTrendStatus,
  StealthBaseRadarResponse,
} from './idxTypes.ts';
import { IDX_SYMBOL_MAP } from './idxUniverse.ts';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const HUNDRED_X_CACHE_TTL_MS = 10 * 60 * 1000;
let hundredXCache: { data: HundredXRadarResponse; expiresAt: number } | null = null;
let lkgHundredXCache: HundredXRadarResponse | null = null;
let crumbCache: { cookie: string; crumb: string; expiresAt: number } | null = null;

const STOPWORDS = new Set([
  'IHSG', 'BUMN', 'LQ45', 'MSCI', 'FTSE', 'RUPS', 'KSEI', 'KPEI', 'OJK', 'BEI', 'HOLD', 'SELL',
  'JUAL', 'BELI', 'DANA', 'BARU', 'INFO', 'YANG', 'AKAN', 'SIAP', 'DARI', 'PADA', 'JADI', 'BISA',
  'ATAU', 'KINI', 'LAGI', 'HARI', 'CNBC', 'DATA', 'NEWS', 'FREE', 'LOCK', 'REAL', 'OPEN', 'HIGH',
  'CORP', 'GRUP', 'ASET', 'LABA', 'RUGI', 'NAIK', 'CASH', 'TECH', 'ASIA', 'INDO', 'CSPA', 'PPJB',
  'HMET', 'PMTH', 'BANK', 'IPO', 'ARA', 'ARB', 'UMA', 'EBT', 'PLTS', 'PLTP', 'NIKEL', 'EMAS',
]);

// Dedicated external discovery queries hunting early 100x multi-bagger catalysts (backdoor, KBLI pivot, inbreng, conglomerate takeover, super-cycle sectors)
const HUNDRED_X_EXTERNAL_QUERIES = [
  '("backdoor listing" OR "pengendali baru" OR "inbreng" OR "injeksi aset" OR "ubah KBLI" OR "perubahan KBLI" OR "transformasi bisnis") saham Tbk BEI when:30d',
  '("caplok" OR "akuisisi" OR "CSPA" OR "tender offer sukarela") ("tambang" OR "nikel" OR "emas" OR "geothermal" OR "data center" OR "AI" OR "offshore" OR "kapal" OR "pelabuhan" OR "kawasan industri") saham BEI when:30d',
  '("rights issue" OR "PMHMETD" OR "PMTHMETD") ("akuisisi" OR "inbreng" OR "tambang" OR "ekspansi" OR "konglomerat" OR "KBLI") saham BEI when:30d',
];

const TIER1_BACKERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(aguan|agung\s+sedayu|salim|anthoni\s+salim)\b/i, label: 'Grup Agung Sedayu / Salim' },
  { pattern: /\b(prajogo|barito|chandra\s+asri|petrindo)\b/i, label: 'Grup Barito (Prajogo)' },
  { pattern: /\b(haji\s+isam|jhonlin|samsudin\s+andi)\b/i, label: 'Grup Haji Isam / Jhonlin' },
  { pattern: /\b(sinar\s+mas|dssa|dian\s+swastatika)\b/i, label: 'Grup Sinar Mas' },
  { pattern: /\b(happy\s+hapsoro|hapsoro|rukun\s+raharja)\b/i, label: 'Grup Happy Hapsoro' },
  { pattern: /\b(boy\s+thohir|saratoga|adaro|alamtri|merdeka)\b/i, label: 'Grup Saratoga / Boy Thohir' },
  { pattern: /\b(djarum|hartono|astra|bakrie|lippo|indika|emtek)\b/i, label: 'Konglomerasi Nasional Tier-1' },
  {
    pattern:
      /\b(tokyu|mitsubishi|sumitomo|mufg|temasek|gic|danantara|taipan\s+china|china|jepang|korea|singapura|uea|abu\s+dhabi|sbs\s+co|investor\s+asing|strategis\s+global)\b/i,
    label: 'Investor Strategis Global / BUMN',
  },
];

const SUPERCYCLE_THEMES: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /\b(nikel|nickel|emas|gold|tembaga|copper|baterai|smelter|hilirisasi|mineral|tambang|mining)\b/i,
    label: 'Hilirisasi Mineral & Tambang',
  },
  {
    pattern: /\b(data\s+center|cloud|kecerdasan\s+buatan|ai\s+infrastructure|fiber\s+optik|serat\s+optik|menara\s+telekomunikasi|infrastruktur\s+digital|satelit|isp\b|jaringan\s+internet)\b/i,
    label: 'Infrastruktur Digital & Data Center AI',
  },
  {
    pattern: /\b(energi\s+baru|terbarukan|ebt|geothermal|panas\s+bumi|surya|plts|pltp|hidro|energi\s+hijau|ev\b|kendaraan\s+listrik)\b/i,
    label: 'Energi Transisi & EBT',
  },
  {
    pattern: /\b(pelabuhan|port|kapal|maritim|perkapalan|logistik\s+energi|offshore|kawasan\s+industri|properti\s+kota|kota\s+mandiri)\b/i,
    label: 'Pelabuhan, Maritim & Kawasan Industri',
  },
];

interface SeedEvidence {
  symbol: string;
  discoverySources: Set<string>;
  headlines: string[];
  sourceUrl: string | null;
  conglomerateHint: string | null;
  txValueText: string | null;
  txToMarketCapPct: number | null;
  useOfProceedsNegative: boolean;
  useOfProceedsPositive: boolean;
  isGoPrivate: boolean;
  hasCorporateCatalyst: boolean;
  stealthWeeksInZone: number;
  stealthVolSurge4w: number;
}

interface DeepMarketData {
  longName: string | null;
  sector: string | null;
  industry: string | null;
  lastDate: string;
  lastPrice: number;
  changePct: number;
  ret5dPct: number;
  low52w: number;
  high52w: number;
  gainFrom52wLowPct: number;
  avgValue20Idr: number;
  volSurgeRatio: number;
  weeklyEma20: number;
  aboveWeeklyEma20: boolean;
  upperWickDistDays10: number;
  marketCapIdr: number | null;
  insiderPct: number | null;
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
  revenueGrowthPct: number | null;
  netMarginPct: number | null;
  cashBillionIdr: number | null;
  debtBillionIdr: number | null;
  probes60dCount: number;
  multiDayTracking: MultiDayPersistenceMetrics;
}

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchText(url: string, timeoutMs = 5000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': UA, Accept: 'application/rss+xml,application/json,text/html,*/*' },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function extractSubjectTickers(title: string): string[] {
  const clause = title.split(/\s+(?:dari|dengan|kepada|oleh)\s+/i)[0] ?? title;
  const parens = new Set<string>();
  for (const m of clause.matchAll(/\(([A-Z]{4})\)/g)) {
    if (!STOPWORDS.has(m[1])) parens.add(m[1]);
  }
  if (parens.size > 0) return Array.from(parens);
  for (const m of title.matchAll(/\(([A-Z]{4})\)/g)) {
    if (!STOPWORDS.has(m[1])) return [m[1]];
  }
  const found = new Set<string>();
  const lead = clause.match(/^([A-Z]{4})\b/);
  if (lead && !STOPWORDS.has(lead[1])) found.add(lead[1]);
  for (const m of clause.matchAll(/\b(?:saham|emiten)\s+([A-Z]{4})\b/gi)) {
    const c = m[1];
    if (c === c.toUpperCase() && !STOPWORDS.has(c)) found.add(c);
  }
  if (found.size === 0) {
    for (const m of clause.matchAll(/\b([A-Z]{4})\b/g)) {
      if (!STOPWORDS.has(m[1]) && IDX_SYMBOL_MAP.has(m[1])) found.add(m[1]);
    }
  }
  return Array.from(found).slice(0, 1);
}

async function getYahooCrumb(): Promise<{ cookie: string; crumb: string } | null> {
  if (crumbCache && crumbCache.expiresAt > Date.now()) {
    return { cookie: crumbCache.cookie, crumb: crumbCache.crumb };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const cRes = await fetch('https://fc.yahoo.com', {
      signal: controller.signal,
      headers: { 'User-Agent': UA },
    });
    const cookies = typeof cRes.headers.getSetCookie === 'function' ? cRes.headers.getSetCookie() : [];
    const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
    if (!cookie) return null;
    const crumbRes = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
      signal: controller.signal,
      headers: { 'User-Agent': UA, Cookie: cookie },
    });
    if (!crumbRes.ok) return null;
    const crumb = (await crumbRes.text()).trim();
    if (!crumb) return null;
    crumbCache = { cookie, crumb, expiresAt: Date.now() + 20 * 60 * 1000 };
    return { cookie, crumb };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function computeEma(values: number[], period: number): number {
  if (values.length === 0) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

function computeEmaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out.push(ema);
  }
  return out;
}

function medianPositive(nums: number[]): number {
  const pos = nums.filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (pos.length === 0) return 1;
  return pos[Math.floor(pos.length / 2)];
}

/**
 * Deterministic Multi-Day Persistence & Anti-FOMO Engine (reconstructed directly from 1Y daily OHLCV).
 * Never loses state across Vercel serverless cold starts and distinguishes genuine multi-week markup
 * (MGLV/CBRE/TRUK/PGUN DNA) from 1-3 day FOMO pump-and-dumps.
 */
function analyzeMultiDayPersistence(
  bars: Array<{ date: string; o: number; h: number; l: number; c: number; v: number }>
): { probes60dCount: number; multiDayTracking: MultiDayPersistenceMetrics } {
  const n = bars.length;
  const closes = bars.map((b) => b.c);
  const ema10Series = computeEmaSeries(closes, 10);
  const ema20Series = computeEmaSeries(closes, 20);
  const last = bars[n - 1];
  const lastEma10 = ema10Series[n - 1] ?? last.c;
  const lastEma20 = ema20Series[n - 1] ?? last.c;

  // 1. Count discrete Stealth Probes in last 60 sessions (green/flat bar with Vol >= 3x rolling 20d median)
  const probeStart = Math.max(20, n - 60);
  let probes60dCount = 0;
  const probeIndices: number[] = [];
  for (let i = probeStart; i < n; i++) {
    const medVol = medianPositive(bars.slice(i - 20, i).map((b) => b.v));
    const b = bars[i];
    if (b.v >= medVol * 3 && b.c >= b.o * 0.995) {
      probes60dCount++;
      probeIndices.push(i);
    }
  }

  // 2. Find the start of the CURRENT active breakout wave (last 45 trading days; extend to 65d only if unbroken)
  const recentScanStart = Math.max(20, n - 45);
  const extendedScanStart = Math.max(20, n - 65);
  const ignitionIndices: number[] = [];
  for (let i = extendedScanStart; i < n; i++) {
    const b = bars[i];
    const prev = bars[i - 1];
    const medVol = medianPositive(bars.slice(i - 20, i).map((x) => x.v));
    const prior15High = Math.max(...bars.slice(i - 15, i).map((x) => x.h));
    const rng = Math.max(0.01, b.h - b.l);
    const clv = (b.c - b.l) / rng;
    const dayPct = prev.c > 0 ? ((b.c - prev.c) / prev.c) * 100 : 0;
    if (
      b.v >= medVol * 2.2 &&
      b.c >= b.o &&
      (b.c >= prior15High * 0.99 || (dayPct >= 3.5 && clv >= 0.6))
    ) {
      ignitionIndices.push(i);
    }
  }

  let firstSignalIdx = -1;
  if (ignitionIndices.length > 0) {
    // Prefer earliest unbroken ignition wave; if an earlier wave broke down (< 0.93x entry), anchor to the latest wave in last 45d
    for (const idx of ignitionIndices) {
      const entryClose = bars[idx].c;
      const brokeDownLater = bars.slice(idx + 1).some((x) => x.c < entryClose * 0.92);
      if (!brokeDownLater) {
        firstSignalIdx = idx;
        break;
      }
    }
    if (firstSignalIdx < 0) {
      const recentOnes = ignitionIndices.filter((idx) => idx >= recentScanStart);
      if (recentOnes.length > 0) {
        firstSignalIdx = recentOnes[recentOnes.length - 1];
      }
    }
  }

  // Fallback to recent stealth probe day (within last 35 sessions) if still accumulating quietly before breakout
  if (firstSignalIdx < 0) {
    const recentProbes = probeIndices.filter((idx) => idx >= Math.max(20, n - 35));
    if (recentProbes.length >= 2) {
      firstSignalIdx = recentProbes[0];
    }
  }

  // Count how many of the last 15 sessions closed >= EMA20 Daily
  let daysAboveEma20Last15 = 0;
  const tailStart = Math.max(0, n - 15);
  for (let i = tailStart; i < n; i++) {
    if (bars[i].c >= (ema20Series[i] ?? 0)) daysAboveEma20Last15++;
  }

  if (firstSignalIdx < 0) {
    return {
      probes60dCount,
      multiDayTracking: {
        status: 'DETEKSI_AWAL',
        statusLabel: 'Base Pra-Breakout (Pantau Multi-Hari)',
        shortTag: 'H+0 · BASE PRA-BREAKOUT',
        trackedTradingDays: 0,
        firstSignalDate: null,
        firstSignalPrice: null,
        gainSinceFirstSignalPct: null,
        peakSinceFirstSignal: null,
        drawdownFromPeakPct: null,
        baseFloorPrice: Math.round(Math.min(...bars.slice(-20).map((b) => b.l))),
        heldAboveBase: true,
        higherLowsConfirmed: false,
        daysAboveEma20Last15,
        upDownVolRatioSinceSignal: null,
        peakDrawdownStop: null,
        verdictDetail:
          'Belum terjadi breakout volume perdana — masih di fase pantau base awal. Tunggu ledakan volume & uji bertahan minimal 5 hari bursa.',
      },
    };
  }

  const firstBar = bars[firstSignalIdx];
  const trackedTradingDays = n - firstSignalIdx;
  const firstSignalDate = firstBar.date;
  const firstSignalPrice = Math.round(firstBar.c);
  const baseFloorPrice = Math.round(
    Math.min(...bars.slice(Math.max(0, firstSignalIdx - 15), firstSignalIdx + 1).map((b) => b.l))
  );

  const postBars = bars.slice(firstSignalIdx);
  const peakSinceFirstSignal = Math.round(Math.max(...postBars.map((b) => b.h)));
  const gainSinceFirstSignalPct =
    firstSignalPrice > 0
      ? Number((((last.c - firstSignalPrice) / firstSignalPrice) * 100).toFixed(1))
      : 0;
  const peakGainPct =
    firstSignalPrice > 0 ? ((peakSinceFirstSignal - firstSignalPrice) / firstSignalPrice) * 100 : 0;
  const drawdownFromPeakPct =
    peakSinceFirstSignal > 0
      ? Number((((last.c - peakSinceFirstSignal) / peakSinceFirstSignal) * 100).toFixed(1))
      : 0;
  const retraceOfPopPct =
    peakSinceFirstSignal > firstSignalPrice
      ? ((peakSinceFirstSignal - last.c) / (peakSinceFirstSignal - firstSignalPrice)) * 100
      : 0;

  let upVol = 0;
  let downVol = 0;
  for (let i = firstSignalIdx; i < n; i++) {
    const prevC = i > 0 ? bars[i - 1].c : bars[i].o;
    if (bars[i].c >= prevC) upVol += bars[i].v;
    else downVol += bars[i].v;
  }
  const upDownVolRatioSinceSignal = Number((upVol / Math.max(1, downVol)).toFixed(2));

  const heldAboveBase = last.c >= baseFloorPrice && last.c >= firstSignalPrice * 0.96;
  let higherLowsConfirmed = false;
  if (postBars.length >= 6) {
    const mid = Math.floor(postBars.length / 2);
    const lowHalf1 = Math.min(...postBars.slice(0, mid).map((b) => b.l));
    const lowHalf2 = Math.min(...postBars.slice(mid).map((b) => b.l));
    higherLowsConfirmed = lowHalf2 >= lowHalf1 * 0.985;
  }
  const peakDrawdownStop = Math.round(peakSinceFirstSignal * 0.78); // -22% anti-bagholding stop from peak

  const isFailedFomo =
    trackedTradingDays >= 2 &&
    (!heldAboveBase ||
      (peakGainPct >= 14 && retraceOfPopPct >= 60) ||
      (drawdownFromPeakPct <= -22 && last.c < lastEma20) ||
      (trackedTradingDays >= 4 && upDownVolRatioSinceSignal < 0.72 && last.c < lastEma10));

  const isConfirmedLongTrend =
    !isFailedFomo &&
    trackedTradingDays >= 12 &&
    heldAboveBase &&
    gainSinceFirstSignalPct >= 10 &&
    last.c >= lastEma20 &&
    higherLowsConfirmed &&
    drawdownFromPeakPct > -18 &&
    upDownVolRatioSinceSignal >= 0.92 &&
    daysAboveEma20Last15 >= 9;

  const isConsistencyTest =
    !isFailedFomo &&
    !isConfirmedLongTrend &&
    trackedTradingDays >= 5 &&
    heldAboveBase &&
    last.c >= lastEma10 * 0.97 &&
    drawdownFromPeakPct > -18;

  let status: MultiDayTrendStatus = 'DETEKSI_AWAL';
  let statusLabel = `Deteksi Awal (H+${trackedTradingDays} · Uji FOMO)`;
  let shortTag = `H+${trackedTradingDays} · DETEKSI AWAL`;
  let verdictDetail = `Baru H+${trackedTradingDays} sejak sinyal awal ${firstSignalDate} (Rp ${firstSignalPrice.toLocaleString('id-ID')}). Masih terlalu dini memastikan tren panjang — pantau 5–12 hari apakah bertahan di atas lantai Rp ${baseFloorPrice.toLocaleString('id-ID')}.`;

  if (isFailedFomo) {
    status = 'GAGAL_FOMO_SESAAT';
    statusLabel = `Rawan FOMO / Gagal Bertahan (H+${trackedTradingDays})`;
    shortTag = `H+${trackedTradingDays} · GAGAL FOMO ✕`;
    verdictDetail = `Sempat menyentuh puncak Rp ${peakSinceFirstSignal.toLocaleString('id-ID')}, tetapi koreksi ${drawdownFromPeakPct}% / gagal bertahan di atas base awal Rp ${firstSignalPrice.toLocaleString('id-ID')} (Vol Hijau/Merah ${upDownVolRatioSinceSignal}x). Indikasi kuat lonjakan FOMO sesaat — hindari kejar.`;
  } else if (isConfirmedLongTrend) {
    status = 'TREN_PANJANG_TERKONFIRMASI';
    statusLabel = `Tren Panjang Terkonfirmasi (H+${trackedTradingDays} ★)`;
    shortTag = `H+${trackedTradingDays} · TREN PANJANG ★`;
    verdictDetail = `Lolos uji multi-minggu (H+${trackedTradingDays} sejak ${firstSignalDate}, +${gainSinceFirstSignalPct}%): Higher Low terjaga, ${daysAboveEma20Last15}/15 sesi di atas EMA20, rasio Vol beli/jual ${upDownVolRatioSinceSignal}x. Valid bukan FOMO sesaat; kawal dengan Stop Puncak -22% (Rp ${peakDrawdownStop.toLocaleString('id-ID')}).`;
  } else if (isConsistencyTest) {
    status = 'UJI_KONSISTENSI';
    statusLabel = `Uji Konsistensi Multi-Hari (H+${trackedTradingDays} ✓)`;
    shortTag = `H+${trackedTradingDays} · UJI KONSISTENSI ✓`;
    verdictDetail = `Sudah bertahan ${trackedTradingDays} hari bursa sejak ${firstSignalDate} (${gainSinceFirstSignalPct >= 0 ? '+' : ''}${gainSinceFirstSignalPct}%), harga masih terjaga di atas base & EMA10 (Vol beli/jual ${upDownVolRatioSinceSignal}x). Terus pantau hingga H+12 untuk konfirmasi tren panjang penuh.`;
  }

  return {
    probes60dCount,
    multiDayTracking: {
      status,
      statusLabel,
      shortTag,
      trackedTradingDays,
      firstSignalDate,
      firstSignalPrice,
      gainSinceFirstSignalPct,
      peakSinceFirstSignal,
      drawdownFromPeakPct,
      baseFloorPrice,
      heldAboveBase,
      higherLowsConfirmed,
      daysAboveEma20Last15,
      upDownVolRatioSinceSignal,
      peakDrawdownStop,
      verdictDetail,
    },
  };
}

async function fetchDeepMarketData(
  symbol: string,
  session: { cookie: string; crumb: string } | null
): Promise<DeepMarketData | null> {
  const [dailyTxt, weeklyTxt] = await Promise.all([
    fetchText(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}.JK?range=1y&interval=1d&includePrePost=false`,
      5000
    ),
    fetchText(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}.JK?range=2y&interval=1wk&includePrePost=false`,
      4500
    ),
  ]);
  if (!dailyTxt) return null;

  try {
    const dj = JSON.parse(dailyTxt) as {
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
    const r = dj.chart?.result?.[0];
    const ts = r?.timestamp ?? [];
    const q = r?.indicators?.quote?.[0];
    const bars: Array<{ date: string; o: number; h: number; l: number; c: number; v: number }> = [];
    for (let i = 0; i < ts.length; i++) {
      const c = q?.close?.[i];
      if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
      bars.push({
        date: new Date((ts[i] + 7 * 3600) * 1000).toISOString().slice(0, 10),
        o: typeof q?.open?.[i] === 'number' && q.open[i]! > 0 ? q.open[i]! : c,
        h: typeof q?.high?.[i] === 'number' && q.high[i]! > 0 ? q.high[i]! : c,
        l: typeof q?.low?.[i] === 'number' && q.low[i]! > 0 ? q.low[i]! : c,
        c,
        v: typeof q?.volume?.[i] === 'number' && q.volume[i]! > 0 ? q.volume[i]! : 0,
      });
    }
    if (bars.length < 20) return null;

    const last = bars[bars.length - 1];
    const prev = bars[bars.length - 2];
    const prev5 = bars[Math.max(0, bars.length - 6)];
    const changePct = prev.c > 0 ? Number((((last.c - prev.c) / prev.c) * 100).toFixed(2)) : 0;
    const ret5dPct = prev5.c > 0 ? Number((((last.c - prev5.c) / prev5.c) * 100).toFixed(1)) : 0;
    const low52w = Math.min(...bars.map((b) => b.l));
    const high52w = Math.max(...bars.map((b) => b.h));
    const gainFrom52wLowPct = low52w > 0 ? Number((((last.c - low52w) / low52w) * 100).toFixed(1)) : 0;

    const last20 = bars.slice(-20);
    const last60 = bars.slice(-60);
    const avgValue20Idr = Math.round(
      last20.reduce((s, b) => s + b.c * b.v, 0) / Math.max(1, last20.length)
    );
    const avgVol10 = bars.slice(-10).reduce((s, b) => s + b.v, 0) / 10;
    const avgVol60 = last60.reduce((s, b) => s + b.v, 0) / Math.max(1, last60.length);
    const volSurgeRatio = Number((avgVol10 / Math.max(1, avgVol60)).toFixed(2));

    let upperWickDistDays10 = 0;
    for (const b of bars.slice(-10)) {
      const rng = b.h - b.l;
      if (rng > 0 && (b.h - Math.max(b.o, b.c)) / rng > 0.5 && b.v > avgVol60 * 1.8) {
        upperWickDistDays10++;
      }
    }

    let weeklyEma20 = Math.round(
      last20.reduce((s, b) => s + b.c, 0) / Math.max(1, last20.length)
    );
    if (weeklyTxt) {
      try {
        const wj = JSON.parse(weeklyTxt) as {
          chart?: { result?: Array<{ indicators?: { quote?: Array<{ close?: Array<number | null> }> } }> };
        };
        const wCloses = (wj.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? []).filter(
          (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0
        );
        if (wCloses.length >= 10) {
          weeklyEma20 = Math.round(computeEma(wCloses, 20));
        }
      } catch {
        // fallback to daily MA20
      }
    }

    let marketCapIdr: number | null = null;
    let insiderPct: number | null = null;
    let peRatio: number | null = null;
    let pbvRatio: number | null = null;
    let roePct: number | null = null;
    let revenueGrowthPct: number | null = null;
    let netMarginPct: number | null = null;
    let cashBillionIdr: number | null = null;
    let debtBillionIdr: number | null = null;
    let sector: string | null = null;
    let industry: string | null = null;

    if (session) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        const sRes = await fetch(
          `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}.JK?modules=assetProfile,summaryDetail,defaultKeyStatistics,financialData&crumb=${encodeURIComponent(session.crumb)}`,
          {
            signal: controller.signal,
            headers: { 'User-Agent': UA, Cookie: session.cookie, Accept: 'application/json' },
          }
        );
        clearTimeout(timer);
        if (sRes.ok) {
          const sj = (await sRes.json()) as {
            quoteSummary?: {
              result?: Array<{
                assetProfile?: { sector?: string; industry?: string };
                summaryDetail?: { marketCap?: { raw?: number }; trailingPE?: { raw?: number } };
                defaultKeyStatistics?: {
                  heldPercentInsiders?: { raw?: number };
                  priceToBook?: { raw?: number };
                };
                financialData?: {
                  returnOnEquity?: { raw?: number };
                  revenueGrowth?: { raw?: number };
                  profitMargins?: { raw?: number };
                  totalCash?: { raw?: number };
                  totalDebt?: { raw?: number };
                };
              }>;
            };
          };
          const sr = sj.quoteSummary?.result?.[0];
          sector = sr?.assetProfile?.sector ?? null;
          industry = sr?.assetProfile?.industry ?? null;
          const mcap = sr?.summaryDetail?.marketCap?.raw;
          if (typeof mcap === 'number' && Number.isFinite(mcap) && mcap > 0) marketCapIdr = mcap;
          const pe = sr?.summaryDetail?.trailingPE?.raw;
          if (typeof pe === 'number' && Number.isFinite(pe) && pe > 0 && pe < 500) {
            peRatio = Number(pe.toFixed(1));
          }
          const pbv = sr?.defaultKeyStatistics?.priceToBook?.raw;
          if (typeof pbv === 'number' && Number.isFinite(pbv) && pbv > 0 && pbv < 200) {
            pbvRatio = Number(pbv.toFixed(2));
          }
          const ins = sr?.defaultKeyStatistics?.heldPercentInsiders?.raw;
          if (typeof ins === 'number' && Number.isFinite(ins) && ins >= 0 && ins <= 1) {
            insiderPct = Number((ins * 100).toFixed(1));
          }
          const roe = sr?.financialData?.returnOnEquity?.raw;
          if (typeof roe === 'number' && Number.isFinite(roe) && Math.abs(roe) < 5) {
            roePct = Number((roe * 100).toFixed(1));
          }
          const revG = sr?.financialData?.revenueGrowth?.raw;
          if (typeof revG === 'number' && Number.isFinite(revG) && Math.abs(revG) < 50) {
            revenueGrowthPct = Number((revG * 100).toFixed(1));
          }
          const nm = sr?.financialData?.profitMargins?.raw;
          if (typeof nm === 'number' && Number.isFinite(nm) && Math.abs(nm) < 5) {
            netMarginPct = Number((nm * 100).toFixed(1));
          }
          const cash = sr?.financialData?.totalCash?.raw;
          if (typeof cash === 'number' && Number.isFinite(cash) && cash >= 0) {
            cashBillionIdr = Math.round(cash / 1e9);
          }
          const debt = sr?.financialData?.totalDebt?.raw;
          if (typeof debt === 'number' && Number.isFinite(debt) && debt >= 0) {
            debtBillionIdr = Math.round(debt / 1e9);
          }
        }
      } catch {
        // optional enrichment
      }
    }

    const { probes60dCount, multiDayTracking } = analyzeMultiDayPersistence(bars);

    return {
      longName: r?.meta?.longName ?? r?.meta?.shortName ?? null,
      sector,
      industry,
      lastDate: last.date,
      lastPrice: last.c,
      changePct,
      ret5dPct,
      low52w,
      high52w,
      gainFrom52wLowPct,
      avgValue20Idr,
      volSurgeRatio,
      weeklyEma20,
      aboveWeeklyEma20: last.c >= weeklyEma20 * 0.96,
      upperWickDistDays10,
      marketCapIdr,
      insiderPct,
      peRatio,
      pbvRatio,
      roePct,
      revenueGrowthPct,
      netMarginPct,
      cashBillionIdr,
      debtBillionIdr,
      probes60dCount,
      multiDayTracking,
    };
  } catch {
    return null;
  }
}

function detectBacker(text: string): string | null {
  for (const r of TIER1_BACKERS) {
    if (r.pattern.test(text)) return r.label;
  }
  return null;
}

function detectSuperCycleTheme(text: string): string | null {
  for (const t of SUPERCYCLE_THEMES) {
    if (t.pattern.test(text)) return t.label;
  }
  return null;
}

function evaluateHundredXCandidate(
  seed: SeedEvidence,
  market: DeepMarketData
): HundredXCandidate {
  const known = IDX_SYMBOL_MAP.get(seed.symbol);
  const name = known?.name ?? market.longName ?? `PT ${seed.symbol} Tbk`;
  const sector = known?.sector ?? market.sector ?? 'Bursa Efek Indonesia';
  const mcapT =
    market.marketCapIdr !== null ? Number((market.marketCapIdr / 1e12).toFixed(2)) : null;

  const combinedText = [
    name,
    sector,
    market.industry ?? '',
    ...seed.headlines,
    seed.conglomerateHint ?? '',
  ].join(' ');

  const conglomerateOrInvestor = seed.conglomerateHint ?? detectBacker(combinedText);
  const themeSector = detectSuperCycleTheme(combinedText);

  const isSub50Fca = market.lastPrice < 50;
  const isTooLate = market.gainFrom52wLowPct > 320;
  const isTooHeavyFor100x = mcapT !== null && mcapT > 15;
  const hasStrongExternalCatalyst =
    seed.hasCorporateCatalyst ||
    conglomerateOrInvestor !== null ||
    (seed.txToMarketCapPct !== null && seed.txToMarketCapPct >= 20) ||
    seed.useOfProceedsPositive;

  // =========================================================================
  // INTERNAL PILLARS (Max 55 pts): Micro-Cap Math, Tight Float, Financial Report, Accumulation
  // =========================================================================
  let internalScore = 0;
  const internalChecks: ConfluenceCheck[] = [];

  // I1: Market Cap Runway (up to 22 pts)
  const microCapPassed = mcapT !== null && mcapT <= 3.0;
  if (mcapT !== null) {
    if (mcapT <= 0.8) internalScore += 22;
    else if (mcapT <= 2.0) internalScore += 18;
    else if (mcapT <= 5.0) internalScore += 11;
    else if (mcapT <= 12.0) internalScore += 4;
    else internalScore -= 16;
  } else {
    internalScore += 6;
  }
  internalChecks.push({
    label: 'Runway Kapitalisasi Kecil (Micro/Small-Cap)',
    passed: microCapPassed,
    detail:
      mcapT !== null
        ? mcapT <= 1.0
          ? `MCap Rp ${mcapT} T — sangat ringan, ruang matematis 50x–100x terbuka`
          : mcapT <= 3.0
            ? `MCap Rp ${mcapT} T — small-cap ideal untuk ekspansi multi-bagger`
            : mcapT <= 12.0
              ? `MCap Rp ${mcapT} T — skala menengah (ruang 5x–20x, bukan micro-cap murni)`
              : `MCap Rp ${mcapT} T — terlalu jumbo secara matematis untuk naik 100x`
        : 'Data MCap terbatas (wajib cek jumlah saham beredar BEI)',
  });

  // I2: Super-Tight Float / Insider Lock (up to 14 pts)
  const tightFloatPassed = market.insiderPct !== null && market.insiderPct >= 60;
  if (market.insiderPct !== null) {
    if (market.insiderPct >= 75) internalScore += 14;
    else if (market.insiderPct >= 60) internalScore += 10;
    else if (market.insiderPct >= 50) internalScore += 6;
  }
  internalChecks.push({
    label: 'Barang Terkunci Ketat (Insider >= 60%)',
    passed: tightFloatPassed,
    detail:
      market.insiderPct !== null
        ? `Kepemilikan pengendali/insider ${market.insiderPct}% (${market.insiderPct >= 75 ? 'super ketat ala PANI/DCII' : market.insiderPct >= 60 ? 'ketat' : 'float publik cukup lebar'})`
        : 'Cek komposisi pemegang saham >=5% di KSEI',
  });

  // I3: Financial Statement / Balance Sheet Health (up to 11 pts)
  const strongGrowthOrProfit =
    (market.revenueGrowthPct !== null && market.revenueGrowthPct >= 12) ||
    (market.roePct !== null && market.roePct >= 8 && (market.netMarginPct ?? 0) > 0);
  const healthyBalance =
    (market.cashBillionIdr !== null &&
      market.debtBillionIdr !== null &&
      market.cashBillionIdr >= market.debtBillionIdr * 0.7) ||
    (market.pbvRatio !== null && market.pbvRatio <= 1.8);
  const financialPassed = strongGrowthOrProfit || healthyBalance;
  if (strongGrowthOrProfit) internalScore += 7;
  if (healthyBalance) internalScore += 4;
  if ((market.netMarginPct ?? 0) < -25 && !hasStrongExternalCatalyst) {
    internalScore -= 8;
  }
  const finParts: string[] = [];
  if (market.revenueGrowthPct !== null) finParts.push(`Rev ${market.revenueGrowthPct >= 0 ? '+' : ''}${market.revenueGrowthPct}%`);
  if (market.roePct !== null) finParts.push(`ROE ${market.roePct}%`);
  if (market.pbvRatio !== null) finParts.push(`PBV ${market.pbvRatio}x`);
  if (market.cashBillionIdr !== null && market.debtBillionIdr !== null) {
    finParts.push(`Kas Rp ${market.cashBillionIdr}M vs Utang Rp ${market.debtBillionIdr}M`);
  }
  internalChecks.push({
    label: 'Audit Laporan Keuangan & Neraca',
    passed: financialPassed,
    detail: finParts.length > 0 ? finParts.join(' · ') : 'Laporan keuangan belum lengkap di feed',
  });

  // I4: Early Price Base & Stealth Volume Accumulation (up to 10 pts)
  const earlyAccumPassed =
    !isSub50Fca &&
    market.gainFrom52wLowPct <= 140 &&
    (market.aboveWeeklyEma20 || market.volSurgeRatio >= 1.35 || seed.stealthVolSurge4w >= 1.5) &&
    market.upperWickDistDays10 <= 1;
  if (earlyAccumPassed) internalScore += 10;
  else if (!isSub50Fca && market.gainFrom52wLowPct <= 180) internalScore += 4;
  if (isSub50Fca) internalScore -= 30;
  if (isTooLate) internalScore -= 24;
  if (market.upperWickDistDays10 >= 2) internalScore -= 8;

  internalChecks.push({
    label: 'Posisi Awal & Akumulasi (Belum Euforia)',
    passed: earlyAccumPassed,
    detail: isSub50Fca
      ? `BAHAYA: Harga Rp ${market.lastPrice} (< Rp 50 / FCA — otomatis disaring)`
      : `+${market.gainFrom52wLowPct}% dari 52W Low Rp ${market.low52w.toLocaleString('id-ID')} · Vol ${Math.max(market.volSurgeRatio, seed.stealthVolSurge4w).toFixed(1)}x · ${market.aboveWeeklyEma20 ? 'Bertahan dekat/di atas' : 'Masih di bawah'} EMA20W Rp ${market.weeklyEma20.toLocaleString('id-ID')}`,
  });

  // =========================================================================
  // EXTERNAL PILLARS (Max 45 pts): Conglomerate/Global Backer, Asset Injection vs MCap, Super-Cycle Sector
  // =========================================================================
  let externalScore = 0;
  const externalChecks: ConfluenceCheck[] = [];

  // E1: Tier-1 Conglomerate / Strategic Investor / New Controller (up to 18 pts)
  const backerPassed = conglomerateOrInvestor !== null || seed.hasCorporateCatalyst;
  if (conglomerateOrInvestor) externalScore += 18;
  else if (seed.hasCorporateCatalyst) externalScore += 11;
  externalChecks.push({
    label: 'Pengendali Baru / Konglomerat / Investor Global',
    passed: backerPassed,
    detail: conglomerateOrInvestor
      ? `Terdeteksi keterlibatan ${conglomerateOrInvestor}`
      : seed.hasCorporateCatalyst
        ? 'Ada katalis korporasi/akuisisi aktif di keterbukaan BEI'
        : 'Belum ada konglomerat/investor strategis terkonfirmasi (pantau pra-berita)',
  });

  // E2: Material Transaction / Asset Injection vs Market Cap (up to 17 pts)
  const txRatioPassed =
    (seed.txToMarketCapPct !== null && seed.txToMarketCapPct >= 20) ||
    seed.useOfProceedsPositive;
  if (seed.txToMarketCapPct !== null) {
    if (seed.txToMarketCapPct >= 50) externalScore += 17;
    else if (seed.txToMarketCapPct >= 20) externalScore += 12;
    else if (seed.txToMarketCapPct >= 10) externalScore += 6;
  } else if (seed.useOfProceedsPositive) {
    externalScore += 11;
  }
  if (seed.useOfProceedsNegative) externalScore -= 22;
  if (seed.isGoPrivate) externalScore -= 30;
  externalChecks.push({
    label: 'Skala Injeksi Aset / Kontrak vs Market Cap',
    passed: txRatioPassed,
    detail:
      seed.txValueText && seed.txToMarketCapPct !== null
        ? `Nilai ${seed.txValueText} = ${seed.txToMarketCapPct}% dari Market Cap${seed.txToMarketCapPct >= 50 ? ' (SKALA TRANSFORMASI!)' : ''}`
        : seed.useOfProceedsPositive
          ? 'Dana Rights Issue / ekspansi diarahkan ke akuisisi aset produktif'
          : seed.useOfProceedsNegative
            ? 'DISARING: Tujuan dana dominan bayar utang / modal kerja rutin'
            : seed.isGoPrivate
              ? 'DISARING: Rencana Go Private / Delisting (upside terbatas)'
              : 'Belum ada nilai transaksi material >20% MCap yang dirilis',
  });

  // E3: Super-Cycle Sector 2026–2030 (up to 10 pts)
  const themePassed = themeSector !== null;
  if (themePassed) externalScore += 10;
  externalChecks.push({
    label: 'Sektor Super-Siklus 2026–2030',
    passed: themePassed,
    detail: themeSector
      ? `Masuk tema penggerak struktural: ${themeSector}`
      : `Sektor reguler (${sector}) — butuh injeksi aset lintas-sektor agar terjadi re-rating ekstrem`,
  });

  const hasKbliOrSectorPivot =
    /ubah\s+kbli|perubahan\s+kbli|tambah\s+kbli|ekspansi\s+kbli|pivot\s+(?:bisnis|usaha)|transformasi\s+bisnis|lini\s+usaha\s+baru|backdoor\s+listing|banting\s+setir|tender\s+offer\s+sukarela/i.test(
      combinedText
    );
  const isUltraMicroShell = mcapT !== null && mcapT <= 0.5;
  const isSupplySqueezePgun =
    mcapT !== null && mcapT <= 2.5 && market.insiderPct !== null && market.insiderPct >= 85;
  const isSupplyInelasticBase =
    (isUltraMicroShell && (market.insiderPct === null || market.insiderPct >= 50)) ||
    isSupplySqueezePgun ||
    (mcapT !== null && mcapT <= 1.5 && market.insiderPct !== null && market.insiderPct >= 65);
  const hasStealthProbeCluster = market.probes60dCount >= 3;

  const dnaScientificTags: string[] = [];
  if (isUltraMicroShell) dnaScientificTags.push('MCap <=500M');
  else if (isSupplySqueezePgun) dnaScientificTags.push('Float Super Ketat <15%');
  else if (isSupplyInelasticBase) dnaScientificTags.push('Suplai Inelastis');
  if (hasKbliOrSectorPivot) dnaScientificTags.push('Pivot KBLI/Backdoor');
  if (hasStealthProbeCluster) dnaScientificTags.push(`Probe ${market.probes60dCount}x/60H`);
  if (seed.txToMarketCapPct !== null && seed.txToMarketCapPct >= 25) {
    dnaScientificTags.push(`Transaksi ${seed.txToMarketCapPct}% MCap`);
  }
  const dnaScientificPassed =
    !isSub50Fca &&
    !seed.isGoPrivate &&
    !seed.useOfProceedsNegative &&
    (isSupplyInelasticBase || hasKbliOrSectorPivot) &&
    (hasStrongExternalCatalyst || hasStealthProbeCluster || hasKbliOrSectorPivot) &&
    market.multiDayTracking.status !== 'GAGAL_FOMO_SESAAT';

  // Bonus / penalty from Scientific 5-Super-Bagger DNA & Multi-Day Anti-FOMO Verification
  if (hasKbliOrSectorPivot) externalScore += 8;
  if (isUltraMicroShell) internalScore += 4;
  if (hasStealthProbeCluster) internalScore += 4;
  if (market.multiDayTracking.status === 'TREN_PANJANG_TERKONFIRMASI') internalScore += 6;
  else if (market.multiDayTracking.status === 'UJI_KONSISTENSI') internalScore += 3;
  else if (market.multiDayTracking.status === 'GAGAL_FOMO_SESAAT') internalScore -= 16;

  internalChecks.push({
    label: 'DNA Inelastisitas Suplai & Uji Multi-Hari Anti-FOMO',
    passed:
      market.multiDayTracking.status === 'TREN_PANJANG_TERKONFIRMASI' ||
      market.multiDayTracking.status === 'UJI_KONSISTENSI' ||
      (isSupplyInelasticBase && hasStealthProbeCluster && market.multiDayTracking.status !== 'GAGAL_FOMO_SESAAT'),
    detail: `${market.multiDayTracking.statusLabel} · Probe 60H: ${market.probes60dCount}×${dnaScientificTags.length > 0 ? ` · DNA: ${dnaScientificTags.join(', ')}` : ''}`,
  });

  if (hasKbliOrSectorPivot) {
    externalChecks.push({
      label: 'Diskontinuitas Valuasi: Ubah KBLI / Pivot Sektor / Backdoor',
      passed: true,
      detail: 'Terdeteksi sinyal perubahan KBLI / transformasi bisnis / pivot sektor (pola MGLV/CBRE/TRUK)',
    });
  }

  const clampedInternal = Math.max(0, Math.min(55, Math.round(internalScore)));
  const clampedExternal = Math.max(0, Math.min(45, Math.round(externalScore)));
  const score100x = Math.max(5, Math.min(98, clampedInternal + clampedExternal));

  // Verdict classification (strict anti-trap + anti-FOMO protection)
  const disqualified =
    isSub50Fca ||
    seed.isGoPrivate ||
    seed.useOfProceedsNegative ||
    isTooLate ||
    isTooHeavyFor100x;

  let verdict: HundredXVerdict = 'TERLAMBAT_ATAU_BESAR';
  let verdictLabel = 'Belum Ideal / Terlalu Besar atau Euforia';

  if (
    !disqualified &&
    market.multiDayTracking.status !== 'GAGAL_FOMO_SESAAT' &&
    score100x >= 68 &&
    (hasStrongExternalCatalyst || hasKbliOrSectorPivot) &&
    (mcapT === null || mcapT <= 11)
  ) {
    verdict = 'KANDIDAT_EMAS_100X';
    verdictLabel =
      market.multiDayTracking.status === 'TREN_PANJANG_TERKONFIRMASI'
        ? 'Kandidat Emas 100x · Tren Panjang Terkonfirmasi'
        : 'Kandidat Emas 100x (Masuk Alert [3C])';
  } else if (
    !disqualified &&
    score100x >= 54 &&
    (mcapT === null || mcapT <= 12) &&
    (hasStrongExternalCatalyst || hasKbliOrSectorPivot || seed.stealthWeeksInZone >= 2 || hasStealthProbeCluster)
  ) {
    verdict = 'RADAR_DINI_100X';
    verdictLabel =
      market.multiDayTracking.status === 'GAGAL_FOMO_SESAAT'
        ? 'Radar Dini · WASPADA FOMO Sesaat'
        : 'Radar Dini 100x (Pantau Multi-Hari)';
  }

  const internalSummaryParts: string[] = [];
  if (mcapT !== null) internalSummaryParts.push(`MCap Rp ${mcapT}T`);
  if (market.insiderPct !== null) internalSummaryParts.push(`Insider ${market.insiderPct}%`);
  if (market.probes60dCount >= 2) internalSummaryParts.push(`Probe ${market.probes60dCount}×/60H`);
  if (market.revenueGrowthPct !== null) {
    internalSummaryParts.push(`Rev ${market.revenueGrowthPct >= 0 ? '+' : ''}${market.revenueGrowthPct}%`);
  }
  if (market.pbvRatio !== null) internalSummaryParts.push(`PBV ${market.pbvRatio}x`);

  const externalSummaryParts: string[] = [];
  if (hasKbliOrSectorPivot) externalSummaryParts.push('Pivot KBLI/Backdoor');
  if (conglomerateOrInvestor) externalSummaryParts.push(conglomerateOrInvestor);
  if (seed.txValueText && seed.txToMarketCapPct !== null) {
    externalSummaryParts.push(`${seed.txValueText} (${seed.txToMarketCapPct}% MCap)`);
  }
  if (themeSector) externalSummaryParts.push(themeSector);

  const sharpThesis =
    market.multiDayTracking.status === 'GAGAL_FOMO_SESAAT'
      ? `Peringatan Anti-FOMO: ${market.multiDayTracking.verdictDetail}`
      : verdict === 'KANDIDAT_EMAS_100X'
        ? `Konvergensi langka dalam+luar (${market.multiDayTracking.shortTag}): ${internalSummaryParts.slice(0, 3).join(', ')} bertemu katalis ${externalSummaryParts.slice(0, 2).join(' + ') || 'ekspansi besar'}.`
        : verdict === 'RADAR_DINI_100X'
          ? `Benih awal terdeteksi (${market.multiDayTracking.shortTag} · ${internalSummaryParts.slice(0, 2).join(', ')}); pantau bertahan multi-hari di atas EMA20W Rp ${market.weeklyEma20.toLocaleString('id-ID')} untuk validasi bukan FOMO.`
          : isSub50Fca
            ? 'Ditolak otomatis karena harga < Rp 50 (zona FCA/pemantauan khusus).'
            : isTooLate
              ? `Sudah melesat +${market.gainFrom52wLowPct}% dari dasar 52W — fase kesempatan dini sudah lewat.`
              : isTooHeavyFor100x
                ? `Kapitalisasi Rp ${mcapT}T terlalu besar untuk potensi puluhan-ratusan kali lipat.`
                : 'Belum memenuhi konvergensi ketat sinyal internal & eksternal.';

  const peakStopPart = market.multiDayTracking.peakDrawdownStop
    ? ` & Stop Puncak -22% (Rp ${market.multiDayTracking.peakDrawdownStop.toLocaleString('id-ID')})`
    : '';
  const riskNote =
    seed.headlines.some((h) => /rights\s+issue|pmhmetd|pmthmetd/i.test(h))
      ? `Waspadai risiko dilusi Rights Issue/PMHMETD — cek harga tebus & rasio sebelum cicil; pakai porsi kecil 1–5% + Trail EMA20W Rp ${market.weeklyEma20.toLocaleString('id-ID')}${peakStopPart}.`
      : market.avgValue20Idr < 1_000_000_000
        ? `Likuiditas masih tipis (Rp ${(market.avgValue20Idr / 1e9).toFixed(2)} M/hari) — masuk bertahap porsi 1–3% & disiplin Trailing EMA20W Rp ${market.weeklyEma20.toLocaleString('id-ID')}${peakStopPart}.`
        : `Kawal antar-jilid memakai Trailing Stop EMA20 Mingguan Rp ${market.weeklyEma20.toLocaleString('id-ID')}${peakStopPart} & porsi Barbell maks 5% per emiten.`;

  return {
    symbol: seed.symbol,
    name,
    sector,
    lastDate: market.lastDate,
    lastPrice: market.lastPrice,
    changePct: market.changePct,
    ret5dPct: market.ret5dPct,
    marketCapIdr: market.marketCapIdr,
    marketCapTrillionIdr: mcapT,
    insiderPct: market.insiderPct,
    peRatio: market.peRatio,
    pbvRatio: market.pbvRatio,
    roePct: market.roePct,
    revenueGrowthPct: market.revenueGrowthPct,
    netMarginPct: market.netMarginPct,
    cashBillionIdr: market.cashBillionIdr,
    debtBillionIdr: market.debtBillionIdr,
    low52w: market.low52w,
    high52w: market.high52w,
    gainFrom52wLowPct: market.gainFrom52wLowPct,
    avgValue20Idr: market.avgValue20Idr,
    volSurgeRatio: Math.max(market.volSurgeRatio, seed.stealthVolSurge4w),
    weeklyEma20: market.weeklyEma20,
    aboveWeeklyEma20: market.aboveWeeklyEma20,
    verdict,
    verdictLabel,
    score100x,
    internalScore: clampedInternal,
    externalScore: clampedExternal,
    themeSector,
    conglomerateOrInvestor,
    txValueText: seed.txValueText,
    txToMarketCapPct: seed.txToMarketCapPct,
    dnaScientificPassed,
    dnaScientificTags,
    hasKbliOrSectorPivot,
    probes60dCount: market.probes60dCount,
    isSupplyInelasticBase,
    multiDayTracking: market.multiDayTracking,
    discoverySources: Array.from(seed.discoverySources),
    internalChecks,
    externalChecks,
    internalSummary: internalSummaryParts.join(' · ') || 'Cek laporan BEI',
    externalSummary: externalSummaryParts.join(' · ') || 'Pemantauan pra-berita',
    sharpThesis,
    riskNote,
    sourceHeadline: seed.headlines[0] ?? null,
    sourceUrl: seed.sourceUrl,
  };
}

export async function auditSingleHundredXSymbol(rawSymbol: string): Promise<HundredXCandidate> {
  const symbol = rawSymbol.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (symbol.length !== 4) {
    throw new Error('Kode saham BEI harus 4 huruf (contoh: DGIK, PACK, DEWA).');
  }
  const [session, newsXml] = await Promise.all([
    getYahooCrumb(),
    fetchText(
      `https://news.google.com/rss/search?q=${encodeURIComponent(`"${symbol}" (akuisisi OR backdoor OR "pengendali baru" OR "inbreng" OR "rights issue" OR "kontrak baru") saham BEI when:60d`)}&hl=id&gl=ID&ceid=ID:id`,
      4500
    ),
  ]);
  const market = await fetchDeepMarketData(symbol, session);
  if (!market) {
    throw new Error(`Data pasar BEI untuk ${symbol} tidak ditemukan atau sedang tidak aktif.`);
  }

  const headlines: string[] = [];
  let sourceUrl: string | null = null;
  if (newsXml) {
    for (const m of newsXml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
      const title = decodeXml(m[1].match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '');
      const link = decodeXml(m[1].match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '');
      if (title) {
        headlines.push(title);
        if (!sourceUrl && /^https?:\/\//i.test(link)) sourceUrl = link;
      }
      if (headlines.length >= 3) break;
    }
  }
  const joined = headlines.join(' ');
  const seed: SeedEvidence = {
    symbol,
    discoverySources: new Set(['Audit Manual 100x']),
    headlines,
    sourceUrl,
    conglomerateHint: detectBacker(joined),
    txValueText: null,
    txToMarketCapPct: null,
    useOfProceedsNegative: /bayar\s+utang|pelunasan\s+utang/i.test(joined) && !/ekspansi|akuisisi|inbreng/i.test(joined),
    useOfProceedsPositive: /ekspansi|akuisisi|inbreng|injeksi\s+aset|tambang/i.test(joined),
    isGoPrivate: /\b(go\s+private|delisting)\b/i.test(joined),
    hasCorporateCatalyst: headlines.length > 0,
    stealthWeeksInZone: 0,
    stealthVolSurge4w: 0,
  };
  return evaluateHundredXCandidate(seed, market);
}

export async function scanHundredXRadar(options?: {
  forceRefresh?: boolean;
  disclosureData?: DisclosureRadarResponse | null;
  acquisitionData?: AcquisitionRadarResponse | null;
  stealthData?: StealthBaseRadarResponse | null;
}): Promise<HundredXRadarResponse> {
  const forceRefresh = options?.forceRefresh ?? false;
  if (!forceRefresh && hundredXCache && hundredXCache.expiresAt > Date.now()) {
    return { ...hundredXCache.data, cached: true };
  }

  try {
    const [session, externalXmls] = await Promise.all([
      getYahooCrumb(),
      Promise.all(
        HUNDRED_X_EXTERNAL_QUERIES.map((q) =>
          fetchText(
            `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=id&gl=ID&ceid=ID:id`,
            5000
          )
        )
      ),
    ]);

    const seeds = new Map<string, SeedEvidence>();
    const upsertSeed = (symbol: string): SeedEvidence => {
      const sym = symbol.toUpperCase().trim();
      let existing = seeds.get(sym);
      if (!existing) {
        existing = {
          symbol: sym,
          discoverySources: new Set<string>(),
          headlines: [],
          sourceUrl: null,
          conglomerateHint: null,
          txValueText: null,
          txToMarketCapPct: null,
          useOfProceedsNegative: false,
          useOfProceedsPositive: false,
          isGoPrivate: false,
          hasCorporateCatalyst: false,
          stealthWeeksInZone: 0,
          stealthVolSurge4w: 0,
        };
        seeds.set(sym, existing);
      }
      return existing;
    };

    // Source 1: Keterbukaan Informasi Penggerek Harga (Internal+External Quant)
    for (const d of options?.disclosureData?.items ?? []) {
      if (d.verdict === 'BAHAYA_KORPORASI') continue;
      if (d.verdict === 'DISARING_RENDAH' && (d.txToMarketCapPct ?? 0) < 20) continue;
      const s = upsertSeed(d.symbol);
      s.discoverySources.add('Keterbukaan BEI');
      if (d.sourceTitle) s.headlines.push(d.sourceTitle);
      if (!s.sourceUrl && d.sourceUrl) s.sourceUrl = d.sourceUrl;
      if (d.counterparty) s.conglomerateHint = s.conglomerateHint ?? d.counterparty;
      if (d.transactionValueText) s.txValueText = d.transactionValueText;
      if (d.txToMarketCapPct !== null) {
        s.txToMarketCapPct = Math.max(s.txToMarketCapPct ?? 0, d.txToMarketCapPct);
      }
      if (d.useOfProceeds === 'EKSPANSI_PRODUKTIF') s.useOfProceedsPositive = true;
      if (d.useOfProceeds === 'UTANG_MODAL_KERJA') s.useOfProceedsNegative = true;
      if (d.isGoPrivateOrDelisting) s.isGoPrivate = true;
      s.hasCorporateCatalyst = true;
    }

    // Source 2: Radar Akuisisi / Backdoor & Calon Berjilid Pola PANI
    for (const a of options?.acquisitionData?.candidates ?? []) {
      if (a.phase === 'DISTRIBUSI_PASCA_PUNCAK' && !a.isMultiWavePaniCandidate) continue;
      const s = upsertSeed(a.symbol);
      s.discoverySources.add(a.isMultiWavePaniCandidate ? 'Pola PANI Berjilid' : 'Radar Akuisisi');
      if (a.latestNews[0]?.title) s.headlines.push(a.latestNews[0].title);
      if (!s.sourceUrl && a.latestNews[0]?.link) s.sourceUrl = a.latestNews[0].link;
      if (a.conglomerateGroup) s.conglomerateHint = s.conglomerateHint ?? a.conglomerateGroup;
      if (a.hasAssetInjectionCycle) s.useOfProceedsPositive = true;
      if (/go\s+private|delisting/i.test(a.headline)) s.isGoPrivate = true;
      s.hasCorporateCatalyst = true;
    }

    // Source 3: Stealth Base Pra-Berita (Micro-Cap Shells Waking Up Before News!)
    for (const sb of options?.stealthData?.candidates ?? []) {
      if (sb.bucket !== 'BACKDOOR_CANGKANG' && (sb.marketCapTrillionIdr ?? 99) > 3.5) continue;
      const s = upsertSeed(sb.symbol);
      s.discoverySources.add('Stealth Base Pra-Berita');
      s.stealthWeeksInZone = Math.max(s.stealthWeeksInZone, sb.weeksInZone);
      s.stealthVolSurge4w = Math.max(s.stealthVolSurge4w, sb.volSurge4wVs20w);
      if (sb.hasCorporateNews) s.hasCorporateCatalyst = true;
    }

    // Source 4: Dedicated 100x External News Hunt (Backdoor, Inbreng, Super-Cycle Sectors)
    for (const xml of externalXmls) {
      if (!xml) continue;
      for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
        const title = decodeXml(m[1].match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '');
        const link = decodeXml(m[1].match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '');
        if (!title || /\b(batal|tunda|suspensi|delisting|go\s+private)\b/i.test(title)) continue;
        const tickers = extractSubjectTickers(title);
        for (const sym of tickers) {
          const s = upsertSeed(sym);
          s.discoverySources.add('Radar Eksternal 100x');
          if (!s.headlines.includes(title)) s.headlines.push(title);
          if (!s.sourceUrl && /^https?:\/\//i.test(link)) s.sourceUrl = link;
          const b = detectBacker(title);
          if (b) s.conglomerateHint = s.conglomerateHint ?? b;
          if (/inbreng|injeksi\s+aset|caplok\s+tambang|ekspansi/i.test(title)) {
            s.useOfProceedsPositive = true;
          }
          s.hasCorporateCatalyst = true;
        }
      }
    }

    // Prioritize multi-source confirmed seeds first (limit 16 for fast serverless response)
    const prioritizedSeeds = Array.from(seeds.values())
      .sort((a, b) => {
        const scoreA =
          a.discoverySources.size * 15 +
          (a.conglomerateHint ? 12 : 0) +
          (a.txToMarketCapPct ?? 0) * 0.3 +
          (a.useOfProceedsPositive ? 8 : 0);
        const scoreB =
          b.discoverySources.size * 15 +
          (b.conglomerateHint ? 12 : 0) +
          (b.txToMarketCapPct ?? 0) * 0.3 +
          (b.useOfProceedsPositive ? 8 : 0);
        return scoreB - scoreA;
      })
      .slice(0, 16);

    const candidates: HundredXCandidate[] = [];
    for (let i = 0; i < prioritizedSeeds.length; i += 8) {
      const batch = prioritizedSeeds.slice(i, i + 8);
      const settled = await Promise.all(
        batch.map(async (seed) => {
          const market = await fetchDeepMarketData(seed.symbol, session);
          if (!market) return null;
          return evaluateHundredXCandidate(seed, market);
        })
      );
      for (const item of settled) {
        if (item) candidates.push(item);
      }
    }

    const verdictRank: Record<HundredXVerdict, number> = {
      KANDIDAT_EMAS_100X: 3,
      RADAR_DINI_100X: 2,
      TERLAMBAT_ATAU_BESAR: 1,
    };
    candidates.sort((a, b) => {
      const vDiff = verdictRank[b.verdict] - verdictRank[a.verdict];
      if (vDiff !== 0) return vDiff;
      return b.score100x - a.score100x;
    });

    const response: HundredXRadarResponse = {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      provider:
        'Fusi 4 Radar + DNA Ilmiah 100x (KBLI/Float/Probe) + Pelacak Multi-Hari Anti-FOMO',
      summary: {
        totalEvaluated: candidates.length,
        goldenCandidatesCount: candidates.filter((c) => c.verdict === 'KANDIDAT_EMAS_100X').length,
        earlyRadarCount: candidates.filter((c) => c.verdict === 'RADAR_DINI_100X').length,
        microCapUnder2TCount: candidates.filter(
          (c) => c.marketCapTrillionIdr !== null && c.marketCapTrillionIdr <= 2.0
        ).length,
        tightFloatCount: candidates.filter(
          (c) => c.insiderPct !== null && c.insiderPct >= 60
        ).length,
        dnaScientificCount: candidates.filter((c) => c.dnaScientificPassed).length,
        confirmedLongTrendCount: candidates.filter(
          (c) => c.multiDayTracking.status === 'TREN_PANJANG_TERKONFIRMASI'
        ).length,
        consistencyTestCount: candidates.filter(
          (c) => c.multiDayTracking.status === 'UJI_KONSISTENSI'
        ).length,
        fomoFailedCount: candidates.filter(
          (c) => c.multiDayTracking.status === 'GAGAL_FOMO_SESAAT'
        ).length,
      },
      candidates,
    };

    if (candidates.length > 0) {
      hundredXCache = { data: response, expiresAt: Date.now() + HUNDRED_X_CACHE_TTL_MS };
      lkgHundredXCache = response;
    }

    return response;
  } catch {
    if (lkgHundredXCache) {
      return { ...lkgHundredXCache, cached: true, stale: true };
    }
    return {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: true,
      provider: 'Radar Pemburu 100x BEI',
      summary: {
        totalEvaluated: 0,
        goldenCandidatesCount: 0,
        earlyRadarCount: 0,
        microCapUnder2TCount: 0,
        tightFloatCount: 0,
        dnaScientificCount: 0,
        confirmedLongTrendCount: 0,
        consistencyTestCount: 0,
        fomoFailedCount: 0,
      },
      candidates: [],
    };
  }
}
