import type { RawOhlcv } from './idxIndicators.ts';
import type {
  IpoAuditCheck,
  IpoDay1Evaluation,
  IpoDay1LiveInput,
  IpoDayRecord,
  IpoDayState,
  IpoDecisionVerdict,
  IpoExitAlert,
  IpoExitUrgency,
  IpoHistoricalReport,
} from './idxTypes.ts';
import { getBeiAraLimitPct, roundToBeiTick } from './idxUniverse.ts';

export interface IpoPresetMeta {
  symbol: string;
  name: string;
  sector: string;
  listingDate: string;
  ipoPrice: number;
  ipoShares: number; // total public shares offered in IPO
  benchmarkTag: string;
}

export const IPO_PRESET_MAP: Record<string, IpoPresetMeta> = {
  RLCO: {
    symbol: 'RLCO',
    name: 'PT Abadi Lestari Indonesia Tbk',
    sector: 'Konsumer Non-Primer / Kesehatan',
    listingDate: '2025-12-08',
    ipoPrice: 168,
    ipoShares: 625_000_000,
    benchmarkTag: 'Benchmark Multi-ARA (+5.078% ke ATH Rp 8.700)',
  },
  EMMI: {
    symbol: 'EMMI',
    name: 'PT Esa Medika Mandiri Tbk',
    sector: 'Kesehatan & Alat Medis',
    listingDate: '2026-07-08',
    ipoPrice: 470,
    ipoShares: 522_857_000,
    benchmarkTag: 'Benchmark ARA Bongkar Hari-1 (Turnover 154,6% → Turun ke Rp 302)',
  },
};

export function computeBeiAraPrice(refPrice: number): {
  araLimitPct: number;
  araPrice: number;
  arbPrice: number;
} {
  const araLimitPct = getBeiAraLimitPct(refPrice);
  const rawAra = refPrice * (1 + araLimitPct / 100);
  // BEI ARA floors down to valid tick so it never exceeds statutory % limit
  const roundedAra = roundToBeiTick(rawAra);
  const araPrice = roundedAra > rawAra ? roundToBeiTick(rawAra - (rawAra >= 5000 ? 25 : rawAra >= 2000 ? 10 : rawAra >= 500 ? 5 : rawAra >= 200 ? 2 : 1)) : roundedAra;

  const rawArb = refPrice * (1 - araLimitPct / 100);
  const arbPrice = Math.max(50, roundToBeiTick(rawArb));
  return { araLimitPct, araPrice, arbPrice };
}

