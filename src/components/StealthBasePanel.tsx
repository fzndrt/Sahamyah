import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  StealthBaseBucket,
  StealthBaseCandidate,
  StealthBaseConvictionStage,
  StealthBaseRadarResponse,
} from '../../shared/idxTypes.ts';
import {
  formatRp,
  formatSignedPct,
  formatWibTime,
} from '../lib/formatters.ts';

interface StealthBasePanelProps {
  onInspectSymbol: (symbol: string) => void;
}

type BucketFilter = 'ALL' | StealthBaseBucket;

function getBucketShortLabel(bucket: StealthBaseBucket): string {
  switch (bucket) {
    case 'BACKDOOR_CANGKANG':
      return 'Keranjang A · Cangkang/Backdoor';
    case 'COMPOUNDER_FUNDAMENTAL':
      return 'Keranjang B · Compounder Laba';
    case 'SWING_BIASA':
      return 'Keranjang C · Swing Biasa';
  }
}

function getBucketTextClass(bucket: StealthBaseBucket): string {
  switch (bucket) {
    case 'BACKDOOR_CANGKANG':
      return 'text-amber-700 dark:text-amber-400';
    case 'COMPOUNDER_FUNDAMENTAL':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'SWING_BIASA':
      return 'text-slate-600 dark:text-slate-400';
  }
}

function getConvictionTextClass(stage: StealthBaseConvictionStage): string {
  switch (stage) {
    case 'SIAP_EKSEKUSI_ARAH_JELAS':
      return 'font-bold text-emerald-700 dark:text-emerald-400';
    case 'AWAKENING_PRA_BERITA':
      return 'font-bold text-violet-700 dark:text-violet-400';
    case 'TERKONFIRMASI_BERTAHAN':
      return 'font-semibold text-blue-700 dark:text-blue-400';
    case 'STEALTH_PROBE_KOTAK':
      return 'font-semibold text-amber-700 dark:text-amber-400';
    case 'BARU_MASUK':
      return 'font-semibold text-amber-700 dark:text-amber-400';
    case 'SIAGA_BASE':
      return 'font-medium text-slate-600 dark:text-slate-400';
  }
}

function getConvictionShortTitle(item: StealthBaseCandidate): string {
  switch (item.convictionStage) {
    case 'SIAP_EKSEKUSI_ARAH_JELAS':
      return `Arah Jelas · ${item.weeksInZone} Minggu`;
    case 'AWAKENING_PRA_BERITA':
      return `Fase B: Cangkang Bangun (${item.probeMaxVolRatio ?? 0}x Vol)`;
    case 'TERKONFIRMASI_BERTAHAN':
      return `Bertahan ${item.weeksInZone} Minggu`;
    case 'STEALTH_PROBE_KOTAK':
      return `Fase A: Stealth Probe (${item.probeCount60d ?? 0}× Hijau)`;
    case 'BARU_MASUK':
      return 'Baru Masuk (Minggu 1)';
    case 'SIAGA_BASE':
      return 'Siaga Base';
  }
}

