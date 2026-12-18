import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Crosshair,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  MarketRegimeGate,
  PreSurgeCandidate,
  PreSurgeRadarResponse,
  PreSurgeSubPattern,
} from '../../shared/idxTypes.ts';
import { formatRp, formatSignedPct, formatWibTime } from '../lib/formatters.ts';

interface PreSurgeRadarViewProps {
  onInspectSymbol: (symbol: string) => void;
}

type PatternFilter = 'ALL' | 'HIGH_PROB' | PreSurgeSubPattern | 'BUDGET_2JT';
type BrokerConfirmState = 'AKUMULASI' | 'CAMPURAN' | 'DISTRIBUSI';
type OrderbookConfirmState = 'HAKA' | 'NORMAL' | 'GUYURAN';

const CAPITAL_STORAGE_KEY = 'pilar_idx_trading_capital_v1';

function loadSavedCapital(): number {
  try {
    const raw = localStorage.getItem(CAPITAL_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 500_000) return Math.round(parsed);
  } catch {
    // ignore
  }
  return 10_000_000;
}

const DEFAULT_REGIME_GATE: MarketRegimeGate = {
  mode: 'SELEKTIF',
  modeLabel: 'SELEKTIF (Porsi 75%)',
  ihsgClose: null,
  ihsgChangePct: null,
  ihsgReturn5dPct: null,
  ihsgAboveEma20: null,
  usdIdr: null,
  usdIdrChangePct: null,
  sizeMultiplier: 0.75,
  minProbabilityThreshold: 65,
  actionSummary: 'Menunggu sinkronisasi rezim IHSG.',
};

