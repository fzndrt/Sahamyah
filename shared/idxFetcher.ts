import crypto from 'node:crypto';
import { discoverAcquisitionCandidates } from './idxAcquisitionRadar.ts';
import { scanIntradayDayTrade } from './idxDayTrade.ts';
import { scanDisclosureImpactRadar } from './idxDisclosureRadar.ts';
import { fetchSingleFundamental, fetchUniverseFundamentals } from './idxFundamentals.ts';
import { scanHundredXRadar } from './idxHundredXRadar.ts';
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
      timeoutMs: 4200,
    },
    {
      label: 'Yahoo Finance Q2 (Failover)',
      host: 'query2.finance.yahoo.com',
      range: '6mo',
      failover: true,
      timeoutMs: 4500,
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
      const msg = err instanceof Error ? err.message : '';
      // Hard 404 means symbol is delisted/unavailable — skip secondary failover to save serverless budget
      if (msg.includes('HTTP 404')) {
        break;
      }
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
  fundamentals?: StockFundamentals | null,
  ihsgContext?: {
    rsi5?: number | null;
    changePct?: number | null;
    distanceToEma20Pct?: number | null;
  } | null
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
  let activeIhsgRsi5 = ihsgContext?.rsi5;
  let activeIhsgChangePct = ihsgContext?.changePct;
  let activeIhsgDistEma20 = ihsgContext?.distanceToEma20Pct;
  let activeMacro = macroRadar;
  let activeFundamentals = fundamentals;

  if (
    ihsgRet === undefined ||
    activeIhsgRsi5 === undefined ||
    activeMacro === undefined ||
    activeFundamentals === undefined
  ) {
    const needIhsg = ihsgRet === undefined || activeIhsgRsi5 === undefined;
    const [ihsgRes, macroRes, fundRes] = await Promise.all([
      needIhsg
        ? fetchResilientOhlcv('^JKSE')
            .then((r) => analyzeIndex(r.candles, 'IHSG', 'Indeks Harga Saham Gabungan'))
            .catch(() => null)
        : Promise.resolve(null),
      activeMacro === undefined ? fetchMacroRadar(false).catch(() => null) : Promise.resolve(activeMacro),
      activeFundamentals === undefined
        ? fetchSingleFundamental(meta.yahooTicker).catch(() => null)
        : Promise.resolve(activeFundamentals),
    ]);
    if (needIhsg) {
      if (ihsgRet === undefined) {
        ihsgRet = ihsgRes?.return20dPct ?? null;
        activeRegime = ihsgRes?.regime ?? null;
      }
      if (activeIhsgRsi5 === undefined) {
        activeIhsgRsi5 = ihsgRes?.rsi5 ?? null;
        activeIhsgChangePct = ihsgRes?.changePct ?? null;
        activeIhsgDistEma20 = ihsgRes?.distanceToEma20Pct ?? null;
      }
    }
    activeMacro = macroRes;
    activeFundamentals = fundRes;
  }

  const fetched = await fetchResilientOhlcv(meta.yahooTicker);
  const analysis = analyzeStock(meta.symbol, meta.yahooTicker, meta.name, meta.sector, fetched.candles, {
    ihsgReturn20dPct: ihsgRet,
    ihsgRegime: activeRegime ?? null,
    ihsgRsi5: activeIhsgRsi5 ?? null,
    ihsgChangePct: activeIhsgChangePct ?? null,
    ihsgDistanceToEma20Pct: activeIhsgDistEma20 ?? null,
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
  const ihsgCtx = {
    rsi5: ihsg?.rsi5 ?? null,
    changePct: ihsg?.changePct ?? null,
    distanceToEma20Pct: ihsg?.distanceToEma20Pct ?? null,
  };
  const settled = await runInBatches(requestedSymbols, 14, async (symbol) => {
    return await fetchSingleStockAnalysis(
      symbol,
      options?.forceRefresh,
      ihsg?.return20dPct ?? null,
      macroRadar,
      ihsg?.regime ?? null,
      fundamentalsMap.get(`${symbol}.JK`) ?? null,
      ihsgCtx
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
      validated1to4dCount: stocks.filter((s) => s.validated1to4d.qualified).length,
      validated1to4dWatchCount: stocks.filter((s) => s.validated1to4d.grade === 'PANTAU_DEKAT').length,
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

function cleanEnvSecret(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
    (val.startsWith("'") && val.endsWith("'") && val.length >= 2)
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function normalizeTelegramBotToken(raw: string | undefined): string {
  const cleaned = cleanEnvSecret(raw);
  return cleaned.replace(/^bot(?=\d+:)/i, '');
}

export function verifyCronAuthorization(headers: Record<string, string | string[] | undefined>): boolean {
  const configuredSecret = cleanEnvSecret(process.env.CRON_SECRET);
  if (!configuredSecret) {
    return true;
  }

  const rawAuth = Array.isArray(headers.authorization)
    ? headers.authorization[0]
    : headers.authorization;
  const rawCustom = Array.isArray(headers['x-cron-secret'])
    ? headers['x-cron-secret'][0]
    : headers['x-cron-secret'];

  const bearerMatch = rawAuth?.match(/^Bearer\s+(.+)$/i);
  const bearerToken = bearerMatch ? cleanEnvSecret(bearerMatch[1]) : '';
  const candidate = bearerToken || cleanEnvSecret(rawCustom) || '';

  if (!candidate) return false;

  const expectedBuf = Buffer.from(configuredSecret, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');
  if (expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

export function getNotificationConfigStatus() {
  const tgToken = normalizeTelegramBotToken(process.env.TELEGRAM_BOT_TOKEN);
  const tgChatId = cleanEnvSecret(process.env.TELEGRAM_CHAT_ID);
  const tgTokenValid = isValidTelegramBotToken(tgToken);
  const discordUrl = cleanEnvSecret(process.env.DISCORD_WEBHOOK_URL);
  const discordValid = isAllowedDiscordWebhookUrl(discordUrl);

  return {
    cronSecretConfigured: Boolean(cleanEnvSecret(process.env.CRON_SECRET)),
    telegramConfigured: Boolean(tgToken && tgChatId && tgTokenValid),
    telegramBotTokenSet: Boolean(tgToken),
    telegramBotTokenValid: tgTokenValid,
    telegramChatIdSet: Boolean(tgChatId),
    discordConfigured: discordValid,
    discordWebhookSet: Boolean(discordUrl),
  };
}

function formatRupiah(value: number): string {
  return `Rp ${Math.round(value).toLocaleString('id-ID')}`;
}

function deriveAlertRegime(report: Omit<CronScanReport, 'notifications'>): {
  label: string;
  isDefensive: boolean;
  minProb: number;
  sizeNote: string;
} {
  const ihsg = report.ihsg;
  const macro = report.macroRadar;
  const isDefensive =
    Boolean(ihsg && (ihsg.regime === 'Bearish' || ihsg.changePct <= -0.9)) ||
    Boolean(ihsg && ihsg.changePct <= -0.45 && macro?.foreignFlowEnvironment === 'TERTEKAN');
  const isAggressive =
    Boolean(ihsg && ihsg.regime === 'Bullish' && ihsg.changePct >= -0.25) &&
    macro?.foreignFlowEnvironment !== 'TERTEKAN';

  if (isDefensive) {
    return {
      label: 'DEFENSIF — POTONG LOT 50% / TAHAN CASH',
      isDefensive: true,
      minProb: 68,
      sizeNote: 'Pasar tertekan: hanya masuk Prob >=68% & potong porsi 50%.',
    };
  }
  if (isAggressive) {
    return {
      label: 'AGRESIF TERUKUR (Porsi Normal 100%)',
      isDefensive: false,
      minProb: 60,
      sizeNote: 'Tren IHSG mendukung: porsi normal sesuai batas spesies saham.',
    };
  }
  return {
    label: 'SELEKTIF (Porsi 75%)',
    isDefensive: false,
    minProb: 64,
    sizeNote: 'Pasar campuran: fokus Prob >=64% & cek akumulasi Top 3 Broker.',
  };
}

export function buildAlertMessage(report: Omit<CronScanReport, 'notifications'>): string {
  const regime = deriveAlertRegime(report);
  const lines: string[] = [];
  lines.push(`PILAR IDX — Ringkasan Sinyal Akurasi Tinggi BEI`);
  lines.push(
    `Waktu: ${new Date(report.executedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`
  );

  if (report.ihsg) {
    const sign = report.ihsg.changePct >= 0 ? '+' : '';
    lines.push(
      `IHSG: ${report.ihsg.lastClose.toLocaleString('id-ID')} (${sign}${report.ihsg.changePct.toFixed(2)}%) · ${report.ihsg.regime}${
        report.macroRadar ? ` | Makro/Asing: ${report.macroRadar.foreignFlowEnvironment}` : ''
      }`
    );
  }
  lines.push(`MODE PASAR: ${regime.label}`);

  // =========================================================================
  // [1] RADAR ROKET BANGUN (POLA MGLV / PACK / CBRE — JUDUL TERSENDIRI)
  // =========================================================================
  const rocketPicks = (report.preSurgeRadar ?? [])
    .filter(
      (item) =>
        item.subPattern === 'ROKET_BANGUN' &&
        item.score >= 4 &&
        item.backtestQuality !== 'RAWAN_FAKEOUT' &&
        (item.insidersPct === null || item.insidersPct === undefined || item.insidersPct >= 50 || item.grade === 'SIAP_SORE')
    )
    .slice(0, 3);

  lines.push('');
  lines.push(`[1] RADAR ROKET BANGUN (POLA MGLV / PACK / CBRE — ${rocketPicks.length}):`);
  if (rocketPicks.length > 0) {
    rocketPicks.forEach((item) => {
      const lotCost = formatRupiah(item.lastPrice * 100);
      const dayTag = `H+${item.rocketDaysSinceAwakening ?? 0}`;
      const volTag = `Vol ${item.rocketAwakeningVolX ?? item.volRatio20d}x`;
      const insiderTag =
        item.insidersPct !== null && item.insidersPct !== undefined
          ? ` · Insider ${item.insidersPct.toFixed(0)}%`
          : '';
      const statusTag = item.grade === 'SIAP_SORE' ? 'SIAP' : 'PANTAU';
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)} · ${lotCost}/lot, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${statusTag} ${dayTag} · ${volTag}${insiderTag} · Skor ${item.score}/${item.totalChecks}] | TP1 ${formatRupiah(item.tp1)} (+12%) | CL ${formatRupiah(item.cutLoss)}`
      );
    });
    lines.push(
      '  Strategi Asimetris: WAJIB porsi kecil (maks 5% modal), CL disiplin di bawah lantai bangun, jual 30% di TP1 (+12%), kawal sisa 70% pakai Trailing EMA10/EMA20.'
    );
  } else {
    lines.push('- Belum ada saham tidur bangun dengan DNA roket (Vol >=3x + Insider >=50% + tahan Low) saat ini.');
  }

  // =========================================================================
  // [2] PELUANG NAIK 1–2 HARI (PROBABILITAS TINGGI — SAHAM LIKUID AKTIF)
  // =========================================================================
  interface ShortTermPick {
    symbol: string;
    price: number;
    changePct: number;
    priority: number;
    tag: string;
    detail: string;
    tp1: number;
    cutLoss: number;
  }
  const shortTermMap = new Map<string, ShortTermPick>();
  const upsertShortTerm = (pick: ShortTermPick) => {
    const prev = shortTermMap.get(pick.symbol);
    if (!prev || pick.priority > prev.priority) {
      shortTermMap.set(pick.symbol, pick);
    }
  };

  // 2a. Live 5m Staircase / High-RVOL Breakout (hanya yang benar-benar menyala RVOL >= 1.8x, atau >= 2.2x saat Defensif)
  const minRvol5m = regime.isDefensive ? 2.2 : 1.8;
  for (const item of report.dayTradeCandidates ?? []) {
    if (item.rvolIntraday < minRvol5m) continue;
    const isStair = item.isStaircase || item.setupType === 'STAIRCASE_VWAP';
    upsertShortTerm({
      symbol: item.symbol,
      price: item.lastPrice,
      changePct: item.changePct,
      priority: isStair ? 96 : 88,
      tag: isStair ? `TANGGA 5M (${item.staircaseSteps ?? 3}x)` : 'BREAKOUT 5M LIVE',
      detail: `RVOL ${item.rvolIntraday.toFixed(1)}x · VWAP ${formatRupiah(item.vwap)} (${item.distToVwapPct >= 0 ? '+' : ''}${item.distToVwapPct.toFixed(1)}%)`,
      tp1: item.tp1,
      cutLoss: item.cutLoss,
    });
  }

  // 2b. Live Ignition 1-2 Hari, Eskalasi Breakout (RATU/MGLV), Reversal Sapu Lantai (IDEA), Simpati Grup (RATU->RAJA), Kerek Pelan (DEWI), & Jenuh/Dry-Up (ANTI-FAKEOUT & PROBABILITY GATED)
  let eskalasiAdded = 0;
  let sapuAdded = 0;
  let simpatiAdded = 0;
  let kerekAdded = 0;
  let jenuhAdded = 0;
  let dryUpAdded = 0;
  for (const item of report.preSurgeRadar ?? []) {
    if (item.subPattern === 'ROKET_BANGUN') continue; // Sudah masuk judul khusus [1] RADAR ROKET BANGUN
    if (
      item.subPattern === 'ALARM_DISTRIBUSI' ||
      item.distributionStatus === 'SIAP_JUAL_DISTRIBUSI'
    ) {
      continue; // DILARANG masuk daftar beli — otomatis masuk blok [5] ALARM JUAL DISTRIBUSI
    }
    if (item.backtestQuality === 'RAWAN_FAKEOUT') continue;
    const prob = item.winProbabilityPct ?? 60;
    const isStrongSimpati =
      item.subPattern === 'SIMPATI_GRUP' &&
      item.score >= 4 &&
      prob >= Math.max(58, regime.minProb - 4);
    if (item.grade !== 'SIAP_SORE' && !isStrongSimpati) continue;
    if (!isStrongSimpati && prob < regime.minProb) continue;

    const btText =
      (item.backtestSampleCount ?? 0) >= 3 && item.backtestWinRate2dPct !== undefined
        ? ` · BT 1Th ${item.backtestWinRate2dPct}% (n=${item.backtestSampleCount})`
        : '';
    const allocText = item.maxAllocationPct
      ? ` · Porsi <=${Math.max(3, Math.round(item.maxAllocationPct * (regime.isDefensive ? 0.5 : 1)))}%`
      : '';
    const speciesShort = item.speciesLabel ? ` · ${item.speciesLabel}` : '';

    if (item.subPattern === 'ESKALASI_BREAKOUT' && eskalasiAdded < 3) {
      eskalasiAdded++;
      const streakTxt = item.greenStreakDays ? `${item.greenStreakDays}H Hijau · ` : '';
      upsertShortTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        changePct: item.changePct,
        priority: 94 + Math.round(prob / 5),
        tag: `ESKALASI BREAKOUT · Prob ${prob}%`,
        detail: `${streakTxt}Vol ${item.volRatio20d.toFixed(1)}x${btText}${allocText}`,
        tp1: item.tp1,
        cutLoss: item.cutLoss,
      });
    } else if (item.subPattern === 'REVERSAL_SAPU_LANTAI' && sapuAdded < 2) {
      sapuAdded++;
      upsertShortTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        changePct: item.changePct,
        priority: 92 + Math.round(prob / 5),
        tag: `REVERSAL SAPU LANTAI · Prob ${prob}%`,
        detail: `Vol ${item.volRatio20d.toFixed(1)}x · RSI ${item.rsi14}${btText}${allocText}`,
        tp1: item.tp1,
        cutLoss: item.cutLoss,
      });
    } else if (item.subPattern === 'SIMPATI_GRUP' && simpatiAdded < 2) {
      simpatiAdded++;
      const leaderTxt = item.sympathyLeaderSymbol
        ? `${item.sympathyLeaderSymbol} ${(item.sympathyLeaderChangePct ?? 0) >= 0 ? '+' : ''}${(item.sympathyLeaderChangePct ?? 0).toFixed(1)}%`
        : 'Leader Breakout';
      upsertShortTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        changePct: item.changePct,
        priority: 91 + Math.round(prob / 6),
        tag: `SIMPATI GRUP (${leaderTxt}) · Prob ${prob}%`,
        detail: `${item.sympathyGroupName ?? 'Grup'} · +${item.distToSupportPct.toFixed(1)}% Supp · Dry-Up -${item.dryUpPct}%${allocText}`,
        tp1: item.tp1,
        cutLoss: item.cutLoss,
      });
    } else if (item.subPattern === 'IGNITION_1_2H') {
      upsertShortTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        changePct: item.changePct,
        priority: 90 + Math.round(prob / 5),
        tag: `MENYALA 1–2H · Prob ${prob}%`,
        detail: `Vol ${item.volRatio20d.toFixed(1)}x${btText}${speciesShort}${allocText}`,
        tp1: item.tp1,
        cutLoss: item.cutLoss,
      });
    } else if (
      item.subPattern === 'KEREK_PELAN' &&
      item.score >= 4 &&
      kerekAdded < 2
    ) {
      kerekAdded++;
      const insiderPart =
        item.insidersPct !== null && item.insidersPct !== undefined
          ? `Insider ${item.insidersPct.toFixed(0)}% · `
          : '';
      const cautionPart = item.distributionStatus === 'WASPADA_CHURNING' ? 'WASPADA Valuasi/Vol · ' : '';
      const sellFloor = item.sellTriggerPrice ?? item.cutLoss;
      upsertShortTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        changePct: item.changePct,
        priority: 89 + Math.round(prob / 6),
        tag: `KEREK PELAN (DEWI) · Kunci ${item.clvHighCount10d ?? 0}/10H · Prob ${prob}%`,
        detail: `${cautionPart}${insiderPart}Jual jika < ${formatRupiah(sellFloor)}${allocText}`,
        tp1: item.tp1,
        cutLoss: sellFloor,
      });
    } else if (item.subPattern === 'JENUH_TAMPUNG_SORE' && item.score >= 4 && jenuhAdded < 2) {
      jenuhAdded++;
      const dojiTag = item.dryUpPct >= 80 && item.changePct >= -1.0 ? 'DOJI REM LANTAI' : 'JENUH LANTAI';
      upsertShortTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        changePct: item.changePct,
        priority: 82 + Math.round(prob / 6),
        tag: `${dojiTag} · Prob ${prob}%`,
        detail: `RSI ${item.rsi14} (+${item.distToSupportPct.toFixed(1)}% Supp · Dry -${item.dryUpPct}%)${btText}${allocText}`,
        tp1: item.tp1,
        cutLoss: item.cutLoss,
      });
    } else if (item.subPattern === 'VOLUME_DRY_UP' && item.score === 5 && dryUpAdded < 2) {
      dryUpAdded++;
      upsertShortTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        changePct: item.changePct,
        priority: 76 + Math.round(prob / 8),
        tag: `VOL KERING -${item.dryUpPct}% · Prob ${prob}%`,
        detail: `Lantai ${item.floorDays}H${btText}${allocText}`,
        tp1: item.tp1,
        cutLoss: item.cutLoss,
      });
    }
  }

  // 2c. BSJP PRIORITAS (ketat: WR >= 65% dan Morning Fade <= 35% saja)
  for (const item of report.bsjpCandidates) {
    if (item.grade !== 'PRIORITAS' || item.winRateNextDayPct < 65 || item.morningFadeRatePct > 35) {
      continue;
    }
    const modeTag =
      item.mode === 'AKUMULASI_DIAM'
        ? 'BSJP AKUMULASI DIAM'
        : item.mode === 'REBOUND_PULLBACK'
          ? 'BSJP REBOUND'
          : 'BSJP MOMENTUM';
    upsertShortTerm({
      symbol: item.symbol,
      price: item.lastClose,
      changePct: item.changePct,
      priority: 90,
      tag: modeTag,
      detail: `WR 6B ${item.winRateNextDayPct.toFixed(0)}% · Fade ${item.morningFadeRatePct.toFixed(0)}%`,
      tp1: item.morningTp1,
      cutLoss: item.morningCutLoss,
    });
  }

  // 2d. Setup Swing Disiplin terketat (hanya R:R >= 2 & CMF > 0.05 & risiko rendah)
  let swingAdded = 0;
  for (const item of report.buySetups) {
    if (swingAdded >= 2) break;
    if (item.manipulationRisk !== 'RENDAH' || item.riskRewardRatio < 2 || item.cmf20 < 0.05) {
      continue;
    }
    swingAdded++;
    upsertShortTerm({
      symbol: item.symbol,
      price: item.lastClose,
      changePct: item.changePct,
      priority: 78,
      tag: 'SWING DISIPLIN',
      detail: `CMF +${item.cmf20.toFixed(2)} · R:R 1:${item.riskRewardRatio}`,
      tp1: item.tp1,
      cutLoss: item.cutLoss,
    });
  }

  const shortTermPicks = Array.from(shortTermMap.values())
    .sort((a, b) => b.priority - a.priority)
    .slice(0, 8);

  lines.push('');
  lines.push(`[2] PELUANG NAIK 1–2 HARI (PROBABILITAS TINGGI — ${shortTermPicks.length}):`);
  if (shortTermPicks.length > 0) {
    shortTermPicks.forEach((p) => {
      const lotCost = formatRupiah(p.price * 100);
      const budgetTag = p.price <= 3000 ? ' | <2Jt' : '';
      lines.push(
        `- ${p.symbol} (${formatRupiah(p.price)} · ${lotCost}/lot, ${p.changePct >= 0 ? '+' : ''}${p.changePct.toFixed(1)}%) [${p.tag}${budgetTag}] · ${p.detail} | TP1 ${formatRupiah(p.tp1)} | CL ${formatRupiah(p.cutLoss)}`
      );
    });
    lines.push('  Eksekusi: Cek Broker Summary & bid/offer dulu, ambil untung bertahap di TP1, disiplin CL ketat.');
  } else {
    lines.push('- Belum ada kandidat probabilitas tinggi 1–2 hari saat ini (lebih aman tahan cash).');
  }

  // =========================================================================
  // [2B] KATALIS KETERBUKAAN INFORMASI — PENGGEREK HARGA (TERSARING OTOMATIS)
  // =========================================================================
  const disclosureDrivers = (report.disclosureCatalysts ?? [])
    .filter((d) => d.verdict === 'KATALIS_PENGGEREK')
    .slice(0, 5);
  lines.push('');
  lines.push(`[2B] KATALIS KETERBUKAAN INFORMASI — PENGGEREK HARGA (${disclosureDrivers.length}):`);
  if (disclosureDrivers.length > 0) {
    disclosureDrivers.forEach((d) => {
      const lotCost = formatRupiah(d.lastPrice * 100);
      const budgetTag = d.lastPrice <= 3000 ? ' | <2Jt' : '';
      const txPart = d.transactionValueText
        ? d.txToMarketCapPct !== null
          ? ` · Nilai ${d.transactionValueText} (${d.txToMarketCapPct}% MCap)`
          : ` · Nilai ${d.transactionValueText}`
        : '';
      const gapPart =
        d.exerciseOrTenderPrice !== null && d.priceGapVsMarketPct !== null
          ? ` · Harga Patokan ${formatRupiah(d.exerciseOrTenderPrice)} (${d.priceGapVsMarketPct >= 0 ? '+' : ''}${d.priceGapVsMarketPct}%)`
          : '';
      const uopPart =
        d.useOfProceeds === 'EKSPANSI_PRODUKTIF' ? ' · Dana: Ekspansi Aset' : '';
      const partyPart = d.counterparty ? ` · ${d.counterparty}` : '';
      const pricedTag =
        d.pricedInStatus === 'BELUM_PRICED_IN'
          ? `Belum Priced-In (5H ${d.ret5dPct >= 0 ? '+' : ''}${d.ret5dPct}%)`
          : d.pricedInStatus === 'RAWAN_SELL_ON_NEWS'
            ? `WASPADA Sell on News (5H +${d.ret5dPct}%)`
            : `5H ${d.ret5dPct >= 0 ? '+' : ''}${d.ret5dPct}%`;
      lines.push(
        `- ${d.symbol} (${formatRupiah(d.lastPrice)} · ${lotCost}/lot, ${d.changePct >= 0 ? '+' : ''}${d.changePct.toFixed(1)}%) [${d.categoryLabel} · Skor ${d.impactScore}/100${budgetTag}]${txPart}${gapPart}${uopPart}${partyPart} · ${pricedTag}`
      );
    });
    lines.push('  Filter Ketat: Hanya keterbukaan berdampak besar (>20% MCap, MTO/Buyback di atas pasar, atau RI ekspansi aset); dokumen rutin & RI bayar utang otomatis dibuang.');
  } else {
    lines.push('- Belum ada keterbukaan informasi baru berdampak tinggi (penggerek harga) yang lolos saringan ketat saat ini.');
  }

  // =========================================================================
  // [3] JANGKA PANJANG — FUNDAMENTAL & BACKDOOR (DISATUKAN & DEDUPLIKASI)
  // =========================================================================
  interface LongTermPick {
    symbol: string;
    price: number;
    category: 'FUNDAMENTAL' | 'BACKDOOR';
    priority: number;
    badges: string[];
    metrics: string;
    trailStop: number | null;
  }
  const longTermMap = new Map<string, LongTermPick>();
  const mergeLongTerm = (pick: LongTermPick) => {
    const existing = longTermMap.get(pick.symbol);
    if (!existing) {
      longTermMap.set(pick.symbol, pick);
      return;
    }
    const mergedBadges = Array.from(new Set([...existing.badges, ...pick.badges]));
    longTermMap.set(pick.symbol, {
      ...existing,
      priority: Math.max(existing.priority, pick.priority) + 8, // Boost multi-radar confirmation
      badges: mergedBadges,
      metrics: existing.metrics.length >= pick.metrics.length ? existing.metrics : pick.metrics,
      trailStop: existing.trailStop ?? pick.trailStop,
    });
  };

  // 2a. Value Buffett (hanya BELI_DISKON skor >= 6/7 agar tidak membanjiri alert)
  for (const item of report.buffettCandidates ?? []) {
    if (item.score < 6) continue;
    mergeLongTerm({
      symbol: item.symbol,
      price: item.lastClose,
      category: 'FUNDAMENTAL',
      priority: 85 + item.score * 2 + Math.min((item.marginOfSafetyPct ?? 0) / 10, 5),
      badges: [`Value ${item.score}/${item.totalPillars}`],
      metrics: `PER ${item.peRatio?.toFixed(1) ?? '-'}x · ROE ${item.roePct?.toFixed(0) ?? '-'}% · Div ${item.dividendYieldPct?.toFixed(1) ?? '0'}% · MoS ${item.marginOfSafetyPct?.toFixed(0) ?? '-'}%`,
      trailStop: null,
    });
  }

  // 2b. Multi-Bagger Fundamental (hanya SUPER_RUNNER_FUNDAMENTAL, bukan spekulatif lemah)
  for (const item of report.multiBaggerCandidates) {
    if (item.fundamentalProfile !== 'SUPER_RUNNER_FUNDAMENTAL') continue;
    mergeLongTerm({
      symbol: item.symbol,
      price: item.lastClose,
      category: 'FUNDAMENTAL',
      priority: item.stage === 'SIAP_BREAKOUT' ? 92 : 84,
      badges: [item.stage === 'SIAP_BREAKOUT' ? 'Multi-Bagger Breakout' : 'Multi-Bagger Base'],
      metrics: `PER ${item.peRatio?.toFixed(1) ?? '-'}x · ROE ${item.roePct?.toFixed(0) ?? '-'}% · Vol N/T ${item.upDownVolumeRatio15d}x`,
      trailStop: item.ema20,
    });
  }

  // 2c. Stealth Base Mingguan (hanya arah sudah teruji >= 2 minggu: ARAH_JELAS atau TERKONFIRMASI_BERTAHAN)
  for (const item of report.stealthBaseRadar ?? []) {
    if (
      item.convictionStage !== 'SIAP_EKSEKUSI_ARAH_JELAS' &&
      item.convictionStage !== 'TERKONFIRMASI_BERTAHAN'
    ) {
      continue;
    }
    if (item.bucket === 'COMPOUNDER_FUNDAMENTAL') {
      mergeLongTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        category: 'FUNDAMENTAL',
        priority: item.convictionStage === 'SIAP_EKSEKUSI_ARAH_JELAS' ? 95 : 86,
        badges: [`Compounder ${item.weeksInZone}M`],
        metrics: `ROE ${item.roePct?.toFixed(0) ?? '-'}% · Vol 4M ${item.volSurge4wVs20w}x · U/D ${item.upDownVolRatio8w}x`,
        trailStop: item.trailingStopWeeklyEma20,
      });
    } else if (item.bucket === 'BACKDOOR_CANGKANG') {
      const shellTag = item.discoverySource === 'AUTO_SHELL_BEI' ? 'Pra-Berita' : 'Cangkang';
      mergeLongTerm({
        symbol: item.symbol,
        price: item.lastPrice,
        category: 'BACKDOOR',
        priority: item.convictionStage === 'SIAP_EKSEKUSI_ARAH_JELAS' ? 93 : 84,
        badges: [`${shellTag} ${item.weeksInZone}M`],
        metrics: `MCap ${item.marketCapTrillionIdr !== null ? `Rp ${item.marketCapTrillionIdr}T` : 'Kecil'} · Vol 4M ${item.volSurge4wVs20w}x · U/D ${item.upDownVolRatio8w}x`,
        trailStop: item.trailingStopWeeklyEma20,
      });
    }
  }

  // 2d. Calon Berjilid — Pola PANI (Pengendali Besar & Base-on-Base Jilid 2/3) — dipisah ke sub-judul tersendiri [3B]
  const paniWaveOrder: Record<string, number> = {
    JILID_2_BASE_ON_BASE: 3,
    JILID_1_PENGENDALI_MASUK: 2,
    JILID_3_EKSPANSI_ASET: 1,
  };
  const paniMultiWavePicks = (report.acquisitionRadar ?? [])
    .filter((item) => item.isMultiWavePaniCandidate)
    .sort((a, b) => {
      const wDiff =
        (paniWaveOrder[b.multiWaveStage ?? ''] ?? 0) -
        (paniWaveOrder[a.multiWaveStage ?? ''] ?? 0);
      if (wDiff !== 0) return wDiff;
      return (b.paniScore ?? 0) - (a.paniScore ?? 0);
    })
    .slice(0, 4);
  const paniSymbols = new Set(paniMultiWavePicks.map((p) => p.symbol));

  // 2e. Akuisisi / Backdoor Korporasi Umum (hanya FASE_AWAL_AKUMULASI atau FASE_KONFIRMASI_TREN, tanpa duplikasi [3B])
  for (const item of report.acquisitionRadar ?? []) {
    if (paniSymbols.has(item.symbol)) continue;
    if (item.phase !== 'FASE_AWAL_AKUMULASI' && item.phase !== 'FASE_KONFIRMASI_TREN') continue;
    mergeLongTerm({
      symbol: item.symbol,
      price: item.lastPrice,
      category: 'BACKDOOR',
      priority: item.phase === 'FASE_AWAL_AKUMULASI' ? 91 : 85,
      badges: [item.catalystLabel],
      metrics: `MCap ${item.marketCapTrillionIdr !== null ? `Rp ${item.marketCapTrillionIdr}T` : 'N/A'} · Insider ${item.insiderPct !== null ? `${item.insiderPct}%` : 'N/A'} · +${item.gainFrom52wLowPct.toFixed(0)}% dr 52W Low`,
      trailStop: item.ema20,
    });
  }

  const allLongTerm = Array.from(longTermMap.values()).sort((a, b) => b.priority - a.priority);
  const topFundamental = allLongTerm.filter((x) => x.category === 'FUNDAMENTAL').slice(0, 4);
  const topBackdoor = allLongTerm.filter((x) => x.category === 'BACKDOOR').slice(0, 3);
  const combinedLongTerm = [...topFundamental, ...topBackdoor];

  lines.push('');
  lines.push(`[3] JANGKA PANJANG — FUNDAMENTAL & BACKDOOR (${combinedLongTerm.length}):`);
  if (combinedLongTerm.length > 0) {
    combinedLongTerm.forEach((item) => {
      const lotCost = formatRupiah(item.price * 100);
      const budgetTag = item.price <= 3000 ? ' | <2Jt' : '';
      const trailText = item.trailStop ? ` | Trail EMA20 ${formatRupiah(item.trailStop)}` : '';
      lines.push(
        `- [${item.category}] ${item.symbol} (${formatRupiah(item.price)} · ${lotCost}/lot${budgetTag}) · ${item.badges.join(' + ')} · ${item.metrics}${trailText}`
      );
    });
    lines.push('  Strategi: Cicil bertahap (3 termin). Porsi utama di [FUNDAMENTAL], porsi kecil terukur di [BACKDOOR] dengan trailing EMA20.');
  } else {
    lines.push('- Belum ada emiten jangka panjang fundamental/backdoor terkonfirmasi minggu ini.');
  }

  // =========================================================================
  // [3B] SUB-JUDUL KHUSUS: CALON BERJILID — POLA PANI (KONGLOMERAT & JILID 2)
  // =========================================================================
  lines.push('');
  lines.push(`[3B] CALON BERJILID — POLA PANI (PENGENDALI BESAR & JILID 2) (${paniMultiWavePicks.length}):`);
  if (paniMultiWavePicks.length > 0) {
    paniMultiWavePicks.forEach((item) => {
      const lotCost = formatRupiah(item.lastPrice * 100);
      const budgetTag = item.lastPrice <= 3000 ? ' | <2Jt' : '';
      const waveShort =
        item.multiWaveStage === 'JILID_2_BASE_ON_BASE'
          ? 'Jilid 2 Base-on-Base'
          : item.multiWaveStage === 'JILID_3_EKSPANSI_ASET'
            ? 'Jilid 3 Ekspansi Aset'
            : 'Jilid 1 Pengendali Masuk';
      const groupTag = item.conglomerateGroup ? ` · ${item.conglomerateGroup}` : '';
      const injTag = item.hasAssetInjectionCycle ? ' · Injeksi/RI' : '';
      const insiderTag =
        item.insiderPct !== null ? ` · Insider ${item.insiderPct.toFixed(0)}%` : '';
      const emaW = item.weeklyEma20 ?? item.ema20;
      const weeksW = item.weeksAboveWeeklyEma20 ?? 0;
      lines.push(
        `- ${item.symbol} (${formatRupiah(item.lastPrice)} · ${lotCost}/lot${budgetTag}) [${waveShort}${groupTag} · Skor PANI ${item.paniScore ?? 3}/5]${injTag}${insiderTag} · ${weeksW}M > EMA20W | Trail EMA20W ${formatRupiah(emaW)}`
      );
    });
    lines.push('  Strategi Berjilid: Cicil saat Base-on-Base tenang di dekat EMA20 Mingguan, kawal antar-jilid dengan Trailing Stop EMA20 Mingguan.');
  } else {
    lines.push('- Belum ada calon berjilid Pola PANI (pengendali besar / base-on-base Jilid 2) terkonfirmasi saat ini.');
  }

  // =========================================================================
  // [3C] RADAR PEMBURU 100X — DNA ILMIAH & PANTAUAN MULTI-HARI ANTI-FOMO
  // =========================================================================
  const hundredXBySym = new Map((report.hundredXRadar ?? []).map((h) => [h.symbol, h]));
  const hundredXPicks = (report.hundredXRadar ?? [])
    .filter(
      (h) =>
        h.verdict === 'KANDIDAT_EMAS_100X' ||
        h.verdict === 'RADAR_DINI_100X' ||
        h.dnaScientificPassed
    )
    .sort((a, b) => {
      const rank = (s?: string) =>
        s === 'TREN_PANJANG_TERKONFIRMASI'
          ? 4
          : s === 'UJI_KONSISTENSI'
            ? 3
            : s === 'DETEKSI_AWAL'
              ? 2
              : 1;
      const dRank = rank(b.multiDayStatus) - rank(a.multiDayStatus);
      if (dRank !== 0) return dRank;
      return b.score100x - a.score100x;
    })
    .slice(0, 5);
  lines.push('');
  lines.push(
    `[3C] RADAR PEMBURU 100X — DNA MULTI-BAGGER & PANTAUAN MULTI-HARI (${hundredXPicks.length}):`
  );
  if (hundredXPicks.length > 0) {
    hundredXPicks.forEach((h) => {
      const lotCost = formatRupiah(h.lastPrice * 100);
      const budgetTag = h.lastPrice <= 3000 ? ' | <2Jt' : '';
      const dnaPrefix = h.dnaScientificPassed
        ? h.hasKbliOrSectorPivot
          ? 'DNA 100X · KBLI/PIVOT'
          : 'DNA 100X · SUPLAI KETAT'
        : h.verdict === 'KANDIDAT_EMAS_100X'
          ? 'KANDIDAT EMAS'
          : 'RADAR DINI';
      const multiDayTag = h.multiDayLabel
        ? ` · ${h.multiDayLabel}`
        : h.trackedTradingDays != null && h.trackedTradingDays > 0
          ? ` · H+${h.trackedTradingDays}`
          : '';
      const sinceStartPart =
        h.firstSignalPrice != null && h.gainSinceFirstSignalPct != null && (h.trackedTradingDays ?? 0) > 0
          ? ` · Sejak H+1 ${formatRupiah(h.firstSignalPrice)} (${h.gainSinceFirstSignalPct >= 0 ? '+' : ''}${h.gainSinceFirstSignalPct}%)`
          : '';
      const mcapTag =
        h.marketCapTrillionIdr !== null ? `MCap Rp ${h.marketCapTrillionIdr}T` : 'MCap Kecil';
      const insTag = h.insiderPct !== null ? ` · Insider ${h.insiderPct.toFixed(0)}%` : '';
      const backerTag = h.conglomerateOrInvestor ? ` · ${h.conglomerateOrInvestor}` : '';
      const txTag = h.txToMarketCapPct !== null ? ` · Aset/Kontrak ${h.txToMarketCapPct}% MCap` : '';
      const peakStopTag = h.peakDrawdownStop
        ? ` · Stop Puncak -22% ${formatRupiah(h.peakDrawdownStop)}`
        : '';
      lines.push(
        `- [${dnaPrefix}${multiDayTag}] ${h.symbol} (${formatRupiah(h.lastPrice)} · ${lotCost}/lot${budgetTag}) [Skor ${h.score100x}/100] · ${mcapTag}${insTag}${backerTag}${txTag}${sinceStartPart} | Trail EMA20W ${formatRupiah(h.trailingEma20w)}${peakStopTag}`
      );
    });
    lines.push(
      '  Uji Anti-FOMO: H+1..4 = Deteksi Awal (pantau dulu/test kecil), H+5..14 = Uji Konsistensi (bertahan di atas base), H+12+ = Tren Panjang Terkonfirmasi. Wajib kawal EMA20W & Stop Puncak -22%.'
    );
  } else {
    lines.push(
      '- Belum ada micro-cap transformasi yang memenuhi syarat ketat DNA ilmiah + pantauan multi-hari saat ini.'
    );
  }

  // =========================================================================
  // [3D] RADAR PRA-KATALIS — STEALTH PROBE & CANGKANG BANGUN (TERINTEGRASI MULTI-HARI)
  // =========================================================================
  const stealthProbeAndAwakening = (report.stealthBaseRadar ?? [])
    .filter(
      (s) =>
        s.stealthPatternType === 'AWAKENING_BREAKOUT' ||
        s.stealthPatternType === 'STEALTH_PROBE'
    )
    .sort((a, b) => {
      const aRank = a.stealthPatternType === 'AWAKENING_BREAKOUT' ? 2 : 1;
      const bRank = b.stealthPatternType === 'AWAKENING_BREAKOUT' ? 2 : 1;
      if (bRank !== aRank) return bRank - aRank;
      return (b.probeCount60d ?? 0) - (a.probeCount60d ?? 0);
    })
    .slice(0, 6);

  lines.push('');
  lines.push(
    `[3D] RADAR PRA-KATALIS — STEALTH PROBE & CANGKANG BANGUN (${stealthProbeAndAwakening.length}):`
  );
  if (stealthProbeAndAwakening.length > 0) {
    stealthProbeAndAwakening.forEach((s) => {
      const lotCost = formatRupiah(s.lastPrice * 100);
      const budgetTag = s.lastPrice <= 3000 ? ' | <2Jt' : '';
      const phaseTag =
        s.stealthPatternType === 'AWAKENING_BREAKOUT'
          ? 'FASE B: CANGKANG BANGUN'
          : 'FASE A: STEALTH PROBE';
      const hxMatch = hundredXBySym.get(s.symbol);
      const unifiedPrefix = hxMatch?.multiDayLabel
        ? `${hxMatch.dnaScientificPassed ? 'DNA 100X · ' : ''}${hxMatch.multiDayLabel} · `
        : s.weeksInZone >= 2
          ? `M+${s.weeksInZone} BERTAHAN · `
          : '';
      const boxText =
        s.boxLow60d && s.boxHigh60d
          ? `Kotak ${formatRupiah(s.boxLow60d)}–${formatRupiah(s.boxHigh60d)} (${s.boxRangePct60d ?? 0}%)`
          : 'Kotak Dasar';
      const probeText =
        s.probeCount60d != null
          ? ` · Probe ${s.probeCount60d}× (maks ${s.probeMaxVolRatio ?? 0}x Vol)`
          : '';
      const mcapText =
        s.marketCapTrillionIdr != null ? ` · MCap Rp ${s.marketCapTrillionIdr}T` : '';
      const clFloor = s.cutLossBase ?? s.trailingStopWeeklyEma20;
      lines.push(
        `- [${unifiedPrefix}${phaseTag}] ${s.symbol} (${formatRupiah(s.lastPrice)} · ${lotCost}/lot${budgetTag}) · ${boxText}${probeText}${mcapText} | CL Lantai ${formatRupiah(clFloor)}`
      );
    });
    lines.push(
      '  Strategi Pra-Katalis: Fase A (Stealth Probe) = pantau/cicil sangat kecil di lantai kotak; Fase B (Cangkang Bangun) = pantau bertahan multi-hari & tambah terukur di atas atap kotak. WAJIB CL jika jebol lantai.'
    );
  } else {
    lines.push(
      '- Belum ada cangkang tidur dengan jejak Stealth Probe / Breakout Pra-Berita yang memenuhi syarat ketat hari ini.'
    );
  }

  // =========================================================================
  // [4] RADAR IPO RINGKAS (HANYA AKAN IPO & BARU H+1..H+5 — TANPA ALERT KELUAR IPO)
  // =========================================================================
  const freshListings = (report.ipoRadar?.activeNewListings ?? []).filter((i) => i.tradingDay <= 5);
  const upcomingIpos = report.ipoRadar?.upcomingIpos ?? [];
  if (freshListings.length > 0 || upcomingIpos.length > 0) {
    lines.push('');
    lines.push(`[4] RADAR IPO (AKAN / BARU MELANTAI):`);
    upcomingIpos.slice(0, 3).forEach((item) => {
      const araText =
        item.estimatedAraPrice && item.araLimitPct
          ? ` · Est. ARA ${formatRupiah(item.estimatedAraPrice)} (+${item.araLimitPct}%)`
          : '';
      lines.push(
        `- [AKAN IPO] ${item.symbol} (${item.priceRangeText}${
          item.ipoValueBillionIdr ? `, Emisi Rp ${item.ipoValueBillionIdr.toFixed(1)}M` : ''
        }${araText}) -> ${item.autoVerdictLabel}`
      );
    });
    freshListings.slice(0, 2).forEach((item) => {
      const gainText =
        item.gainFromIpoPct !== null
          ? `, ${item.gainFromIpoPct >= 0 ? '+' : ''}${item.gainFromIpoPct.toFixed(1)}% dr IPO`
          : '';
      lines.push(
        `- [BARU H+${item.tradingDay}] ${item.symbol} (${formatRupiah(item.livePrice)}${gainText}) -> ${item.autoVerdictLabel}`
      );
    });
  }

  // =========================================================================
  // [5] PERINGATAN BAHAYA KRITIS, DILUSI KORPORASI & ALARM JUAL DISTRIBUSI
  // =========================================================================
  const corporateDangerDisclosures = (report.disclosureCatalysts ?? [])
    .filter((d) => d.verdict === 'BAHAYA_KORPORASI')
    .slice(0, 4);
  const distributionAlarms = (report.preSurgeRadar ?? [])
    .filter(
      (p) =>
        p.subPattern === 'ALARM_DISTRIBUSI' ||
        p.distributionStatus === 'SIAP_JUAL_DISTRIBUSI'
    )
    .slice(0, 3);
  const distAlarmSymbols = new Set([
    ...corporateDangerDisclosures.map((d) => d.symbol),
    ...distributionAlarms.map((d) => d.symbol),
  ]);
  const criticalExits = report.exitAlerts
    .filter((e) => e.exitUrgency === 'KRITIS' && !distAlarmSymbols.has(e.symbol))
    .slice(0, 3);
  const totalDangerAlerts =
    corporateDangerDisclosures.length + distributionAlarms.length + criticalExits.length;

  if (totalDangerAlerts > 0) {
    lines.push('');
    lines.push(
      `[5] PERINGATAN BAHAYA KRITIS, DILUSI KORPORASI & ALARM JUAL (${totalDangerAlerts}):`
    );
    corporateDangerDisclosures.forEach((d) => {
      const levelTag =
        d.corporateDangerLevel === 'KRITIS' ? 'BAHAYA KORPORASI KRITIS' : 'WASPADA DILUSI/RI';
      const priceGapPart =
        d.exerciseOrTenderPrice !== null && d.priceGapVsMarketPct !== null
          ? ` · Harga Tebus ${formatRupiah(d.exerciseOrTenderPrice)} (${d.priceGapVsMarketPct >= 0 ? '+' : ''}${d.priceGapVsMarketPct}% dr pasar)`
          : '';
      const dilutionPart = d.dilutionPct ? ` · Dilusi ${d.dilutionPct}%` : '';
      const mainReason = d.dangerReasons?.[0] || d.reasonSummary;
      lines.push(
        `- [${levelTag}] ${d.symbol} (${formatRupiah(d.lastPrice)}, ${d.changePct >= 0 ? '+' : ''}${d.changePct.toFixed(1)}%): ${mainReason}${priceGapPart}${dilutionPart}`
      );
    });
    distributionAlarms.forEach((item) => {
      const reason =
        item.distributionWarnings?.[0] ||
        `Volume Churning ${item.volRatio20d.toFixed(1)}x / Patah Tangga EMA10`;
      const sellFloor = item.sellTriggerPrice ?? item.cutLoss;
      lines.push(
        `- [ALARM DISTRIBUSI — SEGERA JUAL] ${item.symbol} (${formatRupiah(item.lastPrice)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%): ${reason} | Batas Jual ${formatRupiah(sellFloor)} · Cek YP/XL/PD di Broksum`
      );
    });
    criticalExits.forEach((item) => {
      const reasonText = item.reasons[0] || 'Breakdown tren & distribusi';
      lines.push(
        `- [BAHAYA KRITIS] ${item.symbol} (${formatRupiah(item.lastClose)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%): ${reasonText}`
      );
    });
  }

  const validated1to4dItems = (report.validated1to4dCandidates ?? []).filter(
    (v) => v.grade === 'PRIORITAS_KETAT' || v.grade === 'LOLOS_VALID'
  );
  const ihsgRsi5Val = report.ihsg?.rsi5 ?? null;
  const ihsgDistEma20Val = report.ihsg?.distanceToEma20Pct ?? null;
  const ihsgCrashWarn =
    (report.ihsg !== null && report.ihsg.changePct <= -1.5) ||
    (ihsgDistEma20Val !== null && ihsgDistEma20Val <= -8.0);

  lines.push('');
  lines.push(
    `[6] SCREENER VALID DAN RELIABEL 1-4 HARI (Rubber-Band Absorption — ${validated1to4dItems.length}):`
  );
  if (ihsgRsi5Val !== null) {
    const ihsgRsiStatus =
      ihsgRsi5Val <= 50
        ? 'Zona Prioritas Ketat (<=50)'
        : ihsgRsi5Val <= 55
          ? 'Zona Valid Standar (<=55)'
          : 'Pucuk Indeks (>55 — Filter Menahan Entry)';
    lines.push(`  Filter IHSG RSI(5): ${ihsgRsi5Val.toFixed(1)} · ${ihsgRsiStatus}`);
  }
  if (ihsgCrashWarn) {
    lines.push(
      `  [PERINGATAN CRASH IHSG] Perkecil ukuran posisi & prioritaskan TP cepat +2,5%..+4% pada pantulan H+1/H+2 (CL berbasis EOD Close -6%).`
    );
  }
  if (validated1to4dItems.length > 0) {
    validated1to4dItems.slice(0, 6).forEach((v) => {
      const gradeTag = v.grade === 'PRIORITAS_KETAT' ? 'PRIORITAS KETAT' : 'LOLOS VALID';
      const affordableTag = v.lastClose <= 3000 ? ' [<2Jt]' : '';
      const lotCost = `${formatRupiah(v.lastClose * 100)}/lot`;
      const valM = (v.avgValue20Idr / 1e9).toFixed(1);
      const btPart =
        v.backtestSampleCount >= 2
          ? ` · BT6B ATH>=+2% ${v.backtestAthHit2PctRate.toFixed(0)}% (avg +${v.backtestAvgAth4dNetPct.toFixed(1)}%)`
          : '';
      lines.push(
        `- [${gradeTag}]${affordableTag} ${v.symbol} (${formatRupiah(v.lastClose)}, ${lotCost}, ${v.changePct >= 0 ? '+' : ''}${v.changePct.toFixed(1)}%) | Ret10H ${v.return10dPct.toFixed(1)}% · dEMA20 ${v.distanceToEma20Pct.toFixed(1)}% · RSI14 ${v.rsi14.toFixed(1)} · CLV ${v.clvPct}% · Val20 Rp ${valM}M/hr${btPart} | TP1 ${formatRupiah(v.tp1)} (+3%) · TP2 ${formatRupiah(v.tp2)} (+5%) · CL EOD ${formatRupiah(v.eodCutLoss)} (-6%)`
      );
    });
    lines.push(
      '  Aturan Eksekusi 1-4H: Pilih maks 3-5 saham paling likuid, entry sore/Open H+1, jual bertahap di TP1 (+3%) / TP2 (+5%) saat pantulan H+1..H+4, Time-Stop wajib H+4, CL berbasis EOD Close (-6%).'
    );
  } else {
    const emptyReason =
      ihsgRsi5Val !== null && ihsgRsi5Val > 55
        ? `IHSG RSI(5) ${ihsgRsi5Val.toFixed(1)} > 55 (pucuk indeks) — sistem menahan sinyal beli baru sesuai validasi anti-pucuk.`
        : 'Belum ada emiten likuid (>= Rp 5M/hr) yang lolos 6/6 syarat (Ret10H <= -8%, dEMA20 <= -5%, RSI14 <= 42, Candle Hijau CLV >= 60%, IHSG RSI5 <= 55).';
    lines.push(`- ${emptyReason}`);
  }

  lines.push('');
  lines.push('Disiplin Cut Loss & verifikasi Broker Summary sebelum eksekusi.');
  return lines.join('\n');
}

export function buildIntraday5mAlertMessage(
  report: Omit<CronScanReport, 'notifications'>
): string | null {
  const regime = deriveAlertRegime(report);
  const sellAlarmLines: string[] = [];
  const rocketLines: string[] = [];
  const liveLines: Array<{ symbol: string; priority: number; text: string }> = [];
  const seen = new Set<string>();
  const minRvol5m = regime.isDefensive ? 2.2 : 1.8;

  // 0. Urgent Mandatory Sell / Distribution Alarm Ping (fired immediately before ARB)
  for (const item of report.preSurgeRadar ?? []) {
    if (
      item.subPattern !== 'ALARM_DISTRIBUSI' &&
      item.distributionStatus !== 'SIAP_JUAL_DISTRIBUSI'
    ) {
      continue;
    }
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    const reason =
      item.distributionWarnings?.[0] ||
      `Vol ${item.volRatio20d.toFixed(1)}x gagal bertahan di puncak / patah EMA10`;
    const sellFloor = item.sellTriggerPrice ?? item.cutLoss;
    sellAlarmLines.push(
      `- ${item.symbol} (${formatRupiah(item.lastPrice)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [WAJIB JUAL — DISTRIBUSI] ${reason} | Batas Keluar ${formatRupiah(sellFloor)}`
    );
  }

  // Dedicated Live Rocket Awakening Ping (Pola MGLV/PACK/CBRE)
  for (const item of report.preSurgeRadar ?? []) {
    if (
      item.subPattern !== 'ROKET_BANGUN' ||
      item.score < 4 ||
      item.backtestQuality === 'RAWAN_FAKEOUT' ||
      item.distributionStatus === 'SIAP_JUAL_DISTRIBUSI'
    ) {
      continue;
    }
    if (
      item.insidersPct !== null &&
      item.insidersPct !== undefined &&
      item.insidersPct < 50 &&
      item.grade !== 'SIAP_SORE'
    ) {
      continue;
    }
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    const insiderSuffix =
      item.insidersPct !== null && item.insidersPct !== undefined
        ? ` · Insider ${item.insidersPct.toFixed(0)}%`
        : '';
    rocketLines.push(
      `- ${item.symbol} (${formatRupiah(item.lastPrice)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [H+${item.rocketDaysSinceAwakening ?? 0} · Vol ${item.rocketAwakeningVolX ?? item.volRatio20d}x${insiderSuffix} · Porsi <=5%] | TP1 ${formatRupiah(item.tp1)} (+12%) | CL ${formatRupiah(item.cutLoss)}`
    );
  }

  for (const item of report.dayTradeCandidates ?? []) {
    if (item.rvolIntraday < minRvol5m) continue;
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    const isStair = item.isStaircase || item.setupType === 'STAIRCASE_VWAP';
    const tag = isStair ? `TANGGA 5M (${item.staircaseSteps ?? 3}x)` : 'BREAKOUT 5M';
    liveLines.push({
      symbol: item.symbol,
      priority: isStair ? 96 : 88,
      text: `- ${item.symbol} (${formatRupiah(item.lastPrice)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${tag} · RVOL ${item.rvolIntraday.toFixed(1)}x] | VWAP ${formatRupiah(item.vwap)} | TP1 ${formatRupiah(item.tp1)} | CL ${formatRupiah(item.cutLoss)}`,
    });
  }

  for (const item of report.preSurgeRadar ?? []) {
    if (
      item.subPattern === 'ROKET_BANGUN' ||
      item.subPattern === 'ALARM_DISTRIBUSI' ||
      item.distributionStatus === 'SIAP_JUAL_DISTRIBUSI'
    ) {
      continue;
    }
    if (item.backtestQuality === 'RAWAN_FAKEOUT') continue;
    const prob = item.winProbabilityPct ?? 60;
    const isStrongSimpati =
      item.subPattern === 'SIMPATI_GRUP' &&
      item.score >= 4 &&
      prob >= Math.max(58, regime.minProb - 4);
    if (item.grade !== 'SIAP_SORE' && !isStrongSimpati) continue;
    if (!isStrongSimpati && prob < regime.minProb) continue;
    if (
      item.subPattern !== 'ESKALASI_BREAKOUT' &&
      item.subPattern !== 'REVERSAL_SAPU_LANTAI' &&
      item.subPattern !== 'SIMPATI_GRUP' &&
      item.subPattern !== 'IGNITION_1_2H' &&
      !(item.subPattern === 'KEREK_PELAN' && item.score >= 4) &&
      !(item.subPattern === 'JENUH_TAMPUNG_SORE' && item.score >= 4)
    ) {
      continue;
    }
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    const btSuffix =
      (item.backtestSampleCount ?? 0) >= 3 && item.backtestWinRate2dPct !== undefined
        ? ` · BT ${item.backtestWinRate2dPct}%`
        : '';
    const sellFloor = item.sellTriggerPrice ?? item.cutLoss;
    const tag =
      item.subPattern === 'ESKALASI_BREAKOUT'
        ? `ESKALASI ${item.greenStreakDays ?? 2}H · Prob ${prob}% · Vol ${item.volRatio20d.toFixed(1)}x${btSuffix}`
        : item.subPattern === 'REVERSAL_SAPU_LANTAI'
          ? `SAPU LANTAI · Prob ${prob}% · Vol ${item.volRatio20d.toFixed(1)}x${btSuffix}`
          : item.subPattern === 'SIMPATI_GRUP'
            ? `SIMPATI ${item.sympathyLeaderSymbol ?? 'GRUP'} · Prob ${prob}% · +${item.distToSupportPct.toFixed(1)}% Supp`
            : item.subPattern === 'IGNITION_1_2H'
              ? `MENYALA · Prob ${prob}% · Vol ${item.volRatio20d.toFixed(1)}x${btSuffix}`
              : item.subPattern === 'KEREK_PELAN'
                ? `KEREK PELAN (DEWI) · Kunci ${item.clvHighCount10d ?? 0}/10H · Prob ${prob}%`
                : `JENUH/DOJI RSI ${item.rsi14} · Prob ${prob}%${btSuffix}`;
    liveLines.push({
      symbol: item.symbol,
      priority:
        item.subPattern === 'ESKALASI_BREAKOUT'
          ? 95 + Math.round(prob / 10)
          : item.subPattern === 'REVERSAL_SAPU_LANTAI'
            ? 94 + Math.round(prob / 10)
            : item.subPattern === 'SIMPATI_GRUP'
              ? 93 + Math.round(prob / 10)
              : item.subPattern === 'IGNITION_1_2H'
                ? 92 + Math.round(prob / 10)
                : item.subPattern === 'KEREK_PELAN'
                  ? 89 + Math.round(prob / 12)
                  : 84,
      text: `- ${item.symbol} (${formatRupiah(item.lastPrice)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${tag}] | Beli <=${formatRupiah(item.entryAreaMax)} | TP1 ${formatRupiah(item.tp1)} | Jual jika < ${formatRupiah(sellFloor)}`,
    });
  }

  for (const item of report.bsjpCandidates) {
    if (item.grade !== 'PRIORITAS' || item.winRateNextDayPct < 65 || item.morningFadeRatePct > 35) {
      continue;
    }
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    const tag = item.mode === 'AKUMULASI_DIAM' ? 'AKUMULASI DIAM' : 'BSJP PRIORITAS';
    liveLines.push({
      symbol: item.symbol,
      priority: 90,
      text: `- ${item.symbol} (${formatRupiah(item.lastClose)}, ${item.changePct >= 0 ? '+' : ''}${item.changePct.toFixed(1)}%) [${tag} · WR ${item.winRateNextDayPct.toFixed(0)}%] | TP1 ${formatRupiah(item.morningTp1)} | CL ${formatRupiah(item.morningCutLoss)}`,
    });
  }

  const hundredXLiveMap = new Map((report.hundredXRadar ?? []).map((h) => [h.symbol, h]));

  const disclosureBreakLines: string[] = [];
  for (const d of report.disclosureCatalysts ?? []) {
    const hasBigPremiumRoom =
      d.priceGapVsMarketPct !== null && d.priceGapVsMarketPct >= 12 && d.pricedInStatus !== 'RAWAN_SELL_ON_NEWS';
    if (
      d.verdict !== 'KATALIS_PENGGEREK' ||
      d.impactScore < 65 ||
      (d.pricedInStatus !== 'BELUM_PRICED_IN' && !hasBigPremiumRoom)
    ) {
      continue;
    }
    if (seen.has(d.symbol)) continue;
    seen.add(d.symbol);
    const hxOverlap = hundredXLiveMap.get(d.symbol);
    const overlapPrefix =
      hxOverlap && (hxOverlap.dnaScientificPassed || hxOverlap.verdict === 'KANDIDAT_EMAS_100X')
        ? `[+DNA 100X · ${hxOverlap.multiDayLabel ?? `Skor ${hxOverlap.score100x}`}] `
        : '';
    const txInfo = d.transactionValueText
      ? d.txToMarketCapPct !== null
        ? ` · ${d.transactionValueText} (${d.txToMarketCapPct}% MCap)`
        : ` · ${d.transactionValueText}`
      : '';
    const gapInfo =
      d.exerciseOrTenderPrice !== null && d.priceGapVsMarketPct !== null
        ? ` · Patokan ${formatRupiah(d.exerciseOrTenderPrice)} (${d.priceGapVsMarketPct >= 0 ? '+' : ''}${d.priceGapVsMarketPct}%)`
        : '';
    const thinTag = d.reasonSummary.includes('Likuiditas tipis') ? ' · Cek FCA/Tipis' : '';
    const statusTag =
      d.pricedInStatus === 'BELUM_PRICED_IN' ? 'Belum Priced-In' : 'Ruang Premi Masih Lebar';
    disclosureBreakLines.push(
      `- ${overlapPrefix}${d.symbol} (${formatRupiah(d.lastPrice)}, ${d.changePct >= 0 ? '+' : ''}${d.changePct.toFixed(1)}%) [${d.categoryLabel} · Skor ${d.impactScore}]${txInfo}${gapInfo}${thinTag} · ${statusTag}`
    );
  }

  const hundredXGoldenLines: string[] = [];
  for (const h of report.hundredXRadar ?? []) {
    if (h.multiDayStatus === 'GAGAL_FOMO_SESAAT') continue;
    const isMultiDayConfirmedDna =
      Boolean(h.dnaScientificPassed) &&
      (h.multiDayStatus === 'TREN_PANJANG_TERKONFIRMASI' || h.multiDayStatus === 'UJI_KONSISTENSI') &&
      h.score100x >= 64;
    const isGoldenEarly = h.verdict === 'KANDIDAT_EMAS_100X' && h.score100x >= 72;
    if ((!isGoldenEarly && !isMultiDayConfirmedDna) || h.gainFrom52wLowPct > 180) {
      continue;
    }
    if (seen.has(h.symbol)) continue;
    seen.add(h.symbol);
    const dnaBadge = h.dnaScientificPassed
      ? h.hasKbliOrSectorPivot
        ? 'DNA 100X · KBLI'
        : 'DNA 100X · SUPLAI KETAT'
      : 'PEMBURU 100X';
    const dayTag = h.multiDayLabel ? ` · ${h.multiDayLabel}` : '';
    const mcapPart =
      h.marketCapTrillionIdr !== null ? `MCap Rp ${h.marketCapTrillionIdr}T` : 'Micro-Cap';
    const backerPart = h.conglomerateOrInvestor ? ` · ${h.conglomerateOrInvestor}` : '';
    const txPart = h.txToMarketCapPct !== null ? ` · ${h.txToMarketCapPct}% MCap` : '';
    const peakStopPart = h.peakDrawdownStop ? ` · Stop -22% ${formatRupiah(h.peakDrawdownStop)}` : '';
    hundredXGoldenLines.push(
      `- [${dnaBadge}${dayTag}] ${h.symbol} (${formatRupiah(h.lastPrice)}, ${h.changePct >= 0 ? '+' : ''}${h.changePct.toFixed(1)}%) [Skor ${h.score100x}] ${mcapPart}${backerPart}${txPart} · Trail EMA20W ${formatRupiah(h.trailingEma20w)}${peakStopPart}`
    );
  }

  const allStealthProbeCandidates = (report.stealthBaseRadar ?? [])
    .filter(
      (s) =>
        s.stealthPatternType === 'AWAKENING_BREAKOUT' ||
        s.stealthPatternType === 'STEALTH_PROBE'
    )
    .sort((a, b) => {
      const aRank = a.stealthPatternType === 'AWAKENING_BREAKOUT' ? 3 : a.changePct >= 1.5 ? 2 : 1;
      const bRank = b.stealthPatternType === 'AWAKENING_BREAKOUT' ? 3 : b.changePct >= 1.5 ? 2 : 1;
      if (bRank !== aRank) return bRank - aRank;
      if ((b.probeCount60d ?? 0) !== (a.probeCount60d ?? 0)) {
        return (b.probeCount60d ?? 0) - (a.probeCount60d ?? 0);
      }
      return b.changePct - a.changePct;
    });

  // Trigger gate: only wake up an otherwise silent 5m ping on Fase B breakout or active green Fase A probe
  const hasActiveStealthTrigger = allStealthProbeCandidates.some(
    (s) =>
      s.stealthPatternType === 'AWAKENING_BREAKOUT' ||
      s.changePct >= 1.5 ||
      ((s.probeCount60d ?? 0) >= 3 && s.changePct >= 0.5)
  );

  const stealthProbeLiveLines: string[] = [];
  const seenStealth = new Set<string>();
  for (const s of allStealthProbeCandidates) {
    if (seenStealth.has(s.symbol)) continue;
    seenStealth.add(s.symbol);
    const phaseTag =
      s.stealthPatternType === 'AWAKENING_BREAKOUT'
        ? 'FASE B: CANGKANG BANGUN'
        : 'FASE A: STEALTH PROBE';
    const hxOverlap = hundredXLiveMap.get(s.symbol);
    const unifiedPrefix = hxOverlap?.multiDayLabel
      ? `${hxOverlap.dnaScientificPassed ? 'DNA 100X · ' : ''}${hxOverlap.multiDayLabel} · `
      : s.weeksInZone >= 2
        ? `M+${s.weeksInZone} BERTAHAN · `
        : '';
    const boxPart =
      s.boxLow60d && s.boxHigh60d
        ? `Kotak ${formatRupiah(s.boxLow60d)}–${formatRupiah(s.boxHigh60d)} (${s.boxRangePct60d ?? 0}%)`
        : 'Kotak Dasar';
    const probePart =
      s.probeCount60d != null
        ? ` · Probe ${s.probeCount60d}× (maks ${s.probeMaxVolRatio ?? 0}x Vol)`
        : '';
    const mcapPart =
      s.marketCapTrillionIdr != null ? ` · MCap Rp ${s.marketCapTrillionIdr}T` : '';
    const clFloor = s.cutLossBase ?? s.trailingStopWeeklyEma20;
    stealthProbeLiveLines.push(
      `- [${unifiedPrefix}${phaseTag}] ${s.symbol} (${formatRupiah(s.lastPrice)}, ${s.changePct >= 0 ? '+' : ''}${s.changePct.toFixed(1)}%) · ${boxPart}${probePart}${mcapPart} | CL Lantai ${formatRupiah(clFloor)}`
    );
  }

  const corporateDangerLines: string[] = [];
  const seenCorpDanger = new Set<string>();
  const sortedCorpDangers = [...(report.disclosureCatalysts ?? [])]
    .filter(
      (d) =>
        d.verdict === 'BAHAYA_KORPORASI' &&
        (d.corporateDangerLevel === 'KRITIS' || d.changePct <= -3)
    )
    .sort((a, b) => (b.corporateDangerLevel === 'KRITIS' ? 1 : 0) - (a.corporateDangerLevel === 'KRITIS' ? 1 : 0));
  for (const d of sortedCorpDangers) {
    if (seenCorpDanger.has(d.symbol)) continue;
    seenCorpDanger.add(d.symbol);
    const levelTag =
      d.corporateDangerLevel === 'KRITIS' ? 'BAHAYA KORPORASI KRITIS' : 'WASPADA DILUSI/RI';
    const priceGapPart =
      d.exerciseOrTenderPrice !== null && d.priceGapVsMarketPct !== null
        ? ` · Tebus ${formatRupiah(d.exerciseOrTenderPrice)} (${d.priceGapVsMarketPct >= 0 ? '+' : ''}${d.priceGapVsMarketPct}%)`
        : '';
    const dilutionPart = d.dilutionPct ? ` · Dilusi ${d.dilutionPct}%` : '';
    const mainReason = d.dangerReasons?.[0] || d.reasonSummary;
    corporateDangerLines.push(
      `- ${d.symbol} (${formatRupiah(d.lastPrice)}, ${d.changePct >= 0 ? '+' : ''}${d.changePct.toFixed(1)}%) [${levelTag}] ${mainReason}${priceGapPart}${dilutionPart}`
    );
  }

  const validated1to4dLiveLines: string[] = [];
  for (const v of report.validated1to4dCandidates ?? []) {
    if (v.grade !== 'PRIORITAS_KETAT' && v.grade !== 'LOLOS_VALID') continue;
    const gradeTag = v.grade === 'PRIORITAS_KETAT' ? 'PRIORITAS KETAT' : 'LOLOS VALID';
    const affordableTag = v.lastClose <= 3000 ? ' [<2Jt]' : '';
    const valM = (v.avgValue20Idr / 1e9).toFixed(1);
    validated1to4dLiveLines.push(
      `- [${gradeTag}]${affordableTag} ${v.symbol} (${formatRupiah(v.lastClose)}, ${v.changePct >= 0 ? '+' : ''}${v.changePct.toFixed(1)}%) | Ret10H ${v.return10dPct.toFixed(1)}% · dEMA20 ${v.distanceToEma20Pct.toFixed(1)}% · RSI ${v.rsi14.toFixed(1)} · CLV ${v.clvPct}% · Val Rp ${valM}M/hr | TP1 ${formatRupiah(v.tp1)} (+3%) · TP2 ${formatRupiah(v.tp2)} (+5%) · CL EOD ${formatRupiah(v.eodCutLoss)}`
    );
  }

  if (
    corporateDangerLines.length === 0 &&
    sellAlarmLines.length === 0 &&
    rocketLines.length === 0 &&
    liveLines.length === 0 &&
    disclosureBreakLines.length === 0 &&
    hundredXGoldenLines.length === 0 &&
    !hasActiveStealthTrigger &&
    validated1to4dLiveLines.length === 0
  ) {
    return null; // Stay completely silent when no genuinely strong signal is firing
  }

  liveLines.sort((a, b) => b.priority - a.priority);

  const lines: string[] = [];
  lines.push(`PILAR IDX — ALERT LIVE HARIAN, PRA-KATALIS & ALARM BAHAYA`);
  lines.push(
    `Waktu: ${new Date(report.executedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`
  );
  if (report.ihsg) {
    const sign = report.ihsg.changePct >= 0 ? '+' : '';
    lines.push(
      `IHSG: ${report.ihsg.lastClose.toLocaleString('id-ID')} (${sign}${report.ihsg.changePct.toFixed(2)}%) · ${regime.label}`
    );
  }
  if (corporateDangerLines.length > 0) {
    lines.push('');
    lines.push(
      `[ALARM BAHAYA KORPORASI — RI DISKON / DILUSI / SUSPENSI (${Math.min(corporateDangerLines.length, 4)})]:`
    );
    corporateDangerLines.slice(0, 4).forEach((t) => lines.push(t));
    lines.push(
      '  Aksi Wajib: Cek portofolio Anda! Rights Issue diskon dalam / dilusi jumbo / suspensi rawan re-pricing turun ke harga teoritis & ARB.'
    );
  }
  if (sellAlarmLines.length > 0) {
    lines.push('');
    lines.push(`[ALARM JUAL — INDIKASI DISTRIBUSI (${Math.min(sellAlarmLines.length, 3)})]:`);
    sellAlarmLines.slice(0, 3).forEach((t) => lines.push(t));
    lines.push('  Aksi Wajib: Jika Anda pegang saham di atas, amankan profit / cut loss segera sebelum antrean Bid dicabut (ARB).');
  }
  if (disclosureBreakLines.length > 0) {
    lines.push('');
    lines.push(`[KATALIS KETERBUKAAN PENGGEREK HARGA — PRA-RESPON (${Math.min(disclosureBreakLines.length, 4)})]:`);
    disclosureBreakLines.slice(0, 4).forEach((t) => lines.push(t));
  }
  if (hundredXGoldenLines.length > 0) {
    lines.push('');
    lines.push(
      `[RADAR PEMBURU 100X — DNA ILMIAH & PANTAUAN MULTI-HARI (${Math.min(hundredXGoldenLines.length, 3)})]:`
    );
    hundredXGoldenLines.slice(0, 3).forEach((t) => lines.push(t));
    lines.push('  Uji Anti-FOMO: Prioritaskan H+5..14 (Uji Konsistensi) & H+12+ (Tren Panjang ★), porsi 1–5%/emiten, disiplin Trail EMA20W & Stop Puncak -22%.');
  }
  lines.push('');
  lines.push(
    `[3D] RADAR PRA-KATALIS — STEALTH PROBE & CANGKANG BANGUN (${Math.min(stealthProbeLiveLines.length, 4)}):`
  );
  if (stealthProbeLiveLines.length > 0) {
    stealthProbeLiveLines.slice(0, 4).forEach((t) => lines.push(t));
    lines.push(
      '  Strategi Pra-Katalis: Fase B (Cangkang Bangun) = tambah porsi terukur saat jebol atap kotak; Fase A (Stealth Probe) = pantau/cicil sangat kecil dekat lantai kotak. WAJIB CL jika jebol lantai.'
    );
  } else {
    lines.push(
      '- Belum ada cangkang tidur dengan jejak Stealth Probe / Cangkang Bangun yang memenuhi syarat ketat saat ini.'
    );
  }
  if (rocketLines.length > 0) {
    lines.push('');
    lines.push(`[RADAR ROKET BANGUN — POLA MGLV / PACK / CBRE (${Math.min(rocketLines.length, 3)})]:`);
    rocketLines.slice(0, 3).forEach((t) => lines.push(t));
    lines.push('  Aturan Roket: Maks 5% modal, CL di bawah lantai bangun, jual 30% di TP1 (+12%), sisa Trail EMA10/20.');
  }
  if (liveLines.length > 0) {
    lines.push('');
    lines.push(`[PELUANG NAIK 1–2 HARI & KEREK PELAN (${Math.min(liveLines.length, 5)})]:`);
    liveLines.slice(0, 5).forEach((item) => lines.push(item.text));
  }

  const intradayIhsgRsi5 = report.ihsg?.rsi5 ?? null;
  const intradayIhsgCrashWarn =
    (report.ihsg !== null && report.ihsg.changePct <= -1.5) ||
    ((report.ihsg?.distanceToEma20Pct ?? 0) <= -8.0);
  lines.push('');
  lines.push(`[SCREENER VALID DAN RELIABEL 1-4 HARI (${validated1to4dLiveLines.length})]:`);
  if (intradayIhsgRsi5 !== null) {
    lines.push(
      `  IHSG RSI(5): ${intradayIhsgRsi5.toFixed(1)} (${
        intradayIhsgRsi5 <= 50
          ? 'Prioritas Ketat <=50'
          : intradayIhsgRsi5 <= 55
            ? 'Valid <=55'
            : 'Pucuk >55 — Tahan Entry'
      })${intradayIhsgCrashWarn ? ' · MODE CRASH: Porsi Kecil & TP Cepat H+1/H+2' : ''}`
    );
  }
  if (validated1to4dLiveLines.length > 0) {
    validated1to4dLiveLines.slice(0, 5).forEach((t) => lines.push(t));
    lines.push(
      '  Aturan 1-4H: Prioritaskan saham paling likuid (<=3-5 posisi), TP bertahap +3%/+5% H+1..H+4, Time-Stop H+4, CL EOD Close -6%.'
    );
  } else {
    lines.push(
      intradayIhsgRsi5 !== null && intradayIhsgRsi5 > 55
        ? `- IHSG RSI(5) ${intradayIhsgRsi5.toFixed(1)} > 55 (zona pucuk indeks) — menunggu koreksi indeks.`
        : '- Belum ada saham likuid (>= Rp 5M/hr) yang lolos 6/6 syarat Rubber-Band Absorption saat ini.'
    );
  }

  lines.push('');
  lines.push(`${regime.sizeNote} Cek Broker Summary & bid/offer sebelum klik Buy/Sell.`);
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

function isValidTelegramBotToken(token: string): boolean {
  return /^\d+:[A-Za-z0-9_-]{20,}$/.test(token);
}

function isAllowedDiscordWebhookUrl(url: string): boolean {
  return (
    url.startsWith('https://discord.com/api/webhooks/') ||
    url.startsWith('https://discordapp.com/api/webhooks/')
  );
}

async function withTimeBudget<T>(
  promise: Promise<T>,
  budgetMs: number,
  fallback: T
): Promise<T> {
  if (budgetMs <= 0) return fallback;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise.catch(() => fallback),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), budgetMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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

  const tgToken = normalizeTelegramBotToken(process.env.TELEGRAM_BOT_TOKEN);
  const tgChatId = cleanEnvSecret(process.env.TELEGRAM_CHAT_ID);
  if (tgToken && !tgChatId) {
    notes.push('TELEGRAM_CHAT_ID belum diisi di Environment Variables Vercel.');
  } else if (!tgToken && tgChatId) {
    notes.push('TELEGRAM_BOT_TOKEN belum diisi di Environment Variables Vercel.');
  } else if (tgToken && tgChatId) {
    if (!isValidTelegramBotToken(tgToken)) {
      notes.push('Format TELEGRAM_BOT_TOKEN tidak valid (harus format <angka>:<token> dari @BotFather).');
    } else {
      const tgChunks = splitNotificationChunks(text, 3850);
      let sentCount = 0;
      try {
        for (let i = 0; i < tgChunks.length; i++) {
          let ok = false;
          let lastStatus = 0;
          let lastReason = '';
          for (let attempt = 0; attempt < 2; attempt++) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 6500);
            try {
              const tgRes = await fetch(
                `https://api.telegram.org/bot${tgToken}/sendMessage`,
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
              lastStatus = tgRes.status;
              if (tgRes.ok) {
                ok = true;
                break;
              }
              try {
                const errJson = (await tgRes.json()) as { description?: string };
                if (typeof errJson?.description === 'string' && errJson.description.trim()) {
                  lastReason = errJson.description.trim().slice(0, 120);
                }
              } catch {
                // Ignore non-JSON error body
              }
              // Don't retry permanent client errors (wrong chat_id, bot not started, bad token)
              if (lastStatus === 400 || lastStatus === 401 || lastStatus === 403) {
                break;
              }
            } finally {
              clearTimeout(timer);
            }
            if (attempt === 0) await sleepMs(800);
          }
          if (ok) {
            sentCount++;
          } else {
            const reasonSuffix = lastReason ? ` — ${lastReason}` : '';
            notes.push(
              `Telegram HTTP ${lastStatus || 'TIMEOUT'} (bagian ${i + 1}/${tgChunks.length})${reasonSuffix}`
            );
            break;
          }
          if (i < tgChunks.length - 1) {
            await sleepMs(350);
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
        notes.push('Telegram gagal dihubungi (timeout/jaringan).');
      }
    }
  }

  const discordUrl = cleanEnvSecret(process.env.DISCORD_WEBHOOK_URL);
  if (discordUrl && !isAllowedDiscordWebhookUrl(discordUrl)) {
    notes.push('DISCORD_WEBHOOK_URL tidak valid (harus diawali https://discord.com/api/webhooks/).');
  } else if (discordUrl) {
    const dcChunks = splitNotificationChunks(text, 1850);
    let sentCount = 0;
    try {
      for (let i = 0; i < dcChunks.length; i++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6000);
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
      notes.push('Discord gagal dihubungi (timeout/jaringan).');
    }
  }

  if (!tgToken && !tgChatId && !discordUrl) {
    notes.push('Webhook Telegram/Discord belum dikonfigurasi di Environment Variables.');
  }

  return {
    telegramSent,
    discordSent,
    telegramParts,
    discordParts,
    message:
      notes.length > 0
        ? notes.join(' | ')
        : telegramSent || discordSent
          ? 'Notifikasi terkirim.'
          : 'Tidak ada notifikasi yang berhasil dikirim.',
  };
}

export async function executeCronScan(
  options: boolean | { mode?: 'full' | 'intraday'; forceDaily?: boolean } = true
): Promise<CronScanReport> {
  const mode = typeof options === 'boolean' ? 'full' : options.mode ?? 'full';
  // For 5-minute intraday pings, always refresh 5m bars live while reusing 3-min cache for daily/fundamentals so serverless never times out!
  const forceDaily =
    typeof options === 'boolean' ? options : options.forceDaily ?? mode === 'full';

  // Hard serverless scan budget leaves >=16s runway before Vercel's 60s maxDuration so Telegram/Discord dispatch ALWAYS runs
  const scanStartedAt = Date.now();
  const totalScanBudgetMs = mode === 'intraday' ? 36_000 : 44_000;
  const remainingMs = () => Math.max(0, totalScanBudgetMs - (Date.now() - scanStartedAt));

  const emptyFallbackScan: MarketScanResponse = {
    scannedAt: new Date().toISOString(),
    source: 'IDX (.JK) — Batas Waktu Parsial',
    cached: false,
    stale: true,
    failoverUsed: true,
    providerNotes: 'Sebagian data harian melewati batas waktu serverless; radar katalis & berita tetap dijalankan.',
    ihsg: null,
    macroRadar: null,
    stocks: [],
    failedSymbols: [],
    summary: {
      totalScanned: 0,
      setupBeliCount: 0,
      alertKeluarCount: 0,
      pantauCount: 0,
      araWatchCount: 0,
      multiBaggerCount: 0,
      trapBlockedCount: 0,
      bsjpPriorityCount: 0,
      bsjpCandidateCount: 0,
      validated1to4dCount: 0,
      validated1to4dWatchCount: 0,
      buffettBuyCount: 0,
      buffettWatchCount: 0,
    },
  };

  // Wave 1: Corporate Disclosure Catalysts (PACK danger / FLMC early catalysts via RSS) + 5m live day-trade FIRST so they are never starved by Yahoo bulk throttling
  const wave1Budget = Math.min(11_000, remainingMs());
  const [disclosureDiscovery, dayTradeScan] = await Promise.all([
    withTimeBudget(scanDisclosureImpactRadar(mode === 'full' && forceDaily), wave1Budget, null),
    withTimeBudget(scanIntradayDayTrade(true), wave1Budget, null),
  ]);

  // Wave 2: Core IDX universe + Pre-surge afternoon radar
  const wave2Budget = Math.min(mode === 'intraday' ? 14_000 : 18_000, remainingMs());
  const [scan, preSurgeDiscovery] =
    wave2Budget >= 2500
      ? await Promise.all([
          withTimeBudget(scanIdxMarket({ forceRefresh: forceDaily }), wave2Budget, emptyFallbackScan),
          withTimeBudget(scanPreSurgeAfternoonRadar(mode === 'full' && forceDaily), Math.min(11_000, wave2Budget), null),
        ])
      : [emptyFallbackScan, null];

  // Wave 3: IPO + Acquisition radar (full mode only)
  const wave3Budget = Math.min(8_000, remainingMs());
  const [ipoDiscovery, acqDiscovery] =
    mode === 'full' && wave3Budget >= 2500
      ? await Promise.all([
          withTimeBudget(discoverAndAnalyzeIpos(forceDaily), wave3Budget, null),
          withTimeBudget(discoverAcquisitionCandidates(forceDaily), wave3Budget, null),
        ])
      : [null, null];

  // Wave 4: Stealth Base + Stealth Probe radar
  const wave4Budget = Math.min(8_500, remainingMs());
  const stealthDiscovery =
    wave4Budget >= 2500
      ? await withTimeBudget(
          scanStealthBaseRadar(
            mode === 'full' && forceDaily,
            (acqDiscovery?.candidates ?? []).map((c) => c.symbol)
          ),
          wave4Budget,
          null
        )
      : null;

  // Wave 5: Pemburu 100x DNA + Multi-Day Tracker
  const wave5Budget = Math.min(6_000, remainingMs());
  const hundredXDiscovery =
    wave5Budget >= 2000
      ? await withTimeBudget(
          scanHundredXRadar({
            forceRefresh: mode === 'full' && forceDaily,
            disclosureData: disclosureDiscovery,
            acquisitionData: acqDiscovery,
            stealthData: stealthDiscovery,
          }),
          wave5Budget,
          null
        )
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

  const validated1to4dCandidates = scan.stocks
    .filter((s) => s.validated1to4d.qualified)
    .sort((a, b) => {
      if (a.validated1to4d.grade !== b.validated1to4d.grade) {
        return a.validated1to4d.grade === 'PRIORITAS_KETAT' ? -1 : 1;
      }
      // Match validated portfolio-cap ranking: prioritize highest 20-day liquidity first
      return b.validated1to4d.avgValue20Idr - a.validated1to4d.avgValue20Idr;
    })
    .map((s) => ({
      symbol: s.symbol,
      name: s.name,
      lastClose: s.lastClose,
      changePct: s.changePct,
      grade: s.validated1to4d.grade,
      return10dPct: s.validated1to4d.return10dPct,
      distanceToEma20Pct: s.validated1to4d.distanceToEma20Pct,
      rsi14: s.validated1to4d.rsi14,
      clvPct: s.validated1to4d.clvPct,
      avgValue20Idr: s.validated1to4d.avgValue20Idr,
      ihsgRsi5: s.validated1to4d.ihsgRsi5,
      ihsgCrashCaution: s.validated1to4d.ihsgCrashCaution,
      tp1: s.validated1to4d.plan.tp1,
      tp2: s.validated1to4d.plan.tp2,
      eodCutLoss: s.validated1to4d.plan.eodCutLoss,
      backtestSampleCount: s.validated1to4d.backtest.sampleCount,
      backtestAthHit2PctRate: s.validated1to4d.backtest.athHit2PctRate,
      backtestAvgAth4dNetPct: s.validated1to4d.backtest.avgAth4dNetPct,
      headline: s.validated1to4d.headline,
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
    validated1to4dCandidates,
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
      ? acqDiscovery.candidates.slice(0, 16).map((a) => ({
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
          isMultiWavePaniCandidate: a.isMultiWavePaniCandidate,
          multiWaveStage: a.multiWaveStage,
          multiWaveStageLabel: a.multiWaveStageLabel,
          conglomerateGroup: a.conglomerateGroup,
          hasAssetInjectionCycle: a.hasAssetInjectionCycle,
          weeklyEma20: a.weeklyEma20,
          weeksAboveWeeklyEma20: a.weeksAboveWeeklyEma20,
          baseOnBaseDetected: a.baseOnBaseDetected,
          paniScore: a.paniScore,
          paniSummary: a.paniSummary,
        }))
      : undefined,
    stealthBaseRadar: stealthDiscovery
      ? (() => {
          const probeAndAwakening = stealthDiscovery.candidates.filter(
            (s) =>
              s.stealthPatternType === 'AWAKENING_BREAKOUT' ||
              s.stealthPatternType === 'STEALTH_PROBE'
          );
          const weeklyBases = stealthDiscovery.candidates.filter(
            (s) => s.stealthPatternType === 'WEEKLY_BASE'
          );
          const merged = [
            ...probeAndAwakening.slice(0, 12),
            ...weeklyBases.slice(0, 12),
          ];
          const seenSym = new Set<string>();
          return merged
            .filter((s) => {
              if (seenSym.has(s.symbol)) return false;
              seenSym.add(s.symbol);
              return true;
            })
            .map((s) => ({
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
              cutLossBase: s.cutLossBase,
              stage2Reason: s.stage2Reason,
              stealthPatternType: s.stealthPatternType,
              probeCount60d: s.probeCount60d,
              probeMaxVolRatio: s.probeMaxVolRatio,
              boxLow60d: s.boxLow60d,
              boxHigh60d: s.boxHigh60d,
              boxRangePct60d: s.boxRangePct60d,
              awakeningDayValIdr: s.awakeningDayValIdr,
            }));
        })()
      : undefined,
    preSurgeRadar: preSurgeDiscovery
      ? preSurgeDiscovery.candidates.slice(0, 24).map((p) => ({
          symbol: p.symbol,
          name: p.name,
          lastPrice: p.lastPrice,
          changePct: p.changePct,
          subPattern: p.subPattern,
          subPatternLabel: p.subPatternLabel,
          grade: p.grade,
          score: p.score,
          totalChecks: p.totalChecks,
          species: p.species,
          speciesLabel: p.speciesLabel,
          maxAllocationPct: p.maxAllocationPct,
          winProbabilityPct: p.winProbabilityPct,
          backtestWinRate2dPct: p.backtest1y.winRate2dPct,
          backtestSampleCount: p.backtest1y.sampleCount,
          backtestQuality: p.backtest1y.qualityTag,
          relativeStrength5dVsIhsgPct: p.relativeStrength5dVsIhsgPct,
          insidersPct: p.insidersPct,
          rocketAwakeningVolX: p.rocketAwakeningVolX,
          rocketDaysSinceAwakening: p.rocketDaysSinceAwakening,
          clvHighCount10d: p.clvHighCount10d,
          distributionStatus: p.distributionStatus,
          distributionWarnings: p.distributionWarnings,
          sellTriggerPrice: p.sellTriggerPrice,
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
          sympathyGroupName: p.sympathyGroupName,
          sympathyLeaderSymbol: p.sympathyLeaderSymbol,
          sympathyLeaderChangePct: p.sympathyLeaderChangePct,
          greenStreakDays: p.greenStreakDays,
        }))
      : undefined,
    disclosureCatalysts: disclosureDiscovery
      ? (() => {
          const dangerItems = disclosureDiscovery.items
            .filter((d) => d.verdict === 'BAHAYA_KORPORASI')
            .slice(0, 6);
          const otherItems = disclosureDiscovery.items
            .filter((d) => d.verdict !== 'BAHAYA_KORPORASI')
            .slice(0, 10);
          return [...dangerItems, ...otherItems].map((d) => ({
            symbol: d.symbol,
            name: d.name,
            lastPrice: d.lastPrice,
            changePct: d.changePct,
            ret5dPct: d.ret5dPct,
            marketCapTrillionIdr: d.marketCapTrillionIdr,
            category: d.category,
            categoryLabel: d.categoryLabel,
            verdict: d.verdict,
            impactScore: d.impactScore,
            transactionValueText: d.transactionValueText,
            txToMarketCapPct: d.txToMarketCapPct,
            useOfProceeds: d.useOfProceeds,
            useOfProceedsLabel: d.useOfProceedsLabel,
            exerciseOrTenderPrice: d.exerciseOrTenderPrice,
            priceGapVsMarketPct: d.priceGapVsMarketPct,
            pricedInStatus: d.pricedInStatus,
            isGoPrivateOrDelisting: d.isGoPrivateOrDelisting,
            counterparty: d.counterparty,
            dilutionPct: d.dilutionPct ?? null,
            corporateDangerLevel: d.corporateDangerLevel ?? null,
            dangerReasons: d.dangerReasons ?? [],
            reasonSummary: d.reasonSummary,
            sourceTitle: d.sourceTitle,
            sourceName: d.sourceName,
            sourceUrl: d.sourceUrl,
          }));
        })()
      : undefined,
    hundredXRadar: hundredXDiscovery
      ? hundredXDiscovery.candidates.slice(0, 12).map((h) => ({
          symbol: h.symbol,
          name: h.name,
          lastPrice: h.lastPrice,
          changePct: h.changePct,
          marketCapTrillionIdr: h.marketCapTrillionIdr,
          insiderPct: h.insiderPct,
          verdict: h.verdict,
          verdictLabel: h.verdictLabel,
          score100x: h.score100x,
          gainFrom52wLowPct: h.gainFrom52wLowPct,
          themeSector: h.themeSector,
          conglomerateOrInvestor: h.conglomerateOrInvestor,
          txToMarketCapPct: h.txToMarketCapPct,
          internalSummary: h.internalSummary,
          externalSummary: h.externalSummary,
          sharpThesis: h.sharpThesis,
          riskNote: h.riskNote,
          trailingEma20w: h.weeklyEma20,
          peakDrawdownStop: h.multiDayTracking.peakDrawdownStop,
          dnaScientificPassed: h.dnaScientificPassed,
          dnaScientificTags: h.dnaScientificTags,
          hasKbliOrSectorPivot: h.hasKbliOrSectorPivot,
          probes60dCount: h.probes60dCount,
          multiDayStatus: h.multiDayTracking.status,
          multiDayLabel: h.multiDayTracking.shortTag,
          trackedTradingDays: h.multiDayTracking.trackedTradingDays,
          firstSignalDate: h.multiDayTracking.firstSignalDate,
          firstSignalPrice: h.multiDayTracking.firstSignalPrice,
          gainSinceFirstSignalPct: h.multiDayTracking.gainSinceFirstSignalPct,
          sourceUrl: h.sourceUrl,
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
          message: 'Ping 5-menit selesai: belum ada sinyal Peluang Naik 1–2 Hari probabilitas tinggi (notifikasi ditahan agar tidak spam).',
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

export function buildCompactCronResponse(
  report: CronScanReport,
  mode: 'full' | 'intraday'
) {
  return {
    ok: report.ok,
    mode,
    executedAt: report.executedAt,
    stale: report.stale,
    ihsg: report.ihsg
      ? {
          lastClose: report.ihsg.lastClose,
          changePct: report.ihsg.changePct,
          rsi5: report.ihsg.rsi5 ?? null,
          regime: report.ihsg.regime,
        }
      : null,
    counts: {
      buySetups: report.buySetups.length,
      bsjp: report.bsjpCandidates.length,
      dayTrade: report.dayTradeCandidates.length,
      preSurge: report.preSurgeRadar?.length ?? 0,
      disclosures: report.disclosureCatalysts?.length ?? 0,
      hundredX: report.hundredXRadar?.length ?? 0,
      stealthBase: report.stealthBaseRadar?.length ?? 0,
      exitAlerts: report.exitAlerts.length,
      validated1to4d: report.validated1to4dCandidates?.length ?? 0,
    },
    notifications: report.notifications,
  };
}

