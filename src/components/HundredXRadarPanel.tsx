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
  HundredXCandidate,
  HundredXRadarResponse,
} from '../../shared/idxTypes.ts';
import {
  formatCompactIdr,
  formatRp,
  formatSignedPct,
  formatWibTime,
} from '../lib/formatters.ts';

interface HundredXRadarPanelProps {
  onInspectSymbol: (symbol: string) => void;
}

type HundredXFilterMode = 'QUALIFIED' | 'MULTIDAY_CONFIRMED' | 'DNA_SCIENTIFIC' | 'ALL';

interface TrackedMultiDayRecord {
  symbol: string;
  firstSeenDate: string;
  firstSeenPrice: number;
  lastCheckedDate: string;
  lastPrice: number;
  status: HundredXCandidate['multiDayTracking']['status'];
  shortTag: string;
  score100x: number;
  dnaPassed: boolean;
}

const MULTIDAY_WATCH_KEY = 'pilar_idx_100x_multiday_watch_v1';

function loadTrackedWatchlist(): TrackedMultiDayRecord[] {
  try {
    const raw = localStorage.getItem(MULTIDAY_WATCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getMultiDayBadgeClass(status: HundredXCandidate['multiDayTracking']['status']): string {
  switch (status) {
    case 'TREN_PANJANG_TERKONFIRMASI':
      return 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300';
    case 'UJI_KONSISTENSI':
      return 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300';
    case 'GAGAL_FOMO_SESAAT':
      return 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300';
    default:
      return 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300';
  }
}

export function HundredXRadarPanel({ onInspectSymbol }: HundredXRadarPanelProps) {
  const [data, setData] = useState<HundredXRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<HundredXFilterMode>('QUALIFIED');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [auditQuery, setAuditQuery] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [trackedWatch, setTrackedWatch] = useState<TrackedMultiDayRecord[]>(() =>
    loadTrackedWatchlist()
  );

  const syncWatchlistFromCandidates = useCallback((items: HundredXCandidate[]) => {
    const eligible = items.filter(
      (c) =>
        c.verdict === 'KANDIDAT_EMAS_100X' ||
        c.verdict === 'RADAR_DINI_100X' ||
        c.dnaScientificPassed
    );
    if (eligible.length === 0) return;
    setTrackedWatch((prev) => {
      const map = new Map(prev.map((r) => [r.symbol, r]));
      const today = new Date().toISOString().slice(0, 10);
      for (const c of eligible) {
        const existing = map.get(c.symbol);
        map.set(c.symbol, {
          symbol: c.symbol,
          firstSeenDate: existing?.firstSeenDate ?? c.multiDayTracking.firstSignalDate ?? today,
          firstSeenPrice: existing?.firstSeenPrice ?? c.multiDayTracking.firstSignalPrice ?? c.lastPrice,
          lastCheckedDate: c.lastDate || today,
          lastPrice: c.lastPrice,
          status: c.multiDayTracking.status,
          shortTag: c.multiDayTracking.shortTag,
          score100x: c.score100x,
          dnaPassed: c.dnaScientificPassed,
        });
      }
      const next = Array.from(map.values())
        .sort((a, b) => {
          const rank = (s: TrackedMultiDayRecord['status']) =>
            s === 'TREN_PANJANG_TERKONFIRMASI'
              ? 4
              : s === 'UJI_KONSISTENSI'
                ? 3
                : s === 'DETEKSI_AWAL'
                  ? 2
                  : 1;
          const d = rank(b.status) - rank(a.status);
          if (d !== 0) return d;
          return b.score100x - a.score100x;
        })
        .slice(0, 20);
      try {
        localStorage.setItem(MULTIDAY_WATCH_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const removeTrackedSymbol = (sym: string) => {
    setTrackedWatch((prev) => {
      const next = prev.filter((r) => r.symbol !== sym);
      try {
        localStorage.setItem(MULTIDAY_WATCH_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const loadRadar = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/market/hundred-x-radar${forceRefresh ? '?refresh=1' : ''}`
      );
      const raw = await res.text();
      const json = raw ? (JSON.parse(raw) as HundredXRadarResponse & { error?: string }) : null;
      if (!res.ok || !json || !Array.isArray(json.candidates)) {
        throw new Error(json?.error || `Gagal memuat Radar Pemburu 100x (HTTP ${res.status})`);
      }
      setData(json);
      syncWatchlistFromCandidates(json.candidates);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memuat Radar Pemburu 100x Micro-Cap BEI.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [syncWatchlistFromCandidates]);

  useEffect(() => {
    loadRadar(false);
  }, [loadRadar]);

  const runManualAudit = async (symInput: string) => {
    const clean = symInput.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (clean.length !== 4) {
      setAuditError('Masukkan 4 huruf kode saham BEI (contoh: DGIK, PACK, DEWA).');
      return;
    }
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await fetch(`/api/market/hundred-x-radar?symbol=${encodeURIComponent(clean)}`);
      const raw = await res.text();
      const json = raw
        ? (JSON.parse(raw) as { candidate?: HundredXCandidate; error?: string })
        : null;
      if (!res.ok || !json?.candidate) {
        throw new Error(json?.error || `Gagal mengaudit DNA 100x untuk ${clean}.`);
      }
      const audited = json.candidate;
      setData((prev) => {
        if (!prev) {
          return {
            scannedAt: new Date().toISOString(),
            cached: false,
            stale: false,
            provider: 'Audit DNA 100x Manual',
            summary: {
              totalEvaluated: 1,
              goldenCandidatesCount: audited.verdict === 'KANDIDAT_EMAS_100X' ? 1 : 0,
              earlyRadarCount: audited.verdict === 'RADAR_DINI_100X' ? 1 : 0,
              microCapUnder2TCount:
                audited.marketCapTrillionIdr !== null && audited.marketCapTrillionIdr <= 2 ? 1 : 0,
              tightFloatCount:
                audited.insiderPct !== null && audited.insiderPct >= 60 ? 1 : 0,
              dnaScientificCount: audited.dnaScientificPassed ? 1 : 0,
              confirmedLongTrendCount:
                audited.multiDayTracking.status === 'TREN_PANJANG_TERKONFIRMASI' ? 1 : 0,
              consistencyTestCount:
                audited.multiDayTracking.status === 'UJI_KONSISTENSI' ? 1 : 0,
              fomoFailedCount:
                audited.multiDayTracking.status === 'GAGAL_FOMO_SESAAT' ? 1 : 0,
            },
            candidates: [audited],
          };
        }
        const nextList = [
          audited,
          ...prev.candidates.filter((c) => c.symbol !== audited.symbol),
        ];
        return {
          ...prev,
          summary: {
            totalEvaluated: nextList.length,
            goldenCandidatesCount: nextList.filter((c) => c.verdict === 'KANDIDAT_EMAS_100X')
              .length,
            earlyRadarCount: nextList.filter((c) => c.verdict === 'RADAR_DINI_100X').length,
            microCapUnder2TCount: nextList.filter(
              (c) => c.marketCapTrillionIdr !== null && c.marketCapTrillionIdr <= 2
            ).length,
            tightFloatCount: nextList.filter(
              (c) => c.insiderPct !== null && c.insiderPct >= 60
            ).length,
            dnaScientificCount: nextList.filter((c) => c.dnaScientificPassed).length,
            confirmedLongTrendCount: nextList.filter(
              (c) => c.multiDayTracking.status === 'TREN_PANJANG_TERKONFIRMASI'
            ).length,
            consistencyTestCount: nextList.filter(
              (c) => c.multiDayTracking.status === 'UJI_KONSISTENSI'
            ).length,
            fomoFailedCount: nextList.filter(
              (c) => c.multiDayTracking.status === 'GAGAL_FOMO_SESAAT'
            ).length,
          },
          candidates: nextList,
        };
      });
      syncWatchlistFromCandidates([audited]);
      setFilterMode('ALL');
      setSelectedSymbol(audited.symbol);
      setAuditQuery('');
    } catch (err) {
      setAuditError(
        err instanceof Error ? err.message : `Gagal mengaudit DNA 100x untuk ${clean}.`
      );
    } finally {
      setAuditLoading(false);
    }
  };

  const visibleList = useMemo(() => {
    const all = data?.candidates ?? [];
    if (filterMode === 'ALL') return all;
    if (filterMode === 'MULTIDAY_CONFIRMED') {
      return all.filter(
        (c) =>
          c.multiDayTracking.status === 'TREN_PANJANG_TERKONFIRMASI' ||
          c.multiDayTracking.status === 'UJI_KONSISTENSI'
      );
    }
    if (filterMode === 'DNA_SCIENTIFIC') {
      return all.filter((c) => c.dnaScientificPassed);
    }
    return all.filter(
      (c) =>
        c.verdict === 'KANDIDAT_EMAS_100X' ||
        c.verdict === 'RADAR_DINI_100X' ||
        c.dnaScientificPassed
    );
  }, [data, filterMode]);

  const selected = useMemo(() => {
    if (selectedSymbol) {
      const exact = (data?.candidates ?? []).find((c) => c.symbol === selectedSymbol);
      if (exact) return exact;
    }
    return visibleList[0] ?? data?.candidates[0] ?? null;
  }, [data, visibleList, selectedSymbol]);

  return (
    <div className="space-y-6">
      <section className="border border-amber-300/80 bg-white dark:border-amber-900/60 dark:bg-slate-900">
        <div className="border-b border-amber-200 bg-amber-50/70 px-5 py-4 dark:border-amber-900/50 dark:bg-amber-950/25">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-400">
                Sub-Judul Alert [3C] · Fusi DNA Ilmiah 100x (MGLV/CBRE/TRUK/PGUN) + Pelacak Multi-Hari Anti-FOMO
              </p>
              <h2 className="mt-0.5 text-base font-bold text-slate-900 dark:text-slate-100">
                Radar Pemburu 100x — DNA Suplai Ketat, Pivot KBLI &amp; Pantauan Multi-Hari
              </h2>
              <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Menyatukan <strong className="text-slate-900 dark:text-slate-100">4 pilar ilmiah multi-bagger</strong> (inelastisitas suplai MCap &le;Rp 500M / Float &lt;15%, pivot KBLI/backdoor/kontrak jumbo, jejak Stealth Probe 60H, dan proteksi Stop Puncak -22%) dengan <strong className="text-slate-900 dark:text-slate-100">uji konsistensi multi-hari otomatis</strong> (H+1..4 Deteksi Awal &rarr; H+5..14 Uji Konsistensi &rarr; H+12+ Tren Panjang Terkonfirmasi) agar FOMO sesaat langsung tersaring.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {(
                [
                  { id: 'QUALIFIED', label: 'Lolos [3C]' },
                  { id: 'MULTIDAY_CONFIRMED', label: 'Uji Multi-Hari ✓' },
                  { id: 'DNA_SCIENTIFIC', label: 'DNA 100X' },
                  { id: 'ALL', label: 'Semua' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                    filterMode === tab.id
                      ? 'border-amber-600 bg-amber-100/80 text-amber-900 dark:border-amber-500/70 dark:bg-amber-950/60 dark:text-amber-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => loadRadar(true)}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Memindai...' : 'Pindai Ulang'}
              </button>
            </div>
          </div>
        </div>

        {/* Summary Telemetry Strip + Manual Audit */}
        <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
          <div className="grid grid-cols-2 divide-x divide-slate-200 sm:grid-cols-4 lg:col-span-7 dark:divide-slate-800">
            <div className="p-4">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Tren Panjang ★ / Uji
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                {(data?.summary.confirmedLongTrendCount ?? 0) + (data?.summary.consistencyTestCount ?? 0)}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                {data?.summary.confirmedLongTrendCount ?? 0} Terkonfirmasi · {data?.summary.consistencyTestCount ?? 0} Uji H+5
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Lolos DNA 100x
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {data?.summary.dnaScientificCount ?? 0}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                Suplai Ketat / Pivot KBLI
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Kandidat Emas [3C]
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {data?.summary.goldenCandidatesCount ?? 0}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                Radar Dini: {data?.summary.earlyRadarCount ?? 0}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                FOMO Disaring ✕
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-red-600 dark:text-red-400">
                {data?.summary.fomoFailedCount ?? 0}
              </p>
              <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                {data?.scannedAt ? `Update ${formatWibTime(data.scannedAt)}` : 'Anti-Pump & Dump'}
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
                  placeholder="Audit DNA 100x (DGIK, PACK, DEWA)"
                  className="w-full rounded-md border border-slate-300 bg-white py-1.5 pr-3 pl-8 font-mono text-xs text-slate-900 uppercase placeholder:normal-case focus:border-amber-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={auditLoading}
                className="rounded-md bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50 whitespace-nowrap"
              >
                {auditLoading ? 'Uji...' : 'Audit 100x'}
              </button>
            </form>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Uji cepat:</span>
              {['DGIK', 'PACK', 'DEWA', 'CBRE', 'INET'].map((sym) => (
                <button
                  key={sym}
                  type="button"
                  disabled={auditLoading}
                  onClick={() => runManualAudit(sym)}
                  className="font-mono font-semibold text-amber-800 underline decoration-amber-300 underline-offset-2 hover:text-amber-950 dark:text-amber-300"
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

        {/* Auto-Saved Multi-Day Watchlist Ribbon (Tracks Detected Candidates Across Days) */}
        {trackedWatch.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/80 px-5 py-3 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                Daftar Pantauan Multi-Hari Tersimpan ({trackedWatch.length}) — Klik Emiten untuk Uji Ulang Live
              </p>
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                Otomatis merekam tanggal &amp; harga awal deteksi untuk membedakan tren panjang vs FOMO
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {trackedWatch.map((rec) => {
                const pct =
                  rec.firstSeenPrice > 0
                    ? ((rec.lastPrice - rec.firstSeenPrice) / rec.firstSeenPrice) * 100
                    : 0;
                return (
                  <div
                    key={rec.symbol}
                    className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] ${getMultiDayBadgeClass(rec.status)}`}
                  >
                    <button
                      type="button"
                      disabled={auditLoading}
                      onClick={() => runManualAudit(rec.symbol)}
                      className="inline-flex items-center gap-1.5 font-mono font-bold hover:underline"
                      title={`Terdeteksi sejak ${rec.firstSeenDate} di ${formatRp(rec.firstSeenPrice)} — klik untuk uji ulang terbaru`}
                    >
                      {rec.dnaPassed && <span>[DNA]</span>}
                      <span>{rec.symbol}</span>
                      <span className="font-sans text-[10px] font-semibold opacity-90">
                        {rec.shortTag}
                      </span>
                      <span className="text-[10px] tabular-nums">
                        ({pct >= 0 ? '+' : ''}
                        {pct.toFixed(1)}%)
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => removeTrackedSymbol(rec.symbol)}
                      className="ml-0.5 opacity-60 hover:opacity-100"
                      title="Hapus dari daftar pantauan"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div className="border-t border-red-200 bg-red-50 px-5 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {error}
          </div>
        )}

        {loading && !data ? (
          <div className="border-t border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Menggabungkan keterbukaan BEI, radar akuisisi, stealth base pra-berita, dan audit neraca untuk memburu calon 100x...
          </div>
        ) : visibleList.length === 0 ? (
          <div className="border-t border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
            Belum ada micro-cap yang lolos saringan ketat Kandidat Emas / Radar Dini saat ini. Klik <strong className="text-slate-800 dark:text-slate-200">Tampilkan Semua</strong> atau gunakan kotak <strong className="text-slate-800 dark:text-slate-200">Audit 100x</strong> di kanan atas.
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-slate-200 dark:border-slate-800">
            <table className="w-full min-w-[940px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                  <th className="px-4 py-2.5">Emiten &amp; Sumber</th>
                  <th className="px-4 py-2.5 text-right">Harga &amp; 52W</th>
                  <th className="px-4 py-2.5 text-right">Skor 100X</th>
                  <th className="px-4 py-2.5">Sinyal Dalam (MCap / Float / Laporan)</th>
                  <th className="px-4 py-2.5">Sinyal Luar (Pengendali / Aset / Sektor)</th>
                  <th className="px-4 py-2.5 text-right">Trail EMA20W</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {visibleList.map((item) => {
                  const isSel = selected?.symbol === item.symbol;
                  return (
                    <tr
                      key={item.symbol}
                      onClick={() => setSelectedSymbol(item.symbol)}
                      className={`cursor-pointer transition-colors ${
                        isSel
                          ? 'bg-amber-50/70 dark:bg-amber-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${getMultiDayBadgeClass(item.multiDayTracking.status)}`}
                          >
                            {item.multiDayTracking.shortTag}
                          </span>
                          {item.dnaScientificPassed && (
                            <span className="rounded border border-amber-400/80 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                              {item.hasKbliOrSectorPivot ? 'DNA · KBLI' : 'DNA 100X'}
                            </span>
                          )}
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                            {item.symbol}
                          </span>
                        </div>
                        <div className="mt-0.5 max-w-[230px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {item.name}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                          {item.discoverySources.join(' + ')}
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
                        {item.multiDayTracking.gainSinceFirstSignalPct !== null && (
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            Sejak H+1: {formatSignedPct(item.multiDayTracking.gainSinceFirstSignalPct)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="text-sm font-bold text-amber-800 dark:text-amber-300">
                          {item.score100x}/100
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          Dalam {item.internalScore} · Luar {item.externalScore}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800 dark:text-slate-200">
                          {item.internalSummary}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Vol {item.volSurgeRatio.toFixed(1)}x · Likuiditas {formatCompactIdr(item.avgValue20Idr)}/hari
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {item.conglomerateOrInvestor ?? item.themeSector ?? 'Pantau Katalis Korporasi'}
                        </div>
                        <div className="max-w-[260px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {item.externalSummary}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div
                          className={`font-semibold ${
                            item.aboveWeeklyEma20
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {formatRp(item.weeklyEma20)}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">
                          {item.multiDayTracking.peakDrawdownStop
                            ? `Stop -22%: ${formatRp(item.multiDayTracking.peakDrawdownStop)}`
                            : item.aboveWeeklyEma20
                              ? 'Di atas EMA20W'
                              : 'Di bawah EMA20W'}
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

      {/* Deep Forensic Inspector for Selected 100x Candidate */}
      {selected && (
        <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
                  {selected.symbol}
                </span>
                <span className="text-sm font-medium text-slate-600 dark:text-slate-300">
                  {selected.name}
                </span>
                <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-400">
                  Skor 100X: {selected.score100x}/100 ({selected.verdictLabel})
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {selected.sharpThesis}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {selected.sourceUrl && (
                <a
                  href={selected.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Sumber Berita
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={() => onInspectSymbol(selected.symbol)}
                className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
              >
                Buka Grafik &amp; Audit Penuh
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Multi-Day Persistence Anti-FOMO Verification Bar */}
          <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${getMultiDayBadgeClass(selected.multiDayTracking.status)}`}
                >
                  {selected.multiDayTracking.statusLabel}
                </span>
                {selected.dnaScientificTags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded border border-amber-300 bg-amber-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  >
                    {tag}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                {selected.multiDayTracking.firstSignalDate && (
                  <span>
                    Sinyal Awal: <strong>{selected.multiDayTracking.firstSignalDate}</strong> (
                    {formatRp(selected.multiDayTracking.firstSignalPrice ?? selected.lastPrice)})
                  </span>
                )}
                <span>
                  EMA20 15H: <strong>{selected.multiDayTracking.daysAboveEma20Last15}/15</strong>
                </span>
                {selected.multiDayTracking.upDownVolRatioSinceSignal !== null && (
                  <span>
                    Vol Beli/Jual: <strong>{selected.multiDayTracking.upDownVolRatioSinceSignal}x</strong>
                  </span>
                )}
                {selected.multiDayTracking.peakDrawdownStop !== null && (
                  <span className="text-red-700 dark:text-red-400">
                    Stop Puncak -22%: <strong>{formatRp(selected.multiDayTracking.peakDrawdownStop)}</strong>
                  </span>
                )}
              </div>
            </div>
            <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
              {selected.multiDayTracking.verdictDetail}
            </p>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-2 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            {/* Internal Signals */}
            <div className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Audit Sinyal Dalam Perusahaan
                </h3>
                <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-300">
                  {selected.internalScore}/55 poin
                </span>
              </div>
              <ul className="space-y-2.5">
                {selected.internalChecks.map((chk) => (
                  <li key={chk.label} className="flex items-start gap-2.5 text-xs">
                    {chk.passed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-600" />
                    )}
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {chk.label}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">{chk.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {/* External Signals */}
            <div className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Audit Sinyal Luar Perusahaan &amp; Katalis
                </h3>
                <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-400">
                  {selected.externalScore}/45 poin
                </span>
              </div>
              <ul className="space-y-2.5">
                {selected.externalChecks.map((chk) => (
                  <li key={chk.label} className="flex items-start gap-2.5 text-xs">
                    {chk.passed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-600" />
                    )}
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                        {chk.label}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">{chk.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>

              {selected.sourceHeadline && (
                <div className="mt-4 border-t border-slate-200 pt-3 text-xs dark:border-slate-800">
                  <p className="font-semibold text-slate-700 dark:text-slate-300">
                    Berita / Keterbukaan Terkait:
                  </p>
                  <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                    {selected.sourceHeadline}
                  </p>
                </div>
              )}

              <div className="mt-4 flex items-start gap-2 border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <span className="font-bold">Disiplin Risiko Barbell 100x: </span>
                  {selected.riskNote}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