function DryUpPriceVolumeChart({
  bars,
  peakVolDate,
  support20,
}: {
  bars: PreSurgeCandidate['recentBars'];
  peakVolDate: string;
  support20: number;
}) {
  if (bars.length < 4) {
    return (
      <div className="flex h-44 items-center justify-center border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        Data 12 hari belum cukup untuk grafik volume.
      </div>
    );
  }

  const width = 560;
  const height = 190;
  const padX = 14;
  const priceTop = 14;
  const priceBottom = 116;
  const volTop = 128;
  const volBottom = 178;

  const prices: number[] = [support20];
  for (const b of bars) {
    prices.push(b.close, b.low, b.high);
    if (b.ema20 != null) prices.push(b.ema20);
  }
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const pRange = Math.max(maxP - minP, 1);

  const maxVol = Math.max(...bars.map((b) => b.volume), 1);

  const stepX = (width - padX * 2) / Math.max(bars.length - 1, 1);
  const xOf = (idx: number) => padX + idx * stepX;
  const yPrice = (val: number) =>
    priceBottom - ((val - minP) / pRange) * (priceBottom - priceTop);
  const barW = Math.max(10, Math.min(24, stepX * 0.56));

  const closePath = bars
    .map((b, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yPrice(b.close).toFixed(1)}`)
    .join(' ');

  const ema20Points = bars
    .map((b, i) => (b.ema20 != null ? `${xOf(i).toFixed(1)},${yPrice(b.ema20).toFixed(1)}` : null))
    .filter(Boolean)
    .join(' ');

  return (
    <div className="border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            Jejak Harga &amp; Penyusutan Volume (12 Sesi Terakhir)
          </span>
          <span className="text-blue-600 dark:text-blue-400">― EMA20</span>
          <span className="text-amber-600 dark:text-amber-400">■ Puncak Vol ({peakVolDate.slice(5)})</span>
          <span className="text-emerald-600 dark:text-emerald-400">■ Sesi Terbaru</span>
        </div>
        <div className="font-mono tabular-nums">Support 20H: {formatRp(support20)}</div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-48 w-full"
        role="img"
        aria-label="Grafik harga 12 sesi dan batang volume harian"
      >
        {/* Support 20d dashed reference */}
        <line
          x1={padX}
          y1={yPrice(support20)}
          x2={width - padX}
          y2={yPrice(support20)}
          stroke="currentColor"
          strokeDasharray="4 4"
          className="text-slate-300 dark:text-slate-700"
          strokeWidth={1}
        />

        {/* Divider between price and volume pane */}
        <line
          x1={padX}
          y1={volTop - 6}
          x2={width - padX}
          y2={volTop - 6}
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-800"
          strokeWidth={1}
        />

        {/* EMA20 line */}
        {ema20Points && (
          <polyline
            fill="none"
            points={ema20Points}
            stroke="#2563eb"
            strokeWidth={1.5}
            strokeDasharray="3 2"
          />
        )}

        {/* Close price line */}
        <path d={closePath} fill="none" stroke="currentColor" className="text-slate-900 dark:text-slate-100" strokeWidth={2} />

        {/* Close dots & Volume bars */}
        {bars.map((b, idx) => {
          const cx = xOf(idx);
          const cy = yPrice(b.close);
          const isPeak = b.date === peakVolDate;
          const isLast = idx === bars.length - 1;
          const vH = Math.max(2, (b.volume / maxVol) * (volBottom - volTop));
          const vY = volBottom - vH;
          const barFill = isLast
            ? '#059669'
            : isPeak
              ? '#d97706'
              : '#94a3b8';

          return (
            <g key={b.date}>
              <circle
                cx={cx}
                cy={cy}
                r={isLast ? 3.8 : isPeak ? 3.2 : 2.2}
                fill={isLast ? '#059669' : isPeak ? '#d97706' : 'currentColor'}
                className={isLast || isPeak ? '' : 'text-slate-500 dark:text-slate-400'}
              />
              <rect
                x={cx - barW / 2}
                y={vY}
                width={barW}
                height={vH}
                rx={1.5}
                fill={barFill}
                fillOpacity={isLast || isPeak ? 0.9 : 0.45}
              />
            </g>
          );
        })}
      </svg>

      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-slate-400 tabular-nums">
        <span>{bars[0]?.date}</span>
        <span>Batang hijau kanan = sesi terbaru (lonjakan menyala atau volume kering)</span>
        <span>{bars[bars.length - 1]?.date}</span>
      </div>
    </div>
  );
}

export function PreSurgeRadarView({ onInspectSymbol }: PreSurgeRadarViewProps) {
  const [data, setData] = useState<PreSurgeRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [filter, setFilter] = useState<PatternFilter>('ALL');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const [auditInput, setAuditInput] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  // Interactive Pre-Entry Confirmation Gate & Precision Lot Calculator
  const [capitalIdr, setCapitalIdr] = useState<number>(() => loadSavedCapital());
  const [brokerCheck, setBrokerCheck] = useState<BrokerConfirmState>('CAMPURAN');
  const [orderbookCheck, setOrderbookCheck] = useState<OrderbookConfirmState>('NORMAL');

  const updateCapital = (val: number) => {
    const clean = Math.max(500_000, Math.round(val));
    setCapitalIdr(clean);
    try {
      localStorage.setItem(CAPITAL_STORAGE_KEY, String(clean));
    } catch {
      // ignore
    }
  };

  const fetchRadar = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const url = force ? '/api/market/pre-surge-sore?refresh=1' : '/api/market/pre-surge-sore';
      const res = await fetch(url);
      const json = (await res.json()) as PreSurgeRadarResponse & { error?: string };
      if (!res.ok || !Array.isArray(json.candidates)) {
        throw new Error(json.error || `Gagal memindai Radar Peluang 1–2 Hari (HTTP ${res.status})`);
      }
      setData(json);
      setSelectedSymbol((prev) => {
        if (prev && json.candidates.some((c) => c.symbol === prev)) return prev;
        return json.candidates[0]?.symbol ?? null;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memuat Radar Peluang Naik 1–2 Hari.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchRadar(false);
  }, [fetchRadar]);

  // Reset manual broker confirmation toggles when switching selected stock
  useEffect(() => {
    setBrokerCheck('CAMPURAN');
    setOrderbookCheck('NORMAL');
  }, [selectedSymbol]);

  const handleManualAudit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = auditInput.trim().toUpperCase();
    if (!clean) return;
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await fetch(`/api/market/pre-surge-sore?symbol=${encodeURIComponent(clean)}`);
      const json = (await res.json()) as { candidate?: PreSurgeCandidate; error?: string };
      if (!res.ok || !json.candidate) {
        throw new Error(json.error || `Emiten ${clean} gagal diaudit.`);
      }
      const audited = json.candidate;
      setData((prev) => {
        const regime = prev?.marketRegime ?? DEFAULT_REGIME_GATE;
        if (!prev) {
          const isDistAlarm =
            audited.subPattern === 'ALARM_DISTRIBUSI' ||
            audited.distributionStatus === 'SIAP_JUAL_DISTRIBUSI';
          const isHighProb =
            !isDistAlarm &&
            audited.winProbabilityPct >= regime.minProbabilityThreshold &&
            audited.backtest1y.qualityTag !== 'RAWAN_FAKEOUT';
          return {
            scannedAt: new Date().toISOString(),
            cached: false,
            stale: false,
            provider: 'Audit Manual Peluang 1–2H',
            totalScanned: 1,
            dynamicScannedCount: 0,
            marketRegime: regime,
            summary: {
              totalDetected: 1,
              readySoreCount: audited.grade === 'SIAP_SORE' && !isDistAlarm ? 1 : 0,
              watch1530Count: audited.grade === 'PANTAU_1530' && !isDistAlarm ? 1 : 0,
              rocketAwakeningCount: audited.subPattern === 'ROKET_BANGUN' ? 1 : 0,
              kerekPelanCount: audited.subPattern === 'KEREK_PELAN' ? 1 : 0,
              eskalasiBreakoutCount: audited.subPattern === 'ESKALASI_BREAKOUT' ? 1 : 0,
              reversalSapuLantaiCount: audited.subPattern === 'REVERSAL_SAPU_LANTAI' ? 1 : 0,
              simpatiGrupCount: audited.subPattern === 'SIMPATI_GRUP' ? 1 : 0,
              ignition12hCount: audited.subPattern === 'IGNITION_1_2H' ? 1 : 0,
              volumeDryUpCount: audited.subPattern === 'VOLUME_DRY_UP' ? 1 : 0,
              jenuhTampungCount: audited.subPattern === 'JENUH_TAMPUNG_SORE' ? 1 : 0,
              alarmDistribusiCount: isDistAlarm ? 1 : 0,
              highProbCount: isHighProb ? 1 : 0,
            },
            candidates: [audited],
          };
        }
        const exists = prev.candidates.some((c) => c.symbol === audited.symbol);
        const nextList = exists
          ? prev.candidates.map((c) => (c.symbol === audited.symbol ? audited : c))
          : [audited, ...prev.candidates];
        return {
          ...prev,
          candidates: nextList,
          summary: {
            totalDetected: nextList.length,
            readySoreCount: nextList.filter(
              (c) =>
                c.grade === 'SIAP_SORE' &&
                c.subPattern !== 'ALARM_DISTRIBUSI' &&
                c.distributionStatus !== 'SIAP_JUAL_DISTRIBUSI'
            ).length,
            watch1530Count: nextList.filter(
              (c) =>
                c.grade === 'PANTAU_1530' &&
                c.subPattern !== 'ALARM_DISTRIBUSI' &&
                c.distributionStatus !== 'SIAP_JUAL_DISTRIBUSI'
            ).length,
            rocketAwakeningCount: nextList.filter((c) => c.subPattern === 'ROKET_BANGUN').length,
            kerekPelanCount: nextList.filter((c) => c.subPattern === 'KEREK_PELAN').length,
            eskalasiBreakoutCount: nextList.filter((c) => c.subPattern === 'ESKALASI_BREAKOUT').length,
            reversalSapuLantaiCount: nextList.filter((c) => c.subPattern === 'REVERSAL_SAPU_LANTAI').length,
            simpatiGrupCount: nextList.filter((c) => c.subPattern === 'SIMPATI_GRUP').length,
            ignition12hCount: nextList.filter((c) => c.subPattern === 'IGNITION_1_2H').length,
            volumeDryUpCount: nextList.filter((c) => c.subPattern === 'VOLUME_DRY_UP').length,
            jenuhTampungCount: nextList.filter((c) => c.subPattern === 'JENUH_TAMPUNG_SORE').length,
            alarmDistribusiCount: nextList.filter(
              (c) =>
                c.subPattern === 'ALARM_DISTRIBUSI' ||
                c.distributionStatus === 'SIAP_JUAL_DISTRIBUSI'
            ).length,
            highProbCount: nextList.filter(
              (c) =>
                c.subPattern !== 'ALARM_DISTRIBUSI' &&
                c.distributionStatus !== 'SIAP_JUAL_DISTRIBUSI' &&
                c.winProbabilityPct >= regime.minProbabilityThreshold &&
                c.backtest1y.qualityTag !== 'RAWAN_FAKEOUT'
            ).length,
          },
        };
      });
      setFilter('ALL');
      setSelectedSymbol(audited.symbol);
      setAuditInput('');
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : `Gagal mengaudit ${clean}.`);
    } finally {
      setAuditLoading(false);
    }
  };

  const regime = data?.marketRegime ?? DEFAULT_REGIME_GATE;

  const filteredCandidates = useMemo(() => {
    const list = data?.candidates ?? [];
    if (filter === 'ALL') return list;
    if (filter === 'HIGH_PROB') {
      return list.filter(
        (c) =>
          c.subPattern !== 'ALARM_DISTRIBUSI' &&
          c.distributionStatus !== 'SIAP_JUAL_DISTRIBUSI' &&
          c.winProbabilityPct >= regime.minProbabilityThreshold &&
          c.backtest1y.qualityTag !== 'RAWAN_FAKEOUT'
      );
    }
    if (filter === 'ALARM_DISTRIBUSI') {
      return list.filter(
        (c) =>
          c.subPattern === 'ALARM_DISTRIBUSI' ||
          c.distributionStatus === 'SIAP_JUAL_DISTRIBUSI'
      );
    }
    if (filter === 'BUDGET_2JT') return list.filter((c) => c.lastPrice <= 3000);
    return list.filter((c) => c.subPattern === filter);
  }, [data, filter, regime.minProbabilityThreshold]);

  const activeCandidate = useMemo(() => {
    if (filteredCandidates.length === 0) return null;
    if (selectedSymbol) {
      const found = filteredCandidates.find((c) => c.symbol === selectedSymbol);
      if (found) return found;
    }
    return filteredCandidates[0];
  }, [filteredCandidates, selectedSymbol]);

  const entryGateEval = useMemo(() => {
    if (!activeCandidate) return null;
    const isDistributing =
      activeCandidate.subPattern === 'ALARM_DISTRIBUSI' ||
      activeCandidate.distributionStatus === 'SIAP_JUAL_DISTRIBUSI';
    const brokerAdj =
      brokerCheck === 'AKUMULASI' ? 8 : brokerCheck === 'DISTRIBUSI' ? -25 : 0;
    const bookAdj =
      orderbookCheck === 'HAKA' ? 5 : orderbookCheck === 'GUYURAN' ? -22 : 0;
    const finalProb = isDistributing
      ? Math.min(18, activeCandidate.winProbabilityPct)
      : Math.round(
          Math.max(10, Math.min(90, activeCandidate.winProbabilityPct + brokerAdj + bookAdj))
        );
    const isTrap =
      isDistributing ||
      brokerCheck === 'DISTRIBUSI' ||
      orderbookCheck === 'GUYURAN' ||
      activeCandidate.backtest1y.qualityTag === 'RAWAN_FAKEOUT';

    const verdict: 'MASUK' | 'TUNGGU' | 'BATAL' = isTrap
      ? 'BATAL'
      : finalProb >= regime.minProbabilityThreshold
        ? 'MASUK'
        : 'TUNGGU';

    // Precision Position Sizing: min(Risk 1.5% capital / risk per share, Species Max Alloc % * Regime Multiplier)
    const effectiveAllocPct = isDistributing
      ? 0
      : Number(Math.max(3, activeCandidate.maxAllocationPct * regime.sizeMultiplier).toFixed(1));
    const maxValueByAlloc = (capitalIdr * effectiveAllocPct) / 100;
    const riskPerShare = Math.max(activeCandidate.lastPrice - activeCandidate.cutLoss, 1);
    const riskBudgetIdr = capitalIdr * 0.015 * regime.sizeMultiplier;
    const lotsByRisk = Math.floor(riskBudgetIdr / (riskPerShare * 100));
    const lotsByAlloc = Math.floor(maxValueByAlloc / Math.max(activeCandidate.lotCostIdr, 1));
    const optimalLots = verdict === 'BATAL' ? 0 : Math.max(0, Math.min(lotsByRisk, lotsByAlloc));
    const buyValueIdr = optimalLots * activeCandidate.lotCostIdr;
    const maxLossIdr = optimalLots * riskPerShare * 100;

    return {
      finalProb,
      verdict,
      effectiveAllocPct,
      optimalLots,
      buyValueIdr,
      maxLossIdr,
    };
  }, [activeCandidate, brokerCheck, orderbookCheck, capitalIdr, regime]);

  return (
    <div className="space-y-6">
      {/* Dedicated Separate Section Header */}
      <section className="border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Crosshair className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                Judul Terpisah · Probabilitas Tinggi 1–2 Hari
              </span>
            </div>
            <h2 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Radar Peluang Harian 1–2 Hari &amp; Alarm Jual Distribusi
            </h2>
            <p className="max-w-3xl text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Mendeteksi pemicu cuan harian &amp; alarm keluar dari seluruh BEI aktif:
              <strong className="text-slate-800 dark:text-slate-200"> (0) Roket Bangun</strong>{' '}
              (Pola MGLV/PACK/CBRE),{' '}
              <strong className="text-slate-800 dark:text-slate-200">(1C) Kerek Pelan (Pola DEWI)</strong>{' '}
              (naik pelan di atas tangga EMA10/20 + kunci closing high berulang),{' '}
              <strong className="text-slate-800 dark:text-slate-200">(1) Baru Menyala 1–2H</strong>,{' '}
              <strong className="text-slate-800 dark:text-slate-200">(1A/1B) Vol Kering &amp; Jenuh Lantai</strong>, serta{' '}
              <strong className="text-red-700 dark:text-red-400">Alarm Jual Distribusi</strong>{' '}
              (Volume Churning &amp; patah EMA10 agar sempat jual sebelum ARB).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void fetchRadar(true)}
              disabled={loading || refreshing}
              className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Memindai...' : 'Pindai Ulang'}
            </button>
          </div>
        </div>

        {/* Live IHSG + USD/IDR Market Regime Gate Banner */}
        <div
          className={`mt-4 border-l-2 px-3.5 py-2.5 text-xs ${
            regime.mode === 'AGRESIF'
              ? 'border-emerald-600 bg-emerald-50/70 text-emerald-950 dark:bg-emerald-950/25 dark:text-emerald-200'
              : regime.mode === 'DEFENSIF_TAHAN_CASH'
                ? 'border-red-600 bg-red-50/70 text-red-950 dark:bg-red-950/25 dark:text-red-200'
                : 'border-amber-500 bg-amber-50/70 text-amber-950 dark:bg-amber-950/25 dark:text-amber-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold uppercase tracking-wide">
              Gerbang Rezim Pasar: {regime.modeLabel}
            </span>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
              {regime.ihsgClose !== null && (
                <span>
                  IHSG {regime.ihsgClose.toLocaleString('id-ID')} (
                  {regime.ihsgChangePct !== null ? formatSignedPct(regime.ihsgChangePct) : '—'})
                </span>
              )}
              {regime.usdIdr !== null && (
                <span>
                  USD/IDR {regime.usdIdr.toLocaleString('id-ID')} (
                  {regime.usdIdrChangePct !== null ? formatSignedPct(regime.usdIdrChangePct) : '—'})
                </span>
              )}
              <span>Ambang Prob &ge;{regime.minProbabilityThreshold}%</span>
            </div>
          </div>
          <p className="mt-1 leading-relaxed opacity-90">{regime.actionSummary}</p>
        </div>

        {/* Summary KPI Bar */}
        <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-6 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Emiten Dipindai
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {data ? data.totalScanned : '—'}
              {data && data.dynamicScannedCount > 0 && (
                <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                  (+{data.dynamicScannedCount})
                </span>
              )}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Lolos Prob &ge;{regime.minProbabilityThreshold}%
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {data ? data.summary.highProbCount : '—'}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Roket Bangun
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-violet-700 dark:text-violet-400">
              {data ? data.summary.rocketAwakeningCount : '—'}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Kerek Pelan (DEWI)
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-teal-700 dark:text-teal-400">
              {data ? data.summary.kerekPelanCount : '—'}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Eskalasi / Sapu / Grup
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {data
                ? data.summary.eskalasiBreakoutCount +
                  data.summary.reversalSapuLantaiCount +
                  data.summary.simpatiGrupCount +
                  data.summary.ignition12hCount
                : '—'}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-red-600 dark:text-red-400">
              Alarm Jual Distribusi
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-red-600 dark:text-red-400">
              {data ? data.summary.alarmDistribusiCount : '—'}
            </div>
          </div>
        </div>
      </section>

      {/* Filter Bar + Manual Audit Input */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'ALL' as const, label: `Semua (${data?.candidates.length ?? 0})` },
            {
              id: 'HIGH_PROB' as const,
              label: `Lolos Prob >=${regime.minProbabilityThreshold}% (${data?.summary.highProbCount ?? 0})`,
            },
            {
              id: 'ROKET_BANGUN' as const,
              label: `Roket Bangun (${data?.summary.rocketAwakeningCount ?? 0})`,
            },
            {
              id: 'ESKALASI_BREAKOUT' as const,
              label: `Eskalasi (${data?.summary.eskalasiBreakoutCount ?? 0})`,
            },
            {
              id: 'REVERSAL_SAPU_LANTAI' as const,
              label: `Sapu Lantai (${data?.summary.reversalSapuLantaiCount ?? 0})`,
            },
            {
              id: 'SIMPATI_GRUP' as const,
              label: `Simpati Grup (${data?.summary.simpatiGrupCount ?? 0})`,
            },
            {
              id: 'KEREK_PELAN' as const,
              label: `Kerek Pelan (${data?.summary.kerekPelanCount ?? 0})`,
            },
            {
              id: 'IGNITION_1_2H' as const,
              label: `Baru Menyala (${data?.summary.ignition12hCount ?? 0})`,
            },
            {
              id: 'VOLUME_DRY_UP' as const,
              label: `Vol Kering (${data?.summary.volumeDryUpCount ?? 0})`,
            },
            {
              id: 'JENUH_TAMPUNG_SORE' as const,
              label: `Jenuh/Doji (${data?.summary.jenuhTampungCount ?? 0})`,
            },
            {
              id: 'ALARM_DISTRIBUSI' as const,
              label: `Alarm Jual (${data?.summary.alarmDistribusiCount ?? 0})`,
            },
            {
              id: 'BUDGET_2JT' as const,
              label: 'Ramah < Rp 2 Jt',
            },
          ].map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={handleManualAudit} className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={auditInput}
              onChange={(e) => setAuditInput(e.target.value)}
              placeholder="Audit emiten (mis. PTRO, COIN, HEAL)"
              maxLength={8}
              className="w-60 rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:border-slate-300"
            />
          </div>
          <button
            type="submit"
            disabled={auditLoading || !auditInput.trim()}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            {auditLoading ? 'Audit...' : 'Cek Emiten'}
          </button>
        </form>
      </div>

      {auditError && (
        <div className="flex items-center gap-2 border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{auditError}</span>
        </div>
      )}

      {error && (
        <div className="border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="border border-slate-200 bg-white p-10 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          Memindai 108 saham likuid + emiten aktif BEI &amp; menghitung porsi volume jam terakhir (14:45–16:00 WIB)...
        </div>
      ) : filteredCandidates.length === 0 ? (
        <div className="border border-slate-200 bg-white p-8 text-center dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Belum ada kandidat lolos filter Pola 1 pada kategori ini.
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Coba pilih tab &quot;Semua&quot;, jalankan &quot;Pindai Ulang&quot; saat mendekati pukul 15:00 WIB, atau masukkan kode saham manual di kolom Audit.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Left Master List */}
          <div className="xl:col-span-5">
            <div className="overflow-hidden border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <span>Kandidat Pola 1 ({filteredCandidates.length})</span>
                {data && (
                  <span className="font-mono font-normal normal-case">
                    Update {formatWibTime(data.scannedAt)}
                  </span>
                )}
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredCandidates.map((item) => {
                  const isSelected = activeCandidate?.symbol === item.symbol;
                  return (
                    <button
                      key={item.symbol}
                      type="button"
                      onClick={() => setSelectedSymbol(item.symbol)}
                      className={`w-full px-4 py-3 text-left transition-colors ${
                        isSelected
                          ? 'bg-slate-100 dark:bg-slate-800/80'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                              {item.symbol}
                            </span>
                            {item.subPattern === 'ALARM_DISTRIBUSI' ||
                            item.distributionStatus === 'SIAP_JUAL_DISTRIBUSI' ? (
                              <span className="font-mono text-[10px] font-bold uppercase text-red-600 dark:text-red-400">
                                ALARM JUAL
                              </span>
                            ) : (
                              <span
                                className={`font-mono text-[10px] font-bold uppercase tabular-nums ${
                                  item.backtest1y.qualityTag === 'RAWAN_FAKEOUT'
                                    ? 'text-red-600 dark:text-red-400'
                                    : item.winProbabilityPct >= regime.minProbabilityThreshold
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {item.backtest1y.qualityTag === 'RAWAN_FAKEOUT'
                                  ? `FAKEOUT (${item.winProbabilityPct}%)`
                                  : `PROB ${item.winProbabilityPct}%`}
                              </span>
                            )}
                            {item.distributionStatus === 'WASPADA_CHURNING' &&
                              item.subPattern !== 'ALARM_DISTRIBUSI' && (
                                <span className="font-mono text-[10px] font-bold uppercase text-amber-700 dark:text-amber-400">
                                  · WASPADA
                                </span>
                              )}
                            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">
                              · {item.speciesLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {item.subPattern === 'ALARM_DISTRIBUSI'
                              ? `Distribusi Aktif · Vol ${item.volRatio20d}x · Batas Jual ${formatRp(item.sellTriggerPrice)}`
                              : item.subPattern === 'ESKALASI_BREAKOUT'
                                ? `Eskalasi ${item.greenStreakDays}H Hijau · Vol ${item.volRatio20d}x · CLV ${item.clvPct}%`
                                : item.subPattern === 'REVERSAL_SAPU_LANTAI'
                                  ? `Reversal Sapu Lantai · Vol ${item.volRatio20d}x · CLV ${item.clvPct}%`
                                  : item.subPattern === 'SIMPATI_GRUP'
                                    ? `Simpati ${item.sympathyLeaderSymbol ?? 'Grup'} (${item.sympathyGroupName ?? 'Grup'}) · +${item.distToSupportPct.toFixed(1)}% Supp`
                                    : item.subPattern === 'KEREK_PELAN'
                                      ? `Kerek Pelan (DEWI) · Kunci High ${item.clvHighCount10d}/10H · EMA10 ${formatRp(item.ema10)}`
                                      : item.subPattern === 'ROKET_BANGUN'
                                        ? `Roket Bangun (H+${item.rocketDaysSinceAwakening ?? 0}) · Vol ${item.rocketAwakeningVolX ?? item.volRatio20d}x${item.insidersPct !== null ? ` · Insider ${item.insidersPct.toFixed(0)}%` : ''}`
                                        : item.subPattern === 'IGNITION_1_2H'
                                          ? `Menyala 1–2H · Vol ${item.volRatio20d}x · RSI ${item.rsi14}`
                                          : item.subPattern === 'VOLUME_DRY_UP'
                                            ? `1A · Vol Kering -${item.dryUpPct}% (${item.floorDays}H lantai)`
                                            : `1B · Jenuh/Doji RSI ${item.rsi14} (Dry -${item.dryUpPct}%)`}
                          </div>
                        </div>

                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {formatRp(item.lastPrice)}
                          </div>
                          <div
                            className={`text-[11px] font-medium ${
                              item.changePct >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {formatSignedPct(item.changePct)}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">
                          {item.subPattern === 'ALARM_DISTRIBUSI'
                            ? `Status: WAJIB JUAL / DISTRIBUSI`
                            : item.backtest1y.sampleCount >= 3
                              ? `BT 1Th: WR ${item.backtest1y.winRate2dPct}% (n=${item.backtest1y.sampleCount})`
                              : `Skor ${item.score}/${item.totalChecks} · Kunci ${item.clvHighCount10d}/10H`}
                        </span>
                        <span className="font-mono tabular-nums">
                          {item.subPattern === 'ALARM_DISTRIBUSI' ||
                          item.subPattern === 'KEREK_PELAN'
                            ? `Batas Jual ${formatRp(item.sellTriggerPrice)}`
                            : `CL ${formatRp(item.cutLoss)} (-${item.riskPct}%)`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Detail Forensic Panel */}
          {activeCandidate && (
            <div className="space-y-4 xl:col-span-7">
              <div className="border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
                <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-start sm:justify-between dark:border-slate-800">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-mono text-xl font-bold text-slate-900 dark:text-slate-100">
                        {activeCandidate.symbol}
                      </h3>
                      <span
                        className={`text-xs font-bold uppercase ${
                          activeCandidate.grade === 'SIAP_SORE'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {activeCandidate.gradeLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {activeCandidate.name} · {activeCandidate.sector}
                    </p>
                    <p className="mt-1.5 text-xs font-medium text-slate-800 dark:text-slate-200">
                      {activeCandidate.subPatternLabel}
                    </p>
                  </div>

                  <div className="flex flex-col items-start gap-2 sm:items-end">
                    <div className="font-mono text-right tabular-nums">
                      <span className="text-xl font-bold text-slate-900 dark:text-slate-100">
                        {formatRp(activeCandidate.lastPrice)}
                      </span>
                      <span
                        className={`ml-2 text-xs font-semibold ${
                          activeCandidate.changePct >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {formatSignedPct(activeCandidate.changePct)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onInspectSymbol(activeCandidate.symbol)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"
                    >
                      Buka Chart &amp; Analisis Lengkap
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Headline */}
                <p className="mt-3 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                  {activeCandidate.headline}
                </p>

                {/* Real-Time Distribution & Mandatory Daily Sell Banner */}
                <div
                  className={`mt-3 border-l-2 px-3.5 py-2.5 text-xs ${
                    activeCandidate.distributionStatus === 'SIAP_JUAL_DISTRIBUSI' ||
                    activeCandidate.subPattern === 'ALARM_DISTRIBUSI'
                      ? 'border-red-600 bg-red-50/80 text-red-950 dark:bg-red-950/30 dark:text-red-200'
                      : activeCandidate.distributionStatus === 'WASPADA_CHURNING'
                        ? 'border-amber-500 bg-amber-50/80 text-amber-950 dark:bg-amber-950/25 dark:text-amber-200'
                        : 'border-emerald-600 bg-emerald-50/70 text-emerald-950 dark:bg-emerald-950/25 dark:text-emerald-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold uppercase tracking-wide">
                      Status Distribusi &amp; Jual: {activeCandidate.distributionLabel}
                    </span>
                    <span className="font-mono text-[11px] font-bold tabular-nums">
                      Tangga EMA10 {formatRp(activeCandidate.ema10)} · Batas Jual Paksa{' '}
                      {formatRp(activeCandidate.sellTriggerPrice)}
                    </span>
                  </div>
                  {activeCandidate.distributionWarnings.length > 0 ? (
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed">
                      {activeCandidate.distributionWarnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-[11px] leading-relaxed opacity-90">
                      Belum ada tanda Volume Churning atau guyuran closing. Selama harga bertahan di atas{' '}
                      <strong>{formatRp(activeCandidate.sellTriggerPrice)}</strong>, kawal profit harian dan pasang auto-sell di bawah batas tersebut.
                    </p>
                  )}
                </div>

                {/* 12-Day Price & Volume Dry-Up Chart */}
                <div className="mt-4">
                  <DryUpPriceVolumeChart
                    bars={activeCandidate.recentBars}
                    peakVolDate={activeCandidate.peakVolDate}
                    support20={activeCandidate.support20}
                  />
                </div>

                {/* Key Metrics Grid */}
                <div className="mt-4 grid grid-cols-2 gap-3 border-y border-slate-200 py-3.5 sm:grid-cols-4 dark:border-slate-800">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeCandidate.subPattern === 'ROKET_BANGUN'
                        ? 'Ledakan Bangun'
                        : activeCandidate.subPattern === 'ESKALASI_BREAKOUT'
                          ? 'Eskalasi & Vol 20H'
                          : activeCandidate.subPattern === 'REVERSAL_SAPU_LANTAI'
                            ? 'Sapu Lantai Vol / CLV'
                            : activeCandidate.subPattern === 'SIMPATI_GRUP'
                              ? 'Pemicu Grup Konglomerat'
                              : activeCandidate.subPattern === 'KEREK_PELAN'
                                ? 'Kunci Closing 10H'
                                : activeCandidate.subPattern === 'ALARM_DISTRIBUSI'
                                  ? 'Vol Churning / CLV'
                                  : activeCandidate.subPattern === 'IGNITION_1_2H'
                                    ? 'Lonjakan Vol vs 20H'
                                    : 'Susut Vol vs Puncak'}
                    </div>
                    <div
                      className={`font-mono text-sm font-bold tabular-nums ${
                        activeCandidate.subPattern === 'ALARM_DISTRIBUSI'
                          ? 'text-red-600 dark:text-red-400'
                          : activeCandidate.subPattern === 'ESKALASI_BREAKOUT' ||
                              activeCandidate.subPattern === 'REVERSAL_SAPU_LANTAI' ||
                              activeCandidate.subPattern === 'IGNITION_1_2H'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : activeCandidate.subPattern === 'SIMPATI_GRUP'
                              ? 'text-blue-700 dark:text-blue-400'
                              : activeCandidate.subPattern === 'KEREK_PELAN'
                                ? 'text-teal-700 dark:text-teal-400'
                                : activeCandidate.subPattern === 'ROKET_BANGUN'
                                  ? 'text-violet-700 dark:text-violet-400'
                                  : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {activeCandidate.subPattern === 'ROKET_BANGUN'
                        ? `${activeCandidate.rocketAwakeningVolX ?? activeCandidate.volRatio20d}x (H+${activeCandidate.rocketDaysSinceAwakening ?? 0})`
                        : activeCandidate.subPattern === 'ESKALASI_BREAKOUT'
                          ? `${activeCandidate.greenStreakDays}H Hijau · ${activeCandidate.volRatio20d}x`
                          : activeCandidate.subPattern === 'REVERSAL_SAPU_LANTAI'
                            ? `${activeCandidate.volRatio20d}x · CLV ${activeCandidate.clvPct}%`
                            : activeCandidate.subPattern === 'SIMPATI_GRUP'
                              ? `${activeCandidate.sympathyLeaderSymbol ?? '-'} (${(activeCandidate.sympathyLeaderChangePct ?? 0) >= 0 ? '+' : ''}${(activeCandidate.sympathyLeaderChangePct ?? 0).toFixed(1)}%)`
                              : activeCandidate.subPattern === 'KEREK_PELAN'
                                ? `${activeCandidate.clvHighCount10d}/10 sesi · CLV ${activeCandidate.clvPct}%`
                                : activeCandidate.subPattern === 'ALARM_DISTRIBUSI'
                                  ? `${activeCandidate.volRatio20d}x · CLV ${activeCandidate.clvPct}%`
                                  : activeCandidate.subPattern === 'IGNITION_1_2H'
                                    ? `${activeCandidate.volRatio20d}x (Segar)`
                                    : `-${activeCandidate.dryUpPct}% (${activeCandidate.volRatio20d}x 20H)`}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeCandidate.subPattern === 'ROKET_BANGUN' ||
                      activeCandidate.subPattern === 'KEREK_PELAN'
                        ? 'Insider (Float Ketat)'
                        : activeCandidate.subPattern === 'ALARM_DISTRIBUSI'
                          ? 'Batas Jual Paksa'
                          : 'Porsi Vol Jam Akhir'}
                    </div>
                    <div
                      className={`font-mono text-sm font-bold tabular-nums ${
                        activeCandidate.subPattern === 'ALARM_DISTRIBUSI'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-blue-700 dark:text-blue-400'
                      }`}
                    >
                      {activeCandidate.subPattern === 'ROKET_BANGUN' ||
                      activeCandidate.subPattern === 'KEREK_PELAN'
                        ? activeCandidate.insidersPct !== null
                          ? `${activeCandidate.insidersPct.toFixed(1)}%`
                          : 'Cek KSEI'
                        : activeCandidate.subPattern === 'ALARM_DISTRIBUSI'
                          ? formatRp(activeCandidate.sellTriggerPrice)
                          : activeCandidate.lastHourVolSharePct !== null
                            ? `${activeCandidate.lastHourVolSharePct}%`
                            : 'Menunggu'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      RSI14 &amp; Tangga EMA10
                    </div>
                    <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      RSI {activeCandidate.rsi14} · {formatRp(activeCandidate.ema10)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Fundamental
                    </div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {activeCandidate.fundamentalNote}
                    </div>
                  </div>
                </div>

                {/* Species Playbook & 1-Year Empirical Backtest Proof */}
                <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        Spesies: {activeCandidate.speciesLabel}
                      </span>
                      <span className="font-mono font-semibold tabular-nums text-slate-600 dark:text-slate-400">
                        Maks {activeCandidate.maxAllocationPct}% Modal
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                      {activeCandidate.speciesPlaybook}
                    </p>
                    {activeCandidate.relativeStrength5dVsIhsgPct !== null && (
                      <div className="mt-1.5 font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300">
                        Kekuatan 5H vs IHSG:{' '}
                        <strong
                          className={
                            activeCandidate.relativeStrength5dVsIhsgPct >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {formatSignedPct(activeCandidate.relativeStrength5dVsIhsgPct)}
                        </strong>
                      </div>
                    )}
                  </div>

                  <div className="border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                        Backtest Empiris 1 Tahun (T+1..T+2)
                      </span>
                      <span
                        className={`font-mono font-bold tabular-nums ${
                          activeCandidate.backtest1y.qualityTag === 'TERUJI_TINGGI'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : activeCandidate.backtest1y.qualityTag === 'RAWAN_FAKEOUT'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {activeCandidate.backtest1y.sampleCount >= 3
                          ? `WR ${activeCandidate.backtest1y.winRate2dPct}% (n=${activeCandidate.backtest1y.sampleCount})`
                          : `Sampel ${activeCandidate.backtest1y.sampleCount}x`}
                      </span>
                    </div>
                    {activeCandidate.backtest1y.sampleCount > 0 ? (
                      <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                        <div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">Rata Naik 2H</div>
                          <div className="font-bold text-emerald-700 dark:text-emerald-400">
                            +{activeCandidate.backtest1y.avgMaxGain2dPct}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">Rata Turun 2H</div>
                          <div className="font-bold text-red-600 dark:text-red-400">
                            {activeCandidate.backtest1y.avgMaxDrawdown2dPct}%
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">Ekspektasi Net</div>
                          <div
                            className={`font-bold ${
                              activeCandidate.backtest1y.expectancyPct >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-600 dark:text-red-400'
                            }`}
                          >
                            {activeCandidate.backtest1y.expectancyPct >= 0 ? '+' : ''}
                            {activeCandidate.backtest1y.expectancyPct}%
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        Pola ini jarang muncul pada saham ini dalam 1 tahun terakhir — gunakan konfirmasi broker ekstra ketat.
                      </p>
                    )}
                  </div>
                </div>

                {/* Tight Afternoon Execution Plan */}
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                      Area Beli Ideal
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatRp(activeCandidate.entryAreaMin)}–{formatRp(activeCandidate.entryAreaMax)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                      {formatRp(activeCandidate.lotCostIdr)}/lot
                    </div>
                  </div>

                  <div className="border border-red-200 bg-red-50/50 p-2.5 dark:border-red-900/40 dark:bg-red-950/20">
                    <div className="text-[10px] font-semibold uppercase text-red-700 dark:text-red-400">
                      Cut Loss Ketat
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-red-700 dark:text-red-400">
                      {formatRp(activeCandidate.cutLoss)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-red-600/80 tabular-nums dark:text-red-400/80">
                      Risiko -{activeCandidate.riskPct}%
                    </div>
                  </div>

                  <div className="border border-emerald-200 bg-emerald-50/50 p-2.5 dark:border-emerald-900/40 dark:bg-emerald-950/20">
                    <div className="text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-400">
                      {activeCandidate.subPattern === 'ROKET_BANGUN'
                        ? 'Target Amankan Modal'
                        : 'Target Pantulan 1'}
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRp(activeCandidate.tp1)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-emerald-700/80 tabular-nums dark:text-emerald-400/80">
                      {activeCandidate.subPattern === 'ROKET_BANGUN'
                        ? `+${activeCandidate.rewardTp1Pct}% (jual 30%)`
                        : `+${activeCandidate.rewardTp1Pct}% (jual 50%)`}
                    </div>
                  </div>

                  <div className="border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                      Target Lanjutan
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatRp(activeCandidate.tp2)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                      {activeCandidate.subPattern === 'ROKET_BANGUN'
                        ? 'Sisa 70% Trail EMA10/20'
                        : 'Trailing ketat'}
                    </div>
                  </div>
                </div>

                {/* Interactive Pre-Entry Broker Confirmation Gate & Precision Lot Calculator */}
                {entryGateEval && (
                  <div className="mt-4 border border-slate-300 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-950/70">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5 dark:border-slate-800">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                        <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        <span>Gerbang Final Sekuritas &amp; Kalkulator Lot Presisi</span>
                      </div>
                      <span
                        className={`font-mono text-xs font-bold uppercase tabular-nums ${
                          entryGateEval.verdict === 'MASUK'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : entryGateEval.verdict === 'BATAL'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {entryGateEval.verdict === 'MASUK'
                          ? `LAYAK MASUK (PROB ${entryGateEval.finalProb}%)`
                          : entryGateEval.verdict === 'BATAL'
                            ? `BATALKAN — RAWAN JEBAKAN (${entryGateEval.finalProb}%)`
                            : `TUNGGU KONFIRMASI (${entryGateEval.finalProb}%)`}
                      </span>
                    </div>

                    <p className="mt-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                      {activeCandidate.brokerChecklist}
                    </p>

                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                          1. Cek Broker Summary di Sekuritas
                        </div>
                        <div className="mt-1 grid grid-cols-3 gap-1">
                          {(
                            [
                              { id: 'AKUMULASI', label: 'Top 3 Akum' },
                              { id: 'CAMPURAN', label: 'Campuran' },
                              { id: 'DISTRIBUSI', label: 'Distribusi' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setBrokerCheck(opt.id)}
                              className={`rounded border px-2 py-1 text-[11px] font-semibold transition-colors ${
                                brokerCheck === opt.id
                                  ? opt.id === 'AKUMULASI'
                                    ? 'border-emerald-700 bg-emerald-700 text-white'
                                    : opt.id === 'DISTRIBUSI'
                                      ? 'border-red-600 bg-red-600 text-white'
                                      : 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                          2. Cek Bid-Offer / Running Trade
                        </div>
                        <div className="mt-1 grid grid-cols-3 gap-1">
                          {(
                            [
                              { id: 'HAKA', label: 'HAKA Offer' },
                              { id: 'NORMAL', label: 'Normal' },
                              { id: 'GUYURAN', label: 'Guyuran' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setOrderbookCheck(opt.id)}
                              className={`rounded border px-2 py-1 text-[11px] font-semibold transition-colors ${
                                orderbookCheck === opt.id
                                  ? opt.id === 'HAKA'
                                    ? 'border-emerald-700 bg-emerald-700 text-white'
                                    : opt.id === 'GUYURAN'
                                      ? 'border-red-600 bg-red-600 text-white'
                                      : 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Capital Input & Auto-Calculated Precision Lot Sizing */}
                    <div className="mt-3 flex flex-col gap-3 border-t border-slate-200 pt-3 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Modal Anda:
                        </span>
                        <input
                          type="number"
                          min={500000}
                          step={500000}
                          value={capitalIdr}
                          onChange={(e) => updateCapital(Number(e.target.value) || 1_000_000)}
                          aria-label="Modal Trading dalam Rupiah"
                          className="w-28 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        {[2_000_000, 10_000_000, 25_000_000, 50_000_000].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => updateCapital(preset)}
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                              capitalIdr === preset
                                ? 'border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900'
                                : 'border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400'
                            }`}
                          >
                            {preset / 1_000_000}Jt
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums">
                        <div>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">Lot Ideal: </span>
                          <strong className="text-slate-900 dark:text-slate-100">
                            {entryGateEval.optimalLots} lot
                          </strong>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">Nilai: </span>
                          <strong className="text-slate-900 dark:text-slate-100">
                            {formatRp(entryGateEval.buyValueIdr)}
                          </strong>
                        </div>
                        <div>
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">Maks CL: </span>
                          <strong className="text-red-600 dark:text-red-400">
                            -{formatRp(entryGateEval.maxLossIdr)}
                          </strong>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* 5-Point Confluence Checks */}
                <div className="mt-4 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Audit 5 Parameter Akurasi ({activeCandidate.score}/{activeCandidate.totalChecks} Lulus)
                  </div>
                  <div className="divide-y divide-slate-200 border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {activeCandidate.checks.map((chk) => (
                      <div key={chk.label} className="flex items-start gap-2.5 px-3 py-2.5 text-xs">
                        {chk.passed ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-600" />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {chk.label}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                            {chk.detail}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
