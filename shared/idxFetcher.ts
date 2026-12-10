import crypto from 'node:crypto';
import { discoverAcquisitionCandidates } from './idxAcquisitionRadar.ts';
import { scanIntradayDayTrade } from './idxDayTrade.ts';
import { fetchSingleFundamental, fetchUniverseFundamentals } from './idxFundamentals.ts';
import { analyzeIndex, analyzeStock, type RawOhlcv } from './idxIndicators.ts';
import { analyzeHistoricalIpo } from './idxIpo.ts';
import { discoverAndAnalyzeIpos } from './idxIpoRadar.ts';
import { scanPreSurgeAfternoonRadar } from './idxPreSurgeRadar.ts';
import { scanStealthBaseRadar } from './idxStealthBaseRadar.ts';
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
  lines.push(`PILAR IDX — Laporan Lengkap Multi-Radar BEI`);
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

  // [1] RADAR NAIK BERJENJANG 5-MENIT (POLA TANGGA VWAP) & DAY TRADER ANTI-FOMO
  const staircases = (report.dayTradeCandidates ?? []).filter(
    (item) => item.isStaircase || item.setupType === 'STAIRCASE_VWAP'
  );
  const regularDayTrades = (report.dayTradeCandidates ?? []).filter(
    (item) => !item.isStaircase && item.setupType !== 'STAIRCASE_VWAP'
  );

  if (staircases.length > 0) {
    lines.push('');
    lines.push(`[1] RADAR NAIK BERJENJANG 5-MENIT (POLA TANGGA VWAP — SEBELUM ATH):`);
    staircases.slice(0, 5).forEach((item) => {
      const lotCost = formatRupiah(item.lastPrice * 100);
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)} · ${lotCost}/lot, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [TANGGA ${item.staircaseSteps ?? 3} TINGKAT · RUANG ARA +${(item.roomToAraPct ?? 0).toFixed(0)}%] · RVOL ${item.rvolIntraday.toFixed(1)}x | VWAP ${formatRupiah(item.vwap)} (${item.distToVwapPct >= 0 ? '+' : ''}${item.distToVwapPct.toFixed(1)}%) | TP1 ${formatRupiah(item.tp1)} | CL ${formatRupiah(item.cutLoss)}`
      );
    });
    lines.push('  Eksekusi: Naik pelan berjenjang di atas VWAP. Pasang CL ketat tepat di bawah tangga/VWAP, TP bertahap saat lonjakan cepat.');
  }

  if (regularDayTrades.length > 0) {
    lines.push('');
    lines.push(`[1B] RADAR DAY TRADER 5-MENIT (BREAKOUT AWAL / PULLBACK VWAP — ${regularDayTrades.length}):`);
    regularDayTrades.slice(0, 4).forEach((item) => {
      const lotCost = formatRupiah(item.lastPrice * 100);
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)} · ${lotCost}/lot, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${item.setupType === 'PULLBACK_VWAP' ? 'PULLBACK VWAP' : 'BREAKOUT AWAL'}] · RVOL ${item.rvolIntraday.toFixed(1)}x | VWAP ${formatRupiah(item.vwap)} (${item.distToVwapPct >= 0 ? '+' : ''}${item.distToVwapPct.toFixed(1)}%) | TP1 ${formatRupiah(item.tp1)} | CL ${formatRupiah(item.cutLoss)}`
      );
    });
    lines.push('  Aturan Day Trade: Jangan kejar >+2,8% dari VWAP, jual 50% di TP1, dan WAJIB tutup sebelum 15:30 WIB jika macet.');
  }

  // [2] RADAR BSJP TRIO (MOMENTUM · REBOUND MERAH · AKUMULASI DIAM-DIAM)
  if (report.bsjpCandidates.length > 0) {
    lines.push('');
    lines.push(`[2] RADAR BSJP TRIO (AKUMULASI DIAM · MOMENTUM · REBOUND MERAH — 15:40-15:50 WIB):`);
    report.bsjpCandidates.slice(0, 7).forEach((item) => {
      const modeText =
        item.mode === 'AKUMULASI_DIAM'
          ? 'AKUMULASI DIAM'
          : item.mode === 'REBOUND_PULLBACK'
            ? 'REBOUND MERAH'
            : 'MOMENTUM';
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
    lines.push('  Catatan: Akumulasi Diam = harga tenang tapi volume meledak >=1,8x (pola GPRA/FUTR). Wajib cek Broker Summary (YP/AK/BK/MG) jam 15:45 WIB.');
  }

  // [2B] RADAR PRA-LONJAKAN SORE — POLA 1 (TERPISAH: VOLUME KERING COIN/DGNS & JENUH TAMPUNG HEAL/AUTO)
  const preSurgeList = report.preSurgeRadar ?? [];
  if (preSurgeList.length > 0) {
    lines.push('');
    lines.push(
      `[2B] RADAR PRA-LONJAKAN SORE — POLA 1 (VOLUME KERING & JENUH TAMPUNG 15:00 WIB — ${preSurgeList.length}):`
    );
    preSurgeList.slice(0, 7).forEach((item) => {
      const lotCost = formatRupiah(item.lastPrice * 100);
      const budgetTag = item.lastPrice <= 3000 ? ' | <2Jt' : '';
      const patternTag =
        item.subPattern === 'VOLUME_DRY_UP'
          ? `VOL KERING -${item.dryUpPct}%`
          : `JENUH RSI ${item.rsi14}`;
      const soreTag =
        item.lastHourVolSharePct !== null ? ` · Vol Jam Akhir ${item.lastHourVolSharePct}%` : '';
      const gradeTag = item.grade === 'SIAP_SORE' ? 'SIAP SORE' : 'PANTAU 15:30';
      const fundTag =
        item.peRatio !== null || item.roePct !== null
          ? ` | PER ${item.peRatio?.toFixed(1) ?? '-'}x · ROE ${item.roePct?.toFixed(0) ?? '-'}%`
          : '';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)} · ${lotCost}/lot, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${gradeTag} | ${patternTag}${budgetTag}] · Lantai ${item.floorDays}H (+${item.distToSupportPct.toFixed(1)}% Supp)${soreTag}${fundTag} | Beli <=${formatRupiah(item.entryAreaMax)} | TP1 ${formatRupiah(item.tp1)} | CL ${formatRupiah(item.cutLoss)}`
      );
    });
    lines.push(
      '  Cek 15:30 WIB: Untuk Volume Kering pastikan top buyer lonjakan lalu belum distribusi; untuk Jenuh Lantai pastikan Bid lantai tebal & tidak diguyur akhir sesi.'
    );
  }

  // [3] RADAR MULTI-BAGGER JANGKA MENENGAH (AUDIT LAPORAN KEUANGAN: SUPER-RUNNER FUNDAMENTAL vs POLA MGLV)
  if (report.multiBaggerCandidates.length > 0) {
    const fundamentalRunners = report.multiBaggerCandidates.filter(
      (i) => i.fundamentalProfile === 'SUPER_RUNNER_FUNDAMENTAL'
    );
    const speculativeMglv = report.multiBaggerCandidates.filter(
      (i) => i.fundamentalProfile !== 'SUPER_RUNNER_FUNDAMENTAL'
    );

    if (fundamentalRunners.length > 0) {
      lines.push('');
      lines.push(`[3A] MULTI-BAGGER FUNDAMENTAL (LABA & NERACA SEHAT + AKUMULASI STAGE-2):`);
      fundamentalRunners.slice(0, 4).forEach((item) => {
        const lotCost = formatRupiah(item.lastClose * 100);
        const finMeta = `PER ${item.peRatio?.toFixed(1) ?? '-'}x | PBV ${item.pbvRatio?.toFixed(2) ?? '-'}x | ROE ${item.roePct?.toFixed(1) ?? '-'}% | DER ${item.derRatio?.toFixed(2) ?? '-'}x`;
        lines.push(
          `- ${item.symbol} (${formatRupiah(item.lastClose)} · ${lotCost}/lot) [${item.stage === 'SIAP_BREAKOUT' ? 'SIAP BREAKOUT' : 'BASE AKUMULASI'} ${item.score}/${item.totalSymptoms}] · ${finMeta} | Pivot ${formatRupiah(item.pivotPrice)} | Trail EMA20 ${formatRupiah(item.ema20)}`
        );
      });
    }

    if (speculativeMglv.length > 0) {
      lines.push('');
      lines.push(`[3B] SPEKULATIF MULTIBAGGER POLA MGLV (AKUMULASI STAGE-2 — NON-FUNDAMENTAL / WAJIB TRAIL EMA20):`);
      speculativeMglv.slice(0, 4).forEach((item) => {
        const lotCost = formatRupiah(item.lastClose * 100);
        const finMeta = `PER ${item.peRatio?.toFixed(1) ?? 'Rugi/N/A'} | PBV ${item.pbvRatio?.toFixed(1) ?? '-'}x | ROE ${item.roePct?.toFixed(1) ?? '-'}%`;
        lines.push(
          `- ${item.symbol} (${formatRupiah(item.lastClose)} · ${lotCost}/lot) [${item.stage === 'SIAP_BREAKOUT' ? 'SIAP BREAKOUT' : 'BASE AKUMULASI'} ${item.score}/${item.totalSymptoms}] · ${finMeta} | Vol N/T ${item.upDownVolumeRatio15d}x | CL Awal ${formatRupiah(item.cutLoss)} | WAJIB EXIT < EMA20 ${formatRupiah(item.ema20)}`
        );
      });
      lines.push('  Peringatan Pola MGLV: Kenaikan tipe ini digerakkan supply-lock/bandar, bukan laba bersih. Gunakan porsi kecil & JANGAN simpan jika jebol EMA20!');
    }
  }

  // [3C] RADAR DINI AKUISISI / BACKDOOR LISTING (POLA MGLV AWAL 2025 — TERPISAH TOTAL)
  const earlyAcq = (report.acquisitionRadar ?? []).filter(
    (a) => a.phase === 'FASE_AWAL_AKUMULASI' || a.phase === 'FASE_KONFIRMASI_TREN'
  );
  if (earlyAcq.length > 0) {
    lines.push('');
    lines.push(`[3C] RADAR DINI AKUISISI / BACKDOOR LISTING (POLA MGLV AWAL — ${earlyAcq.length}):`);
    earlyAcq.slice(0, 5).forEach((item) => {
      const faseTag =
        item.phase === 'FASE_AWAL_AKUMULASI' ? 'FASE AWAL' : 'KONFIRMASI TREN';
      const capText = item.marketCapTrillionIdr !== null ? `MCap Rp ${item.marketCapTrillionIdr}T` : 'MCap N/A';
      const insText = item.insiderPct !== null ? `Insider ${item.insiderPct}%` : 'Insider N/A';
      const lotText = formatRupiah(item.lastPrice * 100);
      const budgetTag = item.lastPrice <= 3000 ? ' | <2Jt' : '';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)} · ${lotText}/lot, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${faseTag} | ${item.catalystLabel} | ${item.score}/${item.totalChecks}${budgetTag}] · ${capText} · ${insText} · +${item.gainFrom52wLowPct.toFixed(0)}% dr 52W Low · Trail EMA20 ${formatRupiah(item.ema20)}`
      );
    });
    lines.push('  Strategi Korporasi: Porsi kecil terukur, cek keterbukaan resmi IDX, dan WAJIB jaga Trailing Stop EMA20.');
  }

  // [3D] STEALTH BASE MINGGUAN 2-TAHAP (HANYA KERANJANG A BACKDOOR & KERANJANG B COMPOUNDER — BEBAS SAHAM BIASA)
  const stealthQualified = (report.stealthBaseRadar ?? []).filter(
    (s) => s.bucket === 'BACKDOOR_CANGKANG' || s.bucket === 'COMPOUNDER_FUNDAMENTAL'
  );
  if (stealthQualified.length > 0) {
    lines.push('');
    lines.push(`[3D] STEALTH BASE MINGGUAN 2-TAHAP (PANTAU PROGRES MINGGUAN & PRA-BERITA — ${stealthQualified.length}):`);
    stealthQualified.slice(0, 8).forEach((item) => {
      const stageTag =
        item.convictionStage === 'SIAP_EKSEKUSI_ARAH_JELAS'
          ? `ARAH JELAS · BERTAHAN ${item.weeksInZone}M`
          : item.convictionStage === 'TERKONFIRMASI_BERTAHAN'
            ? `BERTAHAN ${item.weeksInZone}M`
            : item.convictionStage === 'BARU_MASUK'
              ? 'BARU MASUK M1'
              : 'SIAGA BASE';
      const bucketTag =
        item.bucket === 'BACKDOOR_CANGKANG'
          ? 'KERANJANG A: CANGKANG/BACKDOOR'
          : 'KERANJANG B: COMPOUNDER LABA';
      const lotText = formatRupiah(item.lastPrice * 100);
      const budgetTag = item.lastPrice <= 3000 ? ' | <2Jt' : '';
      const shellTag = item.discoverySource === 'AUTO_SHELL_BEI' ? ' | PRA-BERITA BEI' : '';
      const trackText =
        item.firstTriggerDate && item.firstTriggerPrice
          ? ` · Masuk ${item.firstTriggerDate} (${formatRupiah(item.firstTriggerPrice)} -> ${
              (item.gainSinceFirstTriggerPct ?? 0) >= 0 ? '+' : ''
            }${(item.gainSinceFirstTriggerPct ?? 0).toFixed(1)}%)`
          : '';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)} · ${lotText}/lot, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${stageTag} | ${bucketTag}${shellTag}${budgetTag}] · Vol 4M ${item.volSurge4wVs20w}x · U/D 8M ${item.upDownVolRatio8w}x${trackText} | Trail EMA20M ${formatRupiah(item.trailingStopWeeklyEma20)}`
      );
    });
    lines.push('  Panduan Keyakinan: BARU MASUK = tandai & pantau dulu; BERTAHAN 2M = mulai terbentuk; ARAH JELAS (>=3M naik rapi di atas EMA20M) = titik keyakinan mulai cicil bertahap.');
  }

  // [4] RADAR VALUE WARREN BUFFETT (ANTI-RUGI & COMPOUNDING)
  if (report.buffettCandidates && report.buffettCandidates.length > 0) {
    lines.push('');
    lines.push(`[4] RADAR VALUE WARREN BUFFETT (ANTI-RUGI & COMPOUNDING — ${report.buffettCandidates.length}):`);
    report.buffettCandidates.slice(0, 5).forEach((item) => {
      const lotCost = formatRupiah(item.lastClose * 100);
      const budgetTag = item.lastClose <= 3000 ? ' | <2Jt' : '';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)} · ${lotCost}/lot) [${item.score}/${item.totalPillars} Pilar${budgetTag}] · PER ${item.peRatio?.toFixed(1) ?? '-'}x | PBV ${item.pbvRatio?.toFixed(2) ?? '-'}x | ROE ${item.roePct?.toFixed(1) ?? '-'}% | Div ${item.dividendYieldPct?.toFixed(1) ?? '0'}% | Nilai Wajar ${item.intrinsicValue ? formatRupiah(item.intrinsicValue) : '-'} (MoS ${item.marginOfSafetyPct?.toFixed(0) ?? '-'}% / Upside +${item.upsideToIntrinsicPct?.toFixed(0) ?? '-'}%)`
      );
    });
    lines.push('  Strategi: Cicil bertahap (3 termin) di zona diskon, bukan all-in. Tahan untuk dividen + capital gain.');
  }

  // [5] RADAR IPO & ALERT KELUAR BANDAR
  if (report.ipoRadar) {
    lines.push('');
    lines.push('[5] RADAR IPO OTOMATIS & ALERT KELUAR BANDAR:');
    if (report.ipoRadar.exitAlerts && report.ipoRadar.exitAlerts.length > 0) {
      lines.push(
        `ALERT KELUAR IPO — DETEKSI DINI BANDAR / DANA BESAR KELUAR (${report.ipoRadar.exitAlerts.length}):`
      );
      report.ipoRadar.exitAlerts.slice(0, 5).forEach((item) => {
        const tag = item.urgency === 'KELUAR_DARURAT' ? 'KELUAR DARURAT' : 'WASPADA DISTRIBUSI';
        const vsIpo =
          item.ipoPrice !== null && item.gainFromIpoPct !== null
            ? `vs IPO ${formatRupiah(item.ipoPrice)} (${item.gainFromIpoPct >= 0 ? '+' : ''}${item.gainFromIpoPct.toFixed(1)}%)`
            : '';
        const vsAth =
          item.athPrice !== null && item.drawdownFromAthPct !== null
            ? `${item.drawdownFromAthPct.toFixed(1)}% dr ATH ${formatRupiah(item.athPrice)}`
            : '';
        const priceContext = [vsIpo, vsAth].filter(Boolean).join(' · ');
        const topTriggers =
          item.triggers.length > 0 ? item.triggers.slice(0, 2).join(' · ') : item.headline;
        lines.push(
          `- [IPO ${tag} H+${item.tradingDay} | Skor Bahaya ${item.dangerScore}] ${item.symbol}: ${formatRupiah(item.livePrice)}${priceContext ? ` (${priceContext})` : ''} | Trailing Stop ${formatRupiah(item.trailingStopPrice)}`
        );
        lines.push(`  Pemicu: ${topTriggers}`);
        if (item.actionPlan) {
          lines.push(`  Aksi Keluar: ${item.actionPlan}`);
        }
      });
      lines.push(
        '  Cek Broker: Pantau Broker Summary Underwriter & Foreign Net Sell di sekuritas — jangan tunggu ARB jika bid menipis.'
      );
    } else {
      lines.push(
        '- ALERT KELUAR IPO: Semua emiten IPO aktif terpantau aman (belum ada sinyal distribusi bandar / jebol trailing stop).'
      );
    }

    if (report.ipoRadar.activeNewListings.length > 0) {
      report.ipoRadar.activeNewListings.slice(0, 4).forEach((item) => {
        const gainText =
          item.gainFromIpoPct !== null
            ? `, ${item.gainFromIpoPct >= 0 ? '+' : ''}${item.gainFromIpoPct.toFixed(1)}% dr IPO`
            : '';
        lines.push(
          `- [BARU IPO H+${item.tradingDay}] ${item.symbol} (${formatRupiah(item.livePrice)}${gainText}) -> ${item.autoVerdictLabel}`
        );
        lines.push(`  Keputusan: ${item.autoDecisionSummary}`);
      });
    } else {
      lines.push('- Baru Melantai (H+1..H+15): Belum ada emiten baru melantai hari ini.');
    }

    if (report.ipoRadar.upcomingIpos.length > 0) {
      report.ipoRadar.upcomingIpos.slice(0, 4).forEach((item) => {
        const araText =
          item.estimatedAraPrice && item.araLimitPct
            ? ` · Est. ARA H1 ${formatRupiah(item.estimatedAraPrice)} (+${item.araLimitPct}%)`
            : '';
        lines.push(
          `- [AKAN IPO] ${item.symbol} (${item.priceRangeText}${
            item.ipoValueBillionIdr ? `, Emisi Rp ${item.ipoValueBillionIdr.toFixed(1)}M` : ''
          }${araText}) -> ${item.autoVerdictLabel}`
        );
        if (item.autoDecisionSummary) {
          lines.push(`  Catatan: ${item.autoDecisionSummary}`);
        }
      });
    }
  } else {
    lines.push('');
    lines.push('[5] RADAR IPO OTOMATIS & ALERT KELUAR BANDAR: Feed IPO sedang dimuat ulang, coba jalankan ulang bila kosong.');
  }

  // [6] PERINGATAN KELUAR & SETUP SWING DISIPLIN
  lines.push('');
  if (report.exitAlerts.length > 0) {
    lines.push(`[6A] PERINGATAN KELUAR / JEBAKAN (${report.exitAlerts.length}):`);
    report.exitAlerts.slice(0, 5).forEach((item) => {
      const reasonText =
        item.reasons.length > 0 ? item.reasons.slice(0, 2).join(' · ') : 'Breakdown teknikal';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(2)}%) [${item.exitUrgency}]: ${reasonText}`
      );
    });
  } else {
    lines.push('[6A] PERINGATAN KELUAR: Tidak ada breakdown kritis terdeteksi.');
  }

  lines.push('');
  if (report.buySetups.length > 0) {
    lines.push(`[6B] SETUP SWING DISIPLIN LOLOS ANTI-JEBAKAN (${report.buySetups.length}):`);
    report.buySetups.slice(0, 5).forEach((item) => {
      const lotCost = formatRupiah(item.lastClose * 100);
      const budgetTag = item.lastClose <= 3000 ? ' | <2Jt' : '';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)} · ${lotCost}/lot${budgetTag}) · Entry ${formatRupiah(item.entryMin)}-${formatRupiah(item.entryMax)} | CL ${formatRupiah(item.cutLoss)} | TP1 ${formatRupiah(item.tp1)} (R:R 1:${item.riskRewardRatio})`
      );
    });
  } else {
    lines.push('[6B] SETUP SWING DISIPLIN: Belum ada emiten lolos seluruh filter disiplin hari ini.');
  }

  lines.push('');
  lines.push(
    'Disclaimer: Probabilitas berbasis basis data historis & indikator teknikal. Wajib disiplin Cut Loss.'
  );
  return lines.join('\n');
}

