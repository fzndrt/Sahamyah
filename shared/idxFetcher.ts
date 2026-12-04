import crypto from 'node:crypto';
import { scanIntradayDayTrade } from './idxDayTrade.ts';
import { fetchSingleFundamental, fetchUniverseFundamentals } from './idxFundamentals.ts';
import { analyzeIndex, analyzeStock, type RawOhlcv } from './idxIndicators.ts';
import { analyzeHistoricalIpo } from './idxIpo.ts';
import { discoverAndAnalyzeIpos } from './idxIpoRadar.ts';
import {
  buildMacroRadarSummary,
  evaluateMacroDriver,
  MACRO_DRIVER_CONFIGS,
} from './idxMacro.ts';
import type {
  CronScanReport,
  IndexSummary,
  IpoHistoricalReport,
  MacroDriverItem,
  MacroRadarSummary,
  MarketScanResponse,
  StockAnalysis,
  StockFundamentals,
} from './idxTypes.ts';
import { IDX_SYMBOL_MAP, IDX_UNIVERSE, normalizeIdxSymbol } from './idxUniverse.ts';

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

interface OhlcvFetchResult {
  candles: RawOhlcv[];
  provider: string;
  failoverUsed: boolean;
  isStale: boolean;
}

const CACHE_TTL_MS = 3 * 60 * 1000;
const scanCache = new Map<string, CacheEntry<MarketScanResponse>>();
const stockCache = new Map<string, CacheEntry<StockAnalysis>>();
let macroCache: CacheEntry<MacroRadarSummary> | null = null;
let lkgMacroCache: MacroRadarSummary | null = null;

const lkgOhlcvCache = new Map<string, { candles: RawOhlcv[]; savedAt: string }>();
const lkgScanCache = new Map<string, MarketScanResponse>();

const YAHOO_ALLOWED_TICKER_RE = /^(\^JKSE|\^GSPC|\^TNX|IDR=X|GC=F|CL=F|[A-Z0-9]{4}\.JK)$/;

