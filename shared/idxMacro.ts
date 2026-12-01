import type { RawOhlcv } from './idxIndicators.ts';
import type {
  MacroDriverItem,
  MacroRadarSummary,
  StockMacroAlignment,
} from './idxTypes.ts';

export interface MacroDriverConfig {
  id: MacroDriverItem['id'];
  yahooTicker: string;
  symbol: string;
  name: string;
  unit: string;
  invertImpact: boolean; // true for USD/IDR & US10Y where rising hurts IDX foreign inflow
  affectedSectors: string[];
  affectedSymbols: string[];
}

export const MACRO_DRIVER_CONFIGS: MacroDriverConfig[] = [
  {
    id: 'USDIDR',
    yahooTicker: 'IDR=X',
    symbol: 'USD/IDR',
    name: 'Kurs Dolar AS / Rupiah',
    unit: 'Rp',
    invertImpact: true,
    affectedSectors: ['Perbankan', 'Konsumer', 'Ritel'],
    affectedSymbols: ['BBCA', 'BBRI', 'BMRI', 'BBNI', 'BRIS', 'ICBP', 'INDF', 'AMRT', 'KLBF'],
  },
  {
    id: 'GOLD',
    yahooTicker: 'GC=F',
    symbol: 'XAU / Gold',
    name: 'Emas Dunia (Futures)',
    unit: 'USD/oz',
    invertImpact: false,
    affectedSectors: ['Mineral & Logam'],
    affectedSymbols: ['ANTM', 'MDKA', 'PSAB', 'UNTR', 'BRMS', 'ARCI'],
  },
  {
    id: 'OIL',
    yahooTicker: 'CL=F',
    symbol: 'WTI Oil',
    name: 'Minyak Mentah WTI',
    unit: 'USD/bbl',
    invertImpact: false,
    affectedSectors: ['Energi & Tambang', 'Distribusi Energi', 'Petrokimia & Energi'],
    affectedSymbols: ['MEDC', 'ENRG', 'PGAS', 'AKRA', 'RAJA', 'ELSA', 'ADRO', 'PTBA', 'ITMG', 'DOID', 'BUMI', 'HRUM'],
  },
  {
    id: 'SP500',
    yahooTicker: '^GSPC',
    symbol: 'S&P 500',
    name: 'Indeks Wall Street AS',
    unit: 'pts',
    invertImpact: false,
    affectedSectors: ['Perbankan', 'Telekomunikasi', 'Otomotif & Industri'],
    affectedSymbols: ['BBCA', 'BBRI', 'BMRI', 'BBNI', 'TLKM', 'ASII', 'BREN'],
  },
  {
    id: 'US10Y',
    yahooTicker: '^TNX',
    symbol: 'US 10Y Yield',
    name: 'Imbal Hasil Obligasi AS 10T',
    unit: '%',
    invertImpact: true,
    affectedSectors: ['Perbankan', 'Energi Terbarukan', 'Telekomunikasi'],
    affectedSymbols: ['BBCA', 'BBRI', 'BMRI', 'BBNI', 'BRIS', 'TLKM', 'BREN', 'PGEO'],
  },
];

export function evaluateMacroDriver(
  cfg: MacroDriverConfig,
  raw: RawOhlcv[]
): MacroDriverItem | null {
  if (raw.length < 2) return null;
  const last = raw[raw.length - 1];
  const prev = raw[raw.length - 2];
  const ref5 = raw[Math.max(0, raw.length - 6)];

  const change1dPct = prev.close > 0 ? ((last.close - prev.close) / prev.close) * 100 : 0;
  const change5dPct = ref5.close > 0 ? ((last.close - ref5.close) / ref5.close) * 100 : 0;

  // Weighted directional score (1-day + 5-day trend)
  const directionalScore = change1dPct * 0.65 + change5dPct * 0.35;
  const effectiveScore = cfg.invertImpact ? -directionalScore : directionalScore;

  const threshold = cfg.id === 'USDIDR' ? 0.25 : 0.45;
  let idxImpact: MacroDriverItem['idxImpact'] = 'NETRAL';
  if (effectiveScore >= threshold) idxImpact = 'POSITIF';
  else if (effectiveScore <= -threshold) idxImpact = 'NEGATIF';

  let summary = 'Pergerakan relatif stabil terhadap pasar IDX.';
  if (cfg.id === 'USDIDR') {
    summary =
      idxImpact === 'POSITIF'
        ? 'Rupiah menguat — mendukung arus masuk dana asing ke saham blue-chip & perbankan.'
        : idxImpact === 'NEGATIF'
          ? 'Rupiah melemah — waspada potensi net sell asing di sektor perbankan & konsumer.'
          : 'Kurs Rupiah bergerak stabil di kisaran sempit.';
  } else if (cfg.id === 'GOLD') {
    summary =
      idxImpact === 'POSITIF'
        ? 'Harga emas dunia menguat — katalis positif bagi emiten tambang emas & logam.'
        : idxImpact === 'NEGATIF'
          ? 'Harga emas terkoreksi — tekanan jangka pendek bagi emiten emas & logam.'
          : 'Emas berkonsolidasi; katalis sektor logam netral.';
  } else if (cfg.id === 'OIL') {
    summary =
      idxImpact === 'POSITIF'
        ? 'Minyak WTI menguat — menjadi angin segar bagi sektor migas & energi BEI.'
        : idxImpact === 'NEGATIF'
          ? 'Minyak WTI melemah — sentimen negatif bagi saham migas & energi.'
          : 'Harga minyak stabil; dorongan sektor energi netral.';
  } else if (cfg.id === 'SP500') {
    summary =
      idxImpact === 'POSITIF'
        ? 'Wall Street menguat (Risk-On) — sentimen positif bagi pembukaan pagi IHSG & BSJP.'
        : idxImpact === 'NEGATIF'
          ? 'Wall Street melemah (Risk-Off) — waspada potensi gap down pembukaan pagi IHSG.'
          : 'Pasar AS bergerak mendatar; pembukaan IHSG cenderung mengikuti sentimen domestik.';
  } else if (cfg.id === 'US10Y') {
    summary =
      idxImpact === 'POSITIF'
        ? 'Yield AS melandai — tekanan keluar modal asing berkurang, positif untuk saham bank.'
        : idxImpact === 'NEGATIF'
          ? 'Yield AS naik — cenderung memicu outflow dana asing dari pasar berkembang termasuk IDX.'
          : 'Yield obligasi AS stabil; belum memicu gejolak arus asing.';
  }

  return {
    id: cfg.id,
    symbol: cfg.symbol,
    name: cfg.name,
    unit: cfg.unit,
    lastValue: Number(last.close.toFixed(cfg.id === 'USDIDR' ? 0 : 2)),
    change1dPct: Number(change1dPct.toFixed(2)),
    change5dPct: Number(change5dPct.toFixed(2)),
    idxImpact,
    affectedSectors: cfg.affectedSectors,
    affectedSymbols: cfg.affectedSymbols,
    summary,
    lastDate: last.date,
  };
}

