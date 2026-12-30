import type {
  AraWatchInfo,
  BsjpAnalysis,
  BsjpBacktestStats,
  BsjpGrade,
  BsjpMode,
  BsjpPlan,
  BuffettAnalysis,
  BuffettGrade,
  Candle,
  ConfluenceCheck,
  ExitUrgency,
  ExitWarning,
  IndexSummary,
  InvisiblePattern,
  MacroRadarSummary,
  ManipulationRisk,
  MultiBaggerAnalysis,
  MultiBaggerFundamentalProfile,
  MultiBaggerStage,
  SignalStatus,
  StockAnalysis,
  StockFundamentals,
  TechnicalSnapshot,
  TradePlan,
  TrendRegime,
  Validated1to4dAnalysis,
  Validated1to4dBacktestStats,
  Validated1to4dGrade,
  Validated1to4dPlan,
} from './idxTypes.ts';
import { computeStockMacroAlignment } from './idxMacro.ts';
import { getBeiAraLimitPct, roundToBeiTick } from './idxUniverse.ts';

export interface RawOhlcv {
  date: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export function calcEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let ema = sum / period;
  out[period - 1] = ema;

  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function calcRsiSeries(closes: number[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

export function calcMacd(closes: number[]): {
  macd: number;
  signal: number;
  histogram: number;
  prevHistogram: number;
} {
  const ema12 = calcEmaSeries(closes, 12);
  const ema26 = calcEmaSeries(closes, 26);
  const macdLine: number[] = [];

  for (let i = 0; i < closes.length; i++) {
    const fast = ema12[i];
    const slow = ema26[i];
    if (fast !== null && slow !== null) {
      macdLine.push(fast - slow);
    }
  }

  if (macdLine.length < 10) {
    return { macd: 0, signal: 0, histogram: 0, prevHistogram: 0 };
  }

  const signalSeries = calcEmaSeries(macdLine, 9);
  const lastIdx = macdLine.length - 1;
  const prevIdx = Math.max(0, lastIdx - 1);

  const macd = macdLine[lastIdx] ?? 0;
  const signal = signalSeries[lastIdx] ?? 0;
  const prevMacd = macdLine[prevIdx] ?? 0;
  const prevSignal = signalSeries[prevIdx] ?? 0;

  return {
    macd,
    signal,
    histogram: macd - signal,
    prevHistogram: prevMacd - prevSignal,
  };
}

export function calcAtr(candles: RawOhlcv[], period = 14): number {
  if (candles.length < period + 1) {
    const last = candles[candles.length - 1];
    return last ? Math.max(1, last.high - last.low) : 0;
  }

  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trs.push(tr);
  }

  let atr = trs.slice(0, period).reduce((acc, v) => acc + v, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

/**
 * Chaikin Money Flow (CMF 20): mengukur akumulasi vs distribusi institusi secara kumulatif.
 */
export function calcCmf(candles: RawOhlcv[], period = 20): number {
  const window = candles.slice(-period);
  if (window.length === 0) return 0;

  let mfvSum = 0;
  let volSum = 0;
  for (const c of window) {
    const hlRange = c.high - c.low;
    const mfm = hlRange > 0 ? ((c.close - c.low) - (c.high - c.close)) / hlRange : 0;
    mfvSum += mfm * c.volume;
    volSum += c.volume;
  }
  if (volSum <= 0) return 0;
  return mfvSum / volSum;
}

/**
 * Money Flow Index (MFI 14): RSI berbobot volume untuk mendeteksi arus uang riil.
 */
export function calcMfi(candles: RawOhlcv[], period = 14): number {
  if (candles.length <= period) return 50;
  const slice = candles.slice(-(period + 1));

  let posFlow = 0;
  let negFlow = 0;
  for (let i = 1; i < slice.length; i++) {
    const prevTp = (slice[i - 1].high + slice[i - 1].low + slice[i - 1].close) / 3;
    const curTp = (slice[i].high + slice[i].low + slice[i].close) / 3;
    const rawMoneyFlow = curTp * slice[i].volume;
    if (curTp > prevTp) posFlow += rawMoneyFlow;
    else if (curTp < prevTp) negFlow += rawMoneyFlow;
  }

  if (negFlow === 0) return posFlow > 0 ? 100 : 50;
  const ratio = posFlow / negFlow;
  return 100 - 100 / (1 + ratio);
}

export function calcObvSeries(candles: RawOhlcv[]): number[] {
  const obv: number[] = [];
  let running = 0;
  for (let i = 0; i < candles.length; i++) {
    if (i > 0) {
      if (candles[i].close > candles[i - 1].close) running += candles[i].volume;
      else if (candles[i].close < candles[i - 1].close) running -= candles[i].volume;
    }
    obv.push(running);
  }
  return obv;
}

/**
 * Backtest Historis 6 Bulan Nyata untuk Pola BSJP (Beli Sore Jual Pagi):
 * Mengukur pada hari-hari historis saat emiten tutup kuat (+1.8%+, CLV >= 0.70, Vol >= 1.2x),
 * seberapa sering besok harinya benar-benar memberi dorongan naik >= +1.5% (di atas fee BEI 0.4%).
 */
export function runBsjpHistoricalBacktest(raw: RawOhlcv[]): BsjpBacktestStats {
  if (raw.length < 25) {
    return {
      sampleCount: 0,
      winRateNextDayPct: 0,
      gapUpRatePct: 0,
      avgNextHighPct: 0,
      avgNextLowPct: 0,
      avgNextClosePct: 0,
      morningFadeRatePct: 0,
    };
  }

  let sampleCount = 0;
  let wins = 0;
  let gapUps = 0;
  let fadedRed = 0;
  let sumNextHighPct = 0;
  let sumNextLowPct = 0;
  let sumNextClosePct = 0;

  for (let i = 20; i < raw.length - 1; i++) {
    const cur = raw[i];
    const prev = raw[i - 1];
    const next = raw[i + 1];

    if (prev.close <= 0 || cur.close <= 0) continue;
    const dayPct = ((cur.close - prev.close) / prev.close) * 100;
    const rng = cur.high - cur.low;
    const clv = rng > 0 ? (cur.close - cur.low) / rng : 0.5;

    let volSum = 0;
    for (let j = i - 20; j < i; j++) volSum += raw[j].volume;
    const volMa = volSum / 20;
    const volRatio = volMa > 0 ? cur.volume / volMa : 1;

    // Historical BSJP footprint: strong green close near high with above-average volume
    if (dayPct >= 1.8 && dayPct <= 15 && clv >= 0.7 && volRatio >= 1.2) {
      sampleCount++;
      const nextHighPct = ((next.high - cur.close) / cur.close) * 100;
      const nextLowPct = ((next.low - cur.close) / cur.close) * 100;
      const nextClosePct = ((next.close - cur.close) / cur.close) * 100;
      sumNextHighPct += nextHighPct;
      sumNextLowPct += nextLowPct;
      sumNextClosePct += nextClosePct;
      if (nextHighPct >= 1.5) wins++;
      if (next.open > cur.close) gapUps++;
      if (nextClosePct <= 0) fadedRed++;
    }
  }

  if (sampleCount === 0) {
    return {
      sampleCount: 0,
      winRateNextDayPct: 0,
      gapUpRatePct: 0,
      avgNextHighPct: 0,
      avgNextLowPct: 0,
      avgNextClosePct: 0,
      morningFadeRatePct: 0,
    };
  }

  return {
    sampleCount,
    winRateNextDayPct: Number(((wins / sampleCount) * 100).toFixed(1)),
    gapUpRatePct: Number(((gapUps / sampleCount) * 100).toFixed(1)),
    avgNextHighPct: Number((sumNextHighPct / sampleCount).toFixed(2)),
    avgNextLowPct: Number((sumNextLowPct / sampleCount).toFixed(2)),
    avgNextClosePct: Number((sumNextClosePct / sampleCount).toFixed(2)),
    morningFadeRatePct: Number(((fadedRed / sampleCount) * 100).toFixed(1)),
  };
}

/**
 * Backtest Historis 6 Bulan untuk Jalur 2: BSJP Rebound Pullback (Anti-IHSG Merah).
 * Mengukur pada hari-hari saat saham leader/high-beta koreksi merah sehat (-2.2% s/d -7.5%)
 * dekat/di atas EMA20 tanpa panik volume (Vol <= 1.8x), seberapa sering besok pagi-siang memantul >= +1.5%.
 */
export function runBsjpReboundBacktest(raw: RawOhlcv[]): BsjpBacktestStats {
  if (raw.length < 28) {
    return {
      sampleCount: 0,
      winRateNextDayPct: 0,
      gapUpRatePct: 0,
      avgNextHighPct: 0,
      avgNextLowPct: 0,
      avgNextClosePct: 0,
      morningFadeRatePct: 0,
    };
  }

  let sampleCount = 0;
  let wins = 0;
  let gapUps = 0;
  let fadedRed = 0;
  let sumNextHighPct = 0;
  let sumNextLowPct = 0;
  let sumNextClosePct = 0;

  for (let i = 25; i < raw.length - 1; i++) {
    const cur = raw[i];
    const prev = raw[i - 1];
    const next = raw[i + 1];
    if (prev.close <= 50 || cur.close <= 50) continue;

    const dayPct = ((cur.close - prev.close) / prev.close) * 100;
    if (dayPct > -2.0 || dayPct < -7.8) continue;

    let closeSum20 = 0;
    let volSum20 = 0;
    for (let j = i - 20; j < i; j++) {
      closeSum20 += raw[j].close;
      volSum20 += raw[j].volume;
    }
    const ma20 = closeSum20 / 20;
    const volMa20 = volSum20 / 20;
    const volRatio = volMa20 > 0 ? cur.volume / volMa20 : 1;

    const priorBase = raw[i - 6]?.close ?? prev.close;
    const ret5dPrior = priorBase > 0 ? ((prev.close - priorBase) / priorBase) * 100 : 0;

    let rngSum10 = 0;
    for (let j = i - 10; j < i; j++) {
      rngSum10 += raw[j].low > 0 ? ((raw[j].high - raw[j].low) / raw[j].low) * 100 : 0;
    }
    const avgRange10 = rngSum10 / 10;

    if (
      cur.close >= ma20 * 0.955 &&
      (ret5dPrior >= 4.5 || avgRange10 >= 4.2) &&
      volRatio <= 1.8
    ) {
      sampleCount++;
      const nextHighPct = ((next.high - cur.close) / cur.close) * 100;
      const nextLowPct = ((next.low - cur.close) / cur.close) * 100;
      const nextClosePct = ((next.close - cur.close) / cur.close) * 100;
      sumNextHighPct += nextHighPct;
      sumNextLowPct += nextLowPct;
      sumNextClosePct += nextClosePct;
      if (nextHighPct >= 1.5) wins++;
      if (next.open > cur.close) gapUps++;
      if (nextClosePct <= 0) fadedRed++;
    }
  }

  if (sampleCount === 0) {
    return {
      sampleCount: 0,
      winRateNextDayPct: 0,
      gapUpRatePct: 0,
      avgNextHighPct: 0,
      avgNextLowPct: 0,
      avgNextClosePct: 0,
      morningFadeRatePct: 0,
    };
  }

  return {
    sampleCount,
    winRateNextDayPct: Number(((wins / sampleCount) * 100).toFixed(1)),
    gapUpRatePct: Number(((gapUps / sampleCount) * 100).toFixed(1)),
    avgNextHighPct: Number((sumNextHighPct / sampleCount).toFixed(2)),
    avgNextLowPct: Number((sumNextLowPct / sampleCount).toFixed(2)),
    avgNextClosePct: Number((sumNextClosePct / sampleCount).toFixed(2)),
    morningFadeRatePct: Number(((fadedRed / sampleCount) * 100).toFixed(1)),
  };
}

/**
 * 6-Month Empirical Backtest for Silent Accumulation BSJP (ala GPRA & FUTR):
 * Quiet/flat price (-1.5% to +2.8%) near/above EMA20 while volume spikes >= 1.6x
 * and candle closes in upper half (CLV >= 45%).
 */
function runBsjpSilentAccumBacktest(raw: RawOhlcv[]): BsjpBacktestStats {
  let sampleCount = 0;
  let wins = 0;
  let gapUps = 0;
  let fadedRed = 0;
  let sumNextHighPct = 0;
  let sumNextLowPct = 0;
  let sumNextClosePct = 0;

  for (let i = 20; i < raw.length - 1; i++) {
    const cur = raw[i];
    const prev = raw[i - 1];
    const next = raw[i + 1];
    if (prev.close <= 0 || cur.close <= 0) continue;

    const dayPct = ((cur.close - prev.close) / prev.close) * 100;
    if (dayPct < -1.5 || dayPct > 2.8) continue;

    const range = cur.high - cur.low;
    const clv = range > 0 ? (cur.close - cur.low) / range : 0.5;
    if (clv < 0.45) continue;

    let volSum20 = 0;
    let closeSum20 = 0;
    for (let j = i - 20; j < i; j++) {
      volSum20 += raw[j].volume;
      closeSum20 += raw[j].close;
    }
    const avgVol20 = volSum20 / 20;
    const ma20 = closeSum20 / 20;
    const volRatio = avgVol20 > 0 ? cur.volume / avgVol20 : 0;

    if (volRatio >= 1.6 && cur.close >= ma20 * 0.98) {
      sampleCount++;
      const nextHighPct = ((next.high - cur.close) / cur.close) * 100;
      const nextLowPct = ((next.low - cur.close) / cur.close) * 100;
      const nextClosePct = ((next.close - cur.close) / cur.close) * 100;
      sumNextHighPct += nextHighPct;
      sumNextLowPct += nextLowPct;
      sumNextClosePct += nextClosePct;
      if (nextHighPct >= 1.5) wins++;
      if (next.open > cur.close) gapUps++;
      if (nextClosePct <= 0) fadedRed++;
    }
  }

  if (sampleCount === 0) {
    return {
      sampleCount: 0,
      winRateNextDayPct: 0,
      gapUpRatePct: 0,
      avgNextHighPct: 0,
      avgNextLowPct: 0,
      avgNextClosePct: 0,
      morningFadeRatePct: 0,
    };
  }

  return {
    sampleCount,
    winRateNextDayPct: Number(((wins / sampleCount) * 100).toFixed(1)),
    gapUpRatePct: Number(((gapUps / sampleCount) * 100).toFixed(1)),
    avgNextHighPct: Number((sumNextHighPct / sampleCount).toFixed(2)),
    avgNextLowPct: Number((sumNextLowPct / sampleCount).toFixed(2)),
    avgNextClosePct: Number((sumNextClosePct / sampleCount).toFixed(2)),
    morningFadeRatePct: Number(((fadedRed / sampleCount) * 100).toFixed(1)),
  };
}

export function runValidated1to4dBacktest(raw: RawOhlcv[]): Validated1to4dBacktestStats {
  if (raw.length < 30) {
    return {
      sampleCount: 0,
      athHit2PctRate: 0,
      athHit3PctRate: 0,
      avgAth4dNetPct: 0,
      avgClose4dNetPct: 0,
    };
  }

  const closes = raw.map((c) => c.close);
  const ema20Series = calcEmaSeries(closes, 20);
  const rsi14Series = calcRsiSeries(closes, 14);
  const FEE_PCT = 0.4; // Standard round-trip BEI buy+sell fee ~0.40%

  let sampleCount = 0;
  let hit2Count = 0;
  let hit3Count = 0;
  let sumAthNetPct = 0;
  let sumClose4dNetPct = 0;

  for (let i = 20; i <= raw.length - 5; i++) {
    const cur = raw[i];
    const ref10 = raw[i - 10];
    const ema20 = ema20Series[i];
    const rsi14 = rsi14Series[i];
    if (!cur || !ref10 || ema20 === null || rsi14 === null || cur.close <= 50 || ref10.close <= 0 || ema20 <= 0) {
      continue;
    }

    const ret10d = ((cur.close - ref10.close) / ref10.close) * 100;
    const distEma20 = ((cur.close - ema20) / ema20) * 100;
    const rng = cur.high - cur.low;
    const clv = rng > 0 ? (cur.close - cur.low) / rng : 0.5;
    const isGreen = cur.close >= cur.open;

    if (ret10d <= -8.0 && distEma20 <= -5.0 && rsi14 <= 42.0 && isGreen && clv >= 0.6) {
      sampleCount++;
      let maxHigh4d = cur.close;
      for (let k = 1; k <= 4; k++) {
        if (raw[i + k].high > maxHigh4d) {
          maxHigh4d = raw[i + k].high;
        }
      }
      const athNet = ((maxHigh4d - cur.close) / cur.close) * 100 - FEE_PCT;
      const close4dNet = ((raw[i + 4].close - cur.close) / cur.close) * 100 - FEE_PCT;
      sumAthNetPct += athNet;
      sumClose4dNetPct += close4dNet;
      if (athNet >= 2.0) hit2Count++;
      if (athNet >= 3.0) hit3Count++;
    }
  }

  if (sampleCount === 0) {
    return {
      sampleCount: 0,
      athHit2PctRate: 0,
      athHit3PctRate: 0,
      avgAth4dNetPct: 0,
      avgClose4dNetPct: 0,
    };
  }

  return {
    sampleCount,
    athHit2PctRate: Number(((hit2Count / sampleCount) * 100).toFixed(1)),
    athHit3PctRate: Number(((hit3Count / sampleCount) * 100).toFixed(1)),
    avgAth4dNetPct: Number((sumAthNetPct / sampleCount).toFixed(2)),
    avgClose4dNetPct: Number((sumClose4dNetPct / sampleCount).toFixed(2)),
  };
}

function buildValidated1to4dAnalysis(params: {
  raw: RawOhlcv[];
  last: RawOhlcv;
  lastIdx: number;
  ema20: number;
  rsi14: number;
  closeLocationValue: number;
  avgValue20Idr: number;
  ihsgRsi5: number | null;
  ihsgChangePct: number | null;
  ihsgDistanceToEma20Pct: number | null;
}): Validated1to4dAnalysis {
  const {
    raw,
    last,
    lastIdx,
    ema20,
    rsi14,
    closeLocationValue,
    avgValue20Idr,
    ihsgRsi5,
    ihsgChangePct,
    ihsgDistanceToEma20Pct,
  } = params;

  const ref10 = raw[Math.max(0, lastIdx - 10)];
  const return10dRaw = ref10 && ref10.close > 0 ? ((last.close - ref10.close) / ref10.close) * 100 : 0;
  const distEma20Raw = ema20 > 0 ? ((last.close - ema20) / ema20) * 100 : 0;
  const isGreenCandle = last.close >= last.open;
  const clvPct = Math.round(closeLocationValue * 100);

  // Exact 6 empirically validated conditions (Nov–Dec 2026 validation + Oct 2026 crash stress-test)
  const rule1LiquidityOk = last.close > 50 && avgValue20Idr >= 5_000_000_000;
  const rule2Discount10dOk = return10dRaw <= -8.0;
  const rule3StretchEma20Ok = distEma20Raw <= -5.0;
  const rule4RsiOversoldOk = rsi14 <= 42.0;
  const rule5AbsorptionOk = isGreenCandle && closeLocationValue >= 0.6;
  const rule6IhsgRegimeOk = ihsgRsi5 !== null && ihsgRsi5 <= 55.0;
  const ihsgStrictTier = ihsgRsi5 !== null && ihsgRsi5 <= 50.0;

  const ihsgCrashCaution =
    (ihsgChangePct !== null && ihsgChangePct <= -1.5) ||
    (ihsgDistanceToEma20Pct !== null && ihsgDistanceToEma20Pct <= -8.0);

  const crashCautionNote = ihsgCrashCaution
    ? `Peringatan Rezim Crash IHSG (${
        ihsgChangePct !== null ? `${ihsgChangePct >= 0 ? '+' : ''}${ihsgChangePct.toFixed(2)}% hari ini` : 'tekanan tinggi'
      }${
        ihsgDistanceToEma20Pct !== null ? `, jarak EMA20 ${ihsgDistanceToEma20Pct.toFixed(1)}%` : ''
      }): Perkecil ukuran posisi, prioritaskan ambil profit cepat +2,5% s/d +4% pada pantulan intraday H+1/H+2 (46% puncak crash terjadi di H+1), dan disiplin Cut Loss berbasis EOD Close -6%.`
    : null;

  const checks: ConfluenceCheck[] = [
    {
      label: '1. Likuiditas & Non-FCA (Harga > Rp 50 & Avg 20H >= Rp 5 M/hari)',
      passed: rule1LiquidityOk,
      detail: `Harga Rp ${last.close.toLocaleString('id-ID')} · Avg transaksi 20H Rp ${(avgValue20Idr / 1e9).toFixed(1)} M/hari`,
    },
    {
      label: '2. Diskon 10 Hari Tajam (Return 10H <= -8,0%)',
      passed: rule2Discount10dOk,
      detail: `Perubahan 10 sesi terakhir ${return10dRaw >= 0 ? '+' : ''}${return10dRaw.toFixed(2)}% (syarat <= -8,0%)`,
    },
    {
      label: '3. Teregang di Bawah EMA 20 (Jarak EMA 20 <= -5,0%)',
      passed: rule3StretchEma20Ok,
      detail: `Jarak ke EMA 20: ${distEma20Raw >= 0 ? '+' : ''}${distEma20Raw.toFixed(2)}% (EMA20 Rp ${Math.round(ema20).toLocaleString('id-ID')})`,
    },
    {
      label: '4. Jenuh Jual Terukur (RSI 14 <= 42,0)',
      passed: rule4RsiOversoldOk,
      detail: `RSI(14) saat ini ${rsi14.toFixed(1)} (syarat <= 42,0)`,
    },
    {
      label: '5. Konfirmasi Penyerapan / Bukan Pisau Jatuh (Candle Hijau & CLV >= 60%)',
      passed: rule5AbsorptionOk,
      detail: `${isGreenCandle ? 'Candle Hijau (Close >= Open)' : 'Candle Merah (Close < Open)'} · CLV ${clvPct}% (syarat >= 60%)`,
    },
    {
      label: '6. Filter Rezim IHSG — Anti-Beli di Pucuk Indeks (IHSG RSI 5 <= 55,0)',
      passed: rule6IhsgRegimeOk,
      detail:
        ihsgRsi5 !== null
          ? `IHSG RSI(5) ${ihsgRsi5.toFixed(1)}${
              ihsgStrictTier
                ? ' — Zona Ketat Prioritas (<= 50,0)'
                : rule6IhsgRegimeOk
                  ? ' — Zona Valid Standar (<= 55,0)'
                  : ' — Pucuk indeks (> 55,0), tahan entry baru'
            }`
          : 'Data RSI(5) IHSG belum tersedia — tahan entry sampai konfirmasi indeks.',
    },
  ];

  const passedChecks = checks.filter((c) => c.passed).length;
  const allSixPassed =
    rule1LiquidityOk &&
    rule2Discount10dOk &&
    rule3StretchEma20Ok &&
    rule4RsiOversoldOk &&
    rule5AbsorptionOk &&
    rule6IhsgRegimeOk;

  const isNearWatch =
    !allSixPassed &&
    rule1LiquidityOk &&
    rule6IhsgRegimeOk &&
    return10dRaw <= -5.0 &&
    distEma20Raw <= -3.0 &&
    rsi14 <= 45.0;

  let grade: Validated1to4dGrade = 'TIDAK_LOLOS';
  if (allSixPassed) {
    grade = ihsgStrictTier ? 'PRIORITAS_KETAT' : 'LOLOS_VALID';
  } else if (isNearWatch) {
    grade = 'PANTAU_DEKAT';
  }

  // BEI Tick-Rounded 1-4 Day Execution Plan
  const entryClose = roundToBeiTick(last.close, 'nearest');
  const tp1 = roundToBeiTick(entryClose * 1.03, 'ceil');
  const tp2 = roundToBeiTick(Math.max(tp1 * 1.015, entryClose * 1.05), 'ceil');
  const eodCutLoss = roundToBeiTick(entryClose * 0.94, 'floor');

  const plan: Validated1to4dPlan = {
    entryClose,
    tp1,
    tp2,
    eodCutLoss,
    riskPct: Number((((entryClose - eodCutLoss) / entryClose) * 100).toFixed(2)),
    rewardTp1Pct: Number((((tp1 - entryClose) / entryClose) * 100).toFixed(2)),
    rewardTp2Pct: Number((((tp2 - entryClose) / entryClose) * 100).toFixed(2)),
    timeStopDays: 4,
  };

  const backtest = runValidated1to4dBacktest(raw);

  let headline = 'Belum memenuhi 6 syarat Screener Valid & Reliabel 1–4 Hari';
  let executionRule =
    'Tunggu keenam syarat Rubber-Band Absorption terpenuhi (diskon 10H <= -8%, jarak EMA20 <= -5%, RSI14 <= 42, candle hijau CLV >= 60%, likuiditas >= Rp 5M/hr, IHSG RSI5 <= 55).';

  if (grade === 'PRIORITAS_KETAT') {
    headline = `Prioritas Ketat 6/6 (IHSG RSI5 ${ihsgRsi5?.toFixed(1)} <= 50) · Ret10H ${return10dRaw.toFixed(1)}% · dEMA20 ${distEma20Raw.toFixed(1)}% · CLV ${clvPct}%`;
    executionRule = ihsgCrashCaution
      ? `Entry sore (15:40–15:50 WIB) atau pembukaan H+1 dengan porsi lebih kecil karena IHSG sedang crash. Utamakan jual bertahap cepat di TP1 Rp ${tp1.toLocaleString('id-ID')} (+${plan.rewardTp1Pct.toFixed(1)}%) pada pantulan H+1/H+2, sisa di TP2 Rp ${tp2.toLocaleString('id-ID')}. Time-Stop wajib H+4; Cut Loss berbasis EOD Close <= Rp ${eodCutLoss.toLocaleString('id-ID')} (-6%).`
      : `Entry di area penutupan sore (15:40–15:50 WIB) atau pembukaan H+1 (maks 3–5 posisi paling likuid). Ambil profit bertahap 50% di TP1 Rp ${tp1.toLocaleString('id-ID')} (+${plan.rewardTp1Pct.toFixed(1)}%) pada H+1/H+2 dan sisa di TP2 Rp ${tp2.toLocaleString('id-ID')} (+${plan.rewardTp2Pct.toFixed(1)}%). Time-Stop disiplin di hari ke-4; Cut Loss berbasis EOD Close <= Rp ${eodCutLoss.toLocaleString('id-ID')} (-6%).`;
  } else if (grade === 'LOLOS_VALID') {
    headline = `Lolos Valid 6/6 (IHSG RSI5 ${ihsgRsi5?.toFixed(1)} <= 55) · Ret10H ${return10dRaw.toFixed(1)}% · dEMA20 ${distEma20Raw.toFixed(1)}% · CLV ${clvPct}%`;
    executionRule = ihsgCrashCaution
      ? `Entry terukur sore / Open H+1 dengan porsi kecil (IHSG crash). Kunci profit cepat di TP1 Rp ${tp1.toLocaleString('id-ID')} (+${plan.rewardTp1Pct.toFixed(1)}%) pada pantulan H+1/H+2. Time-Stop H+4; Cut Loss berbasis EOD Close <= Rp ${eodCutLoss.toLocaleString('id-ID')} (-6%).`
      : `Entry sore (15:40–15:50 WIB) atau Open H+1. Target TP1 Rp ${tp1.toLocaleString('id-ID')} (+${plan.rewardTp1Pct.toFixed(1)}%) & TP2 Rp ${tp2.toLocaleString('id-ID')} (+${plan.rewardTp2Pct.toFixed(1)}%) dalam 1–4 hari bursa. Time-Stop wajib H+4; Cut Loss EOD Close <= Rp ${eodCutLoss.toLocaleString('id-ID')} (-6%).`;
  } else if (grade === 'PANTAU_DEKAT') {
    headline = `Pantau Dekat (${passedChecks}/6) — Sudah tertekan (${return10dRaw.toFixed(1)}% / 10H), tunggu konfirmasi penyerapan penuh`;
    executionRule =
      'Belum lolos 6/6 (biasanya masih menunggu candle hijau dengan CLV >= 60% atau diskon 10H mencapai <= -8%). Pantau menjelang penutupan 15:40 WIB.';
  }

  return {
    qualified: allSixPassed,
    grade,
    passedChecks,
    totalChecks: checks.length,
    checks,
    return10dPct: Number(return10dRaw.toFixed(2)),
    distanceToEma20Pct: Number(distEma20Raw.toFixed(2)),
    rsi14: Number(rsi14.toFixed(1)),
    clvPct,
    isGreenCandle,
    avgValue20Idr: Math.round(avgValue20Idr),
    ihsgRsi5: ihsgRsi5 !== null ? Number(ihsgRsi5.toFixed(1)) : null,
    ihsgChangePct: ihsgChangePct !== null ? Number(ihsgChangePct.toFixed(2)) : null,
    ihsgDistanceToEma20Pct:
      ihsgDistanceToEma20Pct !== null ? Number(ihsgDistanceToEma20Pct.toFixed(2)) : null,
    ihsgCrashCaution,
    crashCautionNote,
    headline,
    executionRule,
    plan,
    backtest,
  };
}

export function analyzeIndex(raw: RawOhlcv[], symbol: string, name: string): IndexSummary | null {
  if (raw.length < 2) return null;
  const closes = raw.map((c) => c.close);
  const ema20Series = calcEmaSeries(closes, 20);
  const ema50Series = calcEmaSeries(closes, 50);
  const rsi5Series = calcRsiSeries(closes, 5);

  const last = raw[raw.length - 1];
  const prev = raw[raw.length - 2];
  const ref20 = raw[Math.max(0, raw.length - 21)];
  const ema20 = ema20Series[raw.length - 1];
  const ema50 = ema50Series[raw.length - 1];
  const rsi5 = rsi5Series[raw.length - 1];

  const change = last.close - prev.close;
  const changePct = prev.close > 0 ? (change / prev.close) * 100 : 0;
  const return20dPct = ref20.close > 0 ? ((last.close - ref20.close) / ref20.close) * 100 : 0;
  const distanceToEma20Pct =
    ema20 !== null && ema20 > 0 ? ((last.close - ema20) / ema20) * 100 : null;

  let regime: 'Bullish' | 'Sideways' | 'Bearish' = 'Sideways';
  if (ema20 !== null && ema50 !== null) {
    if (last.close > ema20 && ema20 > ema50) regime = 'Bullish';
    else if (last.close < ema20 && ema20 < ema50) regime = 'Bearish';
  }

  return {
    symbol,
    name,
    lastDate: last.date,
    lastClose: Number(last.close.toFixed(2)),
    change: Number(change.toFixed(2)),
    changePct: Number(changePct.toFixed(2)),
    return20dPct: Number(return20dPct.toFixed(2)),
    ema20: ema20 !== null ? Number(ema20.toFixed(2)) : null,
    ema50: ema50 !== null ? Number(ema50.toFixed(2)) : null,
    rsi5: rsi5 !== null ? Number(rsi5.toFixed(1)) : null,
    distanceToEma20Pct: distanceToEma20Pct !== null ? Number(distanceToEma20Pct.toFixed(2)) : null,
    regime,
  };
}

function buildBuffettAnalysis(params: {
  symbol: string;
  sector: string;
  lastClose: number;
  changePct: number;
  cmf20: number;
  rsi14: number;
  manipulationRisk: ManipulationRisk;
  thinLiquidity: boolean;
  pennyOrFcaRisk: boolean;
  fundamentals: StockFundamentals | null;
}): BuffettAnalysis {
  const {
    sector,
    lastClose,
    changePct,
    cmf20,
    manipulationRisk,
    thinLiquidity,
    pennyOrFcaRisk,
    fundamentals: f,
  } = params;

  if (!f || (f.peRatio === null && f.pbvRatio === null && f.roePct === null)) {
    return {
      available: false,
      qualified: false,
      grade: 'BUKAN_BUFFETT',
      score: 0,
      totalPillars: 7,
      pillars: [],
      intrinsicValue: null,
      marginOfSafetyPct: null,
      upsideToIntrinsicPct: null,
      buyZoneMax: null,
      capitalGainHorizon: '6–24 bulan (Compounding)',
      headline: 'Data fundamental kuartalan belum tersedia untuk emiten ini',
      actionPlan: 'Tunggu pembaruan laporan keuangan sebelum mempertimbangkan investasi nilai.',
      fundamentals: f,
    };
  }

  const sectorLower = sector.toLowerCase();
  const isFinancial =
    sectorLower.includes('keuangan') ||
    sectorLower.includes('bank') ||
    sectorLower.includes('finansial');
  const isCyclical =
    sectorLower.includes('energi') ||
    sectorLower.includes('bahan baku') ||
    sectorLower.includes('tambang') ||
    sectorLower.includes('komoditas');

  // Conservative Intrinsic Value: Graham Number blended with Conservative Earnings Multiple
  let rawIntrinsic: number | null = null;
  if (f.epsTtm !== null && f.epsTtm > 0 && f.bookValuePerShare !== null && f.bookValuePerShare > 0) {
    const graham = Math.sqrt(22.5 * f.epsTtm * f.bookValuePerShare);
    // Conservative earnings power multiple: cyclical capped at 9x, quality non-cyclical up to 13x
    const roeClamped = Math.min(28, Math.max(10, f.roePct ?? 14));
    const conservativeMult = isCyclical
      ? Math.min(9.5, Math.max(6.5, roeClamped * 0.42))
      : Math.min(13.5, Math.max(8.5, roeClamped * 0.6));
    const epv = f.epsTtm * conservativeMult;
    rawIntrinsic = Math.min(graham, epv * 1.15);
    // Cap optimistic valuation outlier so Margin of Safety stays realistic
    rawIntrinsic = Math.min(rawIntrinsic, lastClose * (isCyclical ? 2.1 : 2.5));
  } else if (f.epsTtm !== null && f.epsTtm > 0) {
    rawIntrinsic = f.epsTtm * (isCyclical ? 8 : 11);
  }

  const intrinsicValue =
    rawIntrinsic !== null && rawIntrinsic > 0 ? roundToBeiTick(rawIntrinsic, 'floor') : null;
  const marginOfSafetyPct =
    intrinsicValue !== null && intrinsicValue > 0
      ? Number((((intrinsicValue - lastClose) / intrinsicValue) * 100).toFixed(1))
      : null;
  const upsideToIntrinsicPct =
    intrinsicValue !== null && lastClose > 0
      ? Number((((intrinsicValue - lastClose) / lastClose) * 100).toFixed(1))
      : null;
  const buyZoneMax =
    intrinsicValue !== null && intrinsicValue > 0
      ? roundToBeiTick(intrinsicValue * 0.75, 'floor')
      : null;

  // --- 7 Pillars of Warren Buffett (Rule #1 Never Lose Money + Compound Capital Gain) ---
  // 1. Economic Moat / High ROE
  const roeOk = f.roePct !== null && f.roePct >= 15;

  // 2. Fortress Balance Sheet (Low Debt / Positive FCF; Banks judged on NPM >= 20% & Dividen)
  let balanceSheetOk = false;
  let balanceSheetDetail = 'Menunggu data rasio utang (DER) & arus kas bebas (FCF).';
  if (isFinancial) {
    balanceSheetOk =
      (f.netMarginPct !== null ? f.netMarginPct >= 20 : true) &&
      (f.dividendYieldPct !== null && f.dividendYieldPct >= 3.5);
    balanceSheetDetail = `Sektor perbankan/keuangan (DER tidak dipakai) · NPM ${
      f.netMarginPct !== null ? `${f.netMarginPct.toFixed(1)}%` : 'N/A'
    } · Dividen ${f.dividendYieldPct !== null ? `${f.dividendYieldPct.toFixed(1)}%` : '0%'}`;
  } else if (f.enriched) {
    const derSafe = f.derRatio === null || f.derRatio <= 1.0;
    const fcfPositive = f.freeCashFlowIdr === null || f.freeCashFlowIdr > 0;
    balanceSheetOk = derSafe && fcfPositive;
    const fcfLabel =
      f.freeCashFlowIdr !== null
        ? `${f.freeCashFlowIdr >= 0 ? '+' : ''}Rp ${(f.freeCashFlowIdr / 1e12).toFixed(2)}T`
        : 'N/A';
    balanceSheetDetail = `DER ${f.derRatio !== null ? `${f.derRatio.toFixed(2)}x` : 'N/A'} (maks 1,0x) · Free Cash Flow ${fcfLabel}`;
  } else {
    balanceSheetOk = f.pbvRatio !== null && f.pbvRatio <= 1.8 && (f.dividendYieldPct ?? 0) >= 3;
    balanceSheetDetail = `Estimasi awal PBV ${f.pbvRatio?.toFixed(2) ?? 'N/A'}x & dividen tunai ${
      f.dividendYieldPct?.toFixed(1) ?? '0'
    }%`;
  }

  // 3. Pricing Power / Strong Profit Margin
  const marginOk = f.enriched
    ? (f.netMarginPct !== null && f.netMarginPct >= 10) ||
      (f.operatingMarginPct !== null && f.operatingMarginPct >= 12)
    : f.roePct !== null && f.roePct >= 16;
  const marginDetail = f.enriched
    ? `Net Margin ${f.netMarginPct !== null ? `${f.netMarginPct.toFixed(1)}%` : 'N/A'} · Operating Margin ${
        f.operatingMarginPct !== null ? `${f.operatingMarginPct.toFixed(1)}%` : 'N/A'
      }${f.revenueGrowthPct !== null ? ` · Pertumbuhan Omzet ${f.revenueGrowthPct >= 0 ? '+' : ''}${f.revenueGrowthPct.toFixed(1)}%` : ''}`
    : `Proxy profitabilitas: ROE ${f.roePct !== null ? `${f.roePct.toFixed(1)}%` : 'N/A'}`;

  // 4. Mispriced Valuation (PER & PBV cheap relative to quality)
  const valuationOk =
    f.peRatio !== null &&
    f.peRatio > 0 &&
    ((f.peRatio <= 11.5 && (f.pbvRatio === null || f.pbvRatio <= 2.2)) ||
      (f.peRatio <= 14.5 && (f.roePct ?? 0) >= 20 && (f.pbvRatio === null || f.pbvRatio <= 3.0)));

  // 5. Rule #1: Margin of Safety >= 25% below Conservative Intrinsic Value
  const mosOk = marginOfSafetyPct !== null && marginOfSafetyPct >= 25;

  // 6. Cash Dividend Shield & Institutional Scale (Avoid small pump-and-dump)
  const mcapT = (f.marketCapIdr ?? 0) / 1e12;
  const dividendAndScaleOk =
    (f.dividendYieldPct ?? 0) >= 3.0 && mcapT >= 3.0 && !pennyOrFcaRisk && !thinLiquidity;

  // 7. Anti-Value-Trap Timing (Discounted from 52W High without active crash/manipulation)
  const disc52w = f.discountFrom52wHighPct ?? 0;
  const antiValueTrapOk =
    manipulationRisk !== 'TINGGI' &&
    changePct > -4.8 &&
    cmf20 >= -0.10 &&
    !pennyOrFcaRisk &&
    !thinLiquidity;

  const pillars: ConfluenceCheck[] = [
    {
      label: '1. Moat Profitabilitas Tinggi (ROE >= 15%)',
      passed: roeOk,
      detail: `ROE ${f.roePct !== null ? `${f.roePct.toFixed(1)}%` : 'N/A'} — bukti bisnis efisien melipatgandakan modal pemegang saham.`,
    },
    {
      label: '2. Benteng Utang & Kas Bebas (Anti-Kebangkrutan)',
      passed: balanceSheetOk,
      detail: balanceSheetDetail,
    },
    {
      label: '3. Margin Keuntungan Kuat (Pricing Power)',
      passed: marginOk,
      detail: marginDetail,
    },
    {
      label: '4. Valuasi Salah Harga (PER & PBV Murah)',
      passed: valuationOk,
      detail: `PER ${f.peRatio !== null ? `${f.peRatio.toFixed(1)}x` : 'N/A'} · PBV ${
        f.pbvRatio !== null ? `${f.pbvRatio.toFixed(2)}x` : 'N/A'
      } · EPS Rp ${f.epsTtm !== null ? Math.round(f.epsTtm).toLocaleString('id-ID') : 'N/A'}`,
    },
    {
      label: '5. Margin of Safety >= 25% (Rule #1 Anti-Rugi)',
      passed: mosOk,
      detail:
        intrinsicValue !== null && marginOfSafetyPct !== null
          ? `Nilai Wajar Konservatif Rp ${intrinsicValue.toLocaleString('id-ID')} · Diskon (MoS) ${marginOfSafetyPct.toFixed(0)}% · Potensi Upside ${
              upsideToIntrinsicPct !== null && upsideToIntrinsicPct >= 0 ? '+' : ''
            }${upsideToIntrinsicPct?.toFixed(0) ?? 0}%`
          : 'Nilai intrinsik belum dapat dihitung (EPS atau BVPS negatif).',
    },
    {
      label: '6. Perisai Dividen Tunai (>= 3%) & Skala Mapan',
      passed: dividendAndScaleOk,
      detail: `Dividen ${f.dividendYieldPct !== null ? `${f.dividendYieldPct.toFixed(1)}%/thn` : '0%'} · Kapitalisasi Pasar Rp ${mcapT.toFixed(1)} Triliun`,
    },
    {
      label: '7. Anti-Value-Trap (Bebas Guyuran Ekstrim & Zona Diskon)',
      passed: antiValueTrapOk,
      detail: `Diskon ${disc52w.toFixed(0)}% dari puncak 52 minggu · CMF ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)} · Risiko manipulasi ${manipulationRisk}`,
    },
  ];

  const score = pillars.filter((p) => p.passed).length;

  let grade: BuffettGrade = 'BUKAN_BUFFETT';
  let qualified = false;
  let headline = 'Belum memenuhi standar Margin of Safety & Moat Warren Buffett';
  let actionPlan =
    'Jangan memaksakan beli jika valuasi belum memberi diskon aman >= 25% atau fundamental utang/laba belum solid.';

  if (
    antiValueTrapOk &&
    mosOk &&
    roeOk &&
    valuationOk &&
    (score >= 6 || (score === 5 && (marginOfSafetyPct ?? 0) >= 35 && (f.roePct ?? 0) >= 18))
  ) {
    grade = 'BELI_DISKON';
    qualified = true;
    headline = `Beli Diskon Buffett (${score}/7) · MoS ${marginOfSafetyPct?.toFixed(0)}% · ROE ${f.roePct?.toFixed(1)}% · Div ${f.dividendYieldPct?.toFixed(1) ?? '0'}%`;
    actionPlan = `Akumulasi bertahap (cicil 3 termin / DCA) di bawah Rp ${(buyZoneMax ?? lastClose).toLocaleString('id-ID')}, bukan all-in sekaligus. Pegang untuk compounding dividen (${f.dividendYieldPct?.toFixed(1) ?? '0'}%/thn) + potensi capital gain +${upsideToIntrinsicPct?.toFixed(0) ?? 0}% menuju nilai wajar Rp ${(intrinsicValue ?? lastClose).toLocaleString('id-ID')}. Evaluasi ulang HANYA jika laba/ROE merosot di bawah 12%.`;
  } else if (score >= 4 && roeOk && !pennyOrFcaRisk && !thinLiquidity) {
    grade = 'PANTAU_NILAI';
    headline = `Bisnis Berkualitas (${score}/7) — Tunggu Diskon Lebih Dalam / Konfirmasi Kas`;
    actionPlan =
      buyZoneMax !== null && lastClose > buyZoneMax
        ? `Bisnis solid (ROE ${f.roePct?.toFixed(1)}%), namun harga saat ini belum cukup murah. Masukkan watchlist dan antre beli bertahap jika turun di bawah Rp ${buyZoneMax.toLocaleString('id-ID')} (MoS >= 25%).`
        : `Periksa laporan kuartal terbaru untuk memastikan arus kas bebas (FCF) dan margin tetap terjaga sebelum mulai cicil.`;
  }

  return {
    available: true,
    qualified,
    grade,
    score,
    totalPillars: pillars.length,
    pillars,
    intrinsicValue,
    marginOfSafetyPct,
    upsideToIntrinsicPct,
    buyZoneMax,
    capitalGainHorizon: isCyclical ? '6–18 bulan (Siklus Komoditas)' : '1–3 tahun (Compounding)',
    headline,
    actionPlan,
    fundamentals: f,
  };
}

export function analyzeStock(
  symbol: string,
  yahooTicker: string,
  name: string,
  sector: string,
  raw: RawOhlcv[],
  options?: {
    ihsgReturn20dPct?: number | null;
    ihsgRegime?: 'Bullish' | 'Sideways' | 'Bearish' | null;
    ihsgRsi5?: number | null;
    ihsgChangePct?: number | null;
    ihsgDistanceToEma20Pct?: number | null;
    macroRadar?: MacroRadarSummary | null;
    fundamentals?: StockFundamentals | null;
    dataProvider?: string;
    isStale?: boolean;
  }
): StockAnalysis | null {
  if (raw.length < 35) return null;

  const closes = raw.map((c) => c.close);
  const ema20Series = calcEmaSeries(closes, 20);
  const ema50Series = calcEmaSeries(closes, 50);
  const rsi14Series = calcRsiSeries(closes, 14);
  const obvSeries = calcObvSeries(raw);
  const macdData = calcMacd(closes);
  const atr14 = calcAtr(raw, 14);
  const atr5 = calcAtr(raw.slice(-12), 5);
  const atr20 = calcAtr(raw.slice(-30), 20);
  const cmf20 = calcCmf(raw, 20);
  const mfi14 = calcMfi(raw, 14);

  const lastIdx = raw.length - 1;
  const last = raw[lastIdx];
  const prev = raw[lastIdx - 1];

  const ema20 = ema20Series[lastIdx] ?? last.close;
  const prevEma20 = ema20Series[lastIdx - 1] ?? prev.close;
  const ema50 = ema50Series[lastIdx] ?? ema20;
  const rsi14 = rsi14Series[lastIdx] ?? 50;
  const prevRsi14 = rsi14Series[lastIdx - 1] ?? rsi14;

  const volWindow = raw.slice(Math.max(0, lastIdx - 20), lastIdx);
  const volumeMa20 =
    volWindow.length > 0
      ? volWindow.reduce((sum, c) => sum + c.volume, 0) / volWindow.length
      : Math.max(1, last.volume);
  const avgValue20Idr =
    volWindow.length > 0
      ? volWindow.reduce((sum, c) => sum + c.close * c.volume, 0) / volWindow.length
      : last.close * last.volume;
  const volumeRatio = volumeMa20 > 0 ? last.volume / volumeMa20 : 1;

  const obvNow = obvSeries[lastIdx];
  const obv10Ago = obvSeries[Math.max(0, lastIdx - 10)];
  const obvDiff = obvNow - obv10Ago;
  const obvThreshold = volumeMa20 * 0.8;
  const obvTrend: 'Akumulasi' | 'Netral' | 'Distribusi' =
    obvDiff > obvThreshold ? 'Akumulasi' : obvDiff < -obvThreshold ? 'Distribusi' : 'Netral';

  const ref20 = raw[Math.max(0, lastIdx - 20)];
  const stockReturn20d = ref20.close > 0 ? ((last.close - ref20.close) / ref20.close) * 100 : 0;
  const relativeStrengthVsIhsg20d =
    typeof options?.ihsgReturn20dPct === 'number'
      ? Number((stockReturn20d - options.ihsgReturn20dPct).toFixed(2))
      : null;

  const vcpRatio = atr20 > 0 ? atr5 / atr20 : 1;
  const dayRange = last.high - last.low;
  const closeLocationValue = dayRange > 0 ? (last.close - last.low) / dayRange : 0.5;
  const araLimitPct = getBeiAraLimitPct(prev.close);

  const recent20 = raw.slice(Math.max(0, lastIdx - 19), lastIdx + 1);
  const prior20 = raw.slice(Math.max(0, lastIdx - 20), lastIdx);
  const prior10 = raw.slice(Math.max(0, lastIdx - 10), lastIdx);
  const support20 = Math.min(...recent20.map((c) => c.low));
  const support10 = prior10.length > 0 ? Math.min(...prior10.map((c) => c.low)) : support20;
  const resistance20 = Math.max(...recent20.map((c) => c.high));
  const prevResistance20 = prior20.length > 0 ? Math.max(...prior20.map((c) => c.high)) : resistance20;

  const change = last.close - prev.close;
  const changePct = prev.close > 0 ? (change / prev.close) * 100 : 0;
  const atrPercent = last.close > 0 ? (atr14 / last.close) * 100 : 2;
  const distanceToEma20Pct = ema20 > 0 ? ((last.close - ema20) / ema20) * 100 : 0;
  const distanceToSupportPct = support20 > 0 ? ((last.close - support20) / support20) * 100 : 0;

  const indicators: TechnicalSnapshot = {
    ema20: Number(ema20.toFixed(2)),
    ema50: Number(ema50.toFixed(2)),
    rsi14: Number(rsi14.toFixed(1)),
    macd: Number(macdData.macd.toFixed(2)),
    macdSignal: Number(macdData.signal.toFixed(2)),
    macdHistogram: Number(macdData.histogram.toFixed(2)),
    prevMacdHistogram: Number(macdData.prevHistogram.toFixed(2)),
    atr14: Number(atr14.toFixed(2)),
    atrPercent: Number(atrPercent.toFixed(2)),
    volumeMa20: Math.round(volumeMa20),
    volumeRatio: Number(volumeRatio.toFixed(2)),
    support20: roundToBeiTick(support20, 'floor'),
    resistance20: roundToBeiTick(resistance20, 'ceil'),
    distanceToEma20Pct: Number(distanceToEma20Pct.toFixed(2)),
    distanceToSupportPct: Number(distanceToSupportPct.toFixed(2)),
    cmf20: Number(cmf20.toFixed(3)),
    mfi14: Number(mfi14.toFixed(1)),
    obvTrend,
    relativeStrengthVsIhsg20d,
    avgValue20Idr: Math.round(avgValue20Idr),
    vcpRatio: Number(vcpRatio.toFixed(2)),
    closeLocationValue: Number(closeLocationValue.toFixed(2)),
    araLimitPct,
  };

  let trend: TrendRegime = 'Konsolidasi';
  if (last.close > ema20 && ema20 > ema50) {
    trend = 'Uptrend Kuat';
  } else if (last.close >= ema50 && last.close <= ema20 * 1.015 && ema20 >= ema50 * 0.99) {
    trend = 'Pullback Sehat';
  } else if (last.close < ema20 && ema20 < ema50) {
    trend = 'Downtrend';
  } else if (last.close < ema20 && macdData.histogram < 0) {
    trend = 'Distribusi / Lemah';
  }

  // --- Invisible Patterns & Anti-Manipulation Guardrails ---
  const invisiblePatterns: InvisiblePattern[] = [];
  const manipulationFlags: string[] = [];

  const recentWindowStart = Math.max(0, lastIdx - 4);
  const olderWindowStart = Math.max(0, lastIdx - 18);
  const olderWindowEnd = Math.max(olderWindowStart + 1, lastIdx - 5);

  let recentMaxClose = -Infinity;
  let recentMaxRsi = -Infinity;
  let recentMinClose = Infinity;
  let recentMinRsi = Infinity;
  for (let i = recentWindowStart; i <= lastIdx; i++) {
    if (raw[i].close > recentMaxClose) recentMaxClose = raw[i].close;
    if (raw[i].close < recentMinClose) recentMinClose = raw[i].close;
    const r = rsi14Series[i];
    if (r !== null) {
      if (r > recentMaxRsi) recentMaxRsi = r;
      if (r < recentMinRsi) recentMinRsi = r;
    }
  }

  let olderMaxClose = -Infinity;
  let olderMaxRsi = -Infinity;
  let olderMinClose = Infinity;
  let olderMinRsi = Infinity;
  for (let i = olderWindowStart; i <= olderWindowEnd; i++) {
    if (raw[i].close > olderMaxClose) olderMaxClose = raw[i].close;
    if (raw[i].close < olderMinClose) olderMinClose = raw[i].close;
    const r = rsi14Series[i];
    if (r !== null) {
      if (r > olderMaxRsi) olderMaxRsi = r;
      if (r < olderMinRsi) olderMinRsi = r;
    }
  }

  const bearishDivergence =
    recentMaxClose > olderMaxClose * 1.015 &&
    recentMaxRsi < olderMaxRsi - 4 &&
    recentMaxRsi > 52;

  const bullishDivergence =
    recentMinClose < olderMinClose * 0.985 &&
    recentMinRsi > olderMinRsi + 4 &&
    recentMinRsi < 48;

  const bullTrap =
    last.high > prevResistance20 &&
    closeLocationValue < 0.35 &&
    volumeRatio >= 1.35;

  const silentChurning =
    volumeRatio >= 1.9 &&
    changePct < 0.6 &&
    distanceToEma20Pct > 2.0 &&
    closeLocationValue < 0.45;

  const price5Ago = raw[Math.max(0, lastIdx - 5)].close;
  const priceUp5d = price5Ago > 0 ? ((last.close - price5Ago) / price5Ago) * 100 : 0;
  const stealthDistribution = priceUp5d > 2.5 && cmf20 < -0.06 && obvTrend === 'Distribusi';

  const pennyOrFcaRisk = last.close <= 50;
  const thinLiquidity = avgValue20Idr < 1_500_000_000 || pennyOrFcaRisk;
  const overextendedFomo = distanceToEma20Pct > 12 || rsi14 > 78 || mfi14 > 85;
  const stealthAccumulation =
    cmf20 >= 0.1 &&
    obvTrend === 'Akumulasi' &&
    mfi14 >= 45 &&
    mfi14 <= 75;

  if (bullTrap) {
    manipulationFlags.push('Jebakan Bull Trap: Breakout intraday gagal & ditutup di area bawah dengan volume tinggi.');
    invisiblePatterns.push({
      code: 'BULL_TRAP',
      type: 'JEBAKAN',
      title: 'Jebakan Bull Trap / Fake Breakout',
      detail: `Harga sempat menembus resistance Rp ${roundToBeiTick(prevResistance20, 'ceil').toLocaleString('id-ID')} lalu dibanting tutup di ${(closeLocationValue * 100).toFixed(0)}% bawah rentang harian (Vol ${volumeRatio.toFixed(2)}x).`,
    });
  }

  if (bearishDivergence) {
    manipulationFlags.push('Bearish Divergence: Harga cetak puncak lebih tinggi namun momentum RSI melemah.');
    invisiblePatterns.push({
      code: 'BEARISH_DIVERGENCE',
      type: 'JEBAKAN',
      title: 'Bearish Divergence Tersembunyi',
      detail: `Harga naik melampaui puncak sebelumnya sementara puncak RSI turun dari ${olderMaxRsi.toFixed(1)} ke ${recentMaxRsi.toFixed(1)} — pola klasik sebelum koreksi tajam.`,
    });
  }

  if (silentChurning || stealthDistribution) {
    manipulationFlags.push('Distribusi Terselubung: Arus uang (CMF/OBV) keluar saat harga tampak ditahan/naik.');
    invisiblePatterns.push({
      code: 'STEALTH_DISTRIBUTION',
      type: 'JEBAKAN',
      title: 'Distribusi Terselubung (Churning)',
      detail: `CMF(20) ${cmf20.toFixed(2)} & OBV ${obvTrend} dengan volume ${volumeRatio.toFixed(2)}x menunjukkan suplai besar dilepas ke pembeli ritel.`,
    });
  }

  if (overextendedFomo) {
    manipulationFlags.push('Area FOMO / Overextended: Jarak harga terlalu jauh dari EMA 20 atau MFI/RSI jenuh beli ekstrem.');
    invisiblePatterns.push({
      code: 'FOMO_OVEREXTENDED',
      type: 'JEBAKAN',
      title: 'Zona Rawan Guyuran (Overextended)',
      detail: `Harga ${distanceToEma20Pct.toFixed(1)}% di atas EMA 20 (RSI ${rsi14.toFixed(1)}, MFI ${mfi14.toFixed(1)}). Jangan mengejar harga di pucuk.`,
    });
  }

  if (pennyOrFcaRisk) {
    manipulationFlags.push(`Saham Rp <= 50 (Risiko Papan FCA): Diblokir otomatis karena rawan terkunci ARB.`);
  } else if (avgValue20Idr < 1_500_000_000) {
    manipulationFlags.push(`Likuiditas Tipis: Rata-rata transaksi Rp ${(avgValue20Idr / 1e9).toFixed(2)} M/hari (< Rp 1.5 M) rawan slippage & manipulasi.`);
  }

  if (bullishDivergence) {
    invisiblePatterns.push({
      code: 'BULLISH_DIVERGENCE',
      type: 'AKUMULASI',
      title: 'Bullish Divergence (Akumulasi Bawah)',
      detail: `Harga mencetak low baru namun RSI justru naik (${olderMinRsi.toFixed(1)} -> ${recentMinRsi.toFixed(1)}), menandakan tekanan jual mulai diserap.`,
    });
  }

  if (stealthAccumulation) {
    invisiblePatterns.push({
      code: 'INSTITUTIONAL_ACCUMULATION',
      type: 'AKUMULASI',
      title: 'Jejak Akumulasi Institusi (CMF & OBV Positif)',
      detail: `Chaikin Money Flow +${cmf20.toFixed(2)}, MFI ${mfi14.toFixed(1)}, dan OBV menanjak menandakan penyerapan barang konsisten.`,
    });
  }

  if (relativeStrengthVsIhsg20d !== null && relativeStrengthVsIhsg20d >= 4.0) {
    invisiblePatterns.push({
      code: 'RS_LEADER',
      type: 'AKUMULASI',
      title: 'Unggul di Atas IHSG (Relative Strength)',
      detail: `Performa 20 hari mengungguli IHSG sebesar +${relativeStrengthVsIhsg20d.toFixed(1)}% — ciri khas saham pemimpin sektor.`,
    });
  }

  let manipulationRisk: ManipulationRisk = 'RENDAH';
  if (
    bullTrap ||
    pennyOrFcaRisk ||
    (bearishDivergence && (silentChurning || stealthDistribution)) ||
    manipulationFlags.length >= 2
  ) {
    manipulationRisk = 'TINGGI';
  } else if (manipulationFlags.length === 1) {
    manipulationRisk = 'SEDANG';
  }

  // --- Early Exit / Breakdown Detection ---
  const exitWarnings: ExitWarning[] = [];

  const brokeBelowEma20 = prev.close >= prevEma20 && last.close < ema20;
  const deepBelowEma20 = distanceToEma20Pct <= -2.5;
  const bearishMacdCross = macdData.prevHistogram >= 0 && macdData.histogram < 0;
  const heavyDistributionDay = changePct <= -2.8 && volumeRatio >= 1.35;
  const sharpDrop = changePct <= -4.0;
  const brokeSupport10 = last.close < support10;
  const rsiRolloverFromOverbought = prevRsi14 >= 68 && rsi14 < prevRsi14 - 3;

  if (brokeSupport10 && volumeRatio >= 1.05) {
    exitWarnings.push({
      code: 'SUPPORT_BREAKDOWN',
      severity: 'KRITIS',
      title: 'Tembus Support 10 Hari',
      detail: `Harga tutup di Rp ${last.close.toLocaleString('id-ID')} (di bawah support Rp ${roundToBeiTick(support10, 'floor').toLocaleString('id-ID')}) dengan volume ${volumeRatio.toFixed(2)}x.`,
    });
  }

  if (heavyDistributionDay || sharpDrop) {
    exitWarnings.push({
      code: 'HEAVY_DISTRIBUTION',
      severity: 'KRITIS',
      title: 'Indikasi Distribusi Berat',
      detail: `Penurunan ${changePct.toFixed(2)}% disertai volume ${volumeRatio.toFixed(2)}x rata-rata 20 hari — tekanan jual masif terdeteksi.`,
    });
  }

  if (bullTrap) {
    exitWarnings.push({
      code: 'BULL_TRAP_EXIT',
      severity: 'KRITIS',
      title: 'Jebakan Bull Trap (Fake Breakout)',
      detail: `Gagal bertahan di atas resistance Rp ${roundToBeiTick(prevResistance20, 'ceil').toLocaleString('id-ID')} disertai guyuran volume ${volumeRatio.toFixed(2)}x.`,
    });
  }

  if (brokeBelowEma20) {
    exitWarnings.push({
      code: 'EMA20_BREAKDOWN',
      severity: 'TINGGI',
      title: 'Breakdown di Bawah EMA 20',
      detail: `Harga menembus ke bawah EMA 20 (Rp ${Math.round(ema20).toLocaleString('id-ID')}), mematahkan struktur swing jangka pendek.`,
    });
  } else if (deepBelowEma20 && last.close < ema50) {
    exitWarnings.push({
      code: 'DOWNTREND_STRUCTURE',
      severity: 'TINGGI',
      title: 'Struktur Downtrend Aktif',
      detail: `Harga ${distanceToEma20Pct.toFixed(1)}% di bawah EMA 20 dan di bawah EMA 50 — risiko penurunan lanjutan tinggi.`,
    });
  }

  if (bearishDivergence) {
    exitWarnings.push({
      code: 'BEARISH_DIV_WARNING',
      severity: 'TINGGI',
      title: 'Peringatan Bearish Divergence',
      detail: `Kenaikan harga tidak didukung momentum RSI/OBV — sering mendahului pembalikan turun mendadak.`,
    });
  }

  if (bearishMacdCross) {
    exitWarnings.push({
      code: 'MACD_BEARISH_CROSS',
      severity: 'TINGGI',
      title: 'MACD Death Cross',
      detail: `Histogram MACD berbalik negatif (${macdData.histogram.toFixed(2)}), menandakan tenaga kenaikan habis.`,
    });
  }

  if (silentChurning || stealthDistribution) {
    exitWarnings.push({
      code: 'STEALTH_DIST_WARN',
      severity: 'WASPADA',
      title: 'Distribusi Halus (CMF Negatif)',
      detail: `CMF(20) ${cmf20.toFixed(2)} menandakan arus keluar tersembunyi di balik pergerakan harga.`,
    });
  }

  if (rsiRolloverFromOverbought) {
    exitWarnings.push({
      code: 'RSI_OVERBOUGHT_ROLLOVER',
      severity: 'WASPADA',
      title: 'RSI Berbalik dari Jenuh Beli',
      detail: `RSI turun dari ${prevRsi14.toFixed(1)} ke ${rsi14.toFixed(1)} — perketat trailing stop untuk mengunci profit.`,
    });
  }

  let exitUrgency: ExitUrgency = 'AMAN';
  if (exitWarnings.some((w) => w.severity === 'KRITIS')) {
    exitUrgency = 'KRITIS';
  } else if (exitWarnings.some((w) => w.severity === 'TINGGI')) {
    exitUrgency = 'TINGGI';
  } else if (exitWarnings.some((w) => w.severity === 'WASPADA')) {
    exitUrgency = 'WASPADA';
  }

  // --- ARA Momentum / Explosive Breakout Radar ---
  const araPriceEstimate = roundToBeiTick(last.close * (1 + getBeiAraLimitPct(last.close) / 100), 'floor');
  const arbPriceEstimate = roundToBeiTick(last.close * (1 - getBeiAraLimitPct(last.close) / 100), 'ceil');

  let expansionStreak = 0;
  for (let i = lastIdx; i >= Math.max(1, lastIdx - 4); i--) {
    const c = raw[i];
    const p = raw[i - 1];
    const pct = p.close > 0 ? ((c.close - p.close) / p.close) * 100 : 0;
    const rng = c.high - c.low;
    const clv = rng > 0 ? (c.close - c.low) / rng : 0.5;
    if (pct >= 3.0 && clv >= 0.72) expansionStreak++;
    else break;
  }

  const nearAraToday = changePct >= araLimitPct * 0.75 && closeLocationValue >= 0.85;
  const freshBreakoutSurge =
    last.close > prevResistance20 &&
    volumeRatio >= 1.8 &&
    closeLocationValue >= 0.75 &&
    cmf20 > 0.05 &&
    !bullTrap;
  const vcpSqueezeReady =
    vcpRatio <= 0.78 &&
    last.close >= ema20 &&
    ema20 >= ema50 * 0.99 &&
    cmf20 >= 0.05 &&
    !bullTrap &&
    !thinLiquidity;

  let araWatch: AraWatchInfo = {
    isCandidate: false,
    stage: 'TIDAK',
    araPriceEstimate,
    arbPriceEstimate,
    expansionStreak,
    headline: 'Tidak dalam fase ledakan momentum ekstrem',
    riskNote: `Batas ARA/ARB BEI sesi berikutnya: +/-${getBeiAraLimitPct(last.close)}%.`,
  };

  if (nearAraToday && !thinLiquidity) {
    araWatch = {
      isCandidate: true,
      stage: 'DEKAT_ARA',
      araPriceEstimate,
      arbPriceEstimate,
      expansionStreak: Math.max(1, expansionStreak),
      headline: `Momentum Ekstrem Mendekati ARA (+${changePct.toFixed(1)}% · Close Near High)`,
      riskNote:
        'Risiko sangat tinggi: saham mendekati/menyentuh ARA rawan profit-taking mendadak, ARB berbalik, atau pantauan UMA BEI. Jangan all-in; gunakan ukuran lot kecil & trailing stop ketat.',
    };
    invisiblePatterns.push({
      code: 'NEAR_ARA_LOCK',
      type: 'MOMENTUM_ARA',
      title: 'Daya Beli Terkunci di Puncak (Dekat ARA)',
      detail: `Naik +${changePct.toFixed(1)}% (batas ARA ${araLimitPct}%) dan tutup di ${(closeLocationValue * 100).toFixed(0)}% puncak rentang harian dengan volume ${volumeRatio.toFixed(2)}x.`,
    });
  } else if (freshBreakoutSurge && !thinLiquidity) {
    araWatch = {
      isCandidate: true,
      stage: 'BREAKOUT_KUAT',
      araPriceEstimate,
      arbPriceEstimate,
      expansionStreak,
      headline: `Breakout Resistance 20H + Lonjakan Volume ${volumeRatio.toFixed(2)}x`,
      riskNote:
        'Kandidat ekspansi lanjutan berisiko tinggi. Tidak ada jaminan ARA berulang — wajib disiplin Cut Loss di bawah titik breakout.',
    };
    invisiblePatterns.push({
      code: 'EXPLOSIVE_BREAKOUT',
      type: 'MOMENTUM_ARA',
      title: 'Breakout Ekspansif dengan Konfirmasi Arus Uang',
      detail: `Tembus high 20 hari dengan volume ${volumeRatio.toFixed(2)}x, CLV ${(closeLocationValue * 100).toFixed(0)}%, dan CMF +${cmf20.toFixed(2)}.`,
    });
  } else if (vcpSqueezeReady) {
    araWatch = {
      isCandidate: true,
      stage: 'KOMPRESI_VCP',
      araPriceEstimate,
      arbPriceEstimate,
      expansionStreak,
      headline: `Fase Kompresi Volatilitas (VCP ${vcpRatio.toFixed(2)}) Siap Ekspansi`,
      riskNote:
        'Volatilitas menyempit dengan akumulasi CMF positif — tunggu trigger breakout di atas resistance 20H dengan lonjakan volume.',
    };
    invisiblePatterns.push({
      code: 'VCP_SQUEEZE',
      type: 'MOMENTUM_ARA',
      title: 'Pola Kompresi Volatilitas (VCP Squeeze)',
      detail: `Rasio ATR5/ATR20 menyempit ke ${vcpRatio.toFixed(2)} saat CMF +${cmf20.toFixed(2)} — sering mendahului pergerakan impulsif kuat.`,
    });
  }

  // --- Stage-2 Multi-Bagger & Silent Institutional Accumulation Detector ---
  const high6m = Math.max(...raw.map((c) => c.high));
  const low6m = Math.min(...raw.map((c) => c.low));
  const distanceFrom6mHighPct = high6m > 0 ? ((last.close - high6m) / high6m) * 100 : 0;
  const recoveryFrom6mLowPct = low6m > 0 ? ((last.close - low6m) / low6m) * 100 : 0;

  const baseWindow60 = raw.slice(Math.max(0, raw.length - 60), Math.max(1, raw.length - 1));
  const pivot60Raw = baseWindow60.length > 0 ? Math.max(...baseWindow60.map((c) => c.high)) : resistance20;
  const pivotPrice = roundToBeiTick(pivot60Raw, 'ceil');
  const distToPivotPct = pivotPrice > 0 ? ((last.close - pivotPrice) / pivotPrice) * 100 : 0;

  // Pocket Pivot / Up-Volume vs Down-Volume Institutional Footprint (last 15 sessions)
  let upVolSum = 0;
  let upDays = 0;
  let downVolSum = 0;
  let downDays = 0;
  const volStart = Math.max(1, raw.length - 15);
  for (let i = volStart; i < raw.length; i++) {
    if (raw[i].close >= raw[i - 1].close) {
      upVolSum += raw[i].volume;
      upDays++;
    } else {
      downVolSum += raw[i].volume;
      downDays++;
    }
  }
  const avgUpVol = upDays > 0 ? upVolSum / upDays : 0;
  const avgDownVol = downDays > 0 ? downVolSum / downDays : 0;
  const upDownVolumeRatio15d =
    avgDownVol > 0 ? Number((avgUpVol / avgDownVol).toFixed(2)) : avgUpVol > 0 ? 2.0 : 1.0;

  // Check if OBV is leading / at 40-day high (smart money accumulating before/during breakout)
  const obvWindow40 = obvSeries.slice(Math.max(0, obvSeries.length - 40));
  const maxObv40 = obvWindow40.length > 0 ? Math.max(...obvWindow40) : obvSeries[lastIdx];
  const obvBreakout = obvSeries[lastIdx] >= maxObv40 * 0.985 && obvTrend === 'Akumulasi';

  // Symptom checks (6 institutional Stage-2 criteria)
  const mbStage2Ok =
    last.close >= ema20 &&
    ema20 >= ema50 &&
    distanceFrom6mHighPct >= -16 &&
    recoveryFrom6mLowPct >= 15;
  const mbAccumulationOk =
    (cmf20 >= 0.08 && (obvTrend === 'Akumulasi' || upDownVolumeRatio15d >= 1.25)) ||
    (obvBreakout && upDownVolumeRatio15d >= 1.35);
  const mbDryUpOk = vcpRatio <= 0.88 || (volumeRatio >= 1.45 && closeLocationValue >= 0.7);
  const mbRsLeaderOk =
    relativeStrengthVsIhsg20d !== null ? relativeStrengthVsIhsg20d >= 4.0 : recoveryFrom6mLowPct >= 25;
  const mbPivotOk = distToPivotPct >= -9.0 && closeLocationValue >= 0.55;
  const mbSafeLiquidityOk =
    !thinLiquidity && !pennyOrFcaRisk && manipulationRisk !== 'TINGGI' && exitUrgency === 'AMAN';

  // Financial Statement Deep Audit for Multi-Bagger (distinguishing Fundamental Super-Runner vs Speculative MGLV-style run)
  const f = options?.fundamentals ?? null;
  const isBankSector = /bank|keuangan/i.test(sector);
  const mbProfitOk =
    f !== null &&
    ((f.epsTtm !== null && f.epsTtm > 0 && f.roePct !== null && f.roePct >= 10) ||
      (f.peRatio !== null && f.peRatio > 0 && f.peRatio <= 28 && (f.netMarginPct ?? 0) >= 8));
  const mbValuationAndHealthOk =
    f !== null &&
    (f.pbvRatio === null || f.pbvRatio <= 6.5) &&
    (isBankSector || f.derRatio === null || f.derRatio <= 1.5) &&
    (f.revenueGrowthPct === null || f.revenueGrowthPct > -15);
  const mbLossOrBubble =
    f !== null &&
    ((f.epsTtm !== null && f.epsTtm <= 0) ||
      (f.roePct !== null && f.roePct < 0) ||
      (f.pbvRatio !== null && f.pbvRatio > 15));

  let fundamentalProfile: MultiBaggerFundamentalProfile = 'DATA_TERBATAS';
  let financialAuditSummary =
    'Data laporan keuangan belum lengkap — perlakukan sebagai murni teknikal & wajib Trailing Stop EMA20.';

  if (f !== null) {
    if (mbProfitOk && mbValuationAndHealthOk && !mbLossOrBubble) {
      fundamentalProfile = 'SUPER_RUNNER_FUNDAMENTAL';
      financialAuditSummary = `Laporan Keuangan Kuat: ROE ${f.roePct?.toFixed(1) ?? '-'}% · PER ${f.peRatio?.toFixed(1) ?? '-'}x · PBV ${f.pbvRatio?.toFixed(2) ?? '-'}x${
        f.derRatio !== null && !isBankSector ? ` · DER ${f.derRatio.toFixed(2)}x` : ''
      }${f.netMarginPct !== null ? ` · NPM ${f.netMarginPct.toFixed(1)}%` : ''}${
        f.revenueGrowthPct !== null ? ` · Omzet ${f.revenueGrowthPct >= 0 ? '+' : ''}${f.revenueGrowthPct.toFixed(1)}%` : ''
      } — kenaikan jangka menengah ditopang laba nyata.`;
    } else if (mbLossOrBubble || !mbProfitOk) {
      fundamentalProfile = 'SPEKULATIF_POLA_MGLV';
      financialAuditSummary = `Pola Spekulatif (Ala MGLV): ${
        f.epsTtm !== null && f.epsTtm <= 0 ? `EPS negatif (${f.epsTtm.toFixed(1)})` : `ROE ${f.roePct?.toFixed(1) ?? '-'}%`
      } · PBV ${f.pbvRatio?.toFixed(2) ?? '-'}x${
        f.netMarginPct !== null ? ` · NPM ${f.netMarginPct.toFixed(1)}%` : ''
      }. Kenaikan digerakkan akumulasi/suplai ketat, bukan laba — WAJIB kawal Trailing Stop EMA20 agar tidak nyangkut pasca-puncak!`;
    } else {
      fundamentalProfile = 'SUPER_RUNNER_FUNDAMENTAL';
      financialAuditSummary = `Fundamental Cukup Sehat: PER ${f.peRatio?.toFixed(1) ?? '-'}x · PBV ${f.pbvRatio?.toFixed(2) ?? '-'}x · ROE ${f.roePct?.toFixed(1) ?? '-'}% — pantau rilis kuartal terbaru.`;
    }
  }

  const mbSymptoms: ConfluenceCheck[] = [
    {
      label: '1. Struktur Stage-2 (Di Atas EMA 20/50 & Dekat Puncak 6B)',
      passed: mbStage2Ok,
      detail: `Jarak ke 6M High ${distanceFrom6mHighPct.toFixed(1)}% · Pulih +${recoveryFrom6mLowPct.toFixed(1)}% dari 6M Low (minim nyangkut di atas).`,
    },
    {
      label: '2. Akumulasi Paus (CMF Kuat + Volume Hari Hijau Dominan)',
      passed: mbAccumulationOk,
      detail: `CMF ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)} · Rasio Vol Naik/Turun 15H: ${upDownVolumeRatio15d.toFixed(2)}x · OBV: ${obvTrend}${obvBreakout ? ' (OBV Breakout)' : ''}.`,
    },
    {
      label: '3. Kontraksi Suplai (VCP Dry-Up) atau Ekspansi Volume',
      passed: mbDryUpOk,
      detail: `VCP Ratio ${vcpRatio.toFixed(2)} · Vol Hari Ini ${volumeRatio.toFixed(2)}x · CLV ${Math.round(closeLocationValue * 100)}%.`,
    },
    {
      label: '4. Pemimpin Pasar (Relative Strength Ungguli IHSG >= +4%)',
      passed: mbRsLeaderOk,
      detail:
        relativeStrengthVsIhsg20d !== null
          ? `Alpha 20H vs IHSG: ${relativeStrengthVsIhsg20d >= 0 ? '+' : ''}${relativeStrengthVsIhsg20d.toFixed(1)}%.`
          : `Pemulihan tren 6 bulan +${recoveryFrom6mLowPct.toFixed(1)}%.`,
    },
    {
      label: '5. Zona Pivot Breakout 60 Hari (Siap Markup)',
      passed: mbPivotOk,
      detail: `Pivot 60H di Rp ${pivotPrice.toLocaleString('id-ID')} (jarak ${distToPivotPct >= 0 ? '+' : ''}${distToPivotPct.toFixed(1)}%).`,
    },
    {
      label: '6. Likuiditas & Anti-Jebakan (Bebas Gorengan Tipis / Bull Trap)',
      passed: mbSafeLiquidityOk,
      detail: mbSafeLiquidityOk
        ? `Likuiditas Rp ${(avgValue20Idr / 1e9).toFixed(1)} M/hari · Bebas jebakan & breakdown.`
        : manipulationFlags[0] || 'Belum memenuhi syarat likuiditas aman / bebas sinyal keluar.',
    },
    {
      label: '7. Audit Laporan Keuangan: Profitabilitas Nyata (EPS > 0 & ROE >= 10%)',
      passed: mbProfitOk,
      detail: f
        ? `EPS Rp ${f.epsTtm?.toFixed(1) ?? 'N/A'} · ROE ${f.roePct?.toFixed(1) ?? 'N/A'}% · Net Margin ${f.netMarginPct?.toFixed(1) ?? 'N/A'}%`
        : 'Data laporan keuangan belum tersedia.',
    },
    {
      label: '8. Audit Neraca & Valuasi Non-Bubble (DER <= 1,5x & PBV <= 6,5x)',
      passed: mbValuationAndHealthOk && !mbLossOrBubble,
      detail: f
        ? `PBV ${f.pbvRatio?.toFixed(2) ?? 'N/A'}x · PER ${f.peRatio?.toFixed(1) ?? 'N/A'}x · DER ${
            isBankSector ? 'Bank (N/A)' : f.derRatio !== null ? `${f.derRatio.toFixed(2)}x` : 'N/A'
          }${f.revenueGrowthPct !== null ? ` · Omzet ${f.revenueGrowthPct >= 0 ? '+' : ''}${f.revenueGrowthPct.toFixed(1)}%` : ''}`
        : 'Data valuasi & neraca belum tersedia.',
    },
  ];

  const mbTechScore = mbSymptoms.slice(0, 6).filter((s) => s.passed).length;
  const mbScore = mbSymptoms.filter((s) => s.passed).length;
  let mbStage: MultiBaggerStage = 'TIDAK';
  let mbHeadline = 'Belum menunjukkan gejala akumulasi Stage-2 multi-bagger.';
  let mbTrailingStrategy =
    'Tunggu pembentukan base akumulasi yang rapi di atas EMA 20/50 sebelum masuk.';

  const profilePrefix =
    fundamentalProfile === 'SUPER_RUNNER_FUNDAMENTAL'
      ? 'Super-Runner Fundamental'
      : fundamentalProfile === 'SPEKULATIF_POLA_MGLV'
        ? 'Spekulatif Pola MGLV (Non-Fundamental)'
        : 'Stage-2 Teknikal';

  if (mbSafeLiquidityOk && mbTechScore >= 5 && mbStage2Ok && mbAccumulationOk) {
    mbStage = 'SIAP_BREAKOUT';
    mbHeadline =
      distToPivotPct >= -1.5
        ? `${profilePrefix} (${mbScore}/8) — Tembus/Uji Pivot Rp ${pivotPrice.toLocaleString('id-ID')} + Akumulasi Paus`
        : `${profilePrefix} (${mbScore}/8) — Siap Breakout Menuju Pivot Rp ${pivotPrice.toLocaleString('id-ID')}`;
    mbTrailingStrategy = `Jangan jual habis di +5%: pasang Cut Loss awal ketat Rp ${roundToBeiTick(Math.min(support10, ema20 - atr14 * 1.1), 'floor').toLocaleString('id-ID')}. Jika naik +15–20%, amankan 30% modal lalu kawal 70% sisa posisi pakai Trailing Stop EMA 20 (Rp ${Math.round(ema20).toLocaleString('id-ID')}) / EMA 50.${
      fundamentalProfile === 'SPEKULATIF_POLA_MGLV'
        ? ' PERINGATAN MGLV: Karena laporan keuangan lemah/mahal, WAJIB keluar total jika tutup di bawah EMA20!'
        : ''
    }`;
  } else if (mbSafeLiquidityOk && mbTechScore >= 4 && mbAccumulationOk) {
    mbStage = 'BASE_AKUMULASI';
    mbHeadline = `${profilePrefix} · Base Akumulasi (${mbScore}/8) — Suplai Mengering & Dana Masuk`;
    mbTrailingStrategy = `Masukkan ke pantauan pra-ledakan jangka menengah. Cicil bertahap dekat EMA 20 atau tunggu konfirmasi tembus pivot Rp ${pivotPrice.toLocaleString('id-ID')} dengan volume >= 1,5x.`;
  }

  const multiBagger: MultiBaggerAnalysis = {
    isCandidate: mbStage !== 'TIDAK',
    stage: mbStage,
    fundamentalProfile,
    score: mbScore,
    totalSymptoms: mbSymptoms.length,
    upDownVolumeRatio15d,
    distanceFrom6mHighPct: Number(distanceFrom6mHighPct.toFixed(1)),
    recoveryFrom6mLowPct: Number(recoveryFrom6mLowPct.toFixed(1)),
    pivotPrice,
    obvBreakout,
    peRatio: f?.peRatio ?? null,
    pbvRatio: f?.pbvRatio ?? null,
    roePct: f?.roePct ?? null,
    derRatio: f?.derRatio ?? null,
    netMarginPct: f?.netMarginPct ?? null,
    revenueGrowthPct: f?.revenueGrowthPct ?? null,
    financialAuditSummary,
    headline: mbHeadline,
    trailingStrategy: mbTrailingStrategy,
    symptoms: mbSymptoms,
  };

  // Compute macro alignment early so BSJP accounts for Foreign Flow / Overnight Risk
  const macroAlignment = computeStockMacroAlignment(symbol, sector, options?.macroRadar ?? null);
  const foreignEnv = options?.macroRadar?.foreignFlowEnvironment ?? 'NETRAL';

  // --- BSJP (Beli Sore Jual Pagi) Smart-Money & Anti-Bandar-Dump Engine ---
  const bsjpBacktest = runBsjpHistoricalBacktest(raw);
  const prevVolAccel = prev.volume > 0 ? last.volume / prev.volume : 1;
  const climaxDistributionRisk = prevVolAccel >= 3.2 && rsi14 > 65;

  const bsjpLiquidityOk = last.close > 50 && avgValue20Idr >= 3_000_000_000;
  const bsjpGainZoneOk = changePct >= 2.0 && changePct <= 11.5;
  const bsjpStrongCloseOk = closeLocationValue >= 0.78 && last.close >= last.open;
  const bsjpVolumeOk = volumeRatio >= 1.2 && !climaxDistributionRisk;
  const bsjpSmartMoneyOk =
    cmf20 >= 0 &&
    obvTrend !== 'Distribusi' &&
    last.close >= ema20 * 0.995 &&
    !bullTrap &&
    !bearishDivergence &&
    !stealthDistribution;
  const bsjpAntiOverboughtOk = rsi14 <= 68 && distanceToEma20Pct <= 11.5;
  const bsjpHistoryOk =
    bsjpBacktest.sampleCount >= 3 && bsjpBacktest.winRateNextDayPct >= 55;
  const bsjpMacroSafeOk =
    macroAlignment.status !== 'HEADWIND' &&
    !(foreignEnv === 'TERTEKAN' && last.close > 2000 && cmf20 < 0.12);

  const bsjpChecks: ConfluenceCheck[] = [
    {
      label: 'Likuid & Non-FCA (Harga > Rp 50, Avg >= Rp 3 M/hari)',
      passed: bsjpLiquidityOk,
      detail: `Harga Rp ${last.close.toLocaleString('id-ID')} · Avg transaksi Rp ${(avgValue20Idr / 1e9).toFixed(1)} M/hari`,
    },
    {
      label: 'Impuls Sore Kuat (+2.0% s/d +11.5%, Bukan Mark-Up Tipis)',
      passed: bsjpGainZoneOk,
      detail: `Perubahan hari ini ${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% (data BEI: impuls >= +2% jauh lebih tinggi peluang lanjutan dibanding +1%)`,
    },
    {
      label: 'Tutup Rapat di Puncak (CLV >= 78% Tanpa Ekor Guyuran)',
      passed: bsjpStrongCloseOk,
      detail: `Posisi tutup ${(closeLocationValue * 100).toFixed(0)}% dari rentang High–Low`,
    },
    {
      label: 'Volume Sehat & Anti-Climax Bandar (Vol >= 1.2x, Non-Exhaustion)',
      passed: bsjpVolumeOk,
      detail: climaxDistributionRisk
        ? `Waspada climax distribusi (Vol ${prevVolAccel.toFixed(1)}x kemarin saat RSI ${rsi14.toFixed(0)})`
        : `Volume ${volumeRatio.toFixed(2)}x MA20 (${prevVolAccel.toFixed(1)}x kemarin)`,
    },
    {
      label: 'Jejak Smart Money / Bandar WAJIB Positif (CMF >= 0 & OBV Non-Distribusi)',
      passed: bsjpSmartMoneyOk,
      detail: `CMF(20) ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)} · OBV: ${obvTrend} · Risiko jebakan: ${manipulationRisk}`,
    },
    {
      label: 'Anti-Jenuh Beli (RSI <= 68 — Blokir Zona Guyuran Pagi Bandar)',
      passed: bsjpAntiOverboughtOk,
      detail: `RSI(14) ${rsi14.toFixed(1)} · Jarak EMA 20: ${distanceToEma20Pct >= 0 ? '+' : ''}${distanceToEma20Pct.toFixed(1)}% (di atas RSI 68, 90% BSJP tutup merah)`,
    },
    {
      label: 'DNA Bandar 6 Bulan Terbukti (Win Rate H+1 >= 55%, Min 3 Sampel)',
      passed: bsjpHistoryOk,
      detail:
        bsjpBacktest.sampleCount > 0
          ? `${bsjpBacktest.sampleCount} sampel 6B: Win Rate >=+1.5% ${bsjpBacktest.winRateNextDayPct.toFixed(0)}% · Avg High +${bsjpBacktest.avgNextHighPct.toFixed(2)}% · Fade Merah ${bsjpBacktest.morningFadeRatePct.toFixed(0)}%`
          : 'Sampel pola 6 bulan belum cukup (< 3x)',
    },
  ];

  const bsjpPassed = bsjpChecks.filter((c) => c.passed).length;

  // BEI Tick-Rounded Morning Execution Plan
  const entryClose = roundToBeiTick(last.close, 'nearest');
  const rawMorningTp1Pct = Math.min(4.5, Math.max(2.0, bsjpBacktest.avgNextHighPct * 0.78 || 2.5));
  const rawMorningTp2Pct = Math.min(8.0, Math.max(rawMorningTp1Pct + 1.8, bsjpBacktest.avgNextHighPct * 1.15 || 4.8));
  const morningTp1 = roundToBeiTick(entryClose * (1 + rawMorningTp1Pct / 100), 'ceil');
  const morningTp2 = roundToBeiTick(Math.max(morningTp1 * 1.015, entryClose * (1 + rawMorningTp2Pct / 100)), 'ceil');

  // Tight morning Cut Loss: below today's low or -2.2% to -3.5% max
  const midDayLow = last.low + (last.close - last.low) * 0.25;
  const maxMorningCl = entryClose * 0.978; // min 2.2% room
  const minMorningCl = entryClose * 0.965; // max 3.5% tight overnight risk cap
  const morningCutLoss = roundToBeiTick(Math.min(maxMorningCl, Math.max(minMorningCl, midDayLow)), 'floor');
  const bsjpRiskPct = Number((((entryClose - morningCutLoss) / entryClose) * 100).toFixed(2));
  const bsjpRewardTp1Pct = Number((((morningTp1 - entryClose) / entryClose) * 100).toFixed(2));

  const bsjpPlan: BsjpPlan = {
    entryClose,
    morningTp1,
    morningTp2,
    morningCutLoss,
    riskPct: bsjpRiskPct,
    rewardTp1Pct: bsjpRewardTp1Pct,
  };

  // Hard Smart-Money & Bandar-Dump Gates (cannot be bypassed by other checks!)
  const bandarDumpBlock =
    !bsjpSmartMoneyOk ||
    !bsjpAntiOverboughtOk ||
    bullTrap ||
    manipulationRisk === 'TINGGI' ||
    (bsjpBacktest.sampleCount >= 3 && bsjpBacktest.winRateNextDayPct < 50);

  let bandarSignal: BsjpAnalysis['bandarSignal'] = 'NETRAL_TEKNIKAL';
  let bandarNote =
    'Arus dana netral — wajib verifikasi Broker Summary & antrean Bid 15:45 WIB sebelum beli.';

  if (bandarDumpBlock) {
    bandarSignal = 'RAWAN_GUYURAN';
    if (!bsjpAntiOverboughtOk) {
      bandarNote = `Zona jenuh beli (RSI ${rsi14.toFixed(0)} > 68) — secara historis bandar sering langsung guyur di pembukaan 09:00 WIB.`;
    } else if (!bsjpSmartMoneyOk) {
      bandarNote = `Arus uang lemah/distribusi (CMF ${cmf20.toFixed(2)}, OBV ${obvTrend}) — kenaikan sore rawan hanya mark-up pancingan.`;
    } else if (bsjpBacktest.sampleCount >= 3 && bsjpBacktest.winRateNextDayPct < 50) {
      bandarNote = `DNA bandar emiten ini buruk untuk BSJP (Win Rate 6B cuma ${bsjpBacktest.winRateNextDayPct.toFixed(0)}%, sering guyur pagi).`;
    } else {
      bandarNote = 'Terdeteksi pola jebakan/distribusi — hindari menginapkan barang.';
    }
  } else if (
    cmf20 >= 0.08 &&
    obvTrend === 'Akumulasi' &&
    bsjpBacktest.winRateNextDayPct >= 60
  ) {
    bandarSignal = 'AKUMULASI_KUAT';
    bandarNote = `Smart Money searah (CMF +${cmf20.toFixed(2)}, OBV Akumulasi, DNA 6B ${bsjpBacktest.winRateNextDayPct.toFixed(0)}%).${
      bsjpBacktest.morningFadeRatePct >= 55
        ? ` Catatan: ${bsjpBacktest.morningFadeRatePct.toFixed(0)}% sesi sempat merah saat tutup sore — wajib jual cepat di lonjakan pagi 09:00–09:30 WIB!`
        : ''
    }`;
  } else if (!bsjpMacroSafeOk) {
    bandarNote = `Teknikal rapi, namun iklim makro/asing (${foreignEnv}) sedang menekan — perkecil lot & ambil TP1 cepat.`;
  }

  let bsjpGrade: BsjpGrade = 'TIDAK_LAYAK';
  let bsjpMode: BsjpMode = 'TIDAK_LAYAK';
  let bsjpQualified = false;
  let bsjpHeadline = 'Belum memenuhi syarat ketat Smart-Money BSJP';

  if (bsjpLiquidityOk && !bandarDumpBlock) {
    if (bsjpPassed >= 6 && bsjpStrongCloseOk && bsjpGainZoneOk && bsjpHistoryOk) {
      bsjpGrade = !bsjpMacroSafeOk && bsjpBacktest.winRateNextDayPct < 65 ? 'KANDIDAT' : 'PRIORITAS';
      bsjpMode = 'MOMENTUM';
      bsjpQualified = true;
      bsjpHeadline =
        bsjpGrade === 'PRIORITAS'
          ? `BSJP Momentum Prioritas (${bsjpPassed}/7) — Smart Money searah · WR 6B ${bsjpBacktest.winRateNextDayPct.toFixed(0)}%`
          : `BSJP Momentum Kandidat (${bsjpPassed}/7) — Iklim asing ${foreignEnv}, perkecil lot & TP cepat pagi`;
    } else if (bsjpPassed >= 5 && bsjpStrongCloseOk && changePct >= 1.5 && bsjpHistoryOk) {
      bsjpGrade = 'KANDIDAT';
      bsjpMode = 'MOMENTUM';
      bsjpQualified = true;
      bsjpHeadline = `BSJP Momentum Kandidat (${bsjpPassed}/7) — Lulus Smart Money & WR 6B ${bsjpBacktest.winRateNextDayPct.toFixed(0)}%`;
    }
  } else if (!bsjpLiquidityOk) {
    bsjpHeadline = 'Diblokir BSJP: Likuiditas < Rp 3 Miliar/hari atau harga <= Rp 50 (Risiko FCA)';
  } else if (bandarDumpBlock) {
    bsjpHeadline = `Diblokir Anti-Bandar-Guyur: ${bandarNote}`;
  }

  // --- Jalur 2: BSJP Rebound Pullback (Anti-IHSG Merah — Backtest 6B WR 70,5% saat IHSG merah) ---
  // Evaluates active recent leaders / high-beta stocks undergoing a healthy red pullback (-2% to -7.5%)
  // near/above EMA20 without panic volume, capturing next morning-to-noon technical rebounds.
  let finalBsjpChecks = bsjpChecks;
  let finalBsjpPassed = bsjpPassed;
  let finalBsjpBacktest = bsjpBacktest;
  let finalBsjpPlan = bsjpPlan;
  let finalBandarSignal = bandarSignal;
  let finalBandarNote = bandarNote;
  let finalExecutionRule =
    'Masuk bertahap 15:40–15:50 WIB HANYA jika Broker Summary sekuritas tidak menunjukkan distribusi bandar & bid tetap tebal. WAJIB pasang auto-sell TP1 di pagi hari (09:00–09:30 WIB) karena secara data BEI ~58% saham BSJP memudar merah menjelang sore.';

  if (!bsjpQualified && last.close > 50 && avgValue20Idr >= 5_000_000_000 && changePct <= -2.0 && changePct >= -7.8) {
    const reboundBacktest = runBsjpReboundBacktest(raw);
    const prior5Base = raw[Math.max(0, lastIdx - 6)]?.close ?? prev.close;
    const ret5dPrior = prior5Base > 0 ? ((prev.close - prior5Base) / prior5Base) * 100 : 0;
    const recent10 = raw.slice(Math.max(0, lastIdx - 10), lastIdx);
    const avgRange10d =
      recent10.length > 0
        ? recent10.reduce((s, x) => s + (x.low > 0 ? ((x.high - x.low) / x.low) * 100 : 0), 0) /
          recent10.length
        : atrPercent;

    const rebLeaderOk = ret5dPrior >= 4.5 || avgRange10d >= 4.2;
    const rebDropZoneOk = changePct <= -2.0 && changePct >= -7.5;
    const rebSupportOk =
      last.close >= ema20 * 0.955 && (ema20 >= ema50 * 0.97 || ret5dPrior >= 6.0);
    const rebNoPanicOk =
      volumeRatio <= 1.75 &&
      !bullTrap &&
      manipulationRisk !== 'TINGGI' &&
      cmf20 >= -0.06;
    const rebRsiRoomOk = rsi14 >= 35 && rsi14 <= 66;
    const rebLiquidityOk = last.close > 50 && avgValue20Idr >= 5_000_000_000;
    const rebHistoryOk =
      (reboundBacktest.sampleCount >= 2 && reboundBacktest.winRateNextDayPct >= 55) ||
      (reboundBacktest.sampleCount < 2 && ret5dPrior >= 7.0 && avgRange10d >= 4.5);
    const rebBadHistoryBlock =
      reboundBacktest.sampleCount >= 3 && reboundBacktest.winRateNextDayPct < 50;

    const reboundChecks: ConfluenceCheck[] = [
      {
        label: '1. Likuid & Non-FCA (Harga > Rp 50, Avg >= Rp 5 M/hari)',
        passed: rebLiquidityOk,
        detail: `Harga Rp ${last.close.toLocaleString('id-ID')} · Avg transaksi Rp ${(avgValue20Idr / 1e9).toFixed(1)} M/hari (mudah keluar pagi-siang).`,
      },
      {
        label: '2. Saham Leader / High-Beta Aktif (Reli 5H >= +4,5% atau Range >= 4,2%)',
        passed: rebLeaderOk,
        detail: `Reli 5H sebelumnya ${ret5dPrior >= 0 ? '+' : ''}${ret5dPrior.toFixed(1)}% · Avg range 10H ${avgRange10d.toFixed(1)}% (ada partisipasi aktif, bukan saham tidur).`,
      },
      {
        label: '3. Koreksi Merah Sehat Sore Ini (-2,0% s/d -7,5%, Bukan ARB)',
        passed: rebDropZoneOk,
        detail: `Diskon hari ini ${changePct.toFixed(2)}% — memicu pantulan teknikal saat pasar panik/IHSG merah.`,
      },
      {
        label: '4. Struktur Support & EMA 20 Masih Terjaga',
        passed: rebSupportOk,
        detail: `Close Rp ${last.close.toLocaleString('id-ID')} vs EMA20 Rp ${Math.round(ema20).toLocaleString('id-ID')} (${distanceToEma20Pct >= 0 ? '+' : ''}${distanceToEma20Pct.toFixed(1)}%).`,
      },
      {
        label: '5. Volume Jual Tidak Panik (Vol <= 1,75x & CMF >= -0,06)',
        passed: rebNoPanicOk,
        detail: `Vol ${volumeRatio.toFixed(2)}x MA20 · CMF(20) ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)} · Risiko jebakan ${manipulationRisk} (bukan distribusi kabur massal).`,
      },
      {
        label: '6. Ruang Pantulan RSI Sehat (RSI 35–66)',
        passed: rebRsiRoomOk,
        detail: `RSI(14) ${rsi14.toFixed(1)} — cukup sejuk untuk technical rebound pagi-siang besok.`,
      },
      {
        label: '7. Rekam Jejak Rebound 6 Bulan Terbukti (WR >= 55%)',
        passed: rebHistoryOk && !rebBadHistoryBlock,
        detail:
          reboundBacktest.sampleCount > 0
            ? `${reboundBacktest.sampleCount} sampel koreksi 6B: Win Rate >=+1.5% ${reboundBacktest.winRateNextDayPct.toFixed(0)}% · Avg High +${reboundBacktest.avgNextHighPct.toFixed(2)}% · Avg Close ${reboundBacktest.avgNextClosePct >= 0 ? '+' : ''}${reboundBacktest.avgNextClosePct.toFixed(2)}%`
            : 'Sampel koreksi < 2x (dinilai dari kekuatan reli leader 5H & volatilitas).',
      },
    ];

    const rebPassed = reboundChecks.filter((c) => c.passed).length;

    if (
      rebLiquidityOk &&
      rebLeaderOk &&
      rebDropZoneOk &&
      rebSupportOk &&
      rebNoPanicOk &&
      !rebBadHistoryBlock &&
      rebPassed >= 5
    ) {
      const rebTp1Pct = Math.min(4.2, Math.max(2.3, reboundBacktest.avgNextHighPct * 0.8 || 2.8));
      const rebTp2Pct = Math.min(7.5, Math.max(rebTp1Pct + 1.8, reboundBacktest.avgNextHighPct * 1.2 || 5.0));
      const rebTp1 = roundToBeiTick(entryClose * (1 + rebTp1Pct / 100), 'ceil');
      const rebTp2 = roundToBeiTick(Math.max(rebTp1 * 1.015, entryClose * (1 + rebTp2Pct / 100)), 'ceil');
      const rebCl = roundToBeiTick(entryClose * 0.972, 'floor'); // Tight -2.8% stop on rebound failure

      bsjpQualified = true;
      bsjpMode = 'REBOUND_PULLBACK';
      bsjpGrade = rebPassed >= 6 && rebHistoryOk ? 'PRIORITAS' : 'KANDIDAT';
      finalBsjpChecks = reboundChecks;
      finalBsjpPassed = rebPassed;
      finalBsjpBacktest = reboundBacktest;
      finalBsjpPlan = {
        entryClose,
        morningTp1: rebTp1,
        morningTp2: rebTp2,
        morningCutLoss: rebCl,
        riskPct: Number((((entryClose - rebCl) / entryClose) * 100).toFixed(2)),
        rewardTp1Pct: Number((((rebTp1 - entryClose) / entryClose) * 100).toFixed(2)),
      };
      finalBandarSignal = cmf20 >= 0.04 ? 'AKUMULASI_KUAT' : 'NETRAL_TEKNIKAL';
      finalBandarNote = `Pola Rebound Leader saat merah (Vol jual ${volumeRatio.toFixed(2)}x tidak panik, CMF ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)}). Secara backtest 6B BEI, pola ini menang 70,5% bahkan di hari IHSG merah karena barang bandar masih terjaga di atas EMA20.`;
      bsjpHeadline =
        bsjpGrade === 'PRIORITAS'
          ? `BSJP Rebound Merah Prioritas (${rebPassed}/7) — Leader Koreksi Sehat · WR Rebound ${reboundBacktest.sampleCount > 0 ? `${reboundBacktest.winRateNextDayPct.toFixed(0)}%` : 'Leader Aktif'}`
          : `BSJP Rebound Merah Kandidat (${rebPassed}/7) — Diskon ${changePct.toFixed(1)}% Dekat EMA20`;
      finalExecutionRule =
        'Jalur Anti-IHSG Merah: Beli cicil sore 15:40–15:50 WIB saat harga stabil (tidak jebol low harian di pre-closing) dan Broker Summary tidak distribusi masif. Jual di pantulan pagi–siang besok (09:00–11:30 WIB) dan disiplin Cut Loss jika jebol di bawah support pagi.';
    }
  }

  // --- Jalur 3: BSJP Akumulasi Diam-Diam (Silent Accumulation ala GPRA & FUTR) ---
  // Catches liquid stocks with calm/flat price (-1.5% to +2.8%) near/above EMA20
  // while volume suddenly surges >= 1.8x with strong positive institutional money flow (CMF >= +0.12).
  if (
    !bsjpQualified &&
    last.close > 50 &&
    (avgValue20Idr >= 4_000_000_000 || last.close * last.volume >= 8_000_000_000) &&
    changePct >= -1.5 &&
    changePct <= 2.8 &&
    volumeRatio >= 1.75
  ) {
    const silentBacktest = runBsjpSilentAccumBacktest(raw);
    const silLiquidityOk =
      last.close > 50 && (avgValue20Idr >= 4_000_000_000 || last.close * last.volume >= 8_000_000_000);
    const silCalmPriceOk = changePct >= -1.5 && changePct <= 2.8;
    const silVolSurgeOk = volumeRatio >= 1.8;
    const silStrongCmfOk = cmf20 >= 0.12 && obvTrend !== 'Distribusi';
    const silBaseCloseOk = closeLocationValue >= 0.45 && last.close >= ema20 * 0.985;
    const silSafeZoneOk = rsi14 <= 70 && !bullTrap && manipulationRisk !== 'TINGGI';
    const silConfirmOk =
      (silentBacktest.sampleCount >= 2 && silentBacktest.winRateNextDayPct >= 55) ||
      (cmf20 >= 0.18 && volumeRatio >= 2.1);

    const silentChecks: ConfluenceCheck[] = [
      {
        label: '1. Likuid & Non-FCA (Avg >= Rp 4 M/hari atau Transaksi Hari Ini >= Rp 8 M)',
        passed: silLiquidityOk,
        detail: `Harga Rp ${last.close.toLocaleString('id-ID')} · Transaksi hari ini Rp ${((last.close * last.volume) / 1e9).toFixed(1)} M (Avg Rp ${(avgValue20Idr / 1e9).toFixed(1)} M).`,
      },
      {
        label: '2. Harga Masih Tenang di Base (-1,5% s/d +2,8%, Belum Terbang FOMO)',
        passed: silCalmPriceOk,
        detail: `Perubahan hari ini ${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}% — uang besar masuk diam-diam sebelum harga ditarik besok.`,
      },
      {
        label: '3. Lonjakan Volume Tersembunyi (Vol >= 1,8x MA20)',
        passed: silVolSurgeOk,
        detail: `Volume hari ini meledak ${volumeRatio.toFixed(2)}x rata-rata 20 hari (jejak penyerapan besar ala GPRA/FUTR).`,
      },
      {
        label: '4. Arus Uang Institusi / Bandar Kuat (CMF >= +0,12 & OBV Non-Distribusi)',
        passed: silStrongCmfOk,
        detail: `CMF(20) ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)} · OBV ${obvTrend}.`,
      },
      {
        label: '5. Penutupan Solid di Atas/Dekat EMA 20 (CLV >= 45%)',
        passed: silBaseCloseOk,
        detail: `CLV ${Math.round(closeLocationValue * 100)}% · Jarak EMA 20: ${distanceToEma20Pct >= 0 ? '+' : ''}${distanceToEma20Pct.toFixed(1)}%.`,
      },
      {
        label: '6. Anti-Overbought & Bebas Bull Trap (RSI <= 70)',
        passed: silSafeZoneOk,
        detail: `RSI(14) ${rsi14.toFixed(1)} · Risiko jebakan ${manipulationRisk}.`,
      },
      {
        label: '7. Konfirmasi Daya Serap / Rekam Jejak 6B (WR >= 55% atau CMF >= +0,18 & Vol >= 2,1x)',
        passed: silConfirmOk,
        detail:
          silentBacktest.sampleCount > 0
            ? `${silentBacktest.sampleCount} sampel 6B: Win Rate >=+1,5% ${silentBacktest.winRateNextDayPct.toFixed(0)}% · Avg High +${silentBacktest.avgNextHighPct.toFixed(2)}%`
            : `Konfirmasi serapan kuat langsung (CMF +${cmf20.toFixed(2)}, Vol ${volumeRatio.toFixed(1)}x).`,
      },
    ];

    const silPassed = silentChecks.filter((c) => c.passed).length;

    if (
      silLiquidityOk &&
      silCalmPriceOk &&
      silVolSurgeOk &&
      silStrongCmfOk &&
      silBaseCloseOk &&
      silSafeZoneOk &&
      silPassed >= 6
    ) {
      const silTp1Pct = Math.min(5.0, Math.max(2.8, silentBacktest.avgNextHighPct * 0.85 || 3.5));
      const silTp2Pct = Math.min(9.5, Math.max(silTp1Pct + 2.5, silentBacktest.avgNextHighPct * 1.35 || 6.5));
      const silTp1 = roundToBeiTick(entryClose * (1 + silTp1Pct / 100), 'ceil');
      const silTp2 = roundToBeiTick(Math.max(silTp1 * 1.02, entryClose * (1 + silTp2Pct / 100)), 'ceil');
      const silCl = roundToBeiTick(Math.min(entryClose * 0.972, last.low * 0.99), 'floor');

      bsjpQualified = true;
      bsjpMode = 'AKUMULASI_DIAM';
      bsjpGrade = silPassed === 7 ? 'PRIORITAS' : 'KANDIDAT';
      finalBsjpChecks = silentChecks;
      finalBsjpPassed = silPassed;
      finalBsjpBacktest = silentBacktest;
      finalBsjpPlan = {
        entryClose,
        morningTp1: silTp1,
        morningTp2: silTp2,
        morningCutLoss: silCl,
        riskPct: Number((((entryClose - silCl) / entryClose) * 100).toFixed(2)),
        rewardTp1Pct: Number((((silTp1 - entryClose) / entryClose) * 100).toFixed(2)),
      };
      finalBandarSignal = 'AKUMULASI_KUAT';
      finalBandarNote = `Akumulasi Diam-Diam ala GPRA/FUTR: harga dijaga tenang (${changePct >= 0 ? '+' : ''}${changePct.toFixed(1)}%) sementara volume meledak ${volumeRatio.toFixed(2)}x & CMF +${cmf20.toFixed(2)}. Cek Broker Summary jam 15:45 WIB (pastikan Top 1–3 Buyer net buy terpusat, bukan tektok di broker sama).`;
      bsjpHeadline =
        bsjpGrade === 'PRIORITAS'
          ? `BSJP Akumulasi Diam-Diam Prioritas (${silPassed}/7) — Vol ${volumeRatio.toFixed(1)}x · CMF +${cmf20.toFixed(2)} (Ala GPRA/FUTR)`
          : `BSJP Akumulasi Diam-Diam Kandidat (${silPassed}/7) — Harga Tenang + Serapan Volume ${volumeRatio.toFixed(1)}x`;
      finalExecutionRule =
        'Jalur Akumulasi Diam-Diam (Ala GPRA/FUTR): Verifikasi Broker Summary sekuritas jam 15:45 WIB (pastikan Top Buyer terpusat & bukan tektok). Beli bertahap 15:45–15:50 WIB, jual 50% di TP1 besok pagi–siang dan kawal sisanya dengan Trailing Stop jika lanjut breakout besar.';
    }
  }

  const bsjp: BsjpAnalysis = {
    qualified: bsjpQualified,
    grade: bsjpGrade,
    mode: bsjpMode,
    passedChecks: finalBsjpPassed,
    totalChecks: finalBsjpChecks.length,
    checks: finalBsjpChecks,
    bandarSignal: finalBandarSignal,
    bandarNote: finalBandarNote,
    headline: bsjpHeadline,
    executionRule: finalExecutionRule,
    backtest: finalBsjpBacktest,
    plan: finalBsjpPlan,
  };

  // --- Empirically Validated & Reliable 1-4 Day Screener (Rubber-Band Absorption) ---
  const validated1to4d = buildValidated1to4dAnalysis({
    raw,
    last,
    lastIdx,
    ema20,
    rsi14,
    closeLocationValue,
    avgValue20Idr,
    ihsgRsi5: options?.ihsgRsi5 ?? null,
    ihsgChangePct: options?.ihsgChangePct ?? null,
    ihsgDistanceToEma20Pct: options?.ihsgDistanceToEma20Pct ?? null,
  });

  // --- Objective Swing Trade Plan (BEI Tick-Rounded) ---
  const entryMin = roundToBeiTick(Math.min(last.close, Math.max(ema20, last.close - 0.35 * atr14)), 'floor');
  const entryMax = roundToBeiTick(last.close + 0.25 * atr14, 'ceil');
  const entryMid = (entryMin + entryMax) / 2;

  const rawAtrStop = last.close - 1.6 * atr14;
  const rawSupportStop = support10 * 0.985;
  let candidateStop = Math.max(rawAtrStop, rawSupportStop);
  const maxStopAllowed = entryMid * 0.975;
  const minStopAllowed = entryMid * 0.925;
  candidateStop = Math.min(maxStopAllowed, Math.max(minStopAllowed, candidateStop));
  const cutLoss = roundToBeiTick(candidateStop, 'floor');

  const trailingStop = roundToBeiTick(Math.max(cutLoss, ema20 * 0.992), 'floor');
  const riskPerShare = Math.max(1, entryMid - cutLoss);

  const tp1Raw = Math.max(entryMid + riskPerShare * 1.8, resistance20);
  const tp2Raw = entryMid + riskPerShare * 2.8;
  const tp1 = roundToBeiTick(tp1Raw, 'ceil');
  const tp2 = roundToBeiTick(Math.max(tp2Raw, tp1 + riskPerShare * 0.8), 'ceil');

  const riskPct = Number((((entryMid - cutLoss) / entryMid) * 100).toFixed(2));
  const rewardTp1Pct = Number((((tp1 - entryMid) / entryMid) * 100).toFixed(2));
  const rewardTp2Pct = Number((((tp2 - entryMid) / entryMid) * 100).toFixed(2));
  const riskRewardRatio = Number((rewardTp1Pct / Math.max(0.5, riskPct)).toFixed(2));

  const tradePlan: TradePlan = {
    entryMin,
    entryMax,
    cutLoss,
    trailingStop,
    tp1,
    tp2,
    riskPct,
    rewardTp1Pct,
    rewardTp2Pct,
    riskRewardRatio,
    estimatedHorizonDays: atrPercent >= 2.8 ? '3–7 hari bursa' : '5–12 hari bursa',
  };

  // --- 7 Transparent Real-Money Swing Confluence Rules ---
  const trendCheck = last.close >= ema20 * 0.995 && ema20 >= ema50 * 0.99;
  const momentumCheck = macdData.histogram > macdData.prevHistogram && macdData.histogram >= -0.5;
  const rsiHealthyCheck = rsi14 >= 45 && rsi14 <= 68;
  const flowCheck = cmf20 >= 0.02 && obvTrend !== 'Distribusi' && !thinLiquidity;
  const noOverextensionCheck = distanceToEma20Pct >= -1.5 && distanceToEma20Pct <= 7.0;
  const riskRewardCheck = riskRewardRatio >= 1.8 && riskPct <= 7.5;
  const antiTrapCheck = manipulationRisk === 'RENDAH' && !bullTrap && !bearishDivergence;

  const confluenceChecks: ConfluenceCheck[] = [
    {
      label: 'Struktur Tren Bullish (EMA 20 >= EMA 50)',
      passed: trendCheck,
      detail: `Close Rp ${last.close.toLocaleString('id-ID')} vs EMA20 Rp ${Math.round(ema20).toLocaleString('id-ID')} / EMA50 Rp ${Math.round(ema50).toLocaleString('id-ID')}`,
    },
    {
      label: 'Arus Uang & Likuiditas Institusi (CMF & OBV)',
      passed: flowCheck,
      detail: `CMF(20) ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)} · OBV ${obvTrend} · Avg Transaksi Rp ${(avgValue20Idr / 1e9).toFixed(1)} M/hari`,
    },
    {
      label: 'Momentum MACD Menguat',
      passed: momentumCheck,
      detail: `Histogram ${macdData.prevHistogram.toFixed(2)} -> ${macdData.histogram.toFixed(2)}`,
    },
    {
      label: 'RSI & MFI Zona Sehat (Bukan Pucuk FOMO)',
      passed: rsiHealthyCheck && mfi14 <= 78,
      detail: `RSI(14) ${rsi14.toFixed(1)} · MFI(14) ${mfi14.toFixed(1)}`,
    },
    {
      label: 'Harga Tidak Overextended dari EMA 20',
      passed: noOverextensionCheck,
      detail: `Jarak ke EMA 20: ${distanceToEma20Pct >= 0 ? '+' : ''}${distanceToEma20Pct.toFixed(2)}% (zona aman -1.5% s/d +7.0%)`,
    },
    {
      label: 'Rasio Risk/Reward Disiplin (>= 1:1.8)',
      passed: riskRewardCheck,
      detail: `R:R 1:${riskRewardRatio.toFixed(2)} dengan batas cut loss ${riskPct.toFixed(2)}%`,
    },
    {
      label: 'Lulus Filter Anti-Jebakan (Bebas Bull Trap & Divergence)',
      passed: antiTrapCheck,
      detail:
        manipulationFlags.length === 0
          ? 'Tidak ada pola jebakan, distribusi terselubung, atau likuiditas tipis'
          : manipulationFlags[0],
    },
  ];

  const confluencePassed = confluenceChecks.filter((c) => c.passed).length;

  let signal: SignalStatus = 'PANTAU';
  let setupLabel = 'Konsolidasi — Tunggu Konfirmasi';

  const ihsgWeak =
    options?.ihsgRegime === 'Bearish' ||
    options?.ihsgRegime === 'Sideways' ||
    options?.macroRadar?.foreignFlowEnvironment === 'TERTEKAN';
  const rsStrongForWeakMarket =
    relativeStrengthVsIhsg20d === null ? changePct >= 0.5 : relativeStrengthVsIhsg20d >= 2.0;

  const buffett = buildBuffettAnalysis({
    symbol,
    sector,
    lastClose: last.close,
    changePct,
    cmf20,
    rsi14,
    manipulationRisk,
    thinLiquidity,
    pennyOrFcaRisk,
    fundamentals: options?.fundamentals ?? null,
  });

  if (exitUrgency === 'KRITIS' || bullTrap || (exitUrgency === 'TINGGI' && confluencePassed <= 3)) {
    signal = 'ALERT_KELUAR';
    setupLabel = bullTrap
      ? 'Jebakan Bull Trap Diblokir — Waspada Guyuran'
      : exitUrgency === 'KRITIS'
        ? 'Sinyal Keluar Kritis — Risiko Breakdown'
        : 'Waspada Distribusi — Perketat Stop Loss';
  } else if (manipulationRisk === 'TINGGI' || thinLiquidity) {
    signal = 'HINDARI';
    setupLabel = pennyOrFcaRisk
      ? 'Diblokir Filter Non-FCA (Harga <= Rp 50)'
      : thinLiquidity
        ? 'Diblokir Filter Likuiditas (< Rp 5 M/hari)'
        : 'Diblokir Filter Anti-Jebakan — Risiko Manipulasi Tinggi';
  } else if (
    confluencePassed >= 6 &&
    exitUrgency === 'AMAN' &&
    antiTrapCheck &&
    (!ihsgWeak || (rsStrongForWeakMarket && cmf20 >= 0.04 && momentumCheck))
  ) {
    signal = 'SETUP_BELI';
    setupLabel = ihsgWeak
      ? 'Pemimpin Kuat Melawan Arus IHSG (RS & CMF Solid)'
      : araWatch.stage === 'BREAKOUT_KUAT'
        ? 'Breakout Ekspansif + Akumulasi Institusi'
        : distanceToEma20Pct <= 2.5
          ? 'Buy on Pullback EMA 20 (Akumulasi Sehat)'
          : 'Trend Continuation Swing Terkonfirmasi';
  } else if (
    !ihsgWeak &&
    confluencePassed === 5 &&
    trendCheck &&
    flowCheck &&
    antiTrapCheck &&
    exitUrgency === 'AMAN'
  ) {
    signal = 'SETUP_BELI';
    setupLabel = 'Setup Swing Terukur (Konfirmasi Bertahap)';
  } else if (
    ihsgWeak &&
    confluencePassed >= 5 &&
    trendCheck &&
    flowCheck &&
    antiTrapCheck &&
    exitUrgency === 'AMAN'
  ) {
    signal = 'PANTAU';
    setupLabel = 'Tertahan Mode Defensif IHSG — Tunggu Indeks Stabil / RS > +2%';
  } else if (trend === 'Downtrend') {
    signal = 'HINDARI';
    setupLabel = 'Tren Turun — Hindari Entry Baru';
  } else if (exitUrgency === 'WASPADA' || manipulationRisk === 'SEDANG') {
    signal = 'PANTAU';
    setupLabel = 'Ada Catatan Risiko — Tunggu Konfirmasi Bersih';
  }

  const chartStart = Math.max(0, raw.length - 65);
  const candles: Candle[] = raw.slice(chartStart).map((c, offset) => {
    const idx = chartStart + offset;
    return {
      date: c.date,
      timestamp: c.timestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
      ema20: ema20Series[idx] !== null ? Number(ema20Series[idx]!.toFixed(2)) : null,
      ema50: ema50Series[idx] !== null ? Number(ema50Series[idx]!.toFixed(2)) : null,
      rsi14: rsi14Series[idx] !== null ? Number(rsi14Series[idx]!.toFixed(1)) : null,
    };
  });

  return {
    symbol,
    yahooTicker,
    name,
    sector,
    lastDate: last.date,
    lastClose: last.close,
    prevClose: prev.close,
    change: Number(change.toFixed(2)),
    changePct: Number(changePct.toFixed(2)),
    dayHigh: last.high,
    dayLow: last.low,
    volume: last.volume,
    valueTradedIdr: Math.round(last.close * last.volume),
    trend,
    signal,
    exitUrgency,
    setupLabel,
    confluencePassed,
    confluenceTotal: confluenceChecks.length,
    confluenceChecks,
    exitWarnings,
    manipulationRisk,
    manipulationFlags,
    invisiblePatterns,
    araWatch,
    multiBagger,
    bsjp,
    validated1to4d,
    buffett,
    macroAlignment,
    indicators,
    tradePlan,
    candles,
    dataProvider: options?.dataProvider ?? 'Yahoo Finance Q1',
    isStale: options?.isStale ?? false,
  };
}
