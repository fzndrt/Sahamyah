import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Crosshair,
  RefreshCw,
  Search,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  PreSurgeCandidate,
  PreSurgeRadarResponse,
  PreSurgeSubPattern,
} from '../../shared/idxTypes.ts';
import { formatRp, formatSignedPct, formatWibTime } from '../lib/formatters.ts';

interface PreSurgeRadarViewProps {
  onInspectSymbol: (symbol: string) => void;
}

type PatternFilter = 'ALL' | PreSurgeSubPattern | 'BUDGET_2JT';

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

  const fetchRadar = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const url = force ? '/api/market/pre-surge-sore?refresh=1' : '/api/market/pre-surge-sore';
      const res = await fetch(url);
      const json = (await res.json()) as PreSurgeRadarResponse & { error?: string };
      if (!res.ok || !Array.isArray(json.candidates)) {
        throw new Error(json.error || `Gagal memindai Radar Pra-Lonjakan Sore (HTTP ${res.status})`);
      }
      setData(json);
      setSelectedSymbol((prev) => {
        if (prev && json.candidates.some((c) => c.symbol === prev)) return prev;
        return json.candidates[0]?.symbol ?? null;
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Gagal memuat Radar Pra-Lonjakan Sore (Pola 1).'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchRadar(false);
  }, [fetchRadar]);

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
        if (!prev) {
          return {
            scannedAt: new Date().toISOString(),
            cached: false,
            stale: false,
            provider: 'Audit Manual Peluang 1–2H',
            totalScanned: 1,
            dynamicScannedCount: 0,
            summary: {
              totalDetected: 1,
              readySoreCount: audited.grade === 'SIAP_SORE' ? 1 : 0,
              watch1530Count: audited.grade === 'PANTAU_1530' ? 1 : 0,
              ignition12hCount: audited.subPattern === 'IGNITION_1_2H' ? 1 : 0,
              volumeDryUpCount: audited.subPattern === 'VOLUME_DRY_UP' ? 1 : 0,
              jenuhTampungCount: audited.subPattern === 'JENUH_TAMPUNG_SORE' ? 1 : 0,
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
            readySoreCount: nextList.filter((c) => c.grade === 'SIAP_SORE').length,
            watch1530Count: nextList.filter((c) => c.grade === 'PANTAU_1530').length,
            ignition12hCount: nextList.filter((c) => c.subPattern === 'IGNITION_1_2H').length,
            volumeDryUpCount: nextList.filter((c) => c.subPattern === 'VOLUME_DRY_UP').length,
            jenuhTampungCount: nextList.filter((c) => c.subPattern === 'JENUH_TAMPUNG_SORE').length,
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

  const filteredCandidates = useMemo(() => {
    const list = data?.candidates ?? [];
    if (filter === 'ALL') return list;
    if (filter === 'BUDGET_2JT') return list.filter((c) => c.lastPrice <= 3000);
    return list.filter((c) => c.subPattern === filter);
  }, [data, filter]);

  const activeCandidate = useMemo(() => {
    if (filteredCandidates.length === 0) return null;
    if (selectedSymbol) {
      const found = filteredCandidates.find((c) => c.symbol === selectedSymbol);
      if (found) return found;
    }
    return filteredCandidates[0];
  }, [filteredCandidates, selectedSymbol]);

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
              Radar Peluang Naik 1–2 Hari (Probabilitas Tinggi)
            </h2>
            <p className="max-w-3xl text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Mendeteksi 3 pemicu cepat berprobabilitas tinggi dari seluruh BEI aktif:
              <strong className="text-slate-800 dark:text-slate-200"> (1) Baru Menyala 1–2H</strong>{' '}
              (breakout segar +2% s/d +14,5%, lonjakan volume &ge;1,45x, tutup dekat High dari base/support),{' '}
              <strong className="text-slate-800 dark:text-slate-200">(1A) Volume Kering &ge;70%</strong>{' '}
              di lantai/EMA20, dan{' '}
              <strong className="text-slate-800 dark:text-slate-200">(1B) Jenuh Lantai + Tampung Sore</strong>{' '}
              (RSI &le;28). Otomatis menyaring saham papan FCA/gocap dan saham tidur tanpa likuiditas.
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

        {/* Summary KPI Bar */}
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-4 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Emiten Dipindai (BEI Aktif)
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {data ? data.totalScanned : '—'}
              {data && data.dynamicScannedCount > 0 && (
                <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                  (+{data.dynamicScannedCount} di luar 108)
                </span>
              )}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Baru Menyala (1–2H)
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
              {data ? data.summary.ignition12hCount : '—'}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              1A · Volume Kering
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">
              {data ? data.summary.volumeDryUpCount : '—'}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              1B · Jenuh Tampung Sore
            </div>
            <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-blue-700 dark:text-blue-400">
              {data ? data.summary.jenuhTampungCount : '—'}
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
              id: 'IGNITION_1_2H' as const,
              label: `Baru Menyala 1–2H (${data?.summary.ignition12hCount ?? 0})`,
            },
            {
              id: 'VOLUME_DRY_UP' as const,
              label: `1A · Volume Kering (${data?.summary.volumeDryUpCount ?? 0})`,
            },
            {
              id: 'JENUH_TAMPUNG_SORE' as const,
              label: `1B · Jenuh Tampung (${data?.summary.jenuhTampungCount ?? 0})`,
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
                            <span
                              className={`text-[10px] font-bold uppercase ${
                                item.subPattern === 'IGNITION_1_2H' || item.grade === 'SIAP_SORE'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {item.subPattern === 'IGNITION_1_2H'
                                ? 'MENYALA 1–2H'
                                : item.grade === 'SIAP_SORE'
                                  ? 'SIAP SORE'
                                  : 'PANTAU 15:30'}
                            </span>
                            {item.discoverySource === 'ACTIVE_BEI_SCAN' && (
                              <span className="text-[10px] font-semibold text-blue-700 dark:text-blue-400">
                                · Luar 108
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                            {item.subPattern === 'IGNITION_1_2H'
                              ? `Menyala 1–2H · Vol ${item.volRatio20d}x · RSI ${item.rsi14}`
                              : item.subPattern === 'VOLUME_DRY_UP'
                                ? `1A · Vol Kering -${item.dryUpPct}% (${item.floorDays}H lantai)`
                                : `1B · Jenuh RSI ${item.rsi14} (+${item.distToSupportPct.toFixed(1)}% Supp)`}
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
                          Skor {item.score}/{item.totalChecks} ·{' '}
                          {item.lastHourVolSharePct !== null
                            ? `Vol Sore ${item.lastHourVolSharePct}%`
                            : `Vol ${item.volRatio20d}x`}
                        </span>
                        <span className="font-mono tabular-nums">
                          CL {formatRp(item.cutLoss)} (-{item.riskPct}%)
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
                      {activeCandidate.subPattern === 'IGNITION_1_2H'
                        ? 'Lonjakan Vol vs 20H'
                        : 'Susut Vol vs Puncak'}
                    </div>
                    <div
                      className={`font-mono text-sm font-bold tabular-nums ${
                        activeCandidate.subPattern === 'IGNITION_1_2H'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {activeCandidate.subPattern === 'IGNITION_1_2H'
                        ? `${activeCandidate.volRatio20d}x (Segar)`
                        : `-${activeCandidate.dryUpPct}% (${activeCandidate.volRatio20d}x 20H)`}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Porsi Vol Jam Akhir
                    </div>
                    <div className="font-mono text-sm font-bold tabular-nums text-blue-700 dark:text-blue-400">
                      {activeCandidate.lastHourVolSharePct !== null
                        ? `${activeCandidate.lastHourVolSharePct}%`
                        : 'Menunggu'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      RSI14 &amp; Lantai
                    </div>
                    <div className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      RSI {activeCandidate.rsi14} · {activeCandidate.floorDays}H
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

                {/* Tight Afternoon Execution Plan */}
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                    <div className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">
                      Area Beli Sore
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
                      Target Pantulan 1
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRp(activeCandidate.tp1)}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-emerald-700/80 tabular-nums dark:text-emerald-400/80">
                      +{activeCandidate.rewardTp1Pct}% (jual 50%)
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
                      Trailing ketat
                    </div>
                  </div>
                </div>

                {/* Mandatory 15:30 WIB Broker Summary Check Box */}
                <div className="mt-4 border-l-2 border-amber-500 bg-amber-50/60 px-3.5 py-2.5 text-xs text-amber-950 dark:bg-amber-950/20 dark:text-amber-200">
                  <div className="font-bold">Konfirmasi Wajib 15:30 WIB di Aplikasi Sekuritas:</div>
                  <p className="mt-0.5 leading-relaxed">{activeCandidate.brokerChecklist}</p>
                </div>

                {/* 5-Point Pola 1 Confluence Checks */}
                <div className="mt-4 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Audit 5 Parameter Pola 1 ({activeCandidate.score}/{activeCandidate.totalChecks} Lulus)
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