function WeeklyBaseChart({
  points,
  low52w,
  high52w,
  firstTriggerDate,
}: {
  points: StealthBaseCandidate['weeklyCloses'];
  low52w: number;
  high52w: number;
  firstTriggerDate: string | null;
}) {
  if (points.length < 5) {
    return (
      <div className="flex h-44 items-center justify-center border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        Data mingguan belum cukup untuk grafik.
      </div>
    );
  }

  const width = 560;
  const height = 180;
  const padX = 12;
  const padY = 14;

  const prices: number[] = [];
  for (const p of points) {
    prices.push(p.close);
    if (p.ema20w != null) prices.push(p.ema20w);
  }
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const range = Math.max(maxP - minP, 1);

  const xOf = (idx: number) =>
    padX + (idx / Math.max(points.length - 1, 1)) * (width - padX * 2);
  const yOf = (val: number) =>
    height - padY - ((val - minP) / range) * (height - padY * 2);

  const closePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p.close).toFixed(1)}`)
    .join(' ');

  const ema20Points = points
    .map((p, i) => (p.ema20w != null ? `${xOf(i).toFixed(1)},${yOf(p.ema20w).toFixed(1)}` : null))
    .filter(Boolean)
    .join(' ');

  const triggerIdx = firstTriggerDate
    ? points.findIndex((p) => p.date === firstTriggerDate)
    : -1;

  const last = points[points.length - 1];
  const aboveEma = last.ema20w != null && last.close >= last.ema20w;

  return (
    <div className="border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-slate-800 dark:text-slate-200">
            Struktur Base Mingguan (52 Minggu)
          </span>
          <span className="text-emerald-700 dark:text-emerald-400">― EMA20M</span>
          {triggerIdx >= 0 && (
            <span className="text-amber-700 dark:text-amber-400">● Titik Awal Masuk Zona</span>
          )}
        </div>
        <div className="font-mono tabular-nums">
          52W Low {formatRp(low52w)} · High {formatRp(high52w)}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-44 w-full"
        role="img"
        aria-label="Grafik penutupan mingguan 52 minggu vs EMA20 mingguan"
      >
        {[0.25, 0.5, 0.75].map((pct) => (
          <line
            key={pct}
            x1={padX}
            y1={yOf(minP + range * pct)}
            x2={width - padX}
            y2={yOf(minP + range * pct)}
            stroke="currentColor"
            className="text-slate-200 dark:text-slate-800"
            strokeDasharray="3 3"
            strokeWidth="1"
          />
        ))}
        {triggerIdx >= 0 && (
          <line
            x1={xOf(triggerIdx)}
            y1={padY}
            x2={xOf(triggerIdx)}
            y2={height - padY}
            stroke="#d97706"
            strokeDasharray="3 3"
            strokeOpacity="0.6"
            strokeWidth="1.2"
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
          stroke={aboveEma ? '#0f172a' : '#dc2626'}
          className={aboveEma ? 'dark:stroke-slate-100' : 'dark:stroke-red-400'}
          strokeWidth="2"
        />
        {triggerIdx >= 0 && (
          <circle
            cx={xOf(triggerIdx)}
            cy={yOf(points[triggerIdx].close)}
            r="4.5"
            fill="#d97706"
            stroke="#ffffff"
            strokeWidth="1.5"
          />
        )}
      </svg>

      <div className="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
        <span>{points[0]?.date}</span>
        {triggerIdx >= 0 && (
          <span className="text-amber-700 dark:text-amber-400">
            Mulai zona: {firstTriggerDate} ({formatRp(points[triggerIdx].close)})
          </span>
        )}
        <span>Terakhir: {last?.date}</span>
      </div>
    </div>
  );
}

export function StealthBasePanel({ onInspectSymbol }: StealthBasePanelProps) {
  const [data, setData] = useState<StealthBaseRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [bucketFilter, setBucketFilter] = useState<BucketFilter>('ALL');
  const [preNewsOnly, setPreNewsOnly] = useState(false);
  const [probeOnly, setProbeOnly] = useState(false);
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

  const fetchStealth = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const url = forceRefresh
        ? '/api/market/stealth-base?refresh=1'
        : '/api/market/stealth-base';
      const res = await fetch(url);
      const raw = await res.text();
      const parsed = raw
        ? (JSON.parse(raw) as StealthBaseRadarResponse & { error?: string })
        : null;
      if (!res.ok || !parsed || !Array.isArray(parsed.candidates)) {
        throw new Error(parsed?.error || `Gagal memuat Stealth Base (HTTP ${res.status})`);
      }
      setData(parsed);
      setSelectedSymbol((prev) => {
        if (prev && parsed.candidates.some((c) => c.symbol === prev)) return prev;
        return parsed.candidates[0]?.symbol ?? null;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memindai Stealth Base Mingguan BEI.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchStealth(false);
  }, [fetchStealth]);

  const runManualAudit = async (rawSymbol: string) => {
    const clean = rawSymbol.trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    if (clean.length !== 4) {
      setAuditError('Masukkan kode emiten BEI 4 huruf (contoh: ACES, DMAS, BIPI, PACK).');
      return;
    }
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await fetch(`/api/market/stealth-base?symbol=${encodeURIComponent(clean)}`);
      const raw = await res.text();
      const parsed = raw
        ? (JSON.parse(raw) as { candidate?: StealthBaseCandidate; error?: string })
        : null;
      if (!res.ok || !parsed?.candidate) {
        throw new Error(parsed?.error || `Emiten ${clean} gagal diaudit.`);
      }
      const audited = parsed.candidate;
      setData((prev) => {
        if (!prev) {
          return {
            scannedAt: new Date().toISOString(),
            cached: false,
            stale: false,
            provider: 'Audit Manual Stealth Base 2-Tahap',
            totalScanned: 1,
            autoShellScannedCount: 0,
            summary: {
              activeTriggerCount: audited.status === 'TRIGGER_AKTIF' ? 1 : 0,
              watchBaseCount: audited.status === 'SIAGA_BASE' ? 1 : 0,
              directionClearCount:
                audited.convictionStage === 'SIAP_EKSEKUSI_ARAH_JELAS' ? 1 : 0,
              multiWeekConfirmedCount: audited.weeksInZone >= 2 ? 1 : 0,
              stealthProbeCount: audited.stealthPatternType === 'STEALTH_PROBE' ? 1 : 0,
              awakeningBreakoutCount: audited.stealthPatternType === 'AWAKENING_BREAKOUT' ? 1 : 0,
              autoShellDiscoveredCount: audited.discoverySource === 'AUTO_SHELL_BEI' ? 1 : 0,
              backdoorBucketCount: audited.bucket === 'BACKDOOR_CANGKANG' ? 1 : 0,
              compounderBucketCount: audited.bucket === 'COMPOUNDER_FUNDAMENTAL' ? 1 : 0,
              swingBucketCount: audited.bucket === 'SWING_BIASA' ? 1 : 0,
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
            activeTriggerCount: nextList.filter((c) => c.status === 'TRIGGER_AKTIF').length,
            watchBaseCount: nextList.filter((c) => c.status === 'SIAGA_BASE').length,
            directionClearCount: nextList.filter(
              (c) => c.convictionStage === 'SIAP_EKSEKUSI_ARAH_JELAS'
            ).length,
            multiWeekConfirmedCount: nextList.filter((c) => c.weeksInZone >= 2).length,
            stealthProbeCount: nextList.filter((c) => c.stealthPatternType === 'STEALTH_PROBE')
              .length,
            awakeningBreakoutCount: nextList.filter(
              (c) => c.stealthPatternType === 'AWAKENING_BREAKOUT'
            ).length,
            autoShellDiscoveredCount: nextList.filter(
              (c) => c.discoverySource === 'AUTO_SHELL_BEI'
            ).length,
            backdoorBucketCount: nextList.filter((c) => c.bucket === 'BACKDOOR_CANGKANG').length,
            compounderBucketCount: nextList.filter((c) => c.bucket === 'COMPOUNDER_FUNDAMENTAL')
              .length,
            swingBucketCount: nextList.filter((c) => c.bucket === 'SWING_BIASA').length,
          },
        };
      });
      setBucketFilter('ALL');
      setPreNewsOnly(false);
      setProbeOnly(false);
      setSelectedSymbol(audited.symbol);
      setAuditQuery('');
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : `Gagal mengaudit ${clean}.`);
    } finally {
      setAuditLoading(false);
    }
  };

  const filteredCandidates = useMemo(() => {
    const raw = data?.candidates ?? [];
    let list = affordableOnly ? raw.filter((c) => c.lastPrice <= 3000) : raw;
    if (preNewsOnly) {
      list = list.filter((c) => c.discoverySource === 'AUTO_SHELL_BEI');
    }
    if (probeOnly) {
      list = list.filter(
        (c) =>
          c.stealthPatternType === 'STEALTH_PROBE' ||
          c.stealthPatternType === 'AWAKENING_BREAKOUT'
      );
    }
    if (bucketFilter === 'ALL') return list;
    return list.filter((c) => c.bucket === bucketFilter);
  }, [data, bucketFilter, affordableOnly, preNewsOnly, probeOnly]);

  const selected = useMemo(() => {
    if (!data || data.candidates.length === 0) return null;
    if (selectedSymbol) {
      const exact = data.candidates.find((c) => c.symbol === selectedSymbol);
      if (exact) return exact;
    }
    return filteredCandidates[0] ?? data.candidates[0] ?? null;
  }, [data, selectedSymbol, filteredCandidates]);

  return (
    <div className="space-y-6">
      {/* 4-Column Telemetry Strip */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-2 divide-y divide-slate-200 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Keranjang A · Backdoor / Cangkang
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {loading ? '—' : data?.summary.backdoorBucketCount ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Termasuk {data?.summary.autoShellDiscoveredCount ?? 0} cangkang pra-berita seluruh BEI
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Keranjang B · Compounder Laba
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {loading ? '—' : data?.summary.compounderBucketCount ?? 0}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Pola CPIN/UNTR Awal (Omzet &amp; Laba Naik)
            </p>
          </div>

          <div className="p-4 sm:p-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Stealth Probe / Cangkang Bangun
            </p>
            <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-violet-700 dark:text-violet-400">
              {loading
                ? '—'
                : `${data?.summary.stealthProbeCount ?? 0} / ${data?.summary.awakeningBreakoutCount ?? 0}`}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
              Pola IDEA Jul–Sep (Kotak Tidur + Probe Hijau Pra-Berita)
            </p>
          </div>

          <div className="flex flex-col justify-between p-4 sm:p-5">
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Arah Jelas (≥3M) / Trigger Aktif
              </p>
              <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {loading
                  ? '—'
                  : `${data?.summary.directionClearCount ?? 0} / ${data?.summary.activeTriggerCount ?? 0}`}
              </p>
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                {data?.scannedAt ? formatWibTime(data.scannedAt) : 'Memuat...'}
              </span>
              <button
                type="button"
                onClick={() => fetchStealth(true)}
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

      {/* 2-Stage Architecture Brief + Manual Audit */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
          <div className="p-5 lg:col-span-7">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Pemantau Multi-Minggu + Detektor Pra-Katalis Stealth Probe (Pola IDEA Jul–Sep)
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Memindai otomatis seluruh cangkang kecil BEI mulai <strong>MCap Rp 30 M – Rp 5 T</strong> untuk menangkap dua fase sebelum berita akuisisi keluar: <strong>Fase A (Stealth Probe)</strong> saat harga dijaga di kotak tidur namun muncul ≥2× lonjakan volume hijau ≥2,6× sementara hari merah kering, dan <strong>Fase B (Cangkang Bangun)</strong> saat menembus atap kotak dengan nilai transaksi ≥ Rp 800 Jt.
            </p>
          </div>

          <div className="p-5 lg:col-span-5">
            <label
              htmlFor="stealth-audit-input"
              className="block text-xs font-semibold text-slate-900 dark:text-slate-100"
            >
              Audit Manual Stealth Base Mingguan (Semua Emiten BEI)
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
                  id="stealth-audit-input"
                  type="text"
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value.toUpperCase())}
                  maxLength={4}
                  placeholder="Ketik kode (cth: ACES, BIPI, DMAS)"
                  className="w-full rounded-md border border-slate-300 bg-white py-2 pr-3 pl-8 font-mono text-xs text-slate-900 uppercase placeholder:normal-case focus:border-slate-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
              <button
                type="submit"
                disabled={auditLoading}
                className="rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                {auditLoading ? 'Mengaudit...' : 'Cek Keranjang'}
              </button>
            </form>

            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Uji cepat:</span>
              {['ACES', 'DMAS', 'BIPI', 'STRK', 'PACK'].map((sym) => (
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

      {/* Main Separated Buckets Table */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Hasil Pemindaian Stealth Base Mingguan ({data?.totalScanned ?? 0} Emiten · +{data?.autoShellScannedCount ?? 0} Pra-Berita BEI)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Pantau progres durasi mingguan hingga arah naik benar-benar terlihat sebelum mulai cicil beli.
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

            <button
              type="button"
              onClick={() => setProbeOnly((p) => !p)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                probeOnly
                  ? 'border-violet-600 bg-violet-50 text-violet-800 dark:border-violet-500/70 dark:bg-violet-950/50 dark:text-violet-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {probeOnly
                ? `✓ Stealth Probe & Bangun (${(data?.summary.stealthProbeCount ?? 0) + (data?.summary.awakeningBreakoutCount ?? 0)})`
                : `Stealth Probe & Bangun (${(data?.summary.stealthProbeCount ?? 0) + (data?.summary.awakeningBreakoutCount ?? 0)})`}
            </button>

            <button
              type="button"
              onClick={() => setPreNewsOnly((p) => !p)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                preNewsOnly
                  ? 'border-amber-600 bg-amber-50 text-amber-800 dark:border-amber-500/70 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {preNewsOnly
                ? `✓ Pra-Berita BEI (${data?.summary.autoShellDiscoveredCount ?? 0})`
                : `Pra-Berita BEI (${data?.summary.autoShellDiscoveredCount ?? 0})`}
            </button>

            <div className="flex items-center gap-1 overflow-x-auto border border-slate-200 bg-slate-50 p-1 dark:border-slate-800 dark:bg-slate-950">
            {(
              [
                { id: 'ALL', label: `Semua (${data?.candidates.length ?? 0})` },
                {
                  id: 'BACKDOOR_CANGKANG',
                  label: `A: Cangkang (${data?.summary.backdoorBucketCount ?? 0})`,
                },
                {
                  id: 'COMPOUNDER_FUNDAMENTAL',
                  label: `B: Compounder (${data?.summary.compounderBucketCount ?? 0})`,
                },
                {
                  id: 'SWING_BIASA',
                  label: `C: Swing Biasa (${data?.summary.swingBucketCount ?? 0})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setBucketFilter(tab.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  bucketFilter === tab.id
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
              onClick={() => fetchStealth(true)}
              className="ml-2 font-semibold underline"
            >
              Coba lagi
            </button>
          </div>
        )}

        {loading && !data ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Memindai data mingguan 2 tahun + cangkang pra-berita seluruh BEI lalu melacak progres mingguannya...
          </div>
        ) : filteredCandidates.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Belum ada emiten pada filter ini minggu ini — normal saat pasar defensif karena saringan mingguan ini sangat selektif. Gunakan <span className="font-semibold">Audit Manual</span> untuk memeriksa kode saham pilihan Anda.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                  <th className="px-4 py-2.5">Emiten</th>
                  <th className="px-4 py-2.5 text-right">Harga &amp; 1M</th>
                  <th className="px-4 py-2.5">Progres &amp; Durasi Zona</th>
                  <th className="px-4 py-2.5">Keranjang Tahap 2</th>
                  <th className="px-4 py-2.5 text-right">Vol 4M / U-D 8M</th>
                  <th className="px-4 py-2.5 text-right">MCap / Insider</th>
                  <th className="px-4 py-2.5 text-right">Rev / Laba / ROE</th>
                  <th className="px-4 py-2.5 text-right">Trail EMA20M</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {filteredCandidates.map((item) => {
                  const isSelected = selected?.symbol === item.symbol;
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
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                            {item.symbol}
                          </span>
                          {item.discoverySource === 'AUTO_SHELL_BEI' && (
                            <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                              · Pra-Berita
                            </span>
                          )}
                        </div>
                        <div className="max-w-[180px] truncate text-[11px] text-slate-500 dark:text-slate-400">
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
                        <div className={getConvictionTextClass(item.convictionStage)}>
                          {getConvictionShortTitle(item)}
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          {(item.stealthPatternType === 'STEALTH_PROBE' ||
                            item.stealthPatternType === 'AWAKENING_BREAKOUT') &&
                          item.boxLow60d &&
                          item.boxHigh60d
                            ? `Kotak ${formatRp(item.boxLow60d)}–${formatRp(item.boxHigh60d)} (${item.boxRangePct60d ?? 0}%) · Maks ${item.probeMaxVolRatio ?? 0}x Vol`
                            : item.firstTriggerDate && item.firstTriggerPrice
                              ? `Sejak ${item.firstTriggerDate} (${formatRp(item.firstTriggerPrice)} → ${formatSignedPct(item.gainSinceFirstTriggerPct ?? 0)})`
                              : `Tahap 1: ${item.stage1Score}/${item.stage1Total} · +${item.gainFrom52wLowPct.toFixed(0)}% Low`}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className={`font-semibold ${getBucketTextClass(item.bucket)}`}>
                          {getBucketShortLabel(item.bucket)}
                        </div>
                        <div className="max-w-[230px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {item.stage2Reason}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div
                          className={
                            item.volSurge4wVs20w >= 1.8
                              ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-800 dark:text-slate-200'
                          }
                        >
                          {item.volSurge4wVs20w.toFixed(2)}x
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          U/D {item.upDownVolRatio8w.toFixed(1)}x
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="text-slate-900 dark:text-slate-100">
                          {item.marketCapTrillionIdr != null
                            ? `Rp ${item.marketCapTrillionIdr.toFixed(2)} T`
                            : 'N/A'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Ins: {item.insiderPct != null ? `${item.insiderPct.toFixed(1)}%` : 'N/A'}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="text-slate-900 dark:text-slate-100">
                          {item.revenueGrowthPct != null
                            ? `${item.revenueGrowthPct >= 0 ? '+' : ''}${item.revenueGrowthPct.toFixed(0)}%`
                            : 'N/A'}{' '}
                          /{' '}
                          {item.earningsGrowthPct != null
                            ? `${item.earningsGrowthPct >= 0 ? '+' : ''}${item.earningsGrowthPct.toFixed(0)}%`
                            : 'N/A'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          ROE {item.roePct != null ? `${item.roePct.toFixed(1)}%` : 'N/A'}
                        </div>
                      </td>

                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {formatRp(item.trailingStopWeeklyEma20)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          CL {formatRp(item.cutLossBase)}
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

      {/* Deep Audit Panel */}
      {selected && (
        <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h3 className="font-mono text-lg font-bold text-slate-900 dark:text-slate-100">
                  {selected.symbol}
                </h3>
                <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {selected.name}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  · {selected.sector}
                </span>
              </div>
              <p className={`mt-1 text-xs font-semibold ${getBucketTextClass(selected.bucket)}`}>
                {selected.bucketLabel} — {selected.statusLabel}
              </p>
            </div>

            <button
              type="button"
              onClick={() => onInspectSymbol(selected.symbol)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
            >
              Buka Grafik &amp; Audit Lengkap
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            <div className="space-y-4 p-5 lg:col-span-6">
              <WeeklyBaseChart
                points={selected.weeklyCloses}
                low52w={selected.low52w}
                high52w={selected.high52w}
                firstTriggerDate={selected.firstTriggerDate}
              />

              <div className="grid grid-cols-2 gap-3 border-y border-slate-200 py-3.5 sm:grid-cols-3 dark:border-slate-800">
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">MCap / Insider</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.marketCapTrillionIdr != null
                      ? `Rp ${selected.marketCapTrillionIdr.toFixed(2)} T`
                      : 'N/A'}{' '}
                    · {selected.insiderPct != null ? `${selected.insiderPct.toFixed(1)}%` : 'N/A'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">PER / PBV / DER</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.peRatio != null ? `${selected.peRatio.toFixed(1)}x` : 'N/A'} /{' '}
                    {selected.pbvRatio != null ? `${selected.pbvRatio.toFixed(2)}x` : 'N/A'} /{' '}
                    {selected.derRatio != null ? `${selected.derRatio.toFixed(2)}x` : 'N/A'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Rev / Laba / ROE</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.revenueGrowthPct != null ? `${selected.revenueGrowthPct.toFixed(0)}%` : 'N/A'} /{' '}
                    {selected.earningsGrowthPct != null ? `${selected.earningsGrowthPct.toFixed(0)}%` : 'N/A'} /{' '}
                    {selected.roePct != null ? `${selected.roePct.toFixed(1)}%` : 'N/A'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Trailing EMA20M</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatRp(selected.trailingStopWeeklyEma20)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Cut Loss Base</p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-red-600 dark:text-red-400">
                    {formatRp(selected.cutLossBase)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {selected.boxLow60d && selected.boxHigh60d
                      ? 'Kotak Tidur 45H & Probe'
                      : 'Return 20 Minggu'}
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.boxLow60d && selected.boxHigh60d
                      ? `${formatRp(selected.boxLow60d)}–${formatRp(selected.boxHigh60d)} (${selected.probeCount60d ?? 0}× · ${selected.probeMaxVolRatio ?? 0}x)`
                      : formatSignedPct(selected.ret20wPct)}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-4 p-5 lg:col-span-6">
              <div>
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {selected.stealthPatternType === 'STEALTH_PROBE'
                      ? 'Tahap 1 — 4 Indikator Stealth Probe Kotak Tidur (Pola IDEA Jul–Agu)'
                      : selected.stealthPatternType === 'AWAKENING_BREAKOUT'
                        ? 'Tahap 1 — 4 Indikator Cangkang Bangun Pra-Berita (Pola IDEA 10 Sept)'
                        : 'Tahap 1 — 4 Indikator Volume Dasar Mingguan'}
                  </h4>
                  <span className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {selected.stage1Score}/{selected.stage1Total} Lulus
                  </span>
                </div>

                <ul className="mt-2.5 divide-y divide-slate-200 border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {selected.stage1Checks.map((chk) => (
                    <li key={chk.label} className="flex items-start gap-2.5 px-3.5 py-2.5 text-xs">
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

              <div className="border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Tahap 2 — Alasan Penempatan Keranjang:
                </p>
                <p className="mt-1">{selected.stage2Reason}</p>
                <div className="mt-2.5 flex items-start gap-2 border-t border-slate-200 pt-2.5 dark:border-slate-800">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{selected.actionGuide}</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
