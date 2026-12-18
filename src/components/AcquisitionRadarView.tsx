import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AcquisitionCandidate,
  AcquisitionPhase,
  AcquisitionRadarResponse,
  Candle,
} from '../../shared/idxTypes.ts';
import {
  formatCompactIdr,
  formatRp,
  formatSignedPct,
  formatWibTime,
} from '../lib/formatters.ts';
import { DisclosureImpactPanel } from './DisclosureImpactPanel.tsx';
import { HundredXRadarPanel } from './HundredXRadarPanel.tsx';
import { StealthBasePanel } from './StealthBasePanel.tsx';

interface AcquisitionRadarViewProps {
  onInspectSymbol: (symbol: string) => void;
}

type PhaseFilter = 'ALL' | 'EARLY' | 'CONFIRMATION' | 'LATE';
type RadarSubMode =
  | 'CORPORATE_NEWS'
  | 'PANI_BERJILID'
  | 'HUNDRED_X'
  | 'DISCLOSURE_IMPACT'
  | 'STEALTH_BASE';

function getPhaseTextClass(phase: AcquisitionPhase): string {
  switch (phase) {
    case 'FASE_AWAL_AKUMULASI':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'FASE_KONFIRMASI_TREN':
      return 'text-amber-700 dark:text-amber-400';
    case 'SUDAH_TERLAMBAT_EUFORIA':
    case 'DISTRIBUSI_PASCA_PUNCAK':
      return 'text-red-700 dark:text-red-400';
  }
}

function getPhaseShortLabel(phase: AcquisitionPhase): string {
  switch (phase) {
    case 'FASE_AWAL_AKUMULASI':
      return 'Fase Awal (Akumulasi)';
    case 'FASE_KONFIRMASI_TREN':
      return 'Konfirmasi Tren';
    case 'SUDAH_TERLAMBAT_EUFORIA':
      return 'Terlambat / Euforia';
    case 'DISTRIBUSI_PASCA_PUNCAK':
      return 'Distribusi Pasca-Puncak';
  }
}