export function buildMacroRadarSummary(drivers: MacroDriverItem[]): MacroRadarSummary | null {
  if (drivers.length === 0) return null;

  const usd = drivers.find((d) => d.id === 'USDIDR');
  const us10y = drivers.find((d) => d.id === 'US10Y');
  const sp500 = drivers.find((d) => d.id === 'SP500');

  let flowPoints = 0;
  for (const d of [usd, us10y, sp500]) {
    if (!d) continue;
    if (d.idxImpact === 'POSITIF') flowPoints++;
    else if (d.idxImpact === 'NEGATIF') flowPoints--;
  }

  const foreignFlowEnvironment: MacroRadarSummary['foreignFlowEnvironment'] =
    flowPoints >= 1 ? 'MENDUKUNG' : flowPoints <= -1 ? 'TERTEKAN' : 'NETRAL';

  const favoredSet = new Set<string>();
  const pressuredSet = new Set<string>();

  for (const d of drivers) {
    if (d.idxImpact === 'POSITIF') {
      d.affectedSectors.forEach((s) => favoredSet.add(s));
    } else if (d.idxImpact === 'NEGATIF') {
      d.affectedSectors.forEach((s) => pressuredSet.add(s));
    }
  }

  // Remove conflicts so favored vs pressured stays clean
  const favoredSectors = Array.from(favoredSet).filter((s) => !pressuredSet.has(s));
  const pressuredSectors = Array.from(pressuredSet).filter((s) => !favoredSet.has(s));

  let headline = 'Iklim makro global relatif netral — fokus pada rotasi sektoral & pola teknikal.';
  if (foreignFlowEnvironment === 'MENDUKUNG') {
    headline =
      'Iklim makro mendukung aliran dana asing (Risk-On) — peluang lanjutan kuat pada saham pemimpin sektor.';
  } else if (foreignFlowEnvironment === 'TERTEKAN') {
    headline =
      'Waspada tekanan makro/asing (Rupiah/Yield AS/Wall Street) — perkecil ukuran lot & perketat Cut Loss.';
  }

  return {
    fetchedAt: new Date().toISOString(),
    foreignFlowEnvironment,
    headline,
    favoredSectors,
    pressuredSectors,
    drivers,
  };
}

export function computeStockMacroAlignment(
  symbol: string,
  sector: string,
  macroRadar: MacroRadarSummary | null
): StockMacroAlignment {
  if (!macroRadar || macroRadar.drivers.length === 0) {
    return {
      status: 'NETRAL',
      detail: 'Data katalis makro sedang tidak aktif — evaluasi murni dari teknikal & volume.',
    };
  }

  const matched = macroRadar.drivers.filter(
    (d) => d.affectedSymbols.includes(symbol) || d.affectedSectors.includes(sector)
  );

  if (matched.length === 0) {
    if (macroRadar.foreignFlowEnvironment === 'TERTEKAN') {
      return {
        status: 'HEADWIND',
        detail: 'Iklim makro global & arus asing cenderung tertekan — disiplin ukuran posisi.',
      };
    }
    return {
      status: 'NETRAL',
      detail: 'Pergerakan emiten lebih dominan dipengaruhi katalis domestik & teknikal.',
    };
  }

  const posDrivers = matched.filter((d) => d.idxImpact === 'POSITIF');
  const negDrivers = matched.filter((d) => d.idxImpact === 'NEGATIF');

  if (posDrivers.length > negDrivers.length) {
    const names = posDrivers.map((d) => d.symbol).join(', ');
    return {
      status: 'TAILWIND',
      detail: `Didukung katalis penggerak positif (${names}) untuk sektor ${sector}.`,
    };
  }

  if (negDrivers.length > posDrivers.length) {
    const names = negDrivers.map((d) => d.symbol).join(', ');
    return {
      status: 'HEADWIND',
      detail: `Ada tekanan makro dari ${names} — waspada potensi hambatan naik atau jual asing.`,
    };
  }

  return {
    status: 'NETRAL',
    detail: `Katalis makro (${matched.map((d) => d.symbol).join(', ')}) saling menyeimbangkan.`,
  };
}