export function evaluateDay1LiveIpo(input: IpoDay1LiveInput): IpoDay1Evaluation {
  const symbol = input.symbol.trim().toUpperCase() || 'IPO';
  const ipoPrice = Math.max(50, Number(input.ipoPrice) || 100);
  const ipoShares = Math.max(1_000_000, Math.round((Number(input.ipoSharesMillion) || 100) * 1_000_000));
  const ipoValueIdr = ipoPrice * ipoShares;

  const openPrice = Math.max(1, Number(input.openPrice) || ipoPrice);
  const highPrice = Math.max(openPrice, Number(input.highPrice) || openPrice);
  const lowPrice = Math.max(1, Math.min(openPrice, Number(input.lowPrice) || openPrice));
  const currentPrice = Math.max(1, Number(input.currentPrice) || openPrice);
  const volumeShares = Math.max(0, Math.round((Number(input.volumeLots) || 0) * 100));

  const { araLimitPct, araPrice, arbPrice } = computeBeiAraPrice(ipoPrice);
  const araTolerance = araPrice * 0.99;

  const currentGainPct = ((currentPrice - ipoPrice) / ipoPrice) * 100;
  const turnoverPct = (volumeShares / ipoShares) * 100;
  const dayRange = highPrice - lowPrice;
  const clvPct =
    dayRange <= 0
      ? currentPrice >= araTolerance
        ? 100
        : 50
      : Math.max(0, Math.min(100, ((currentPrice - lowPrice) / dayRange) * 100));

  const isLockedAra =
    openPrice >= araTolerance &&
    lowPrice >= araTolerance &&
    currentPrice >= araTolerance &&
    input.bidQueueStatus !== 'BONGKAR';

  const closedAtAra = currentPrice >= araTolerance && input.bidQueueStatus !== 'BONGKAR';
  const touchedAraThenCracked =
    (highPrice >= araTolerance && currentPrice < araTolerance) ||
    (highPrice >= araTolerance && input.bidQueueStatus === 'BONGKAR');

  const belowIpo = currentPrice < ipoPrice;

  // 6 objective Day-1 IPO filters derived from RLCO (+5078%) vs EMMI (Day-1 dump)
  const checks: IpoAuditCheck[] = [
    {
      label: '1. Kunci ARA Penuh (O = H = L = C = ARA)',
      passed: isLockedAra,
      detail: isLockedAra
        ? `Terkunci rapat di ARA Rp ${araPrice.toLocaleString('id-ID')} (+${araLimitPct}%) sejak pembukaan tanpa pernah jebol (pola RLCO Hari-1).`
        : touchedAraThenCracked
          ? `BAHAYA: Sempat menyentuh ARA Rp ${araPrice.toLocaleString('id-ID')} namun BONGKAR ke Rp ${currentPrice.toLocaleString('id-ID')} (pola EMMI Hari-1).`
          : closedAtAra
            ? `Tutup di ARA Rp ${currentPrice.toLocaleString('id-ID')}, namun sempat terbuka hingga Rp ${lowPrice.toLocaleString('id-ID')} (perlu kawal ketat).`
            : `Tidak mencapai batas ARA Rp ${araPrice.toLocaleString('id-ID')} (tutup Rp ${currentPrice.toLocaleString('id-ID')}, ${currentGainPct >= 0 ? '+' : ''}${currentGainPct.toFixed(1)}%).`,
    },
    {
      label: '2. Float Turnover Hari-1 < 5% (Supply Terkunci)',
      passed: turnoverPct < 5,
      detail:
        turnoverPct < 5
          ? `Turnover sangat kering (${turnoverPct.toFixed(2)}% dari saham IPO) — >95% pemegang saham IPO menahan barang (RLCO Hari-1: 0,18%).`
          : turnoverPct <= 25
            ? `Turnover moderat (${turnoverPct.toFixed(1)}% dari saham IPO) — mulai ada perpindahan barang yang perlu diwaspadai.`
            : `BAHAYA DISTRIBUSI: Turnover meledak ${turnoverPct.toFixed(1)}% dari total saham IPO (EMMI Hari-1: 154,6% — indikasi bongkar muatan massal).`,
    },
    {
      label: '3. Ukuran Emisi & Fraksi Harga Kompresi (< Rp 150 M)',
      passed: ipoValueIdr <= 150_000_000_000,
      detail:
        ipoValueIdr <= 150_000_000_000
          ? `Nilai emisi Rp ${(ipoValueIdr / 1e9).toFixed(1)} Miliar — suplai publik kecil sehingga lebih mudah terjadi supply shock / multi-ARA.`
          : `Nilai emisi Rp ${(ipoValueIdr / 1e9).toFixed(1)} Miliar — suplai lembar publik besar, butuh dana institusi jauh lebih besar untuk mengunci ARA beruntun.`,
    },
    {
      label: '4. Pertahanan di Atas Harga IPO',
      passed: lowPrice >= ipoPrice && currentPrice >= ipoPrice,
      detail:
        lowPrice >= ipoPrice && currentPrice >= ipoPrice
          ? `Harga terendah Rp ${lowPrice.toLocaleString('id-ID')} bertahan di atas harga IPO Rp ${ipoPrice.toLocaleString('id-ID')}.`
          : `PERINGATAN: Harga sempat/sedang menembus bawah harga IPO Rp ${ipoPrice.toLocaleString('id-ID')} — pembeli penjatahan mulai rugi & rawan panic sell.`,
    },
    {
      label: '5. Ketebalan Antrean Bid ARA (Input Sekuritas)',
      passed: input.bidQueueStatus === 'TEBAL_TERKUNCI',
      detail:
        input.bidQueueStatus === 'TEBAL_TERKUNCI'
          ? 'Bid antrean di ARA tebal & tidak ada offer — tekanan beli jauh melampaui pasokan.'
          : input.bidQueueStatus === 'MENIPIS'
            ? 'Antrean Bid ARA mulai menipis / termakan — siapkan order jual cepat bila jebol.'
            : 'Bid ARA sudah jebol & muncul antrean jual (Offer) — momentum kunci ARA patah.',
    },
    {
      label: '6. Sikap Broker Underwriter (Input Sekuritas)',
      passed: input.underwriterFlow !== 'DISTRIBUSI',
      detail:
        input.underwriterFlow === 'TAHAN_AKUMULASI'
          ? 'Underwriter menahan barang / ikut menjaga bid — peluang kelanjutan hari ke-2 meningkat.'
          : input.underwriterFlow === 'NETRAL'
            ? 'Aktivitas underwriter netral — pantau broker summary sesi penutupan.'
            : 'BAHAYA: Broker underwriter terpantau jualan / distribusi ke ritel — jangan jadi exit liquidity.',
    },
  ];

  // Strict real-money decision tree
  let verdict: IpoDecisionVerdict;
  let verdictTitle: string;
  let verdictAction: string;
  let pyramidingRule: string;
  let exitTriggerRule: string;

  if (
    belowIpo ||
    input.underwriterFlow === 'DISTRIBUSI' && turnoverPct >= 25 ||
    (turnoverPct >= 50 && !closedAtAra)
  ) {
    verdict = 'HINDARI_DISTRIBUSI';
    verdictTitle = 'JUAL / HINDARI — Distribusi Berat (Pola EMMI / Guyuran Hari-1)';
    verdictAction =
      'Jangan tahan dan JANGAN beli tambah. Volume perpindahan barang terlalu besar atau harga sudah patah di bawah ARA/IPO — risiko lanjut turun ke bawah harga IPO sangat tinggi.';
    pyramidingRule =
      'DILARANG menambah muatan atau average down. Uang riil jauh lebih aman dialihkan ke saham yang terkunci pasokannya.';
    exitTriggerRule =
      'Amankan sisa modal segera saat pantulan intraday atau pasang Cut Loss mutlak di bawah Low Hari-1.';
  } else if (
    touchedAraThenCracked ||
    turnoverPct >= 25 ||
    input.bidQueueStatus === 'BONGKAR' ||
    input.underwriterFlow === 'DISTRIBUSI'
  ) {
    verdict = 'JUAL_CEPAT_EXIT';
    verdictTitle = 'JUAL CEPAT SETELAH ARA PERTAMA — Risiko Pola EMMI Tinggi';
    verdictAction =
      'Amankan profit (Take Profit 70–100%) segera saat ARA mulai bongkar atau di penutupan Hari-1 / pembukaan pagi Hari-2. Jangan berharap multi-ARA saat barang sudah berputar deras ke ritel.';
    pyramidingRule =
      'TIDAK BOLEH beli tambah (Pyramiding diblokir). Ketika ARA bongkar dengan turnover tinggi, pembeli baru biasanya menjadi exit liquidity penjatahan besar.';
    exitTriggerRule =
      'Keluar penuh segera jika harga gagal kembali ke ARA dalam 15 menit atau jebol di bawah titik tengah candle Hari-1.';
  } else if (isLockedAra && turnoverPct < 5 && input.bidQueueStatus === 'TEBAL_TERKUNCI') {
    verdict = 'HOLD_MULTI_ARA';
    verdictTitle = 'TAHAN PENUH (HOLD) — Jejak Supply Lock Mirip RLCO Hari-1';
    verdictAction =
      'Pertahankan posisi penjatahan IPO Anda! Harga terkunci ARA penuh dengan turnover < 5% (hampir tidak ada yang menjual). Biarkan keuntungan berjalan selama kunci ARA belum pecah.';
    pyramidingRule =
      'Aturan Tambah Muatan Aman: Saat ARA terkunci rapat, jangan memaksakan antre membabi buta jika nanti tiba-tiba guyur. Jika ingin tambah posisi (maks 25–30% modal), tunggu konfirmasi Hari-2/3 tetap bid tebal dengan turnover kumulatif < 15%, atau saat re-lock ARA setelah guncangan kecil (seperti RLCO Hari ke-20).';
    exitTriggerRule =
      'Kapan Akhirnya JUAL: Tetap HOLD selama O=H=L=C (Locked ARA). Begitu muncul "First Cracked ARA" (tutup di bawah ARA + turnover harian melonjak > 20%) atau terkena ARB pasca-suspensi FCA (seperti RLCO di Rp 7.850), langsung Take Profit besar!';
  } else {
    verdict = 'HOLD_KETAT_TRAILING';
    verdictTitle = 'TAHAN KETAT / TAKE PROFIT BERTAHAP — ARA Sempat Goyang';
    verdictAction =
      'Saham masih positif atau kembali ke ARA, tetapi suplai sudah mulai keluar (turnover 5–25% atau sempat terbuka). Jual sebagian (30–50%) untuk mengamankan modal, sisanya kawal dengan Trailing Stop ketat.';
    pyramidingRule =
      'Tahan dulu keinginan beli tambah sampai Hari-2 membuktikan mampu tutup di atas High Hari-1 dengan volume terkendali.';
    exitTriggerRule =
      'Jual habis sisa posisi jika besok dibuka Gap Down, gagal bertahan di atas penutupan Hari-1, atau antrean bid menipis drastis.';
  }

  return {
    symbol,
    ipoPrice,
    ipoShares,
    ipoValueIdr,
    araLimitPct,
    araPrice,
    arbPrice,
    currentGainPct: Number(currentGainPct.toFixed(2)),
    turnoverPct: Number(turnoverPct.toFixed(2)),
    clvPct: Number(clvPct.toFixed(1)),
    isLockedAra,
    touchedAraThenCracked,
    verdict,
    verdictTitle,
    verdictAction,
    pyramidingRule,
    exitTriggerRule,
    checks,
  };
}