export function buildIntraday5mAlertMessage(
  report: Omit<CronScanReport, 'notifications'>
): string | null {
  const staircases = (report.dayTradeCandidates ?? []).filter(
    (item) => item.isStaircase || item.setupType === 'STAIRCASE_VWAP'
  );
  const regularDayTrades = (report.dayTradeCandidates ?? []).filter(
    (item) => !item.isStaircase && item.setupType !== 'STAIRCASE_VWAP'
  );
  const silentAccumBsjp = report.bsjpCandidates.filter((item) => item.mode === 'AKUMULASI_DIAM');
  const preSurgeReady = (report.preSurgeRadar ?? []).filter((item) => item.grade === 'SIAP_SORE');
  const ipoExits = (report.ipoRadar?.exitAlerts ?? []).filter(
    (item) => item.tradingDay <= 30 || item.dangerScore >= 5
  );

  if (
    staircases.length === 0 &&
    regularDayTrades.length === 0 &&
    silentAccumBsjp.length === 0 &&
    preSurgeReady.length === 0 &&
    ipoExits.length === 0
  ) {
    return null; // Suppress noise on 5-minute pings when no live intraday trigger exists
  }

  const lines: string[] = [];
  lines.push(`PILAR IDX — PING 5-MENIT (RADAR AKUMULASI & TANGGA NAIK LIVE)`);
  lines.push(
    `Waktu: ${new Date(report.executedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`
  );
  if (report.ihsg) {
    const sign = report.ihsg.changePct >= 0 ? '+' : '';
    lines.push(`IHSG: ${report.ihsg.lastClose.toLocaleString('id-ID')} (${sign}${report.ihsg.changePct.toFixed(2)}%)`);
  }

  if (staircases.length > 0) {
    lines.push('');
    lines.push(`[TANGGA NAIK BERJENJANG 5-MENIT — SEBELUM ATH (${staircases.length})]:`);
    staircases.slice(0, 5).forEach((item) => {
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [Tangga ${item.staircaseSteps ?? 3}x · Ruang ARA +${(item.roomToAraPct ?? 0).toFixed(0)}%] · RVOL ${item.rvolIntraday.toFixed(1)}x | VWAP ${formatRupiah(item.vwap)} | TP1 ${formatRupiah(item.tp1)} | CL ${formatRupiah(item.cutLoss)}`
      );
    });
  }

  if (regularDayTrades.length > 0) {
    lines.push('');
    lines.push(`[DAY TRADER 5M BREAKOUT / PULLBACK VWAP (${regularDayTrades.length})]:`);
    regularDayTrades.slice(0, 4).forEach((item) => {
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${item.setupType === 'PULLBACK_VWAP' ? 'PULLBACK VWAP' : 'BREAKOUT AWAL'}] · RVOL ${item.rvolIntraday.toFixed(1)}x | TP1 ${formatRupiah(item.tp1)} | CL ${formatRupiah(item.cutLoss)}`
      );
    });
  }

  if (silentAccumBsjp.length > 0) {
    lines.push('');
    lines.push(`[AKUMULASI DIAM-DIAM (HARGA TENANG + VOLUME MELEDAK — ${silentAccumBsjp.length})]:`);
    silentAccumBsjp.slice(0, 4).forEach((item) => {
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastClose)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${item.grade}] · WR 6B ${item.winRateNextDayPct.toFixed(0)}% | TP1 ${formatRupiah(item.morningTp1)} | CL ${formatRupiah(item.morningCutLoss)}`
      );
    });
  }

  if (preSurgeReady.length > 0) {
    lines.push('');
    lines.push(`[RADAR PRA-LONJAKAN SORE — POLA 1 (VOLUME KERING & JENUH LANTAI — ${preSurgeReady.length})]:`);
    preSurgeReady.slice(0, 5).forEach((item) => {
      const patternTag =
        item.subPattern === 'VOLUME_DRY_UP'
          ? `VOL KERING -${item.dryUpPct}%`
          : `JENUH RSI ${item.rsi14}`;
      const soreTag =
        item.lastHourVolSharePct !== null ? ` · Vol Sore ${item.lastHourVolSharePct}%` : '';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${patternTag}${soreTag}] | Beli <=${formatRupiah(item.entryAreaMax)} | TP1 ${formatRupiah(item.tp1)} | CL ${formatRupiah(item.cutLoss)}`
      );
    });
  }

  if (ipoExits.length > 0) {
    lines.push('');
    lines.push(`[ALERT KELUAR IPO — DETEKSI DINI BANDAR KELUAR (${ipoExits.length})]:`);
    ipoExits.slice(0, 4).forEach((item) => {
      const tag = item.urgency === 'KELUAR_DARURAT' ? 'KELUAR DARURAT' : 'WASPADA DISTRIBUSI';
      const vsIpo =
        item.ipoPrice !== null && item.gainFromIpoPct !== null
          ? `vs IPO ${formatRupiah(item.ipoPrice)} (${item.gainFromIpoPct >= 0 ? '+' : ''}${item.gainFromIpoPct.toFixed(1)}%)`
          : '';
      const vsAth =
        item.athPrice !== null && item.drawdownFromAthPct !== null
          ? `${item.drawdownFromAthPct.toFixed(1)}% dr ATH ${formatRupiah(item.athPrice)}`
          : '';
      const ctx = [vsIpo, vsAth].filter(Boolean).join(' · ');
      const topTriggers =
        item.triggers.length > 0 ? item.triggers.slice(0, 2).join(' · ') : item.headline;
      lines.push(
        `- ${item.symbol} H+${item.tradingDay} (${formatRupiah(item.livePrice)}${ctx ? ` · ${ctx}` : ''}) [${tag} | Skor ${item.dangerScore}] | Trail ${formatRupiah(item.trailingStopPrice)}`
      );
      lines.push(`  Pemicu: ${topTriggers}`);
      if (item.actionPlan) {
        lines.push(`  Aksi Keluar: ${item.actionPlan}`);
      }
    });
  }

  lines.push('');
  lines.push('Wajib cek bid/offer & Broker Summary sebelum eksekusi. Disiplin CL tepat di bawah VWAP.');
  return lines.join('\n');
}