function formatIsoDateFromUnix(sec: number): string {
  const d = new Date((sec + 7 * 3600) * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function fetchYahooChartFromHost(
  host: 'query1.finance.yahoo.com' | 'query2.finance.yahoo.com',
  yahooTicker: string,
  range: '1y' | '6mo' | '3mo',
  timeoutMs = 7000,
  minCandles = 2
): Promise<RawOhlcv[]> {
  const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
    yahooTicker
  )}?range=${range}&interval=1d&includePrePost=false`;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const payload = (await res.json()) as {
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
        error?: { description?: string } | null;
      };
    };

    const result = payload.chart?.result?.[0];
    if (!result || !result.timestamp || !result.indicators?.quote?.[0]) {
      throw new Error(payload.chart?.error?.description || 'Data historis kosong');
    }

    const timestamps = result.timestamp;
    const quote = result.indicators.quote[0];
    const candles: RawOhlcv[] = [];
    const seenDates = new Set<string>();

    for (let i = 0; i < timestamps.length; i++) {
      const open = quote.open?.[i];
      const high = quote.high?.[i];
      const low = quote.low?.[i];
      const close = quote.close?.[i];
      const volume = quote.volume?.[i] ?? 0;

      if (
        typeof open !== 'number' ||
        typeof high !== 'number' ||
        typeof low !== 'number' ||
        typeof close !== 'number' ||
        !Number.isFinite(close) ||
        close <= 0
      ) {
        continue;
      }

      const date = formatIsoDateFromUnix(timestamps[i]);
      const cleanVol = typeof volume === 'number' && Number.isFinite(volume) ? volume : 0;

      if (seenDates.has(date)) {
        candles[candles.length - 1] = {
          date,
          timestamp: timestamps[i],
          open,
          high,
          low,
          close,
          volume: cleanVol,
        };
      } else {
        seenDates.add(date);
        candles.push({
          date,
          timestamp: timestamps[i],
          open,
          high,
          low,
          close,
          volume: cleanVol,
        });
      }
    }

    if (candles.length < minCandles) {
      throw new Error('Jumlah candle historis tidak mencukupi');
    }

    return candles;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchResilientOhlcv(yahooTicker: string): Promise<OhlcvFetchResult> {
  if (!YAHOO_ALLOWED_TICKER_RE.test(yahooTicker)) {
    throw new Error('Format kode saham IDX tidak valid');
  }

  const attempts: Array<{
    label: string;
    host: 'query1.finance.yahoo.com' | 'query2.finance.yahoo.com';
    range: '6mo' | '3mo';
    failover: boolean;
    timeoutMs: number;
  }> = [
    {
      label: 'Yahoo Finance Q1',
      host: 'query1.finance.yahoo.com',
      range: '6mo',
      failover: false,
      timeoutMs: 6500,
    },
    {
      label: 'Yahoo Finance Q2 (Failover)',
      host: 'query2.finance.yahoo.com',
      range: '6mo',
      failover: true,
      timeoutMs: 7000,
    },
    {
      label: 'Yahoo Finance Q2-3M (Failover)',
      host: 'query2.finance.yahoo.com',
      range: '3mo',
      failover: true,
      timeoutMs: 7000,
    },
  ];

  let lastErr: unknown = null;

  for (const step of attempts) {
    try {
      const candles = await fetchYahooChartFromHost(
        step.host,
        yahooTicker,
        step.range,
        step.timeoutMs
      );
      lkgOhlcvCache.set(yahooTicker, {
        candles,
        savedAt: new Date().toISOString(),
      });
      return {
        candles,
        provider: step.label,
        failoverUsed: step.failover,
        isStale: false,
      };
    } catch (err) {
      lastErr = err;
    }
  }

  const lkg = lkgOhlcvCache.get(yahooTicker);
  if (lkg && lkg.candles.length >= 2) {
    return {
      candles: lkg.candles,
      provider: `Cache Terakhir (${lkg.savedAt.slice(0, 10)})`,
      failoverUsed: true,
      isStale: true,
    };
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error(`Seluruh jalur data untuk ${yahooTicker} gagal dihubungi`);
}

export async function fetchIpoAnalysis(
  rawSymbol: string,
  opts?: { ipoPrice?: number; ipoShares?: number; forceRefresh?: boolean }
): Promise<IpoHistoricalReport> {
  const clean = normalizeIdxSymbol(rawSymbol);
  if (!clean) {
    throw new Error('Kode saham IDX tidak valid. Gunakan 4 huruf (contoh: RLCO, EMMI).');
  }
  const yahooTicker = `${clean}.JK`;
  if (!YAHOO_ALLOWED_TICKER_RE.test(yahooTicker)) {
    throw new Error('Format kode saham IDX tidak valid');
  }

  const attempts: Array<{
    label: string;
    host: 'query1.finance.yahoo.com' | 'query2.finance.yahoo.com';
    range: '1y' | '6mo';
    timeoutMs: number;
  }> = [
    { label: 'Yahoo Finance Q1 (1Y)', host: 'query1.finance.yahoo.com', range: '1y', timeoutMs: 7000 },
    { label: 'Yahoo Finance Q2 (1Y Failover)', host: 'query2.finance.yahoo.com', range: '1y', timeoutMs: 7500 },
    { label: 'Yahoo Finance Q2 (6M Failover)', host: 'query2.finance.yahoo.com', range: '6mo', timeoutMs: 7500 },
  ];

  let candles: RawOhlcv[] | null = null;
  let provider = 'Yahoo Finance Q1 (1Y)';
  let isStale = false;
  let lastErr: unknown = null;

  for (const step of attempts) {
    try {
      candles = await fetchYahooChartFromHost(
        step.host,
        yahooTicker,
        step.range,
        step.timeoutMs,
        1
      );
      provider = step.label;
      lkgOhlcvCache.set(`IPO:${yahooTicker}`, {
        candles,
        savedAt: new Date().toISOString(),
      });
      break;
    } catch (err) {
      lastErr = err;
    }
  }

  if (!candles) {
    const lkg = lkgOhlcvCache.get(`IPO:${yahooTicker}`);
    if (lkg && lkg.candles.length >= 1) {
      candles = lkg.candles;
      provider = `Cache Terakhir (${lkg.savedAt.slice(0, 10)})`;
      isStale = true;
    } else {
      throw lastErr instanceof Error
        ? lastErr
        : new Error(`Data saham IPO ${clean} belum tersedia di bursa atau gagal diambil`);
    }
  }

  const meta = IDX_SYMBOL_MAP.get(clean);
  return analyzeHistoricalIpo(clean, candles, {
    ipoPrice: opts?.ipoPrice,
    ipoShares: opts?.ipoShares,
    name: meta?.name,
    sector: meta?.sector,
    dataProvider: provider,
    isStale,
  });
}

async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  worker: (item: T) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const settled = await Promise.allSettled(chunk.map((item) => worker(item)));
    results.push(...settled);
  }
  return results;
}

export async function fetchMacroRadar(forceRefresh = false): Promise<MacroRadarSummary | null> {
  if (!forceRefresh && macroCache && macroCache.expiresAt > Date.now()) {
    return macroCache.data;
  }

  const settled = await Promise.allSettled(
    MACRO_DRIVER_CONFIGS.map(async (cfg) => {
      const res = await fetchResilientOhlcv(cfg.yahooTicker);
      return evaluateMacroDriver(cfg, res.candles);
    })
  );

  const drivers: MacroDriverItem[] = [];
  for (const r of settled) {
    if (r.status === 'fulfilled' && r.value) {
      drivers.push(r.value);
    }
  }

  const summary = buildMacroRadarSummary(drivers);
  if (summary) {
    macroCache = { data: summary, expiresAt: Date.now() + CACHE_TTL_MS };
    lkgMacroCache = summary;
    return summary;
  }

  return lkgMacroCache;
}

export async function fetchSingleStockAnalysis(
  rawSymbol: string,
  forceRefresh = false,
  ihsgReturn20dPct?: number | null,
  macroRadar?: MacroRadarSummary | null,
  ihsgRegime?: 'Bullish' | 'Sideways' | 'Bearish' | null,
  fundamentals?: StockFundamentals | null
): Promise<StockAnalysis> {
  const symbol = normalizeIdxSymbol(rawSymbol);
  if (!symbol) {
    throw new Error('Kode saham harus 4 huruf/angka IDX (contoh: BBCA, BBRI, DOID).');
  }

  const cached = stockCache.get(symbol);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const meta = IDX_SYMBOL_MAP.get(symbol) ?? {
    symbol,
    yahooTicker: `${symbol}.JK`,
    name: `Emiten ${symbol} Tbk`,
    sector: 'Bursa Efek Indonesia',
  };

  let ihsgRet = ihsgReturn20dPct;
  let activeRegime = ihsgRegime;
  let activeMacro = macroRadar;
  let activeFundamentals = fundamentals;

  if (ihsgRet === undefined || activeMacro === undefined || activeFundamentals === undefined) {
    const [ihsgRes, macroRes, fundRes] = await Promise.all([
      ihsgRet === undefined
        ? fetchResilientOhlcv('^JKSE')
            .then((r) => analyzeIndex(r.candles, 'IHSG', 'Indeks Harga Saham Gabungan'))
            .catch(() => null)
        : Promise.resolve(null),
      activeMacro === undefined ? fetchMacroRadar(false).catch(() => null) : Promise.resolve(activeMacro),
      activeFundamentals === undefined
        ? fetchSingleFundamental(meta.yahooTicker).catch(() => null)
        : Promise.resolve(activeFundamentals),
    ]);
    if (ihsgRet === undefined) {
      ihsgRet = ihsgRes?.return20dPct ?? null;
      activeRegime = ihsgRes?.regime ?? null;
    }
    activeMacro = macroRes;
    activeFundamentals = fundRes;
  }

  const fetched = await fetchResilientOhlcv(meta.yahooTicker);
  const analysis = analyzeStock(meta.symbol, meta.yahooTicker, meta.name, meta.sector, fetched.candles, {
    ihsgReturn20dPct: ihsgRet,
    ihsgRegime: activeRegime ?? null,
    macroRadar: activeMacro,
    fundamentals: activeFundamentals ?? null,
    dataProvider: fetched.provider,
    isStale: fetched.isStale,
  });

  if (!analysis) {
    throw new Error(`Data candle historis ${symbol} belum cukup untuk analisis teknikal.`);
  }

  stockCache.set(symbol, { data: analysis, expiresAt: Date.now() + CACHE_TTL_MS });
  return analysis;
}

export async function scanIdxMarket(options?: {
  symbols?: string[];
  forceRefresh?: boolean;
}): Promise<MarketScanResponse> {
  const requestedSymbols = options?.symbols?.length
    ? Array.from(
        new Set(
          options.symbols
            .map((s) => normalizeIdxSymbol(s))
            .filter((s): s is string => s !== null)
        )
      ).slice(0, 120)
    : IDX_UNIVERSE.map((s) => s.symbol);

  const cacheKey = requestedSymbols.join(',');
  const existing = scanCache.get(cacheKey);
  if (!options?.forceRefresh && existing && existing.expiresAt > Date.now()) {
    return { ...existing.data, cached: true };
  }

  let ihsg: IndexSummary | null = null;
  let macroRadar: MacroRadarSummary | null = null;
  let failoverUsed = false;
  let anyStale = false;

  // Fetch IHSG, 5 global macro drivers, and cached IDX fundamentals in parallel
  const [ihsgOutcome, macroOutcome, fundamentalsMap] = await Promise.all([
    fetchResilientOhlcv('^JKSE').catch(() => null),
    fetchMacroRadar(options?.forceRefresh).catch(() => null),
    fetchUniverseFundamentals(
      requestedSymbols.map((s) => `${s}.JK`),
      false
    ).catch(() => new Map<string, StockFundamentals>()),
  ]);

  if (ihsgOutcome) {
    if (ihsgOutcome.failoverUsed) failoverUsed = true;
    if (ihsgOutcome.isStale) anyStale = true;
    ihsg = analyzeIndex(ihsgOutcome.candles, 'IHSG', 'Indeks Harga Saham Gabungan');
  }
  macroRadar = macroOutcome;

  // Batch size 14 keeps full 104-stock scan fast (~2-3s) even on Vercel serverless
  const settled = await runInBatches(requestedSymbols, 14, async (symbol) => {
    return await fetchSingleStockAnalysis(
      symbol,
      options?.forceRefresh,
      ihsg?.return20dPct ?? null,
      macroRadar,
      ihsg?.regime ?? null,
      fundamentalsMap.get(`${symbol}.JK`) ?? null
    );
  });

  const stocks: StockAnalysis[] = [];
  const failedSymbols: string[] = [];

  settled.forEach((res, idx) => {
    if (res.status === 'fulfilled') {
      stocks.push(res.value);
      if (res.value.dataProvider.includes('Failover')) failoverUsed = true;
      if (res.value.isStale) anyStale = true;
    } else {
      failedSymbols.push(requestedSymbols[idx]);
    }
  });

  if (stocks.length === 0) {
    const lkgScan = lkgScanCache.get(cacheKey);
    if (lkgScan) {
      return {
        ...lkgScan,
        cached: true,
        stale: true,
        failoverUsed: true,
        providerNotes:
          'Sumber data utama & cadangan sedang mengalami gangguan. Menampilkan snapshot pasar terakhir yang valid.',
      };
    }
  }

  const priorityMap = {
    SETUP_BELI: 0,
    ALERT_KELUAR: 1,
    PANTAU: 2,
    HINDARI: 3,
  } as const;

  const urgencyScore = {
    KRITIS: 3,
    TINGGI: 2,
    WASPADA: 1,
    AMAN: 0,
  } as const;

  stocks.sort((a, b) => {
    const pDiff = priorityMap[a.signal] - priorityMap[b.signal];
    if (pDiff !== 0) return pDiff;
    if (a.signal === 'SETUP_BELI') {
      if (b.confluencePassed !== a.confluencePassed) {
        return b.confluencePassed - a.confluencePassed;
      }
      return b.indicators.cmf20 - a.indicators.cmf20;
    }
    if (a.signal === 'ALERT_KELUAR') {
      return urgencyScore[b.exitUrgency] - urgencyScore[a.exitUrgency];
    }
    return b.confluencePassed - a.confluencePassed;
  });

  const providerNotes = anyStale
    ? 'Sebagian data diambil dari cache terakhir karena jalur upstream sementara melambat.'
    : failoverUsed
      ? 'Jalur cadangan (Yahoo Finance Q2 Failover) aktif otomatis tanpa gangguan.'
      : 'Data langsung dari jalur utama (Yahoo Finance Q1) dengan cadangan failover Q2 siap aktif.';

  const response: MarketScanResponse = {
    scannedAt: new Date().toISOString(),
    source: failoverUsed ? 'IDX (.JK) — Jalur Failover Aktif' : 'IDX (.JK) — Jalur Utama',
    cached: false,
    stale: anyStale,
    failoverUsed,
    providerNotes,
    ihsg,
    macroRadar,
    stocks,
    failedSymbols,
    summary: {
      totalScanned: stocks.length,
      setupBeliCount: stocks.filter((s) => s.signal === 'SETUP_BELI').length,
      alertKeluarCount: stocks.filter((s) => s.signal === 'ALERT_KELUAR').length,
      pantauCount: stocks.filter((s) => s.signal === 'PANTAU').length,
      araWatchCount: stocks.filter((s) => s.araWatch.isCandidate).length,
      multiBaggerCount: stocks.filter((s) => s.multiBagger.isCandidate).length,
      trapBlockedCount: stocks.filter(
        (s) => s.manipulationRisk === 'TINGGI' || s.manipulationFlags.length > 0
      ).length,
      bsjpPriorityCount: stocks.filter((s) => s.bsjp.grade === 'PRIORITAS').length,
      bsjpCandidateCount: stocks.filter((s) => s.bsjp.qualified).length,
      buffettBuyCount: stocks.filter((s) => s.buffett.grade === 'BELI_DISKON').length,
      buffettWatchCount: stocks.filter((s) => s.buffett.grade === 'PANTAU_NILAI').length,
    },
  };

  if (stocks.length > 0) {
    scanCache.set(cacheKey, { data: response, expiresAt: Date.now() + CACHE_TTL_MS });
    lkgScanCache.set(cacheKey, response);
  }

  return response;
}

export function verifyCronAuthorization(headers: Record<string, string | string[] | undefined>): boolean {
  const configuredSecret = process.env.CRON_SECRET?.trim();
  if (!configuredSecret) {
    return true;
  }

  const rawAuth = Array.isArray(headers.authorization)
    ? headers.authorization[0]
    : headers.authorization;
  const rawCustom = Array.isArray(headers['x-cron-secret'])
    ? headers['x-cron-secret'][0]
    : headers['x-cron-secret'];

  const bearerToken = rawAuth?.startsWith('Bearer ') ? rawAuth.slice(7).trim() : '';
  const candidate = bearerToken || rawCustom?.trim() || '';

  if (!candidate) return false;

  const expectedBuf = Buffer.from(configuredSecret, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');
  if (expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

export function getNotificationConfigStatus() {
  return {
    cronSecretConfigured: Boolean(process.env.CRON_SECRET?.trim()),
    telegramConfigured: Boolean(
      process.env.TELEGRAM_BOT_TOKEN?.trim() && process.env.TELEGRAM_CHAT_ID?.trim()
    ),
    discordConfigured: Boolean(process.env.DISCORD_WEBHOOK_URL?.trim()),
  };
}

function formatRupiah(value: number): string {
  return `Rp ${Math.round(value).toLocaleString('id-ID')}`;
}

export function buildAlertMessage(report: Omit<CronScanReport, 'notifications'>): string {
  const lines: string[] = [];
  lines.push(`PILAR IDX — Laporan Swing, BSJP & Exit Alert`);
  lines.push(
    `Waktu: ${new Date(report.executedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`
  );

  if (report.ihsg) {
    const sign = report.ihsg.changePct >= 0 ? '+' : '';
    lines.push(
      `IHSG: ${report.ihsg.lastClose.toLocaleString('id-ID')} (${sign}${report.ihsg.changePct.toFixed(2)}%) · Tren ${report.ihsg.regime}`
    );
  }
  if (report.macroRadar) {
    lines.push(
      `Radar Penggerak Asing/Makro: ${report.macroRadar.foreignFlowEnvironment}${
        report.macroRadar.favoredSectors.length > 0
          ? ` | Sektor Didukung: ${report.macroRadar.favoredSectors.join(', ')}`
          : ''
      }`
    );
  }

  if (report.bsjpCandidates.length > 0) {
    lines.push('');
    lines.push(`KANDIDAT DUAL BSJP (MOMENTUM & REBOUND IHSG MERAH — Beli 15:40-15:50 WIB):`);
    report.bsjpCandidates.slice(0, 6).forEach((item) => {
      const modeText = item.mode === 'REBOUND_PULLBACK' ? 'REBOUND MERAH' : 'MOMENTUM';
      const bandarText =
        item.bandarSignal === 'AKUMULASI_KUAT'
          ? 'Akumulasi Kuat'
          : item.bandarSignal === 'NETRAL_TEKNIKAL'
            ? 'Netral'
            : 'Rawan Guyuran';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${modeText} | ${item.grade} | ${bandarText}] · WR 6B ${item.winRateNextDayPct.toFixed(0)}% (${item.sampleCount}x) · Fade Sore ${item.morningFadeRatePct.toFixed(0)}% | TP1 ${formatRupiah(item.morningTp1)} | CL ${formatRupiah(item.morningCutLoss)}`
      );
    });
    lines.push('  Catatan: Momentum TP pagi 09:00-09:30 WIB; Rebound Merah target pantulan 09:00-11:30 WIB. Cek Broker Summary (YP/AK/BK/MG) jam 15:45 WIB.');
  }

  if (report.dayTradeCandidates && report.dayTradeCandidates.length > 0) {
    lines.push('');
    lines.push(`RADAR DAY TRADER 5M (ANTI-FOMO & VWAP — ${report.dayTradeCandidates.length}):`);
    report.dayTradeCandidates.slice(0, 5).forEach((item) => {
      const lotCost = formatRupiah(item.lastPrice * 100);
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)} · ${lotCost}/lot, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${item.setupType === 'PULLBACK_VWAP' ? 'PULLBACK VWAP' : 'BREAKOUT AWAL'}] · RVOL ${item.rvolIntraday.toFixed(1)}x | VWAP ${formatRupiah(item.vwap)} (${item.distToVwapPct >= 0 ? '+' : ''}${item.distToVwapPct.toFixed(1)}%) | TP1 ${formatRupiah(item.tp1)} | CL ${formatRupiah(item.cutLoss)}`
      );
    });
    lines.push('  Aturan Day Trade: Jangan kejar >+2,8% dari VWAP, jual 50% di TP1, dan WAJIB tutup sebelum 15:30 WIB jika macet.');
  }

  lines.push('');
  if (report.exitAlerts.length > 0) {
    lines.push(`PERINGATAN KELUAR / JEBAKAN (${report.exitAlerts.length}):`);
    report.exitAlerts.slice(0, 5).forEach((item) => {
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)}, ${item.changePct.toFixed(2)}%) [${item.exitUrgency}]: ${item.reasons[0] || 'Breakdown teknikal'}`
      );
    });
  } else {
    lines.push('PERINGATAN KELUAR: Tidak ada breakdown kritis terdeteksi.');
  }

  lines.push('');
  if (report.buySetups.length > 0) {
    lines.push(`SETUP SWING LOLOS ANTI-JEBAKAN (${report.buySetups.length}):`);
    report.buySetups.slice(0, 5).forEach((item) => {
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)}) · Entry ${formatRupiah(item.entryMin)}-${formatRupiah(item.entryMax)} | CL ${formatRupiah(item.cutLoss)} | TP1 ${formatRupiah(item.tp1)} (R:R 1:${item.riskRewardRatio})`
      );
    });
  } else {
    lines.push('SETUP SWING: Belum ada emiten lolos seluruh filter disiplin hari ini.');
  }

  if (report.multiBaggerCandidates.length > 0) {
    lines.push('');
    lines.push(`RADAR MULTI-BAGGER (GEJALA AKUMULASI STAGE-2 — ${report.multiBaggerCandidates.length}):`);
    report.multiBaggerCandidates.slice(0, 6).forEach((item) => {
      const lotCost = formatRupiah(item.lastClose * 100);
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)} · ${lotCost}/lot) [${item.stage === 'SIAP_BREAKOUT' ? 'SIAP BREAKOUT' : 'BASE AKUMULASI'} ${item.score}/${item.totalSymptoms}] · Vol Naik/Turun ${item.upDownVolumeRatio15d}x | Pivot ${formatRupiah(item.pivotPrice)} | CL Awal ${formatRupiah(item.cutLoss)} | Trail EMA20 ${formatRupiah(item.ema20)}`
      );
    });
  }

  if (report.buffettCandidates && report.buffettCandidates.length > 0) {
    lines.push('');
    lines.push(`RADAR VALUE WARREN BUFFETT (ANTI-RUGI & COMPOUNDING — ${report.buffettCandidates.length}):`);
    report.buffettCandidates.slice(0, 5).forEach((item) => {
      const lotCost = formatRupiah(item.lastClose * 100);
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)} · ${lotCost}/lot) [${item.score}/${item.totalPillars} Pilar] · PER ${item.peRatio?.toFixed(1) ?? '-'}x | PBV ${item.pbvRatio?.toFixed(2) ?? '-'}x | ROE ${item.roePct?.toFixed(1) ?? '-'}% | Div ${item.dividendYieldPct?.toFixed(1) ?? '0'}% | Nilai Wajar ${item.intrinsicValue ? formatRupiah(item.intrinsicValue) : '-'} (MoS ${item.marginOfSafetyPct?.toFixed(0) ?? '-'}% / Upside +${item.upsideToIntrinsicPct?.toFixed(0) ?? '-'}%)`
      );
    });
    lines.push('  Strategi: Cicil bertahap (3 termin) di zona diskon, bukan all-in. Tahan untuk dividen + capital gain.');
  }

  if (report.ipoRadar) {
    lines.push('');
    lines.push('RADAR IPO OTOMATIS & ALERT KELUAR BANDAR:');
    if (report.ipoRadar.exitAlerts && report.ipoRadar.exitAlerts.length > 0) {
      lines.push('ALERT KELUAR IPO (DETEKSI DINI BANDAR / DANA BESAR KELUAR):');
      report.ipoRadar.exitAlerts.slice(0, 5).forEach((item) => {
        const tag = item.urgency === 'KELUAR_DARURAT' ? 'KELUAR DARURAT' : 'WASPADA DISTRIBUSI';
        lines.push(
          `- [IPO ${tag} H+${item.tradingDay}] ${item.symbol} (${formatRupiah(item.livePrice)}) | Trailing Stop ${formatRupiah(item.trailingStopPrice)} | ${item.triggers[0] || item.headline}`
        );
      });
      lines.push(
        '  Wajib cek Broker Summary Underwriter & Foreign Net Sell di sekuritas — jangan tunggu ARB jika bid mulai menipis.'
      );
    }
    if (report.ipoRadar.activeNewListings.length > 0) {
      report.ipoRadar.activeNewListings.slice(0, 4).forEach((item) => {
        lines.push(
          `- [BARU IPO H+${item.tradingDay}] ${item.symbol} (${formatRupiah(item.livePrice)}) -> ${item.autoVerdictLabel}`
        );
        lines.push(`  Keputusan: ${item.autoDecisionSummary}`);
      });
    } else {
      lines.push('- Baru Melantai (H+1..H+15): Belum ada emiten baru melantai hari ini.');
    }

    if (report.ipoRadar.upcomingIpos.length > 0) {
      report.ipoRadar.upcomingIpos.slice(0, 4).forEach((item) => {
        lines.push(
          `- [AKAN IPO] ${item.symbol} (${item.priceRangeText}${
            item.ipoValueBillionIdr ? `, Emisi Rp ${item.ipoValueBillionIdr.toFixed(1)}M` : ''
          }) -> ${item.autoVerdictLabel}`
        );
      });
    }
  }

  lines.push('');
  lines.push(
    'Disclaimer: Probabilitas berbasis basis data historis & indikator teknikal. Wajib disiplin Cut Loss.'
  );
  return lines.join('\n');
}

export async function dispatchServerNotifications(text: string): Promise<{
  telegramSent: boolean;
  discordSent: boolean;
  message?: string;
}> {
  let telegramSent = false;
  let discordSent = false;
  const notes: string[] = [];

  const tgToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const tgChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (tgToken && tgChatId) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const tgRes = await fetch(
          `https://api.telegram.org/bot${encodeURIComponent(tgToken)}/sendMessage`,
          {
            method: 'POST',
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: tgChatId,
              text,
              disable_web_page_preview: true,
            }),
          }
        );
        telegramSent = tgRes.ok;
        if (!tgRes.ok) notes.push(`Telegram HTTP ${tgRes.status}`);
      } finally {
        clearTimeout(timer);
      }
    } catch {
      notes.push('Telegram gagal dihubungi');
    }
  }

  const discordUrl = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (discordUrl && discordUrl.startsWith('https://discord.com/api/webhooks/')) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      try {
        const dcRes = await fetch(discordUrl, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: text.slice(0, 1950),
          }),
        });
        discordSent = dcRes.ok;
        if (!dcRes.ok) notes.push(`Discord HTTP ${dcRes.status}`);
      } finally {
        clearTimeout(timer);
      }
    } catch {
      notes.push('Discord gagal dihubungi');
    }
  }

  if (!tgToken && !discordUrl) {
    notes.push('Webhook Telegram/Discord belum dikonfigurasi di Environment Variables.');
  }

  return {
    telegramSent,
    discordSent,
    message: notes.length > 0 ? notes.join(' | ') : 'Notifikasi terkirim.',
  };
}