function MiniStructureChart({
  candles,
  low52w,
  high52w,
}: {
  candles: Candle[];
  low52w: number;
  high52w: number;
}) {
  const slice = candles.slice(-90);
  if (slice.length < 5) {
    return (
      <div className="flex h-44 items-center justify-center border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        Data grafik harian belum cukup untuk ditampilkan.
      </div>
    );
  }

  const width = 560;
  const height = 180;
  const padX = 12;
  const padY = 14;

  const prices: number[] = [];
  for (const c of slice) {
    prices.push(c.low, c.high, c.close);
    if (c.ema20 != null) prices.push(c.ema20);
    if (c.ema50 != null) prices.push(c.ema50);
  }
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const range = Math.max(maxPrice - minPrice, 1);

  const xOf = (idx: number) =>
    padX + (idx / Math.max(slice.length - 1, 1)) * (width - padX * 2);
  const yOf = (val: number) =>
    height - padY - ((val - minPrice) / range) * (height - padY * 2);

  const closePath = slice
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(c.close).toFixed(1)}`)
    .join(' ');

  const ema20Points = slice
    .map((c, i) => (c.ema20 != null ? `${xOf(i).toFixed(1)},${yOf(c.ema20).toFixed(1)}` : null))
    .filter(Boolean)
    .join(' ');

  const ema50Points = slice
    .map((c, i) => (c.ema50 != null ? `${xOf(i).toFixed(1)},${yOf(c.ema50).toFixed(1)}` : null))
    .filter(Boolean)
    .join(' ');

  const firstDate = slice[0]?.date ?? '';
  const lastDate = slice[slice.length - 1]?.date ?? '';
  const lastCandle = slice[slice.length - 1];
  const isAboveEma20 = lastCandle.ema20 != null && lastCandle.close >= lastCandle.ema20;

  return (
    <div className="border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-3">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            Struktur Harga 90 Hari Terakhir
          </span>
          <span className="text-emerald-700 dark:text-emerald-400">― EMA20 (Trailing)</span>
          <span className="text-amber-700 dark:text-amber-400">― EMA50</span>
        </div>
        <div className="font-mono tabular-nums">
          52W Low {formatRp(low52w)} · High {formatRp(high52w)}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-44 w-full"
        role="img"
        aria-label="Grafik harga 90 hari dibanding EMA20 dan EMA50"
      >
        <line
          x1={padX}
          y1={yOf(minPrice + range * 0.25)}
          x2={width - padX}
          y2={yOf(minPrice + range * 0.25)}
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-800"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <line
          x1={padX}
          y1={yOf(minPrice + range * 0.5)}
          x2={width - padX}
          y2={yOf(minPrice + range * 0.5)}
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-800"
          strokeDasharray="3 3"
          strokeWidth="1"
        />
        <line
          x1={padX}
          y1={yOf(minPrice + range * 0.75)}
          x2={width - padX}
          y2={yOf(minPrice + range * 0.75)}
          stroke="currentColor"
          className="text-slate-200 dark:text-slate-800"
          strokeDasharray="3 3"
          strokeWidth="1"
        />

        {ema50Points && (
          <polyline
            fill="none"
            stroke="#d97706"
            strokeWidth="1.35"
            strokeOpacity="0.85"
            points={ema50Points}
          />
        )}
        {ema20Points && (
          <polyline
            fill="none"
            stroke="#059669"
            strokeWidth="1.6"
            strokeOpacity="0.95"
            points={ema20Points}
          />
        )}
        <path
          d={closePath}
          fill="none"
          stroke={isAboveEma20 ? '#0f172a' : '#dc2626'}
          className={isAboveEma20 ? 'dark:stroke-slate-100' : 'dark:stroke-red-400'}
          strokeWidth="2"
        />
      </svg>

      <div className="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
        <span>{firstDate}</span>
        <span>Terakhir: {lastDate}</span>
      </div>
    </div>
  );
}

export function AcquisitionRadarView({ onInspectSymbol }: AcquisitionRadarViewProps) {
  const [subMode, setSubMode] = useState<RadarSubMode>('CORPORATE_NEWS');
  const [data, setData] = useState<AcquisitionRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [phaseFilter, setPhaseFilter] = useState<PhaseFilter>('ALL');
  const [affordableOnly, setAffordableOnly] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pilar_idx_under2m_v1') === '1';
    } catch {
      return false;
    }
  });
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const toggleAffordable = () => {
    setAffordableOnly((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('pilar_idx_under2m_v1', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const [auditQuery, setAuditQuery] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const fetchRadar = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const url = forceRefresh
        ? '/api/market/acquisition-radar?refresh=1'
        : '/api/market/acquisition-radar';
      const res = await fetch(url);
      const raw = await res.text();
      const parsed = raw ? (JSON.parse(raw) as AcquisitionRadarResponse & { error?: string }) : null;
      if (!res.ok || !parsed || !Array.isArray(parsed.candidates)) {
        throw new Error(parsed?.error || `Gagal memuat Radar Akuisisi (HTTP ${res.status})`);
      }
      setData(parsed);
      setSelectedSymbol((prev) => {
        if (prev && parsed.candidates.some((c) => c.symbol === prev)) return prev;
        return parsed.candidates[0]?.symbol ?? null;
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal mengambil feed radar aksi korporasi & akuisisi BEI.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchRadar(false);
  }, [fetchRadar]);

  const runManualAudit = async (rawSymbol: string) => {
    const clean = rawSymbol.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (clean.length !== 4) {
      setAuditError('Masukkan kode emiten BEI 4 huruf (contoh: MGLV, PANI, PACK).');
      return;
    }

    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await fetch(
        `/api/market/acquisition-radar?symbol=${encodeURIComponent(clean)}`
      );
      const raw = await res.text();
      const parsed = raw
        ? (JSON.parse(raw) as { candidate?: AcquisitionCandidate; error?: string })
        : null;
      if (!res.ok || !parsed?.candidate) {
        throw new Error(parsed?.error || `Emiten ${clean} tidak dapat diaudit saat ini.`);
      }
      const audited = parsed.candidate;
      setData((prev) => {
        if (!prev) {
          return {
            scannedAt: new Date().toISOString(),
            cached: false,
            stale: false,
            provider: 'Audit Manual Korporasi',
            summary: {
              totalDetected: 1,
              earlyPhaseCount: audited.phase === 'FASE_AWAL_AKUMULASI' ? 1 : 0,
              confirmationPhaseCount: audited.phase === 'FASE_KONFIRMASI_TREN' ? 1 : 0,
              lateOrDistributionCount:
                audited.phase === 'SUDAH_TERLAMBAT_EUFORIA' ||
                audited.phase === 'DISTRIBUSI_PASCA_PUNCAK'
                  ? 1
                  : 0,
              multiWavePaniCount: audited.isMultiWavePaniCandidate ? 1 : 0,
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
            earlyPhaseCount: nextList.filter((c) => c.phase === 'FASE_AWAL_AKUMULASI').length,
            confirmationPhaseCount: nextList.filter((c) => c.phase === 'FASE_KONFIRMASI_TREN')
              .length,
            lateOrDistributionCount: nextList.filter(
              (c) =>
                c.phase === 'SUDAH_TERLAMBAT_EUFORIA' || c.phase === 'DISTRIBUSI_PASCA_PUNCAK'
            ).length,
            multiWavePaniCount: nextList.filter((c) => c.isMultiWavePaniCandidate).length,
          },
        };
      });
      setPhaseFilter('ALL');
      setSelectedSymbol(audited.symbol);
      setAuditQuery('');
    } catch (err) {
      setAuditError(
        err instanceof Error ? err.message : `Gagal mengaudit emiten ${clean}.`
      );
    } finally {
      setAuditLoading(false);
    }
  };

  const filteredCandidates = useMemo(() => {
    const raw = data?.candidates ?? [];
    const list = affordableOnly ? raw.filter((c) => c.lastPrice <= 3000) : raw;
    switch (phaseFilter) {
      case 'EARLY':
        return list.filter((c) => c.phase === 'FASE_AWAL_AKUMULASI');
      case 'CONFIRMATION':
        return list.filter((c) => c.phase === 'FASE_KONFIRMASI_TREN');
      case 'LATE':
        return list.filter(
          (c) =>
            c.phase === 'SUDAH_TERLAMBAT_EUFORIA' || c.phase === 'DISTRIBUSI_PASCA_PUNCAK'
        );
      default:
        return list;
    }
  }, [data, phaseFilter, affordableOnly]);

  const paniCandidates = useMemo(() => {
    const raw = (data?.candidates ?? []).filter((c) => c.isMultiWavePaniCandidate);
    const list = affordableOnly ? raw.filter((c) => c.lastPrice <= 3000) : raw;
    const rank: Record<string, number> = {
      JILID_2_BASE_ON_BASE: 3,
      JILID_1_PENGENDALI_MASUK: 2,
      JILID_3_EKSPANSI_ASET: 1,
    };
    return [...list].sort((a, b) => {
      const rDiff = (rank[b.multiWaveStage] ?? 0) - (rank[a.multiWaveStage] ?? 0);
      if (rDiff !== 0) return rDiff;
      return b.paniScore - a.paniScore;
    });
  }, [data, affordableOnly]);

  const selectedCandidate = useMemo(() => {
    if (!data || data.candidates.length === 0) return null;
    if (selectedSymbol) {
      const exact = data.candidates.find((c) => c.symbol === selectedSymbol);
      if (exact) return exact;
    }
    if (subMode === 'PANI_BERJILID') {
      return paniCandidates[0] ?? data.candidates[0] ?? null;
    }
    return filteredCandidates[0] ?? data.candidates[0] ?? null;
  }, [data, selectedSymbol, filteredCandidates, paniCandidates, subMode]);

  return (
    <div className="space-y-6">
      {/* Clean Non-Overlapping 3-Mode Sub-Heading Switcher */}
      <div className="flex flex-col gap-2 border border-slate-200 bg-white p-2 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-1 overflow-x-auto">
          <button
            type="button"
            onClick={() => setSubMode('CORPORATE_NEWS')}
            className={`rounded px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subMode === 'CORPORATE_NEWS'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
            }`}
          >
            Katalis Berita Korporasi
          </button>
          <button
            type="button"
            onClick={() => setSubMode('PANI_BERJILID')}
            className={`rounded px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subMode === 'PANI_BERJILID'
                ? 'bg-violet-700 text-white dark:bg-violet-500 dark:text-white'
                : 'text-violet-700 hover:bg-violet-50 hover:text-violet-900 dark:text-violet-300 dark:hover:bg-violet-950/50'
            }`}
          >
            Calon Berjilid — Pola PANI ({data?.summary.multiWavePaniCount ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setSubMode('HUNDRED_X')}
            className={`rounded px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subMode === 'HUNDRED_X'
                ? 'bg-amber-700 text-white dark:bg-amber-600 dark:text-white'
                : 'text-amber-800 hover:bg-amber-50 hover:text-amber-950 dark:text-amber-300 dark:hover:bg-amber-950/50'
            }`}
          >
            Pemburu 100x (Micro-Cap)
          </button>
          <button
            type="button"
            onClick={() => setSubMode('DISCLOSURE_IMPACT')}
            className={`rounded px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subMode === 'DISCLOSURE_IMPACT'
                ? 'bg-emerald-700 text-white dark:bg-emerald-600 dark:text-white'
                : 'text-emerald-700 hover:bg-emerald-50 hover:text-emerald-900 dark:text-emerald-300 dark:hover:bg-emerald-950/50'
            }`}
          >
            Keterbukaan Penggerek (Auto)
          </button>
          <button
            type="button"
            onClick={() => setSubMode('STEALTH_BASE')}
            className={`rounded px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              subMode === 'STEALTH_BASE'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100'
            }`}
          >
            Stealth Base Mingguan (Pra-Berita)
          </button>
        </div>
        <span className="px-2 text-[11px] text-slate-500 dark:text-slate-400">
          5 sub-judul terpisah — termasuk Radar Pemburu 100x [3C]
        </span>
      </div>

      {subMode === 'STEALTH_BASE' ? (
        <StealthBasePanel onInspectSymbol={onInspectSymbol} />
      ) : subMode === 'HUNDRED_X' ? (
        <HundredXRadarPanel onInspectSymbol={onInspectSymbol} />
      ) : subMode === 'DISCLOSURE_IMPACT' ? (
        <DisclosureImpactPanel onInspectSymbol={onInspectSymbol} />
      ) : subMode === 'PANI_BERJILID' ? (
        <>
          {/* Dedicated Separate Sub-Heading: Detektor Calon Saham Berjilid (Pola PANI) */}
          <section className="border border-violet-200 bg-white dark:border-violet-900/60 dark:bg-slate-900">
            <div className="border-b border-violet-200 bg-violet-50/60 px-5 py-4 dark:border-violet-900/50 dark:bg-violet-950/25">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-400">
                    Sub-Judul Khusus · Detektor Berjilid (Pola PANI)
                  </p>
                  <h2 className="mt-0.5 text-base font-bold text-slate-900 dark:text-slate-100">
                    Calon Saham Naik Berjilid — Pengendali Besar &amp; Base-on-Base Jilid 2
                  </h2>
                  <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    Memisahkan khusus emiten berpotensi multi-gelombang ala PANI: didukung pengendali besar/konglomerat atau aksi backdoor nyata, memiliki siklus injeksi aset (Rights Issue/PMHMETD/inbreng), float terkunci, dan membentuk tangga mingguan (<strong className="text-slate-800 dark:text-slate-100">Base-on-Base</strong>) bertahan &ge;3 minggu di atas <strong className="text-slate-800 dark:text-slate-100">EMA20 Mingguan</strong>.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={toggleAffordable}
                    className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      affordableOnly
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    {affordableOnly ? '✓ Modal < 2 Jt' : 'Modal < 2 Jt'}
                  </button>
                  <button
                    type="button"
                    onClick={() => fetchRadar(true)}
                    disabled={loading || refreshing}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    {refreshing ? 'Memindai...' : 'Pindai Ulang'}
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
              <div className="grid grid-cols-3 divide-x divide-slate-200 lg:col-span-7 dark:divide-slate-800">
                <div className="p-4">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Jilid 2 (Titik Emas)
                  </p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {paniCandidates.filter((c) => c.multiWaveStage === 'JILID_2_BASE_ON_BASE').length}
                  </p>
                  <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                    Base-on-Base &ge;3M di atas EMA20W
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Jilid 1 (Awal Masuk)
                  </p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-violet-700 dark:text-violet-400">
                    {paniCandidates.filter((c) => c.multiWaveStage === 'JILID_1_PENGENDALI_MASUK').length}
                  </p>
                  <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                    Pengendali Baru / Injeksi Aset
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Jilid 3 (Ekspansi)
                  </p>
                  <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                    {paniCandidates.filter((c) => c.multiWaveStage === 'JILID_3_EKSPANSI_ASET').length}
                  </p>
                  <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                    Kawal Ketat EMA20 Mingguan
                  </p>
                </div>
              </div>

              <div className="p-4 lg:col-span-5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    runManualAudit(auditQuery);
                  }}
                  className="flex items-center gap-2"
                >
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={auditQuery}
                      onChange={(e) => setAuditQuery(e.target.value.toUpperCase())}
                      maxLength={4}
                      placeholder="Uji DNA Berjilid (PANI, PACK, CBRE)"
                      className="w-full rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 font-mono text-xs text-slate-900 uppercase placeholder:normal-case focus:border-violet-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={auditLoading}
                    className="rounded-md bg-violet-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {auditLoading ? 'Uji...' : 'Cek Berjilid'}
                  </button>
                </form>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>Uji contoh:</span>
                  {['PANI', 'PACK', 'CBRE', 'RAJA', 'MGLV'].map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      disabled={auditLoading}
                      onClick={() => runManualAudit(sym)}
                      className="font-mono font-semibold text-violet-700 underline decoration-violet-300 underline-offset-2 hover:text-violet-950 dark:text-violet-300"
                    >
                      {sym}
                    </button>
                  ))}
                </div>
                {auditError && (
                  <p className="mt-1.5 text-xs font-medium text-red-600 dark:text-red-400">
                    {auditError}
                  </p>
                )}
              </div>
            </div>

            {loading && !data ? (
              <div className="border-t border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Memindai calon berjilid (pengendali konglomerat, siklus injeksi aset, dan struktur EMA20 mingguan)...
              </div>
            ) : paniCandidates.length === 0 ? (
              <div className="border-t border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Belum ada emiten pada feed berita terbaru yang lolos filter ketat Calon Berjilid Pola PANI. Gunakan kolom <strong className="text-slate-800 dark:text-slate-200">Cek Berjilid</strong> di kanan atas untuk mengaudit saham tertentu (mis. PANI, PACK, CBRE).
              </div>
            ) : (
              <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-800">
                <table className="w-full min-w-[920px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                      <th className="px-4 py-2.5">Emiten</th>
                      <th className="px-4 py-2.5 text-right">Harga &amp; 1H</th>
                      <th className="px-4 py-2.5">Gelombang (Jilid) &amp; Skor</th>
                      <th className="px-4 py-2.5">Pengendali &amp; Siklus Aset</th>
                      <th className="px-4 py-2.5 text-right">Insider / MCap</th>
                      <th className="px-4 py-2.5 text-right">Tangga EMA20W</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {paniCandidates.map((item) => {
                      const isSelected = selectedCandidate?.symbol === item.symbol;
                      return (
                        <tr
                          key={item.symbol}
                          onClick={() => setSelectedSymbol(item.symbol)}
                          className={`cursor-pointer transition-colors ${
                            isSelected
                              ? 'bg-violet-50/70 dark:bg-violet-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="px-4 py-3">
                            <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                              {item.symbol}
                            </div>
                            <div className="max-w-[190px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {item.name}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {formatRp(item.lastPrice)}
                            </div>
                            <div
                              className={`text-[11px] ${
                                item.changePct >= 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-red-600 dark:text-red-400'
                              }`}
                            >
                              {formatSignedPct(item.changePct)} · +{item.gainFrom52wLowPct.toFixed(0)}% 52W
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div
                              className={`font-semibold ${
                                item.multiWaveStage === 'JILID_2_BASE_ON_BASE'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : item.multiWaveStage === 'JILID_1_PENGENDALI_MASUK'
                                    ? 'text-violet-700 dark:text-violet-400'
                                    : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {item.multiWaveStageLabel}
                            </div>
                            <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              Skor PANI: {item.paniScore}/5 · {item.baseOnBaseDetected ? 'Base-on-Base Aktif' : 'Menyusun Base'}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {item.conglomerateGroup ?? item.catalystLabel}
                            </div>
                            <div className="max-w-[260px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {item.hasAssetInjectionCycle ? 'Siklus Injeksi Aset / Rights Issue · ' : ''}
                              {item.latestNews[0]?.title ?? item.paniSummary}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            <div className="text-slate-900 dark:text-slate-100">
                              {item.insiderPct != null ? `${item.insiderPct.toFixed(1)}%` : 'Cek KSEI'}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.marketCapTrillionIdr != null
                                ? `Rp ${item.marketCapTrillionIdr.toFixed(2)} T`
                                : 'N/A'}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                              {formatRp(item.weeklyEma20)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {item.weeksAboveWeeklyEma20} minggu di atas
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      ) : (
        <>
      {/* Summary Telemetry Strip (Zero Pills, Pure Typography + Tabular Nums) */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-2 divide-y divide-slate-200 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Fase Awal Akumulasi
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {loading ? '—' : data?.summary.earlyPhaseCount ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Zona DNA Awal Pola MGLV (Belum Terlambat)
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Konfirmasi Tren
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {loading ? '—' : data?.summary.confirmationPhaseCount ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Breakout Awal Di Atas EMA20
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Fase Lanjut / Distribusi
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-red-700 dark:text-red-400">
              {loading ? '—' : data?.summary.lateOrDistributionCount ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Filter Anti-Pucuk (Jangan Kejar)
            </p>
          </div>

          <div className="flex flex-col justify-between p-4 sm:p-5">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Total Emiten Korporasi
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {loading ? '—' : data?.summary.totalDetected ?? 0}
              </p>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                {data?.scannedAt ? formatWibTime(data.scannedAt) : 'Memuat...'}
              </span>
              <button
                type="button"
                onClick={() => fetchRadar(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Memindai...' : 'Segarkan'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Non-Overlapping Architecture Brief + On-Demand Single-Ticker Audit */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
          <div className="p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Radar Dini Akuisisi, Pengendali Baru &amp; Backdoor Listing (Terpisah 100%)
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Kanal ini berdiri sendiri dan tidak dicampur dengan <span className="font-medium text-slate-900 dark:text-slate-100">Value Buffett</span> (laba stabil), <span className="font-medium text-slate-900 dark:text-slate-100">Multi-Bagger Fundamental</span>, <span className="font-medium text-slate-900 dark:text-slate-100">BSJP</span>, maupun <span className="font-medium text-slate-900 dark:text-slate-100">Day Trader 5m</span>. Khusus mendeteksi emiten kecil–menengah yang mengalami perubahan pengendali, injeksi aset/backdoor listing, ganti bisnis, atau tender offer disertai lonjakan volume awal dan barang terkunci (DNA awal pola MGLV 2025). Keputusan beli sepenuhnya di tangan Anda sesuai profil risiko.
            </p>
          </div>

          <div className="p-5 lg:col-span-5">
            <label
              htmlFor="acq-audit-input"
              className="block text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              Audit Manual Emiten Korporasi BEI (Semua Saham)
            </label>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runManualAudit(auditQuery);
              }}
              className="mt-2 flex items-center gap-2"
            >
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="acq-audit-input"
                  type="text"
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value.toUpperCase())}
                  maxLength={4}
                  placeholder="Ketik kode (cth: MGLV, PANI, PACK)"
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-8 font-mono text-xs text-slate-900 uppercase placeholder:normal-case focus:border-slate-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={auditLoading}
                className="rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                {auditLoading ? 'Mengaudit...' : 'Audit Fase'}
              </button>
            </form>

            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Contoh uji cepat:</span>
              {['MGLV', 'PANI', 'PACK', 'FUTR'].map((sym) => (
                <button
                  key={sym}
                  type="button"
                  disabled={auditLoading}
                  onClick={() => runManualAudit(sym)}
                  className="font-mono font-semibold text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-slate-950 disabled:opacity-50 dark:text-slate-300 dark:decoration-slate-600 dark:hover:text-white"
                >
                  {sym}
                </button>
              ))}
            </div>

            {auditError && (
              <p className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">
                {auditError}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Main Candidates Table */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Daftar Terdeteksi Aksi Korporasi &amp; Akuisisi Live BEI
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Klik baris emiten untuk membuka audit 6 indikator DNA awal MGLV, grafik 90 hari, dan tautan berita resmi.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleAffordable}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                affordableOnly
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {affordableOnly ? '✓ Modal < 2 Jt (≤ Rp 3.000)' : 'Modal < 2 Jt (≤ Rp 3.000)'}
            </button>

            <div className="flex items-center gap-1 overflow-x-auto border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950">
            {(
              [
                { id: 'ALL', label: `Semua (${data?.summary.totalDetected ?? 0})` },
                { id: 'EARLY', label: `Fase Awal (${data?.summary.earlyPhaseCount ?? 0})` },
                {
                  id: 'CONFIRMATION',
                  label: `Konfirmasi (${data?.summary.confirmationPhaseCount ?? 0})`,
                },
                {
                  id: 'LATE',
                  label: `Lanjut/Distribusi (${data?.summary.lateOrDistributionCount ?? 0})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setPhaseFilter(tab.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  phaseFilter === tab.id
                    ? 'bg-white text-slate-950 shadow-2xs dark:bg-slate-800 dark:text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
            </div>
          </div>
        </div>

        {error && (
          <div className="p-6 text-xs text-red-600 dark:text-red-400">
            {error}{' '}
            <button
              type="button"
              onClick={() => fetchRadar(true)}
              className="ml-2 font-semibold underline"
            >
              Coba lagi
            </button>
          </div>
        )}

        {loading && !data ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Memindai berita keterbukaan akuisisi, backdoor listing, tender offer, dan struktur volume BEI...
          </div>
        ) : filteredCandidates.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Belum ada emiten pada filter fase ini. Gunakan tombol filter <span className="font-semibold">Semua</span> atau masukkan kode emiten pada kolom <span className="font-semibold">Audit Manual</span> di atas.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                  <th className="px-4 py-2.5">Emiten &amp; Sektor</th>
                  <th className="px-4 py-2.5 text-right">Harga &amp; 1H</th>
                  <th className="px-4 py-2.5">Fase &amp; Skor</th>
                  <th className="px-4 py-2.5">Katalis Korporasi</th>
                  <th className="px-4 py-2.5 text-right">MCap / Insider</th>
                  <th className="px-4 py-2.5 text-right">Vs 52W Low / High</th>
                  <th className="px-4 py-2.5 text-right">Vol 10H / CMF</th>
                  <th className="px-4 py-2.5 text-right">Trail EMA20</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredCandidates.map((item) => {
                  const isSelected = selectedCandidate?.symbol === item.symbol;
                  return (
                    <tr
                      key={item.symbol}
                      onClick={() => setSelectedSymbol(item.symbol)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-slate-100/90 dark:bg-slate-800/70'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                          {item.symbol}
                        </div>
                        <div className="max-w-[200px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {item.name}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {formatRp(item.lastPrice)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            item.changePct >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {formatSignedPct(item.changePct)} · {formatRp(item.lastPrice * 100)}/lot
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className={`font-semibold ${getPhaseTextClass(item.phase)}`}>
                          {getPhaseShortLabel(item.phase)}
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          Skor DNA: {item.score}/{item.totalChecks}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {item.catalystLabel}
                        </div>
                        <div className="max-w-[220px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {item.latestNews[0]?.title ?? 'Audit struktur teknikal'}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="text-slate-900 dark:text-slate-100">
                          {item.marketCapTrillionIdr != null
                            ? `Rp ${item.marketCapTrillionIdr.toFixed(2)} T`
                            : 'N/A'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Insider:{' '}
                          {item.insiderPct != null ? `${item.insiderPct.toFixed(1)}%` : 'N/A'}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div
                          className={
                            item.gainFrom52wLowPct > 160
                              ? 'font-semibold text-red-600 dark:text-red-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          +{item.gainFrom52wLowPct.toFixed(0)}% Low
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          -{Math.abs(item.drawdownFrom52wHighPct).toFixed(1)}% High
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div
                          className={
                            item.volExpansionRatio >= 1.45
                              ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }
                        >
                          {item.volExpansionRatio.toFixed(2)}x
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          CMF {item.cmf20 >= 0 ? '+' : ''}
                          {item.cmf20.toFixed(2)}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {formatRp(item.trailingStopEma20)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {item.lastPrice >= item.ema20 ? 'Di atas EMA20' : 'Jebol EMA20'}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

        </>
      )}

      {/* Deep Audit Panel for Selected Candidate (shared cleanly for both Corporate News & Calon Berjilid) */}
      {subMode !== 'STEALTH_BASE' && subMode !== 'DISCLOSURE_IMPACT' && selectedCandidate && (
        <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h3 className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
                  {selectedCandidate.symbol}
                </h3>
                <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {selectedCandidate.name}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  · {selectedCandidate.sector}
                </span>
              </div>
              <p className={`mt-1 text-xs font-semibold ${getPhaseTextClass(selectedCandidate.phase)}`}>
                {selectedCandidate.phaseLabel} — {selectedCandidate.headline}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onInspectSymbol(selectedCandidate.symbol)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              Buka Grafik &amp; Audit Lengkap
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            {/* Left Column: PANI Multi-Wave Callout + Chart + Corporate/Financial Numbers + Risk Warning */}
            <div className="space-y-4 p-5 lg:col-span-6">
              <div
                className={`border-l-2 px-3.5 py-2.5 text-xs ${
                  selectedCandidate.isMultiWavePaniCandidate
                    ? 'border-violet-600 bg-violet-50/70 text-violet-950 dark:bg-violet-950/30 dark:text-violet-200'
                    : 'border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-300'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold uppercase tracking-wide">
                    DNA Berjilid (Pola PANI): {selectedCandidate.multiWaveStageLabel}
                  </span>
                  <span className="font-mono text-[11px] font-bold tabular-nums">
                    Skor PANI {selectedCandidate.paniScore}/5 · EMA20W {formatRp(selectedCandidate.weeklyEma20)} ({selectedCandidate.weeksAboveWeeklyEma20}M)
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed opacity-90">
                  {selectedCandidate.paniSummary}
                </p>
              </div>

              <MiniStructureChart
                candles={selectedCandidate.candles}
                low52w={selectedCandidate.low52w}
                high52w={selectedCandidate.high52w}
              />

              <div className="grid grid-cols-2 gap-3 border-y border-slate-200 py-3.5 sm:grid-cols-3 dark:border-slate-800">
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Market Cap</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selectedCandidate.marketCapTrillionIdr != null
                      ? `Rp ${selectedCandidate.marketCapTrillionIdr.toFixed(2)} T`
                      : 'Tidak tersedia'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Kepemilikan Insider</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selectedCandidate.insiderPct != null
                      ? `${selectedCandidate.insiderPct.toFixed(1)}%`
                      : 'Tidak tersedia'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Rata-Rata Transaksi 20H</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatCompactIdr(selectedCandidate.avgValue20Idr)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">PER / PBV / ROE</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selectedCandidate.peRatio != null ? `${selectedCandidate.peRatio.toFixed(1)}x` : 'N/A'} /{' '}
                    {selectedCandidate.pbvRatio != null ? `${selectedCandidate.pbvRatio.toFixed(1)}x` : 'N/A'} /{' '}
                    {selectedCandidate.roePct != null ? `${selectedCandidate.roePct.toFixed(1)}%` : 'N/A'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Trailing Stop (EMA20)</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatRp(selectedCandidate.trailingStopEma20)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">EMA50 (Struktur)</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatRp(selectedCandidate.ema50)}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Catatan Disiplin Risiko:{' '}
                  </span>
                  {selectedCandidate.riskWarning}
                </div>
              </div>
            </div>

            {/* Right Column: 6-Point MGLV-Early DNA Checklist + Corporate News */}
            <div className="space-y-5 p-5 lg:col-span-6">
              <div>
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Audit 6 Indikator DNA Awal Akuisisi / Backdoor
                  </h4>
                  <span className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {selectedCandidate.score}/{selectedCandidate.totalChecks} Lulus
                  </span>
                </div>

                <ul className="mt-3 divide-y divide-slate-200 border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {selectedCandidate.checks.map((chk) => (
                    <li
                      key={chk.label}
                      className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs"
                    >
                      {chk.passed ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {chk.label}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                          {chk.detail}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Berita &amp; Jejak Aksi Korporasi Terbaru ({selectedCandidate.latestNews.length})
                </h4>

                {selectedCandidate.latestNews.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Tidak ditemukan berita akuisisi / pengendali baru di feed terbaru untuk emiten ini.
                  </p>
                ) : (
                  <ul className="mt-2.5 divide-y divide-slate-200 border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {selectedCandidate.latestNews.map((n, idx) => (
                      <li key={`${n.link}-${idx}`} className="px-3.5 py-2.5">
                        <a
                          href={n.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="group flex items-start justify-between gap-2 text-xs font-medium text-slate-900 hover:text-emerald-700 dark:text-slate-100 dark:hover:text-emerald-400"
                        >
                          <span className="leading-snug">{n.title}</span>
                          <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-emerald-600" />
                        </a>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>{n.source}</span>
                          {n.publishedAt && (
                            <>
                              <span>·</span>
                              <span className="font-mono">
                                {formatWibTime(n.publishedAt)}
                              </span>
                            </>
                          )}
                          {n.matchedCatalysts.length > 0 && (
                            <>
                              <span>·</span>
                              <span className="font-medium text-slate-700 dark:text-slate-300">
                                {n.matchedCatalysts.join(', ')}
                              </span>
                            </>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