export function splitNotificationChunks(text: string, maxChars: number): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  // Reserve room for "[Bagian X/Y]\n" prefix when split into multiple messages
  const contentBudget = Math.max(400, maxChars - 28);
  const blocks = clean.split(/\n{2,}/);
  const rawChunks: string[] = [];
  let current = '';

  const flushCurrent = () => {
    if (current.trim().length > 0) {
      rawChunks.push(current.trim());
      current = '';
    }
  };

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock) continue;

    const candidate = current ? `${current}\n\n${trimmedBlock}` : trimmedBlock;
    if (candidate.length <= contentBudget) {
      current = candidate;
      continue;
    }

    flushCurrent();

    if (trimmedBlock.length <= contentBudget) {
      current = trimmedBlock;
      continue;
    }

    // Split oversized single section cleanly along line breaks
    const subLines = trimmedBlock.split('\n');
    for (const line of subLines) {
      if (line.length > contentBudget) {
        flushCurrent();
        for (let i = 0; i < line.length; i += contentBudget) {
          rawChunks.push(line.slice(i, i + contentBudget));
        }
        continue;
      }
      const lineCandidate = current ? `${current}\n${line}` : line;
      if (lineCandidate.length <= contentBudget) {
        current = lineCandidate;
      } else {
        flushCurrent();
        current = line;
      }
    }
  }
  flushCurrent();

  if (rawChunks.length <= 1) return rawChunks;
  return rawChunks.map(
    (chunk, idx) => `[Bagian ${idx + 1}/${rawChunks.length}]\n${chunk}`
  );
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function dispatchServerNotifications(text: string): Promise<{
  telegramSent: boolean;
  discordSent: boolean;
  telegramParts?: number;
  discordParts?: number;
  message?: string;
}> {
  let telegramSent = false;
  let discordSent = false;
  let telegramParts = 0;
  let discordParts = 0;
  const notes: string[] = [];

  const tgToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const tgChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (tgToken && tgChatId) {
    const tgChunks = splitNotificationChunks(text, 3850);
    let sentCount = 0;
    try {
      for (let i = 0; i < tgChunks.length; i++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6500);
        try {
          const tgRes = await fetch(
            `https://api.telegram.org/bot${encodeURIComponent(tgToken)}/sendMessage`,
            {
              method: 'POST',
              signal: controller.signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: tgChatId,
                text: tgChunks[i],
                disable_web_page_preview: true,
              }),
            }
          );
          if (tgRes.ok) {
            sentCount++;
          } else {
            notes.push(`Telegram HTTP ${tgRes.status} (bagian ${i + 1}/${tgChunks.length})`);
            break;
          }
        } finally {
          clearTimeout(timer);
        }
        if (i < tgChunks.length - 1) {
          await sleepMs(220);
        }
      }
      telegramParts = sentCount;
      telegramSent = sentCount > 0 && sentCount === tgChunks.length;
      if (telegramSent) {
        notes.push(
          tgChunks.length > 1
            ? `Telegram terkirim utuh (${tgChunks.length} bagian)`
            : 'Telegram terkirim'
        );
      }
    } catch {
      notes.push('Telegram gagal dihubungi');
    }
  }

  const discordUrl = process.env.DISCORD_WEBHOOK_URL?.trim();
  if (discordUrl && discordUrl.startsWith('https://discord.com/api/webhooks/')) {
    const dcChunks = splitNotificationChunks(text, 1850);
    let sentCount = 0;
    try {
      for (let i = 0; i < dcChunks.length; i++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6500);
        try {
          const dcRes = await fetch(discordUrl, {
            method: 'POST',
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              content: dcChunks[i],
            }),
          });
          if (dcRes.ok) {
            sentCount++;
          } else {
            notes.push(`Discord HTTP ${dcRes.status} (bagian ${i + 1}/${dcChunks.length})`);
            break;
          }
        } finally {
          clearTimeout(timer);
        }
        if (i < dcChunks.length - 1) {
          await sleepMs(250);
        }
      }
      discordParts = sentCount;
      discordSent = sentCount > 0 && sentCount === dcChunks.length;
      if (discordSent) {
        notes.push(
          dcChunks.length > 1
            ? `Discord terkirim utuh (${dcChunks.length} bagian)`
            : 'Discord terkirim'
        );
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
    telegramParts,
    discordParts,
    message: notes.length > 0 ? notes.join(' | ') : 'Notifikasi terkirim.',
  };
}

