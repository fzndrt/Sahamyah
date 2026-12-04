import type {
  ConfluenceCheck,
  DayTradeCandidate,
  DayTradeGrade,
  DayTradeIhsgStatus,
  DayTradePlan,
  DayTradeScanResponse,
  DayTradeSetupType,
  IntradayBar,
} from './idxTypes.ts';
import {
  getBeiAraLimitPct,
  IDX_SYMBOL_MAP,
  IDX_UNIVERSE,
  normalizeIdxSymbol,
  roundToBeiTick,
} from './idxUniverse.ts';

interface Raw5mBar {
  date: string;
  timeWib: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const YAHOO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const DAYTRADE_CACHE_TTL_MS = 60 * 1000; // 60s live intraday refresh cadence
const BEI_ROUNDTRIP_FEE_PCT = 0.4; // ~0.15% buy + ~0.25% sell

let dayTradeCache: CacheEntry<DayTradeScanResponse> | null = null;
let lkgDayTradeCache: DayTradeScanResponse | null = null;

async function fetch5mBars(yahooTicker: string): Promise<Raw5mBar[] | null> {
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'] as const;
  for (const host of hosts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
        yahooTicker
      )}?interval=5m&range=5d`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': YAHOO_UA, Accept: 'application/json' },
      });
      if (!res.ok) continue;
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
      if (!q || ts.length < 10) continue;

      const bars: Raw5mBar[] = [];
      for (let i = 0; i < ts.length; i++) {
        const o = q.open?.[i];
        const h = q.high?.[i];
        const l = q.low?.[i];
        const c = q.close?.[i];
        if (
          typeof o !== 'number' ||
          typeof h !== 'number' ||
          typeof l !== 'number' ||
          typeof c !== 'number' ||
          c <= 0
        ) {
          continue;
        }
        const d = new Date((ts[i] + 7 * 3600) * 1000);
        const date = d.toISOString().slice(0, 10);
        const timeWib = d.toISOString().slice(11, 16);
        bars.push({
          date,
          timeWib,
          open: o,
          high: h,
          low: l,
          close: c,
          volume: typeof q.volume?.[i] === 'number' && q.volume[i]! > 0 ? q.volume[i]! : 0,
        });
      }
      if (bars.length >= 10) return bars;
    } catch {
      // failover to next host
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

function groupByDate(bars: Raw5mBar[]): Array<{ date: string; bars: Raw5mBar[] }> {
  const map = new Map<string, Raw5mBar[]>();
  for (const b of bars) {
    const arr = map.get(b.date);
    if (arr) arr.push(b);
    else map.set(b.date, [b]);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, list]) => ({ date, bars: list }));
}

function computeVwapSeries(dayBars: Raw5mBar[]): IntradayBar[] {
  let cumPV = 0;
  let cumV = 0;
  return dayBars.map((b) => {
    const typical = (b.high + b.low + b.close) / 3;
    cumPV += typical * b.volume;
    cumV += b.volume;
    const vwap = cumV > 0 ? cumPV / cumV : b.close;
    return {
      timeWib: b.timeWib,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      vwap: Number(vwap.toFixed(2)),
    };
  });
}

function buildIhsgStatus(bars: Raw5mBar[] | null): DayTradeIhsgStatus | null {
  if (!bars || bars.length < 10) return null;
  const days = groupByDate(bars);
  if (days.length < 2) return null;
  const curDay = days[days.length - 1];
  const prevDay = days[days.length - 2];
  const withVwap = computeVwapSeries(curDay.bars);
  const last = withVwap[withVwap.length - 1];
  const prevClose = prevDay.bars[prevDay.bars.length - 1].close;
  const changePct = prevClose > 0 ? ((last.close - prevClose) / prevClose) * 100 : 0;
  const aboveVwap = last.close >= last.vwap * 0.998;
  const greenOrStable = changePct >= -0.15 && aboveVwap;

  return {
    tradingDate: curDay.date,
    lastTimeWib: last.timeWib,
    lastPrice: Number(last.close.toFixed(2)),
    prevClose: Number(prevClose.toFixed(2)),
    changePct: Number(changePct.toFixed(2)),
    vwap: Number(last.vwap.toFixed(2)),
    aboveVwap,
    mode: greenOrStable ? 'AGRESIF_TERUKUR' : 'DEFENSIF_IHSG_MERAH',
    note: greenOrStable
      ? 'IHSG hijau / bertahan di atas VWAP intraday — breakout awal saham RVOL tinggi mendapat dukungan arus pasar.'
      : 'IHSG merah / di bawah VWAP intraday — data audit 5-menit BEI menunjukkan breakout biasa saat IHSG merah rawan gagal total. Utamakan hanya anomali RVOL >= 2,5x atau tunggu pantulan VWAP.',
  };
}

interface StaircaseAudit {
  isStaircase: boolean;
  staircaseSteps: number;
  staircaseLow: number;
  roomToAraPct: number;
  aboveVwapRatio: number;
}

function detectIntradayStaircase(
  barsWithVwap: IntradayBar[],
  prevClose: number,
  araLimitPct: number,
  upperWickPct: number,
  rvolIntraday: number,
  intradayValueIdr: number,
  distToVwapPct: number
): StaircaseAudit {
  const last = barsWithVwap[barsWithVwap.length - 1];
  const changePct = prevClose > 0 ? ((last.close - prevClose) / prevClose) * 100 : 0;
  const roomToAraPct = Number(Math.max(0, araLimitPct - changePct).toFixed(2));

  if (barsWithVwap.length < 5) {
    return {
      isStaircase: false,
      staircaseSteps: 0,
      staircaseLow: last.low,
      roomToAraPct,
      aboveVwapRatio: 0,
    };
  }

  // Evaluate recent 16 bars (~80 mins) for clean ascending higher-low steps above VWAP
  const window = barsWithVwap.slice(-16);
  const recent8 = window.slice(-8);
  const aboveVwapRatio =
    recent8.filter((b) => b.close >= b.vwap * 0.994).length / Math.max(1, recent8.length);

  // Segment window into sequential 2-3 bar steps (4 to 6 segments)
  const chunkSize = window.length >= 12 ? 3 : 2;
  const chunks: Array<{ low: number; high: number; close: number; vwap: number }> = [];
  for (let i = 0; i < window.length; i += chunkSize) {
    const slice = window.slice(i, i + chunkSize);
    if (slice.length === 0) continue;
    chunks.push({
      low: Math.min(...slice.map((b) => b.low)),
      high: Math.max(...slice.map((b) => b.high)),
      close: slice[slice.length - 1].close,
      vwap: slice[slice.length - 1].vwap,
    });
  }

  // Count progressive ascending staircase steps (higher lows + rising highs/closes)
  let ascendingTransitions = 0;
  let maxConsecutive = 0;
  let currentStreak = 0;
  for (let i = 1; i < chunks.length; i++) {
    const prev = chunks[i - 1];
    const cur = chunks[i];
    const higherOrHoldingLow = cur.low >= prev.low * 0.995;
    const advancingPrice = cur.close >= prev.close * 1.002 || cur.high > prev.high * 1.002;
    if (higherOrHoldingLow && advancingPrice) {
      ascendingTransitions += 1;
      currentStreak += 1;
      if (currentStreak > maxConsecutive) maxConsecutive = currentStreak;
    } else {
      currentStreak = 0;
    }
  }

  const staircaseSteps = ascendingTransitions > 0 ? ascendingTransitions + 1 : 0;
  const recentChunks = chunks.slice(-2);
  const staircaseLow = Math.min(...recentChunks.map((c) => c.low));
  const netWindowGainPct =
    window[0].open > 0 ? ((last.close - window[0].open) / window[0].open) * 100 : 0;

  const isStaircase =
    (staircaseSteps >= 3 || maxConsecutive >= 2) &&
    aboveVwapRatio >= 0.7 &&
    last.close >= last.vwap * 0.996 &&
    distToVwapPct >= -0.35 &&
    distToVwapPct <= 4.0 &&
    changePct >= 1.2 &&
    netWindowGainPct >= 1.2 &&
    roomToAraPct >= 8.0 &&
    upperWickPct < 38 &&
    (rvolIntraday >= 1.35 || intradayValueIdr >= 3_000_000_000);

  return {
    isStaircase,
    staircaseSteps,
    staircaseLow,
    roomToAraPct,
    aboveVwapRatio,
  };
}

function evaluateDayTradeStock(
  meta: { symbol: string; name: string; sector: string; yahooTicker: string },
  rawBars: Raw5mBar[],
  ihsg: DayTradeIhsgStatus | null,
  opts?: { customAudit?: boolean }
): DayTradeCandidate | null {
  const days = groupByDate(rawBars);
  if (days.length < 2) return null;

  const curDay = days[days.length - 1];
  const prevDays = days.slice(0, days.length - 1);
  if (curDay.bars.length < 3) return null;

  const prevClose = prevDays[prevDays.length - 1].bars.slice(-1)[0].close;
  const barsWithVwap = computeVwapSeries(curDay.bars);
  const last = barsWithVwap[barsWithVwap.length - 1];

  const dayHigh = Math.max(...barsWithVwap.map((b) => b.high));
  const dayLow = Math.min(...barsWithVwap.map((b) => b.low));
  const intradayRangePct = dayLow > 0 ? ((dayHigh - dayLow) / dayLow) * 100 : 0;
  const upperWickPct =
    dayHigh > dayLow ? ((dayHigh - last.close) / (dayHigh - dayLow)) * 100 : 0;

  // Average daily intraday range across previous days (Beta / Movability)
  const prevRanges = prevDays.map((d) => {
    const hi = Math.max(...d.bars.map((b) => b.high));
    const lo = Math.min(...d.bars.map((b) => b.low));
    return lo > 0 ? ((hi - lo) / lo) * 100 : 0;
  });
  const avgRange5dPct =
    prevRanges.length > 0
      ? Number((prevRanges.reduce((a, b) => a + b, 0) / prevRanges.length).toFixed(2))
      : Number(intradayRangePct.toFixed(2));

  // Opening Range Breakout (first 3 bars = 09:00-09:15 WIB)
  const orbSlice = barsWithVwap.slice(0, Math.min(3, barsWithVwap.length));
  const orb15High = Math.max(...orbSlice.map((b) => b.high));
  const orb15Low = Math.min(...orbSlice.map((b) => b.low));

  // Intraday Relative Volume (same elapsed bar count vs previous 3-4 days)
  const elapsedBars = barsWithVwap.length;
  const curVolTotal = barsWithVwap.reduce((s, b) => s + b.volume, 0);
  const prevSameTimeVols = prevDays.map((d) =>
    d.bars.slice(0, Math.min(elapsedBars, d.bars.length)).reduce((s, b) => s + b.volume, 0)
  );
  const avgSameTimeVol =
    prevSameTimeVols.length > 0
      ? prevSameTimeVols.reduce((a, b) => a + b, 0) / prevSameTimeVols.length
      : 0;
  const rvolIntraday =
    avgSameTimeVol > 0 ? Number((curVolTotal / avgSameTimeVol).toFixed(2)) : 1.0;

  // Liquidity check: current intraday value traded & average previous daily value traded
  const intradayValueIdr = Math.round(curVolTotal * last.vwap);
  const prevDailyValues = prevDays.map((d) => {
    const v = d.bars.reduce((s, b) => s + b.volume, 0);
    const avgP = d.bars[d.bars.length - 1].close;
    return v * avgP;
  });
  const avgPrevDailyVal =
    prevDailyValues.length > 0
      ? prevDailyValues.reduce((a, b) => a + b, 0) / prevDailyValues.length
      : intradayValueIdr;
  const effectiveValueIdr = Math.max(intradayValueIdr, avgPrevDailyVal);

  const changePct = prevClose > 0 ? Number((((last.close - prevClose) / prevClose) * 100).toFixed(2)) : 0;
  const distToVwapPct =
    last.vwap > 0 ? Number((((last.close - last.vwap) / last.vwap) * 100).toFixed(2)) : 0;
  const araLimitPct = getBeiAraLimitPct(prevClose);

  // Recent 5m momentum (last 3 bars slope)
  const recent3 = barsWithVwap.slice(-3);
  const momSlope =
    recent3.length >= 2 && recent3[0].close > 0
      ? ((recent3[recent3.length - 1].close - recent3[0].close) / recent3[0].close) * 100
      : 0;
  const momentum5m: DayTradeCandidate['momentum5m'] =
    momSlope >= 0.45 && last.close >= last.vwap
      ? 'MENGUAT'
      : momSlope <= -0.5 || last.close < last.vwap * 0.992
        ? 'MELEMAH'
        : 'KONSOLIDASI';

  // Detect progressive 5m Staircase VWAP accumulation before daily ATH/ARA (POLA / CSMI pattern)
  const staircase = detectIntradayStaircase(
    barsWithVwap,
    prevClose,
    araLimitPct,
    upperWickPct,
    rvolIntraday,
    effectiveValueIdr,
    distToVwapPct
  );

  // --- 7 Syarat Anti-Jebakan Day Trader ---
  const ihsgDefensive = ihsg?.mode === 'DEFENSIF_IHSG_MERAH';
  const rsIntradayVsIhsg = ihsg ? changePct - ihsg.changePct : changePct;

  // 1. High-Beta Movability (avoid dead slow stocks eaten by 0.4% BEI fee)
  const volatilityOk = avgRange5dPct >= 3.2 || intradayRangePct >= 3.8 || staircase.isStaircase;
  // 2. Intraday RVOL Explosion (real active money today)
  const rvolThreshold = ihsgDefensive ? 2.2 : 1.7;
  const rvolOk = rvolIntraday >= rvolThreshold || (staircase.isStaircase && rvolIntraday >= 1.35);
  // 3. VWAP, ORB & Staircase Control (institutional intraday support held)
  const aboveVwap = last.close >= last.vwap * 0.996;
  const aboveOrb = last.close >= orb15High * 0.996;
  const nearVwapPullback = distToVwapPct >= -0.4 && distToVwapPct <= 1.1 && dayHigh > orb15High;
  const vwapStructureOk = aboveVwap && (aboveOrb || nearVwapPullback || staircase.isStaircase);
  // 4. Anti-FOMO / Anti-Pucuk (do NOT chase > +2.8% above VWAP, unless clean Staircase <= +4% with >=8% room to ARA)
  const overextendedVwap = staircase.isStaircase ? distToVwapPct > 4.0 : distToVwapPct > 2.8;
  const alreadyNearAra = staircase.isStaircase
    ? staircase.roomToAraPct < 8.0
    : changePct >= Math.min(8.5, araLimitPct * 0.42);
  const antiFomoOk = !overextendedVwap && !alreadyNearAra && changePct >= 0.8;
  // 5. Anti-Guyuran Pucuk (no heavy upper wick rejection & not dumping)
  const heavyWickRejection = intradayRangePct >= 2.5 && upperWickPct >= 42;
  const antiWickDumpOk = !heavyWickRejection && momentum5m !== 'MELEMAH';
  // 6. Fast Exit Liquidity (Non-FCA > Rp 50 & >= Rp 5 M/hari, or >= Rp 1.5 M for custom Top Movers audit)
  const minValFloor = opts?.customAudit ? 1_500_000_000 : 5_000_000_000;
  const liquidityOk = last.close > 50 && effectiveValueIdr >= minValFloor;
  // 7. IHSG Intraday Guard (green IHSG OR strong relative strength leader +2% vs IHSG / clean staircase leader)
  const marketGuardOk =
    !ihsgDefensive ||
    (rsIntradayVsIhsg >= 2.0 && rvolIntraday >= 2.2) ||
    (staircase.isStaircase && rsIntradayVsIhsg >= 1.8);

  const checks: ConfluenceCheck[] = [
    {
      label: '1. Penggerak Cepat / High-Beta (Range 5H >= 3,2%)',
      passed: volatilityOk,
      detail: `Avg range 5H ${avgRange5dPct.toFixed(1)}% · Range hari ini ${intradayRangePct.toFixed(1)}% (cukup lebar melewati fee BEI 0,4% PP).`,
    },
    {
      label: `2. Ledakan Volume Intraday (RVOL >= ${rvolThreshold.toFixed(1)}x)`,
      passed: rvolOk,
      detail: `RVOL jam ini ${rvolIntraday.toFixed(2)}x rata-rata jam yang sama 3–4 hari terakhir.`,
    },
    {
      label: '3. Kontrol VWAP, ORB-15m & Pola Tangga 5m',
      passed: vwapStructureOk,
      detail: staircase.isStaircase
        ? `POLA TANGGA NAIK (${staircase.staircaseSteps} tingkat Higher-Low) di atas VWAP Rp ${Math.round(last.vwap).toLocaleString('id-ID')} (${distToVwapPct >= 0 ? '+' : ''}${distToVwapPct.toFixed(2)}%) · Ruang ke ARA +${staircase.roomToAraPct.toFixed(1)}%.`
        : `Harga Rp ${last.close.toLocaleString('id-ID')} vs VWAP Rp ${Math.round(last.vwap).toLocaleString('id-ID')} (${distToVwapPct >= 0 ? '+' : ''}${distToVwapPct.toFixed(2)}%) · ORB-15m High Rp ${orb15High.toLocaleString('id-ID')} · Tangga 5m: ${staircase.staircaseSteps} tingkat.`,
    },
    {
      label: '4. Anti-FOMO & Ruang Naik Sebelum ARA (>= +8%)',
      passed: antiFomoOk,
      detail: overextendedVwap
        ? `BAHAYA PUCUK: Harga sudah +${distToVwapPct.toFixed(1)}% di atas VWAP — rawan dibanting bandar ke VWAP.`
        : alreadyNearAra
          ? `BAHAYA KEJAR HARGA: Sudah naik +${changePct.toFixed(1)}% (sisa ruang ARA hanya +${staircase.roomToAraPct.toFixed(1)}%) — risiko profit taking mendadak tinggi.`
          : `Zona sehat (+${changePct.toFixed(1)}%, jarak VWAP ${distToVwapPct >= 0 ? '+' : ''}${distToVwapPct.toFixed(2)}%, sisa ruang ARA +${staircase.roomToAraPct.toFixed(1)}%).`,
    },
    {
      label: '5. Bebas Guyuran Pucuk (Upper Wick < 42%)',
      passed: antiWickDumpOk,
      detail: heavyWickRejection
        ? `JEBAKAN GUYURAN: Ekor atas ${upperWickPct.toFixed(0)}% (sempat ke Rp ${dayHigh.toLocaleString('id-ID')} lalu dibanting).`
        : `Ekor atas terkendali ${upperWickPct.toFixed(0)}% · Momentum 5m ${momentum5m}.`,
    },
    {
      label: opts?.customAudit
        ? '6. Likuiditas Keluar Cepat (>= Rp 1,5 M Top Movers & Non-FCA)'
        : '6. Likuiditas Keluar Cepat (>= Rp 5 M/hari & Non-FCA)',
      passed: liquidityOk,
      detail:
        effectiveValueIdr < 5_000_000_000 && liquidityOk
          ? `Nilai transaksi Rp ${(effectiveValueIdr / 1e9).toFixed(1)} M (Mid-Small Cap — kurangi ukuran lot agar mudah keluar cepat).`
          : `Nilai transaksi aktif Rp ${(effectiveValueIdr / 1e9).toFixed(1)} M · Harga Rp ${last.close.toLocaleString('id-ID')} (aman keluar cepat).`,
    },
    {
      label: '7. Penjaga Arus IHSG Intraday (Anti-Melawan Indeks)',
      passed: marketGuardOk,
      detail: ihsg
        ? `IHSG ${ihsg.changePct >= 0 ? '+' : ''}${ihsg.changePct.toFixed(2)}% (${ihsg.mode === 'AGRESIF_TERUKUR' ? 'Mendukung' : 'Defensif'}) · RS intraday ${rsIntradayVsIhsg >= 0 ? '+' : ''}${rsIntradayVsIhsg.toFixed(2)}%.`
        : 'Data IHSG intraday tidak tersedia.',
    },
  ];

  const score = checks.filter((c) => c.passed).length;

  // --- Intraday Execution Plan (Tick-Rounded, Tight Stop Below VWAP / Staircase Floor) ---
  const entryIdeal = staircase.isStaircase
    ? roundToBeiTick(Math.max(last.vwap, Math.min(last.close, staircase.staircaseLow * 1.005)), 'floor')
    : roundToBeiTick(Math.max(last.vwap, Math.min(last.close, orb15High)), 'floor');
  const entryMax = roundToBeiTick(
    staircase.isStaircase
      ? Math.min(last.vwap * 1.036, last.close * 1.008)
      : Math.min(last.vwap * 1.022, last.close * 1.008),
    'ceil'
  );
  const structuralStop = staircase.isStaircase
    ? Math.min(last.vwap * 0.992, staircase.staircaseLow * 0.995)
    : Math.min(entryIdeal * 0.982, last.vwap * 0.99);
  const clampedStop = Math.max(
    entryIdeal * (staircase.isStaircase ? 0.965 : 0.972),
    Math.min(entryIdeal * 0.985, structuralStop)
  );
  const cutLoss = roundToBeiTick(clampedStop, 'floor');

  const tp1MovePct = staircase.isStaircase
    ? Math.min(5.5, Math.max(3.2, staircase.roomToAraPct * 0.35))
    : Math.min(4.2, Math.max(2.6, avgRange5dPct * 0.65));
  const tp2MovePct = staircase.isStaircase
    ? Math.min(11.0, Math.max(6.5, staircase.roomToAraPct * 0.7))
    : Math.min(8.5, Math.max(5.0, avgRange5dPct * 1.2));
  const tp1 = roundToBeiTick(entryIdeal * (1 + tp1MovePct / 100), 'ceil');
  const tp2 = roundToBeiTick(entryIdeal * (1 + tp2MovePct / 100), 'ceil');

  const riskPct = Number((((entryIdeal - cutLoss) / Math.max(1, entryIdeal)) * 100).toFixed(2));
  const rewardTp1Pct = Number((((tp1 - entryIdeal) / Math.max(1, entryIdeal)) * 100).toFixed(2));
  const netRewardAfterFeePct = Number((rewardTp1Pct - BEI_ROUNDTRIP_FEE_PCT).toFixed(2));
  const riskRewardNet = Number(
    (Math.max(0.1, netRewardAfterFeePct) / Math.max(0.5, riskPct + BEI_ROUNDTRIP_FEE_PCT)).toFixed(2)
  );

  const plan: DayTradePlan = {
    entryIdeal,
    entryMax,
    cutLoss,
    tp1,
    tp2,
    riskPct,
    rewardTp1Pct,
    netRewardAfterFeePct,
    riskRewardNet,
    lotCostIdr: Math.round(last.close * 100),
  };

  // --- Classification & Trap Blocking ---
  let grade: DayTradeGrade = 'TIDAK_LAYAK';
  let setupType: DayTradeSetupType = 'NETRAL';
  let trapWarning: string | null = null;
  let headline = 'Belum ada dorongan volume / pola tangga 5-menit yang bersih';
  let executionRule =
    'Jangan memaksakan transaksi day trade jika RVOL rendah atau harga di bawah VWAP. Tunggu konfirmasi Sesi 1 (09:15–10:30) atau Sesi 2 (13:30–14:30 WIB).';

  if (liquidityOk && (overextendedVwap || alreadyNearAra) && changePct >= 3.0) {
    grade = 'JEBAKAN_FOMO';
    setupType = 'JEBAKAN_PUCUK';
    trapWarning = `DIBLOKIR ANTI-FOMO: Harga sudah +${changePct.toFixed(1)}% (${distToVwapPct >= 0 ? '+' : ''}${distToVwapPct.toFixed(1)}% dari VWAP, sisa ruang ARA +${staircase.roomToAraPct.toFixed(1)}%). Data audit 5-menit BEI membuktikan kejar pucuk memiliki rasio gagal sangat tinggi.`;
    headline = `Jebakan Pucuk FOMO (+${changePct.toFixed(1)}%, +${distToVwapPct.toFixed(1)}% di atas VWAP) — Jangan Kejar!`;
    executionRule = `JANGAN KEJAR di harga sekarang! Jika tetap ingin masuk, antre sabar HANYA jika koreksi sehat kembali mendekati VWAP Rp ${Math.round(last.vwap).toLocaleString('id-ID')} tanpa jebol.`;
  } else if (liquidityOk && heavyWickRejection && (rvolIntraday >= 1.4 || intradayRangePct >= 3.5)) {
    grade = 'JEBAKAN_FOMO';
    setupType = 'JEBAKAN_GUYURAN';
    trapWarning = `DIBLOKIR ANTI-GUYURAN: Sempat melonjak ke Rp ${dayHigh.toLocaleString('id-ID')} lalu dibanting (ekor atas ${upperWickPct.toFixed(0)}%). Bandar memanfaatkan lonjakan pagi untuk jualan.`;
    headline = `Jebakan Guyuran Intraday (Upper Wick ${upperWickPct.toFixed(0)}%) — Hindari!`;
    executionRule =
      'Hindari beli pantulan pertama saham yang sudah diguyur ekor atas panjang karena banyak ritel nyangkut di pucuk siap jual di setiap kenaikan kecil.';
  } else if (
    staircase.isStaircase &&
    liquidityOk &&
    antiWickDumpOk &&
    marketGuardOk
  ) {
    grade = 'SIAP_EKSEKUSI';
    setupType = 'STAIRCASE_VWAP';
    headline = `Pola Tangga Naik VWAP (${staircase.staircaseSteps} tingkat · Ruang ARA +${staircase.roomToAraPct.toFixed(0)}% · RVOL ${rvolIntraday.toFixed(1)}x)`;
    executionRule = `Pola akumulasi berjenjang 5-menit (sebelum ATH harian). Masuk terukur di Rp ${entryIdeal.toLocaleString('id-ID')}–Rp ${entryMax.toLocaleString('id-ID')}, WAJIB pasang Cut Loss ketat di bawah tangga/VWAP Rp ${cutLoss.toLocaleString('id-ID')}. Jual 50% di TP1 Rp ${tp1.toLocaleString('id-ID')} dan trailing sisa lot ikuti VWAP hingga menjelang ARA/15:30 WIB.`;
  } else if (
    liquidityOk &&
    volatilityOk &&
    rvolOk &&
    vwapStructureOk &&
    antiFomoOk &&
    antiWickDumpOk &&
    marketGuardOk &&
    score >= 6
  ) {
    grade = 'SIAP_EKSEKUSI';
    setupType = nearVwapPullback ? 'PULLBACK_VWAP' : 'BREAKOUT_AWAL';
    headline =
      setupType === 'PULLBACK_VWAP'
        ? `Pullback Sehat di VWAP (RVOL ${rvolIntraday.toFixed(1)}x · Beta ${avgRange5dPct.toFixed(1)}%)`
        : `Breakout Awal ORB-15m + VWAP (RVOL ${rvolIntraday.toFixed(1)}x · Bebas FOMO)`;
    executionRule = `Masuk bertahap di area Rp ${entryIdeal.toLocaleString('id-ID')}–Rp ${entryMax.toLocaleString('id-ID')} (jangan kejar di atas Rp ${entryMax.toLocaleString('id-ID')}). Jual 50% di TP1 Rp ${tp1.toLocaleString('id-ID')} (+${rewardTp1Pct.toFixed(1)}% / net +${netRewardAfterFeePct.toFixed(1)}% setelah fee), geser SL ke harga modal, dan WAJIB tutup sebelum 15:30 WIB jika momentum macet.`;
  } else if (
    liquidityOk &&
    volatilityOk &&
    antiWickDumpOk &&
    aboveVwap &&
    (rvolIntraday >= 1.3 || changePct >= 1.0 || staircase.staircaseSteps >= 2) &&
    score >= 4
  ) {
    grade = 'PANTAU_VWAP';
    setupType = staircase.staircaseSteps >= 2 ? 'STAIRCASE_VWAP' : nearVwapPullback ? 'PULLBACK_VWAP' : 'BREAKOUT_AWAL';
    headline = ihsgDefensive
      ? `Pantau Pullback VWAP (${score}/7) — Mode Defensif IHSG Merah, Tunggu RVOL >= 2,2x`
      : `Pantau Area VWAP (${score}/7) · RVOL ${rvolIntraday.toFixed(1)}x · Tangga ${staircase.staircaseSteps} tingkat · ORB Rp ${orb15High.toLocaleString('id-ID')}`;
    executionRule = `Masukkan watchlist intraday. Eksekusi HANYA jika volume meledak >= ${rvolThreshold.toFixed(1)}x dan candle 5-menit membentuk Higher Low kuat di atas VWAP Rp ${Math.round(last.vwap).toLocaleString('id-ID')} dengan ruang ARA >= 8%.`;
  }

  return {
    symbol: meta.symbol,
    name: meta.name,
    sector: meta.sector,
    tradingDate: curDay.date,
    lastBarTimeWib: last.timeWib,
    lastPrice: last.close,
    prevClose,
    changePct,
    dayHigh,
    dayLow,
    vwap: Number(last.vwap.toFixed(2)),
    distToVwapPct,
    orb15High,
    orb15Low,
    intradayRangePct: Number(intradayRangePct.toFixed(2)),
    avgRange5dPct,
    upperWickPct: Number(upperWickPct.toFixed(0)),
    rvolIntraday,
    intradayValueIdr: effectiveValueIdr,
    momentum5m,
    isStaircase: staircase.isStaircase,
    staircaseSteps: staircase.staircaseSteps,
    staircaseLow: Number(staircase.staircaseLow.toFixed(0)),
    roomToAraPct: staircase.roomToAraPct,
    grade,
    setupType,
    score,
    totalChecks: checks.length,
    checks,
    headline,
    trapWarning,
    executionRule,
    plan,
    bars: barsWithVwap.slice(-45), // latest intraday session bars for Price vs VWAP chart
  };
}

function sortDayTradeCandidates(candidates: DayTradeCandidate[]) {
  const gradeRank: Record<DayTradeGrade, number> = {
    SIAP_EKSEKUSI: 4,
    PANTAU_VWAP: 3,
    JEBAKAN_FOMO: 2,
    TIDAK_LAYAK: 1,
  };

  candidates.sort((a, b) => {
    const gDiff = gradeRank[b.grade] - gradeRank[a.grade];
    if (gDiff !== 0) return gDiff;
    if (a.isStaircase !== b.isStaircase) return a.isStaircase ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return b.rvolIntraday - a.rvolIntraday;
  });
}

export async function auditCustomDayTradeSymbols(
  rawSymbols: string[]
): Promise<DayTradeScanResponse> {
  const cleaned = Array.from(
    new Set(
      rawSymbols
        .map((s) => normalizeIdxSymbol(s))
        .filter((s): s is string => Boolean(s))
    )
  ).slice(0, 8);

  if (cleaned.length === 0) {
    throw new Error('Masukkan minimal 1 kode saham BEI 4 huruf (contoh: POLA, CSMI, GPRA).');
  }

  const ihsgBars = await fetch5mBars('^JKSE').catch(() => null);
  const ihsgIntraday = buildIhsgStatus(ihsgBars);

  const settled = await Promise.all(
    cleaned.map(async (symbol) => {
      const known = IDX_SYMBOL_MAP.get(symbol);
      const meta = known ?? {
        symbol,
        yahooTicker: `${symbol}.JK`,
        name: `Emiten ${symbol} Tbk`,
        sector: 'Top Movers BEI',
      };
      const bars = await fetch5mBars(meta.yahooTicker).catch(() => null);
      if (!bars) return null;
      return evaluateDayTradeStock(meta, bars, ihsgIntraday, { customAudit: true });
    })
  );

  const candidates = settled.filter((item): item is DayTradeCandidate => item !== null);
  sortDayTradeCandidates(candidates);

  return {
    scannedAt: new Date().toISOString(),
    cached: false,
    stale: false,
    ihsgIntraday,
    summary: {
      totalScanned: candidates.length,
      staircaseCount: candidates.filter((c) => c.isStaircase || c.setupType === 'STAIRCASE_VWAP').length,
      readyCount: candidates.filter((c) => c.grade === 'SIAP_EKSEKUSI').length,
      watchVwapCount: candidates.filter((c) => c.grade === 'PANTAU_VWAP').length,
      trapBlockedCount: candidates.filter((c) => c.grade === 'JEBAKAN_FOMO').length,
      highVelocityCount: candidates.filter((c) => c.avgRange5dPct >= 3.5 && c.rvolIntraday >= 1.5)
        .length,
    },
    candidates,
  };
}

export async function scanIntradayDayTrade(forceRefresh = false): Promise<DayTradeScanResponse> {
  if (!forceRefresh && dayTradeCache && dayTradeCache.expiresAt > Date.now()) {
    return { ...dayTradeCache.data, cached: true };
  }

  try {
    const ihsgBars = await fetch5mBars('^JKSE').catch(() => null);
    const ihsgIntraday = buildIhsgStatus(ihsgBars);

    const candidates: DayTradeCandidate[] = [];
    // Fast parallel batches of 20 (~1.8-2.4s for all 108 IDX stocks)
    for (let i = 0; i < IDX_UNIVERSE.length; i += 20) {
      const batch = IDX_UNIVERSE.slice(i, i + 20);
      const settled = await Promise.all(
        batch.map(async (meta) => {
          const bars = await fetch5mBars(meta.yahooTicker).catch(() => null);
          if (!bars) return null;
          return evaluateDayTradeStock(meta, bars, ihsgIntraday);
        })
      );
      for (const item of settled) {
        if (item) candidates.push(item);
      }
    }

    sortDayTradeCandidates(candidates);

    const response: DayTradeScanResponse = {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      ihsgIntraday,
      summary: {
        totalScanned: candidates.length,
        staircaseCount: candidates.filter((c) => c.isStaircase || c.setupType === 'STAIRCASE_VWAP').length,
        readyCount: candidates.filter((c) => c.grade === 'SIAP_EKSEKUSI').length,
        watchVwapCount: candidates.filter((c) => c.grade === 'PANTAU_VWAP').length,
        trapBlockedCount: candidates.filter((c) => c.grade === 'JEBAKAN_FOMO').length,
        highVelocityCount: candidates.filter((c) => c.avgRange5dPct >= 3.5 && c.rvolIntraday >= 1.5)
          .length,
      },
      candidates,
    };

    if (candidates.length > 0) {
      dayTradeCache = { data: response, expiresAt: Date.now() + DAYTRADE_CACHE_TTL_MS };
      lkgDayTradeCache = response;
    }

    return response;
  } catch {
    if (lkgDayTradeCache) {
      return { ...lkgDayTradeCache, cached: true, stale: true };
    }
    return {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: true,
      ihsgIntraday: null,
      summary: {
        totalScanned: 0,
        staircaseCount: 0,
        readyCount: 0,
        watchVwapCount: 0,
        trapBlockedCount: 0,
        highVelocityCount: 0,
      },
      candidates: [],
    };
  }
}