function estimateIpoPriceFromDay1(day1: RawOhlcv): number {
  // If Day 1 is locked ARA (O=H=L=C), back-calculate approximate IPO price using BEI ARA brackets
  const c = day1.close;
  if (day1.open === day1.high && day1.high === day1.low && day1.low === day1.close) {
    if (c <= 270) return roundToBeiTick(c / 1.35);
    if (c <= 6250) return roundToBeiTick(c / 1.25);
    return roundToBeiTick(c / 1.2);
  }
  return roundToBeiTick(day1.open);
}

export function analyzeHistoricalIpo(
  rawSymbol: string,
  rawCandles: RawOhlcv[],
  opts: {
    ipoPrice?: number;
    ipoShares?: number;
    name?: string;
    sector?: string;
    dataProvider: string;
    isStale: boolean;
  }
): IpoHistoricalReport {
  const symbol = rawSymbol.trim().toUpperCase().replace(/\.JK$/i, '');
  const preset = IPO_PRESET_MAP[symbol];

  const firstCandle = rawCandles[0];
  const lastCandle = rawCandles[rawCandles.length - 1];

  const hasUserIpoPrice = typeof opts.ipoPrice === 'number' && Number.isFinite(opts.ipoPrice) && opts.ipoPrice > 0;
  const ipoPrice = hasUserIpoPrice
    ? opts.ipoPrice!
    : preset?.ipoPrice ?? estimateIpoPriceFromDay1(firstCandle);
  const ipoPriceEstimated = !hasUserIpoPrice && !preset;

  const hasUserIpoShares =
    typeof opts.ipoShares === 'number' && Number.isFinite(opts.ipoShares) && opts.ipoShares > 0;
  const ipoShares = hasUserIpoShares ? opts.ipoShares! : preset?.ipoShares ?? null;
  const ipoValueIdr = ipoShares ? ipoPrice * ipoShares : null;

  // Build day-by-day history
  const fullHistory: IpoDayRecord[] = [];
  let cumulativeVol = 0;
  let athPrice = firstCandle.high;
  let athDate = firstCandle.date;
  let suspendedDays = 0;
  let lockedAraStreakFromDay1 = 0;
  let streakBroken = false;
  let firstCrackDay: IpoHistoricalReport['firstCrackDay'] = null;

  for (let i = 0; i < rawCandles.length; i++) {
    const c = rawCandles[i];
    const prevRef = i === 0 ? ipoPrice : rawCandles[i - 1].close;
    const changePctFromPrev = prevRef > 0 ? ((c.close - prevRef) / prevRef) * 100 : 0;
    const gainFromIpoPct = ipoPrice > 0 ? ((c.close - ipoPrice) / ipoPrice) * 100 : 0;

    if (c.high >= athPrice) {
      athPrice = c.high;
      athDate = c.date;
    }

    cumulativeVol += c.volume;
    const turnoverOfIpoPct = ipoShares ? Number(((c.volume / ipoShares) * 100).toFixed(2)) : null;
    const cumulativeTurnoverPct = ipoShares
      ? Number(((cumulativeVol / ipoShares) * 100).toFixed(2))
      : null;

    const { araPrice } = computeBeiAraPrice(prevRef);
    const isFlatOhlc = c.open === c.high && c.high === c.low && c.low === c.close;

    let dayState: IpoDayState = 'NORMAL';
    if (c.volume === 0) {
      dayState = 'SUSPENDED';
      suspendedDays++;
    } else if (isFlatOhlc && changePctFromPrev >= 8.5) {
      // Handles both regular ARA (+20/+25/+35%) and FCA ARA (+10%)
      dayState = 'LOCKED_ARA';
    } else if (isFlatOhlc && changePctFromPrev <= -8.5) {
      dayState = 'LOCKED_ARB';
    } else if (c.close >= araPrice * 0.99 && c.low < c.close) {
      dayState = 'RECOVERED_ARA';
    } else if (c.high >= araPrice * 0.99 && c.close < araPrice * 0.985) {
      dayState = 'CRACKED_ARA';
    }

    if (!streakBroken) {
      if (dayState === 'LOCKED_ARA') {
        lockedAraStreakFromDay1++;
      } else if (dayState !== 'SUSPENDED') {
        streakBroken = true;
      }
    }

    if (!firstCrackDay && (dayState === 'CRACKED_ARA' || dayState === 'LOCKED_ARB')) {
      firstCrackDay = {
        dayNumber: i + 1,
        date: c.date,
        high: c.high,
        close: c.close,
        turnoverPct: turnoverOfIpoPct,
      };
    }

    fullHistory.push({
      dayNumber: i + 1,
      date: c.date,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      changePctFromPrev: Number(changePctFromPrev.toFixed(2)),
      gainFromIpoPct: Number(gainFromIpoPct.toFixed(2)),
      volume: c.volume,
      turnoverOfIpoPct,
      cumulativeTurnoverPct,
      dayState,
    });
  }

  // Evaluate Day 1 objectively using the same Day-1 engine
  const day1 = fullHistory[0];
  const day1Turnover = day1.turnoverOfIpoPct ?? (day1.dayState === 'LOCKED_ARA' ? 1.0 : 30.0);
  const inferredBidQueue: IpoDay1LiveInput['bidQueueStatus'] =
    day1.dayState === 'LOCKED_ARA'
      ? 'TEBAL_TERKUNCI'
      : day1.dayState === 'RECOVERED_ARA'
        ? 'MENIPIS'
        : 'BONGKAR';

  const inferredUnderwriter: IpoDay1LiveInput['underwriterFlow'] =
    day1.dayState === 'LOCKED_ARA' && day1Turnover < 5
      ? 'TAHAN_AKUMULASI'
      : day1Turnover >= 50 && day1.dayState !== 'LOCKED_ARA'
        ? 'DISTRIBUSI'
        : 'NETRAL';

  const day1Evaluation = evaluateDay1LiveIpo({
    symbol,
    ipoPrice,
    ipoSharesMillion: (ipoShares ?? 500_000_000) / 1_000_000,
    openPrice: day1.open,
    highPrice: day1.high,
    lowPrice: day1.low,
    currentPrice: day1.close,
    volumeLots: Math.round(day1.volume / 100),
    bidQueueStatus: inferredBidQueue,
    underwriterFlow: inferredUnderwriter,
  });

  // Determine current phase status (especially catching post-ATH drawdowns like RLCO 8700 -> 2220 or EMMI 585 -> 396)
  const currentPrice = lastCandle.close;
  const gainFromIpoPct = Number((((currentPrice - ipoPrice) / ipoPrice) * 100).toFixed(2));
  const gainToAthPct = Number((((athPrice - ipoPrice) / ipoPrice) * 100).toFixed(2));
  const drawdownFromAthPct =
    athPrice > 0 ? Number((((currentPrice - athPrice) / athPrice) * 100).toFixed(2)) : 0;

  const latestDay = fullHistory[fullHistory.length - 1];
  const prevDay = fullHistory.length >= 2 ? fullHistory[fullHistory.length - 2] : null;
  const recentActiveDays = fullHistory
    .slice(Math.max(0, fullHistory.length - 6), Math.max(0, fullHistory.length - 1))
    .filter((d) => d.volume > 0);
  const avgPrevVol5 =
    recentActiveDays.length > 0
      ? recentActiveDays.reduce((sum, d) => sum + d.volume, 0) / recentActiveDays.length
      : 0;
  const volRatioPrev5 = avgPrevVol5 > 0 ? latestDay.volume / avgPrevVol5 : 1;

  // Short-term EMA5 for fast IPO trailing stop
  const last5Closes = fullHistory.slice(-5).map((d) => d.close);
  const ema5Approx =
    last5Closes.length > 0
      ? last5Closes.reduce((sum, v) => sum + v, 0) / last5Closes.length
      : currentPrice;

  const latestRange = latestDay.high - latestDay.low;
  const latestClvPct =
    latestRange > 0 ? ((latestDay.close - latestDay.low) / latestRange) * 100 : 100;

  // Build Early IPO Exit Alert (detecting big-money / bandar dumping before a -30% crash)
  const triggers: string[] = [];
  let dangerScore = 0;

  const isCleanLockedAra =
    latestDay.dayState === 'LOCKED_ARA' &&
    (latestDay.turnoverOfIpoPct === null || latestDay.turnoverOfIpoPct < 10);

  if (!isCleanLockedAra) {
    if (latestDay.dayState === 'LOCKED_ARB') {
      dangerScore += 3;
      triggers.push(
        `Terkunci ARB (${latestDay.changePctFromPrev.toFixed(1)}%) — panik jual & antrean beli kosong.`
      );
    } else if (latestDay.dayState === 'CRACKED_ARA') {
      dangerScore += 3;
      triggers.push(
        `ARA BONGKAR di Rp ${latestDay.high.toLocaleString('id-ID')} → tutup Rp ${latestDay.close.toLocaleString('id-ID')} (jejak guyuran bandar di pucuk).`
      );
    }

    if (latestDay.turnoverOfIpoPct !== null) {
      if (latestDay.turnoverOfIpoPct >= 20) {
        dangerScore += 2;
        triggers.push(
          `Turnover float IPO meledak ${latestDay.turnoverOfIpoPct.toFixed(1)}% dalam 1 sesi — perpindahan barang masif ke ritel.`
        );
      } else if (latestDay.turnoverOfIpoPct >= 10 && latestClvPct < 55) {
        dangerScore += 1;
        triggers.push(
          `Turnover naik ${latestDay.turnoverOfIpoPct.toFixed(1)}% disertai tekanan jual (CLV ${latestClvPct.toFixed(0)}%).`
        );
      }
    }

    if (
      avgPrevVol5 > 0 &&
      volRatioPrev5 >= 2.2 &&
      (latestDay.changePctFromPrev <= 0 || latestClvPct < 45)
    ) {
      dangerScore += 2;
      triggers.push(
        `Volume distribusi melonjak ${volRatioPrev5.toFixed(1)}x rata-rata 5 sesi dengan penutupan lemah (CLV ${latestClvPct.toFixed(0)}%).`
      );
    }

    if (prevDay && prevDay.low > 0 && latestDay.close < prevDay.low && fullHistory.length >= 2) {
      dangerScore += 2;
      triggers.push(
        `Harga jebol di bawah Low kemarin (Rp ${prevDay.low.toLocaleString('id-ID')}) — batas Trailing Stop patah.`
      );
    } else if (fullHistory.length >= 5 && latestDay.close < ema5Approx * 0.985 && gainFromIpoPct >= 15) {
      dangerScore += 1;
      triggers.push(
        `Harga patah di bawah rata-rata cepat 5 hari (Rp ${roundToBeiTick(ema5Approx).toLocaleString('id-ID')}).`
      );
    }

    if (currentPrice < ipoPrice) {
      dangerScore += 3;
      triggers.push(
        `Harga Rp ${currentPrice.toLocaleString('id-ID')} sudah jebol di bawah harga IPO Rp ${ipoPrice.toLocaleString('id-ID')}.`
      );
    } else if (drawdownFromAthPct <= -20) {
      dangerScore += 3;
      triggers.push(
        `Sudah terkoreksi ${Math.abs(drawdownFromAthPct).toFixed(1)}% dari puncak ATH Rp ${athPrice.toLocaleString('id-ID')}.`
      );
    } else if (drawdownFromAthPct <= -10) {
      dangerScore += 2;
      triggers.push(
        `Mulai turun ${Math.abs(drawdownFromAthPct).toFixed(1)}% dari puncak ATH Rp ${athPrice.toLocaleString('id-ID')} — rawan lanjut distribusi.`
      );
    }

    if (latestClvPct <= 30 && latestDay.changePctFromPrev <= -3) {
      dangerScore += 1;
      triggers.push(
        `Candle ditutup merah dekat harga terendah harian (${latestDay.changePctFromPrev.toFixed(1)}%, CLV ${latestClvPct.toFixed(0)}%).`
      );
    }
  }

  let exitUrgency: IpoExitUrgency = 'AMAN_TAHAN';
  let exitHeadline = 'Supply Terkunci / Belum Ada Jejak Guyuran Besar';
  let exitActionPlan =
    'Belum ada sinyal distribusi besar pada data OHLCV terakhir. Pertahankan posisi dengan Trailing Stop ketat.';

  const trailingStopBase = prevDay && prevDay.low > 0 ? Math.min(prevDay.low, latestDay.low) : latestDay.low;
  const trailingStopPrice = Math.max(
    50,
    roundToBeiTick(
      isCleanLockedAra ? latestDay.close * 0.96 : Math.min(trailingStopBase, ema5Approx)
    )
  );

  if (isCleanLockedAra) {
    exitUrgency = 'AMAN_TAHAN';
    exitHeadline = `AMAN TAHAN — Masih Terkunci ARA (${lockedAraStreakFromDay1} sesi)`;
    exitActionPlan =
      'Supply masih terkunci tanpa distribusi. Biarkan profit berjalan, dan siapkan order jual cepat hanya jika antrean Bid ARA mulai termakan deras / bongkar.';
  } else if (
    dangerScore >= 3 ||
    latestDay.dayState === 'CRACKED_ARA' ||
    latestDay.dayState === 'LOCKED_ARB' ||
    currentPrice < ipoPrice
  ) {
    exitUrgency = 'KELUAR_DARURAT';
    exitHeadline = 'ALERT KELUAR DARURAT — Terdeteksi Distribusi Bandar / Dana Besar';
    exitActionPlan =
      'Amankan profit atau potong kerugian SEGERA saat pantulan intraday (Jual 70–100%). Dilarang average down pada saham IPO yang sedang dibuang bandar.';
  } else if (
    dangerScore >= 2 ||
    (latestDay.dayState === 'RECOVERED_ARA' && (latestDay.turnoverOfIpoPct ?? 0) >= 10)
  ) {
    exitUrgency = 'WASPADA_DISTRIBUSI';
    exitHeadline = 'WASPADA DISTRIBUSI — Mulai Ada Pelepasan Barang';
    exitActionPlan = `Take Profit bertahap 30–50% dan pasang Trailing Stop ketat di Rp ${trailingStopPrice.toLocaleString('id-ID')}. Jika jebol, keluar penuh tanpa ragu.`;
  }

  const exitAlert: IpoExitAlert = {
    urgency: exitUrgency,
    dangerScore,
    headline: exitHeadline,
    actionPlan: exitActionPlan,
    trailingStopPrice,
    triggers:
      triggers.length > 0
        ? triggers
        : [
            isCleanLockedAra
              ? 'Harga terkunci ARA rapat (O=H=L=C) dengan perputaran saham sangat kering.'
              : 'Belum terdeteksi lonjakan volume jual atau breakdown di bawah Low sesi sebelumnya.',
          ],
    brokerCheckReminder:
      'Catatan jujur: Data bursa publik tidak menyediakan Broker Summary & Foreign Net Sell menit-per-menit. Wajib cek aplikasi sekuritas: jika Broker Underwriter atau Top Buyer (AK/BK/YP/MG) berbalik Net Sell besar saat bid menipis, segera tekan JUAL tanpa menunggu sore.',
  };

  let currentPhaseVerdict: IpoDecisionVerdict = day1Evaluation.verdict;
  let currentPhaseTitle = day1Evaluation.verdictTitle;
  let currentPhaseNote = day1Evaluation.verdictAction;

  if (fullHistory.length > 1) {
    if (latestDay.dayState === 'LOCKED_ARA' && drawdownFromAthPct > -5) {
      currentPhaseVerdict = 'HOLD_MULTI_ARA';
      currentPhaseTitle = `FASE MULTI-ARA AKTIF — Hari ke-${fullHistory.length} Masih Terkunci ARA`;
      currentPhaseNote = `Terkunci ARA ${lockedAraStreakFromDay1} sesi dari listing. Pertahankan trailing ketat; bersiap Take Profit jika muncul First Cracked ARA dengan lonjakan volume.`;
    } else if (exitUrgency === 'KELUAR_DARURAT') {
      currentPhaseVerdict =
        currentPrice < ipoPrice || drawdownFromAthPct <= -20
          ? 'HINDARI_DISTRIBUSI'
          : 'JUAL_CEPAT_EXIT';
      currentPhaseTitle = `ALERT KELUAR IPO (H+${fullHistory.length}) — ${exitHeadline}`;
      currentPhaseNote = `${triggers[0] || ''} ${exitActionPlan}`.trim();
    } else if (exitUrgency === 'WASPADA_DISTRIBUSI') {
      currentPhaseVerdict = 'HOLD_KETAT_TRAILING';
      currentPhaseTitle = `WASPADA DISTRIBUSI (H+${fullHistory.length}) — Siapkan Exit Bertahap`;
      currentPhaseNote = `${triggers[0] || ''} ${exitActionPlan}`.trim();
    } else {
      currentPhaseVerdict = 'HOLD_KETAT_TRAILING';
      currentPhaseTitle = `FASE KONSOLIDASI PASCA-IPO — Hari ke-${fullHistory.length}`;
      currentPhaseNote = `Saham sudah melewati fase kunci ARA awal. Gunakan Trailing Stop Rp ${trailingStopPrice.toLocaleString('id-ID')} dan pantau volume distribusi.`;
    }
  }

  // Return first 35 sessions (crucial IPO-to-ATH window) plus latest 5 if longer
  const trimmedHistory =
    fullHistory.length <= 40
      ? fullHistory
      : [...fullHistory.slice(0, 35), ...fullHistory.slice(-5)];

  return {
    symbol,
    name: opts.name || preset?.name || `Emiten ${symbol} Tbk`,
    sector: opts.sector || preset?.sector || 'Bursa Efek Indonesia (IPO)',
    listingDate: preset?.listingDate || firstCandle.date,
    ipoPrice,
    ipoPriceEstimated,
    ipoShares,
    ipoValueIdr,
    tradingDaysSinceIpo: fullHistory.length,
    currentPrice,
    lastDate: lastCandle.date,
    gainFromIpoPct,
    athPrice,
    athDate,
    gainToAthPct,
    drawdownFromAthPct,
    lockedAraStreakFromDay1,
    suspendedDays,
    day1Evaluation,
    currentPhaseVerdict,
    currentPhaseTitle,
    currentPhaseNote,
    exitAlert,
    firstCrackDay,
    history: trimmedHistory,
    dataProvider: opts.dataProvider,
    isStale: opts.isStale,
  };
}