export async function executeCronScan(
  options: boolean | { mode?: 'full' | 'intraday'; forceDaily?: boolean } = true
): Promise<CronScanReport> {
  const mode = typeof options === 'boolean' ? 'full' : options.mode ?? 'full';
  // For 5-minute intraday pings, always refresh 5m bars live while reusing 3-min cache for daily/fundamentals so serverless never times out!
  const forceDaily =
    typeof options === 'boolean' ? options : options.forceDaily ?? mode === 'full';

  const wibHour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      hour12: false,
    }).format(new Date())
  );
  const isAfternoonWindow = wibHour >= 14 && wibHour <= 16;

  const [scan, ipoDiscovery, dayTradeScan, acqDiscovery, preSurgeDiscovery] = await Promise.all([
    scanIdxMarket({ forceRefresh: forceDaily }),
    discoverAndAnalyzeIpos(mode === 'full' && forceDaily).catch(() => null),
    scanIntradayDayTrade(true).catch(() => null),
    mode === 'full' ? discoverAcquisitionCandidates(forceDaily).catch(() => null) : Promise.resolve(null),
    mode === 'full' || isAfternoonWindow
      ? scanPreSurgeAfternoonRadar(mode === 'full' && forceDaily).catch(() => null)
      : Promise.resolve(null),
  ]);

  const stealthDiscovery =
    mode === 'full'
      ? await scanStealthBaseRadar(
          forceDaily,
          (acqDiscovery?.candidates ?? []).map((c) => c.symbol)
        ).catch(() => null)
      : null;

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
      if (a.bsjp.mode !== b.bsjp.mode) {
        const modeRank = { AKUMULASI_DIAM: 3, MOMENTUM: 2, REBOUND_PULLBACK: 1, TIDAK_LAYAK: 0 };
        return modeRank[b.bsjp.mode] - modeRank[a.bsjp.mode];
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
      if (a.multiBagger.fundamentalProfile !== b.multiBagger.fundamentalProfile) {
        const profRank = {
          SUPER_RUNNER_FUNDAMENTAL: 3,
          DATA_TERBATAS: 2,
          SPEKULATIF_POLA_MGLV: 1,
        };
        return (
          profRank[b.multiBagger.fundamentalProfile] - profRank[a.multiBagger.fundamentalProfile]
        );
      }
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
      fundamentalProfile: s.multiBagger.fundamentalProfile,
      score: s.multiBagger.score,
      totalSymptoms: s.multiBagger.totalSymptoms,
      upDownVolumeRatio15d: s.multiBagger.upDownVolumeRatio15d,
      pivotPrice: s.multiBagger.pivotPrice,
      ema20: Math.round(s.indicators.ema20),
      cutLoss: s.tradePlan.cutLoss,
      peRatio: s.multiBagger.peRatio,
      pbvRatio: s.multiBagger.pbvRatio,
      roePct: s.multiBagger.roePct,
      derRatio: s.multiBagger.derRatio,
      financialAuditSummary: s.multiBagger.financialAuditSummary,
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
    .slice(0, 8)
    .map((c) => ({
      symbol: c.symbol,
      lastPrice: c.lastPrice,
      changePct: c.changePct,
      grade: c.grade,
      setupType: c.setupType,
      isStaircase: c.isStaircase,
      staircaseSteps: c.staircaseSteps,
      roomToAraPct: c.roomToAraPct,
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
            ipoPrice: i.ipoPriceMax ?? i.ipoPriceMin ?? null,
            gainFromIpoPct: i.gainFromIpoPct ?? null,
            athPrice: i.athPrice ?? null,
            drawdownFromAthPct: i.drawdownFromAthPct ?? null,
            urgency: i.exitAlert?.urgency ?? 'WASPADA_DISTRIBUSI',
            dangerScore: i.exitAlert?.dangerScore ?? 0,
            headline: i.exitAlert?.headline ?? i.autoVerdictLabel,
            actionPlan: i.exitAlert?.actionPlan ?? '',
            trailingStopPrice: i.exitAlert?.trailingStopPrice ?? i.livePrice ?? 0,
            triggers: i.exitAlert?.triggers ?? [],
            brokerCheckReminder: i.exitAlert?.brokerCheckReminder ?? '',
          })),
          activeNewListings: ipoDiscovery.activeNewListings.map((i) => ({
            symbol: i.symbol,
            name: i.name,
            tradingDay: i.tradingDaysSinceIpo ?? 1,
            livePrice: i.livePrice ?? 0,
            gainFromIpoPct: i.gainFromIpoPct ?? null,
            autoVerdictLabel: i.autoVerdictLabel,
            autoDecisionSummary: i.autoDecisionSummary,
          })),
          upcomingIpos: ipoDiscovery.upcomingIpos.map((i) => ({
            symbol: i.symbol,
            name: i.name,
            priceRangeText: i.priceRangeText,
            ipoValueBillionIdr: i.ipoValueBillionIdr,
            estimatedAraPrice: i.estimatedAraPrice ?? null,
            araLimitPct: i.araLimitPct ?? null,
            autoVerdictLabel: i.autoVerdictLabel,
            autoDecisionSummary: i.autoDecisionSummary,
          })),
        }
      : undefined,
    acquisitionRadar: acqDiscovery
      ? acqDiscovery.candidates.slice(0, 10).map((a) => ({
          symbol: a.symbol,
          name: a.name,
          lastPrice: a.lastPrice,
          changePct: a.changePct,
          phase: a.phase,
          catalystType: a.catalystType,
          catalystLabel: a.catalystLabel,
          score: a.score,
          totalChecks: a.totalChecks,
          marketCapTrillionIdr: a.marketCapTrillionIdr,
          insiderPct: a.insiderPct,
          gainFrom52wLowPct: a.gainFrom52wLowPct,
          volExpansionRatio: a.volExpansionRatio,
          ema20: a.ema20,
          headline: a.headline,
          newsTitle: a.latestNews[0]?.title ?? '',
        }))
      : undefined,
    stealthBaseRadar: stealthDiscovery
      ? stealthDiscovery.candidates.slice(0, 14).map((s) => ({
          symbol: s.symbol,
          name: s.name,
          lastPrice: s.lastPrice,
          changePct: s.changePct,
          status: s.status,
          convictionStage: s.convictionStage,
          convictionLabel: s.convictionLabel,
          weeksInZone: s.weeksInZone,
          firstTriggerDate: s.firstTriggerDate,
          firstTriggerPrice: s.firstTriggerPrice,
          gainSinceFirstTriggerPct: s.gainSinceFirstTriggerPct,
          discoverySource: s.discoverySource,
          bucket: s.bucket,
          bucketLabel: s.bucketLabel,
          volSurge4wVs20w: s.volSurge4wVs20w,
          upDownVolRatio8w: s.upDownVolRatio8w,
          gainFrom52wLowPct: s.gainFrom52wLowPct,
          marketCapTrillionIdr: s.marketCapTrillionIdr,
          insiderPct: s.insiderPct,
          roePct: s.roePct,
          revenueGrowthPct: s.revenueGrowthPct,
          earningsGrowthPct: s.earningsGrowthPct,
          trailingStopWeeklyEma20: s.trailingStopWeeklyEma20,
          stage2Reason: s.stage2Reason,
        }))
      : undefined,
    preSurgeRadar: preSurgeDiscovery
      ? preSurgeDiscovery.candidates.slice(0, 10).map((p) => ({
          symbol: p.symbol,
          name: p.name,
          lastPrice: p.lastPrice,
          changePct: p.changePct,
          subPattern: p.subPattern,
          subPatternLabel: p.subPatternLabel,
          grade: p.grade,
          score: p.score,
          totalChecks: p.totalChecks,
          dryUpPct: p.dryUpPct,
          volRatio20d: p.volRatio20d,
          lastHourVolSharePct: p.lastHourVolSharePct,
          lastHourAction: p.lastHourAction,
          rsi14: p.rsi14,
          distToSupportPct: p.distToSupportPct,
          distToEma20Pct: p.distToEma20Pct,
          floorDays: p.floorDays,
          peRatio: p.peRatio,
          roePct: p.roePct,
          dividendYieldPct: p.dividendYieldPct,
          entryAreaMax: p.entryAreaMax,
          cutLoss: p.cutLoss,
          tp1: p.tp1,
          brokerChecklist: p.brokerChecklist,
        }))
      : undefined,
  };

  if (mode === 'intraday') {
    const intradayText = buildIntraday5mAlertMessage(baseReport);
    if (!intradayText) {
      return {
        ...baseReport,
        notifications: {
          telegramSent: false,
          discordSent: false,
          message: 'Ping 5-menit selesai: belum ada sinyal Tangga Naik 5m / Akumulasi Diam / IPO Exit (notifikasi ditahan agar tidak spam).',
        },
      };
    }
    const notifications = await dispatchServerNotifications(intradayText);
    return {
      ...baseReport,
      notifications,
    };
  }

  const text = buildAlertMessage(baseReport);
  const notifications = await dispatchServerNotifications(text);

  return {
    ...baseReport,
    notifications,
  };
}
