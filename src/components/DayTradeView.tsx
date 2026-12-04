import {
  AlertTriangle,
  ArrowRight,
  BookmarkPlus,
  Check,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import type {
  DayTradeCandidate,
  DayTradeScanResponse,
  StockAnalysis,
} from '../../shared/idxTypes.ts';
import { formatCompactIdr, formatRp, formatSignedPct, formatWibTime } from '../lib/formatters.ts';

interface DayTradeViewProps {
  dailyStocks: StockAnalysis[];
  onInspectSymbol: (symbol: string) => void;
  onAddToPortfolio: (stock: StockAnalysis) => void;
}

type DayTradeTab = 'STAIRCASE' | 'READY' | 'WATCH' | 'TRAPS' | 'ALL';

function IntradayVwapChart({ candidate }: { candidate: DayTradeCandidate }) {
  const { bars, orb15High } = candidate;
  if (bars.length < 2) {
    return (
      <div className="flex h-44 items-center justify-center border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
        Data candle 5-menit belum cukup untuk grafik intraday.
      </div>
    );
  }

  const width = 560;
  const height = 176;
  const padL = 8;
  const padR = 54;
  const padT = 14;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const prices = bars.flatMap((b) => [b.high, b.low, b.vwap]);
  prices.push(orb15High);
  const rawMin = Math.min(...prices);
  const rawMax = Math.max(...prices);
  const span = Math.max(rawMax - rawMin, rawMax * 0.005, 1);
  const minP = rawMin - span * 0.08;
  const maxP = rawMax + span * 0.08;

  const xAt = (idx: number) => padL + (idx / Math.max(1, bars.length - 1)) * plotW;
  const yAt = (val: number) => padT + ((maxP - val) / (maxP - minP)) * plotH;

  const pricePath = bars
    .map((b, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(b.close).toFixed(1)}`)
    .join(' ');
  const vwapPath = bars
    .map((b, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(b.vwap).toFixed(1)}`)
    .join(' ');

  const orbY = yAt(orb15High);
  const lastBar = bars[bars.length - 1];
  const lastPriceY = yAt(lastBar.close);
  const lastVwapY = yAt(lastBar.vwap);
  const isAboveVwap = lastBar.close >= lastBar.vwap;

  const tickIndices = [0, Math.floor(bars.length / 2), bars.length - 1];

  return (
    <div className="border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <span className="font-medium text-slate-700 dark:text-slate-300">
          Grafik 5-Menit ({candidate.tradingDate}) · Harga vs VWAP vs ORB-15m
        </span>
        <div className="flex items-center gap-3 font-mono">
          <span className={isAboveVwap ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
            — Harga
          </span>
          <span className="text-amber-600 dark:text-amber-400">-- VWAP</span>
          <span className="text-sky-600 dark:text-sky-400">·· ORB15</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-44 w-full select-none"
        role="img"
        aria-label={`Grafik intraday 5 menit ${candidate.symbol}`}
      >
        {/* Horizontal subtle grid lines */}
        {[0.2, 0.5, 0.8].map((ratio) => {
          const y = padT + plotH * ratio;
          return (
            <line
              key={ratio}
              x1={padL}
              x2={width - padR}
              y1={y}
              y2={y}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeWidth="1"
            />
          );
        })}

        {/* ORB-15m High reference line */}
        <line
          x1={padL}
          x2={width - padR}
          y1={orbY}
          y2={orbY}
          className="stroke-sky-500/80"
          strokeWidth="1"
          strokeDasharray="2 3"
        />

        {/* VWAP Line */}
        <path
          d={vwapPath}
          fill="none"
          className="stroke-amber-500"
          strokeWidth="1.6"
          strokeDasharray="4 3"
        />

        {/* Intraday Price Line */}
        <path
          d={pricePath}
          fill="none"
          className={isAboveVwap ? 'stroke-emerald-600 dark:stroke-emerald-400' : 'stroke-red-600 dark:stroke-red-400'}
          strokeWidth="2"
        />

        {/* Right axis labels */}
        <text
          x={width - padR + 5}
          y={Math.max(12, Math.min(height - 24, lastPriceY + 3))}
          className="fill-slate-800 font-mono text-[10px] font-semibold dark:fill-slate-100"
        >
          {Math.round(lastBar.close)}
        </text>
        <text
          x={width - padR + 5}
          y={Math.max(12, Math.min(height - 24, lastVwapY + 3))}
          className="fill-amber-600 font-mono text-[10px] dark:fill-amber-400"
        >
          V:{Math.round(lastBar.vwap)}
        </text>

        {/* Time X-axis labels */}
        {tickIndices.map((idx, pos) => (
          <text
            key={`${idx}-${pos}`}
            x={xAt(idx)}
            y={height - 5}
            textAnchor={pos === 0 ? 'start' : pos === 2 ? 'end' : 'middle'}
            className="fill-slate-500 font-mono text-[10px] dark:fill-slate-400"
          >
            {bars[idx]?.timeWib}
          </text>
        ))}
      </svg>
    </div>
  );
}

export function DayTradeView({
  dailyStocks,
  onInspectSymbol,
  onAddToPortfolio,
}: DayTradeViewProps) {
  const [data, setData] = useState<DayTradeScanResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<DayTradeTab>('READY');
  const [affordableOnly, setAffordableOnly] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [customInput, setCustomInput] = useState('');
  const [customLoading, setCustomLoading] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [customData, setCustomData] = useState<DayTradeScanResponse | null>(null);

  const fetchDayTrade = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const url = force ? '/api/market/daytrade?refresh=1' : '/api/market/daytrade';
      const res = await fetch(url);
      const json = (await res.json()) as DayTradeScanResponse & { error?: string };
      if (!res.ok || !Array.isArray(json.candidates)) {
        throw new Error(json.error || `Gagal memuat data intraday 5m (HTTP ${res.status})`);
      }
      setData(json);
      // Auto-select best non-empty tab on initial load
      if (!force) {
        if (json.summary.staircaseCount > 0) setTab('STAIRCASE');
        else if (json.summary.readyCount > 0) setTab('READY');
        else if (json.summary.watchVwapCount > 0) setTab('WATCH');
        else if (json.summary.trapBlockedCount > 0) setTab('TRAPS');
        else setTab('ALL');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memindai data 5-menit BEI.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const handleCustomAudit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = customInput
      .toUpperCase()
      .split(/[\s,;]+/)
      .map((s) => s.replace(/\.JK$/i, '').trim())
      .filter(Boolean);
    if (cleaned.length === 0) {
      setCustomError('Masukkan minimal 1 kode saham 4 huruf (contoh: POLA, CSMI, GPRA).');
      return;
    }
    setCustomLoading(true);
    setCustomError(null);
    try {
      const res = await fetch(`/api/market/daytrade?symbols=${encodeURIComponent(cleaned.join(','))}`);
      const json = (await res.json()) as DayTradeScanResponse & { error?: string };
      if (!res.ok || !Array.isArray(json.candidates)) {
        throw new Error(json.error || `Gagal mengaudit emiten (HTTP ${res.status})`);
      }
      setCustomData(json);
      setSelectedSymbol(json.candidates[0]?.symbol ?? null);
      if (json.candidates.length === 0) {
        setCustomError('Data candle 5-menit tidak ditemukan untuk kode saham tersebut.');
      }
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Gagal mengaudit Top Movers 5-menit.');
    } finally {
      setCustomLoading(false);
    }
  };

  useEffect(() => {
    fetchDayTrade(false);
  }, [fetchDayTrade]);

  const dailyStockMap = useMemo(
    () => new Map(dailyStocks.map((s) => [s.symbol, s])),
    [dailyStocks]
  );

  const activeSourceData = customData ?? data;

  const visibleCandidates = useMemo(() => {
    if (!activeSourceData) return [];
    if (customData) {
      return customData.candidates;
    }
    return activeSourceData.candidates.filter((c) => {
      if (tab === 'STAIRCASE' && !(c.isStaircase || c.setupType === 'STAIRCASE_VWAP')) return false;
      if (tab === 'READY' && c.grade !== 'SIAP_EKSEKUSI') return false;
      if (tab === 'WATCH' && c.grade !== 'PANTAU_VWAP') return false;
      if (tab === 'TRAPS' && c.grade !== 'JEBAKAN_FOMO') return false;
      if (affordableOnly && c.lastPrice > 1500) return false;
      return true;
    });
  }, [activeSourceData, customData, tab, affordableOnly]);

  const activeCandidate = useMemo(() => {
    if (visibleCandidates.length === 0) return activeSourceData?.candidates[0] ?? null;
    if (selectedSymbol) {
      const found = visibleCandidates.find((c) => c.symbol === selectedSymbol);
      if (found) return found;
    }
    return visibleCandidates[0];
  }, [visibleCandidates, activeSourceData, selectedSymbol]);

  const handleTrackCandidate = (candidate: DayTradeCandidate) => {
    const existingDaily = dailyStockMap.get(candidate.symbol);
    if (existingDaily) {
      onAddToPortfolio({
        ...existingDaily,
        lastClose: candidate.lastPrice,
        tradePlan: {
          ...existingDaily.tradePlan,
          entryMin: candidate.plan.entryIdeal,
          entryMax: candidate.plan.entryMax,
          cutLoss: candidate.plan.cutLoss,
          tp1: candidate.plan.tp1,
          tp2: candidate.plan.tp2,
          riskPct: candidate.plan.riskPct,
          rewardTp1Pct: candidate.plan.rewardTp1Pct,
          riskRewardRatio: candidate.plan.riskRewardNet,
        },
      });
    } else {
      onInspectSymbol(candidate.symbol);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 divide-y divide-slate-200 border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="p-5">
              <div className="h-3 w-28 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="mt-3 h-7 w-24 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
              <div className="mt-2 h-3 w-40 animate-pulse rounded bg-slate-100 dark:bg-slate-800/60" />
            </div>
          ))}
        </div>
        <div className="border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-10 w-full animate-pulse rounded bg-slate-100 dark:bg-slate-800/70"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="border border-red-200 bg-white p-8 dark:border-red-900/60 dark:bg-slate-900">
        <h2 className="text-base font-semibold text-red-700 dark:text-red-400">
          Gagal Memuat Radar Intraday 5-Menit
        </h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{error}</p>
        <button
          type="button"
          onClick={() => fetchDayTrade(true)}
          className="mt-4 rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900"
        >
          Muat Ulang 5-Menit
        </button>
      </div>
    );
  }

  const ihsg = data?.ihsgIntraday ?? null;
  const summary = data?.summary;

  return (
    <div className="space-y-6">
      {/* 4-Column Intraday Telemetry Strip */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Arus IHSG Intraday (5m)
          </div>
          <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {ihsg ? ihsg.lastPrice.toLocaleString('id-ID') : '—'}
            </span>
            {ihsg && (
              <span
                className={`text-xs font-semibold ${
                  ihsg.changePct >= 0
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-700 dark:text-red-400'
                }`}
              >
                {formatSignedPct(ihsg.changePct)}
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {ihsg
              ? `${ihsg.mode === 'AGRESIF_TERUKUR' ? 'Mode Breakout Aktif' : 'Mode Defensif (IHSG Merah)'} · ${ihsg.lastTimeWib} WIB`
              : 'Menunggu data IHSG'}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Pola Tangga Naik 5m &amp; Siap
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {summary?.staircaseCount ?? 0} tangga · {summary?.readyCount ?? 0} siap
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Higher-Low berjenjang di atas VWAP (ruang ARA &ge; 8%)
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Pantau Pullback VWAP
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-amber-700 dark:text-amber-400">
            {summary?.watchVwapCount ?? 0} emiten
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            High-Beta di atas VWAP, tunggu ledakan volume / ORB
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Jebakan FOMO / Guyuran Diblokir
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-red-700 dark:text-red-400">
            {summary?.trapBlockedCount ?? 0} emiten
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {data ? `Update ${formatWibTime(data.scannedAt)} · ${summary?.totalScanned ?? 0} emiten` : '—'}
          </div>
        </div>
      </div>

      {/* Quick Top Movers 5-Minute Audit Bar (For ANY BEI Stock outside the 108-stock core universe) */}
      <section className="border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-900 dark:text-slate-100">
              Cek Cepat Top Movers 5-Menit (Audit Pola Tangga &amp; Anti-Pucuk Semua Saham BEI)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Lihat saham mulai merayap di Top Gainer sekuritas (contoh: <span className="font-mono">POLA, CSMI, LIVE, GPRA</span>)? Masukkan hingga 8 kode untuk audit pola tangga naik 5-menit &amp; Cut Loss VWAP sebelum ATH.
            </p>
          </div>

          <form onSubmit={handleCustomAudit} className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={customInput}
                onChange={(e) => setCustomInput(e.target.value)}
                placeholder="POLA, CSMI, LIVE, GPRA"
                className="w-56 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 font-mono text-xs uppercase text-slate-900 placeholder:normal-case placeholder:text-slate-400 focus:border-slate-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={customLoading}
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
            >
              {customLoading ? 'Mengaudit 5m...' : 'Audit 5m Sekarang'}
            </button>
            {customData && (
              <button
                type="button"
                onClick={() => {
                  setCustomData(null);
                  setCustomError(null);
                  setSelectedSymbol(null);
                }}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                Kembali ke 108 Emiten
              </button>
            )}
          </form>
        </div>
        {customError && (
          <p className="mt-2 text-xs font-medium text-red-600 dark:text-red-400">{customError}</p>
        )}
      </section>

      {/* Empirical Anti-Trap Day Trader Briefing */}
      <div className="border border-slate-200 bg-white px-5 py-3.5 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          Radar Pola Tangga Naik 5-Menit &amp; Anti-Jebakan Day Trader:
        </span>{' '}
        {ihsg?.note}{' '}
        Detektor <span className="font-medium text-slate-800 dark:text-slate-200">Tangga VWAP</span> mencari saham yang naik pelan berjenjang (&ge;3 tingkat Higher-Low) konsisten di atas VWAP dengan ruang ke ARA masih <span className="font-mono">&ge; +8%</span> (pola POLA/CSMI sebelum ATH). Sistem tetap memblokir kejar pucuk dan guyuran ekor atas (<span className="font-mono">Upper Wick &ge; 42%</span>). Wajib tutup posisi macet sebelum <span className="font-mono text-slate-800 dark:text-slate-200">15:30 WIB</span>.
      </div>

      {/* Main Intraday Day Trade Screener Table */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {customData
                ? `Hasil Audit Cepat Top Movers 5-Menit (${customData.candidates.length} Emiten)`
                : 'Radar Naik Berjenjang 5-Menit (Tangga VWAP · ORB-15m · RVOL)'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Klik baris emiten untuk melihat grafik 5-menit Harga vs VWAP, batas cut loss ketat bawah tangga/VWAP, dan audit 7 syarat anti-jebakan.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!customData && (
              <>
                <button
                  type="button"
                  onClick={() => fetchDayTrade(true)}
                  disabled={refreshing}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  {refreshing ? 'Memindai 5m...' : 'Segarkan 5m'}
                </button>

                <button
                  type="button"
                  onClick={() => setAffordableOnly((prev) => !prev)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    affordableOnly
                      ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                  }`}
                >
                  {affordableOnly ? '✓ Modal < 2 Jt (≤ Rp 1.500)' : 'Modal < 2 Jt (≤ Rp 1.500)'}
                </button>

                <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800/80">
                  <button
                    type="button"
                    onClick={() => setTab('STAIRCASE')}
                    className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      tab === 'STAIRCASE'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    Tangga VWAP ({summary?.staircaseCount ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('READY')}
                    className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      tab === 'READY'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    Siap ({summary?.readyCount ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('WATCH')}
                    className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      tab === 'WATCH'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    Pantau ({summary?.watchVwapCount ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('TRAPS')}
                    className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      tab === 'TRAPS'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    Jebakan ({summary?.trapBlockedCount ?? 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTab('ALL')}
                    className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      tab === 'ALL'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    Semua ({summary?.totalScanned ?? 0})
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="max-h-[360px] overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Emiten &amp; Harga/Lot</th>
                <th className="px-3 py-2.5 text-right font-semibold">Harga &amp; 1H</th>
                <th className="px-3 py-2.5 font-semibold">Status &amp; Pola</th>
                <th className="px-3 py-2.5 text-right font-semibold">RVOL 5m</th>
                <th className="px-3 py-2.5 text-right font-semibold">Range 5H (Beta)</th>
                <th className="px-3 py-2.5 text-right font-semibold">VWAP &amp; Jarak</th>
                <th className="px-3 py-2.5 text-right font-semibold">ORB-15m High</th>
                <th className="px-3 py-2.5 text-right font-semibold">TP1 (Net Fee)</th>
                <th className="px-4 py-2.5 text-right font-semibold">CL Ketat</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleCandidates.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-6 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    <p className="font-medium text-slate-700 dark:text-slate-300">
                      Belum ada emiten yang lulus 100% syarat ketat pada tab ini.
                    </p>
                    <p className="mt-1 text-xs">
                      Saat IHSG merah atau sepi volume, tidak memaksakan day trade adalah cara terbaik menghindari nyangkut. Cek tab &ldquo;Pantau VWAP&rdquo; atau &ldquo;Jebakan&rdquo; untuk memantau pasar.
                    </p>
                  </td>
                </tr>
              ) : (
                visibleCandidates.map((item) => {
                  const isSelected = activeCandidate?.symbol === item.symbol;
                  return (
                    <tr
                      key={item.symbol}
                      onClick={() => setSelectedSymbol(item.symbol)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-slate-100/90 dark:bg-slate-800/80'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {item.symbol}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {formatRp(item.plan.lotCostIdr)}/lot · {formatCompactIdr(item.intradayValueIdr)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {formatRp(item.lastPrice)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            item.changePct >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {formatSignedPct(item.changePct)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div
                          className={`font-semibold ${
                            item.grade === 'SIAP_EKSEKUSI'
                              ? item.setupType === 'STAIRCASE_VWAP'
                                ? 'text-teal-700 dark:text-teal-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                              : item.grade === 'PANTAU_VWAP'
                                ? 'text-amber-700 dark:text-amber-400'
                                : item.grade === 'JEBAKAN_FOMO'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {item.grade === 'SIAP_EKSEKUSI'
                            ? item.setupType === 'STAIRCASE_VWAP'
                              ? `Siap · Tangga VWAP (${item.staircaseSteps}x)`
                              : item.setupType === 'PULLBACK_VWAP'
                                ? 'Siap · Pullback VWAP'
                                : 'Siap · Breakout Awal'
                            : item.grade === 'PANTAU_VWAP'
                              ? item.setupType === 'STAIRCASE_VWAP'
                                ? `Pantau · Tangga (${item.staircaseSteps}x)`
                                : 'Pantau VWAP'
                              : item.grade === 'JEBAKAN_FOMO'
                                ? item.setupType === 'JEBAKAN_PUCUK'
                                  ? 'Diblokir · Pucuk FOMO'
                                  : 'Diblokir · Guyuran Wick'
                                : 'Tidak Layak'}{' '}
                          <span className="font-mono font-normal">
                            ({item.score}/{item.totalChecks})
                          </span>
                        </div>
                        <div className="max-w-[240px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          Ruang ARA +{item.roomToAraPct.toFixed(0)}% · {item.headline}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <span
                          className={`font-semibold ${
                            item.rvolIntraday >= 2.0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {item.rvolIntraday.toFixed(1)}x
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="text-slate-900 dark:text-slate-100">
                          {item.avgRange5dPct.toFixed(1)}%
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Hari ini {item.intradayRangePct.toFixed(1)}%
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="text-slate-900 dark:text-slate-100">
                          {Math.round(item.vwap).toLocaleString('id-ID')}
                        </div>
                        <div
                          className={`text-[11px] ${
                            item.distToVwapPct > 2.8
                              ? 'text-red-700 dark:text-red-400'
                              : item.distToVwapPct >= 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {item.distToVwapPct >= 0 ? '+' : ''}
                          {item.distToVwapPct.toFixed(2)}%
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {item.orb15High.toLocaleString('id-ID')}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="text-emerald-700 dark:text-emerald-400">
                          {item.plan.tp1.toLocaleString('id-ID')}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          net +{item.plan.netRewardAfterFeePct.toFixed(1)}%
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                        {item.plan.cutLoss.toLocaleString('id-ID')}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Active Intraday Candidate Deep Audit & Live 5m VWAP Chart */}
      {activeCandidate && (
        <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {activeCandidate.symbol}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {activeCandidate.name} · {activeCandidate.sector} · Bar terakhir {activeCandidate.lastBarTimeWib} WIB
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                {activeCandidate.headline}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onInspectSymbol(activeCandidate.symbol)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                Buka Grafik Harian
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleTrackCandidate(activeCandidate)}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                Catat Posisi Day Trade
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            {/* Left: Intraday 5m Chart & Tight Execution Plan */}
            <div className="space-y-5 p-6 lg:col-span-6">
              <IntradayVwapChart candidate={activeCandidate} />

              {activeCandidate.trapWarning && (
                <div className="flex items-start gap-2.5 border border-red-200 bg-red-50/70 p-3.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="leading-relaxed">{activeCandidate.trapWarning}</p>
                </div>
              )}

              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Rencana Eksekusi Day Trade (Fraksi BEI &amp; Net Fee 0,4%)
                </h4>

                <dl className="mt-3 grid grid-cols-2 gap-4 text-xs sm:grid-cols-3">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Zona Entry Aman</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeCandidate.plan.entryIdeal.toLocaleString('id-ID')}–
                      {activeCandidate.plan.entryMax.toLocaleString('id-ID')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Cut Loss (Bawah VWAP)</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-red-700 dark:text-red-400">
                      {formatRp(activeCandidate.plan.cutLoss)} (-{activeCandidate.plan.riskPct.toFixed(1)}%)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">TP1 (Jual 50%)</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRp(activeCandidate.plan.tp1)} (+{activeCandidate.plan.rewardTp1Pct.toFixed(1)}%)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">TP2 (Trailing VWAP)</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRp(activeCandidate.plan.tp2)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Net R:R (Usai Fee)</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      1 : {activeCandidate.plan.riskRewardNet.toFixed(2)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Biaya 1 Lot</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatRp(activeCandidate.plan.lotCostIdr)}
                    </dd>
                  </div>
                </dl>

                <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {activeCandidate.executionRule}
                </p>
              </div>
            </div>

            {/* Right: 7-Rule Anti-Trap Day Trader Checklist */}
            <div className="p-6 lg:col-span-6">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Audit 7 Syarat Anti-Jebakan Day Trader
                </h4>
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                  {activeCandidate.score}/{activeCandidate.totalChecks} terpenuhi
                </span>
              </div>

              <ul className="mt-4 space-y-3">
                {activeCandidate.checks.map((chk) => (
                  <li key={chk.label} className="flex items-start gap-2.5 text-xs">
                    {chk.passed ? (
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                    )}
                    <div>
                      <div
                        className={
                          chk.passed
                            ? 'font-medium text-slate-900 dark:text-slate-100'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {chk.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {chk.detail}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