export async function executeCronScan(forceRefresh = true): Promise<CronScanReport> {
  const [scan, ipoDiscovery, dayTradeScan] = await Promise.all([
    scanIdxMarket({ forceRefresh }),
    discoverAndAnalyzeIpos(forceRefresh).catch(() => null),
    scanIntradayDayTrade(forceRefresh).catch(() => null),
  ]);

  const buySetups = scan.stocks
    .filter((s) => s.signal === 'SETUP_BELI')
    .map((s) => ({
      symbol: s.symbol,
      lastClose: s.lastClose,
      changePct: s.changePct,
      setupLabel: s.setupLabel,
      entryMin: s.tradePlan.entryMin,
      entryMax: s.tradePlan.entryMax,
      cutLoss: s.tradePlan.cutLoss,
      tp1: s.tradePlan.tp1,
      tp2: s.tradePlan.tp2,
      riskRewardRatio: s.tradePlan.riskRewardRatio,
      confluence: `${s.confluencePassed}/${s.confluenceTotal}`,
      cmf20: s.indicators.cmf20,
      manipulationRisk: s.manipulationRisk,
    }));

  const bsjpCandidates = scan.stocks
    .filter((s) => s.bsjp.qualified)
    .sort((a, b) => {
      if (a.bsjp.grade !== b.bsjp.grade) {
        return a.bsjp.grade === 'PRIORITAS' ? -1 : 1;
      }
      return b.bsjp.backtest.winRateNextDayPct - a.bsjp.backtest.winRateNextDayPct;
    })
    .map((s) => ({
      symbol: s.symbol,
      lastClose: s.lastClose,
      changePct: s.changePct,
      mode: s.bsjp.mode,
      grade: s.bsjp.grade,
      clvPct: Math.round(s.indicators.closeLocationValue * 100),
      winRateNextDayPct: s.bsjp.backtest.winRateNextDayPct,
      avgNextHighPct: s.bsjp.backtest.avgNextHighPct,
      morningFadeRatePct: s.bsjp.backtest.morningFadeRatePct,
      bandarSignal: s.bsjp.bandarSignal,
      sampleCount: s.bsjp.backtest.sampleCount,
      morningTp1: s.bsjp.plan.morningTp1,
      morningCutLoss: s.bsjp.plan.morningCutLoss,
    }));

  const araWatchCandidates = scan.stocks
    .filter((s) => s.araWatch.isCandidate)
    .map((s) => ({
      symbol: s.symbol,
      lastClose: s.lastClose,
      changePct: s.changePct,
      stage: s.araWatch.stage,
      headline: s.araWatch.headline,
      araPriceEstimate: s.araWatch.araPriceEstimate,
    }));

  const multiBaggerCandidates = scan.stocks
    .filter((s) => s.multiBagger.isCandidate)
    .sort((a, b) => {
      if (a.multiBagger.stage !== b.multiBagger.stage) {
        return a.multiBagger.stage === 'SIAP_BREAKOUT' ? -1 : 1;
      }
      if (b.multiBagger.score !== a.multiBagger.score) {
        return b.multiBagger.score - a.multiBagger.score;
      }
      return b.multiBagger.upDownVolumeRatio15d - a.multiBagger.upDownVolumeRatio15d;
    })
    .map((s) => ({
      symbol: s.symbol,
      lastClose: s.lastClose,
      changePct: s.changePct,
      stage: s.multiBagger.stage,
      score: s.multiBagger.score,
      totalSymptoms: s.multiBagger.totalSymptoms,
      upDownVolumeRatio15d: s.multiBagger.upDownVolumeRatio15d,
      pivotPrice: s.multiBagger.pivotPrice,
      ema20: Math.round(s.indicators.ema20),
      cutLoss: s.tradePlan.cutLoss,
      headline: s.multiBagger.headline,
    }));

  const buffettCandidates = scan.stocks
    .filter((s) => s.buffett.grade === 'BELI_DISKON')
    .sort((a, b) => {
      if (b.buffett.score !== a.buffett.score) return b.buffett.score - a.buffett.score;
      return (b.buffett.marginOfSafetyPct ?? 0) - (a.buffett.marginOfSafetyPct ?? 0);
    })
    .map((s) => ({
      symbol: s.symbol,
      lastClose: s.lastClose,
      grade: s.buffett.grade,
      score: s.buffett.score,
      totalPillars: s.buffett.totalPillars,
      peRatio: s.buffett.fundamentals?.peRatio ?? null,
      pbvRatio: s.buffett.fundamentals?.pbvRatio ?? null,
      roePct: s.buffett.fundamentals?.roePct ?? null,
      derRatio: s.buffett.fundamentals?.derRatio ?? null,
      dividendYieldPct: s.buffett.fundamentals?.dividendYieldPct ?? null,
      intrinsicValue: s.buffett.intrinsicValue,
      marginOfSafetyPct: s.buffett.marginOfSafetyPct,
      upsideToIntrinsicPct: s.buffett.upsideToIntrinsicPct,
      headline: s.buffett.headline,
    }));

  const exitAlerts = scan.stocks
    .filter(
      (s) =>
        s.signal === 'ALERT_KELUAR' ||
        s.exitUrgency === 'KRITIS' ||
        s.exitUrgency === 'TINGGI' ||
        s.manipulationRisk === 'TINGGI'
    )
    .map((s) => ({
      symbol: s.symbol,
      lastClose: s.lastClose,
      changePct: s.changePct,
      exitUrgency: s.exitUrgency,
      manipulationRisk: s.manipulationRisk,
      reasons: [
        ...s.exitWarnings.map((w) => w.title),
        ...s.manipulationFlags.slice(0, 1),
      ],
    }));

  const dayTradeCandidates = (dayTradeScan?.candidates ?? [])
    .filter((c) => c.grade === 'SIAP_EKSEKUSI')
    .slice(0, 6)
    .map((c) => ({
      symbol: c.symbol,
      lastPrice: c.lastPrice,
      changePct: c.changePct,
      grade: c.grade,
      setupType: c.setupType,
      rvolIntraday: c.rvolIntraday,
      vwap: c.vwap,
      distToVwapPct: c.distToVwapPct,
      avgRange5dPct: c.avgRange5dPct,
      tp1: c.plan.tp1,
      cutLoss: c.plan.cutLoss,
      headline: c.headline,
    }));

  const baseReport = {
    ok: scan.stocks.length > 0,
    executedAt: scan.scannedAt,
    stale: scan.stale,
    failoverUsed: scan.failoverUsed,
    ihsg: scan.ihsg,
    macroRadar: scan.macroRadar
      ? {
          foreignFlowEnvironment: scan.macroRadar.foreignFlowEnvironment,
          headline: scan.macroRadar.headline,
          favoredSectors: scan.macroRadar.favoredSectors,
          pressuredSectors: scan.macroRadar.pressuredSectors,
        }
      : null,
    buySetups,
    bsjpCandidates,
    araWatchCandidates,
    multiBaggerCandidates,
    buffettCandidates,
    dayTradeCandidates,
    exitAlerts,
    ipoRadar: ipoDiscovery
      ? {
          exitAlerts: (ipoDiscovery.exitAlerts ?? []).map((i) => ({
            symbol: i.symbol,
            name: i.name,
            tradingDay: i.tradingDaysSinceIpo ?? 1,
            livePrice: i.livePrice ?? 0,
            urgency: i.exitAlert?.urgency ?? 'WASPADA_DISTRIBUSI',
            headline: i.exitAlert?.headline ?? i.autoVerdictLabel,
            trailingStopPrice: i.exitAlert?.trailingStopPrice ?? i.livePrice ?? 0,
            triggers: i.exitAlert?.triggers ?? [],
          })),
          activeNewListings: ipoDiscovery.activeNewListings.map((i) => ({
            symbol: i.symbol,
            name: i.name,
            tradingDay: i.tradingDaysSinceIpo ?? 1,
            livePrice: i.livePrice ?? 0,
            autoVerdictLabel: i.autoVerdictLabel,
            autoDecisionSummary: i.autoDecisionSummary,
          })),
          upcomingIpos: ipoDiscovery.upcomingIpos.map((i) => ({
            symbol: i.symbol,
            name: i.name,
            priceRangeText: i.priceRangeText,
            ipoValueBillionIdr: i.ipoValueBillionIdr,
            autoVerdictLabel: i.autoVerdictLabel,
            autoDecisionSummary: i.autoDecisionSummary,
          })),
        }
      : undefined,
  };

  const text = buildAlertMessage(baseReport);
  const notifications = await dispatchServerNotifications(text);

  return {
    ...baseReport,
    notifications,
  };
}
