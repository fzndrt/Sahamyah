import { ArrowUpRight, Briefcase, Check, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { IndexSummary, StockAnalysis, Validated1to4dGrade } from '../../shared/idxTypes.ts';
import { formatRp, formatSignedPct } from '../lib/formatters.ts';

type FilterMode = 'QUALIFIED' | 'WATCH' | 'ALL';

interface Validated1to4dViewProps {
  stocks: StockAnalysis[];
  ihsg: IndexSummary | null;
  loading: boolean;
  onInspectStock: (stock: StockAnalysis) => void;
  onAddToPortfolio: (stock: StockAnalysis) => void;
}

const GRADE_RANK: Record<Validated1to4dGrade, number> = {
  PRIORITAS_KETAT: 4,
  LOLOS_VALID: 3,
  PANTAU_DEKAT: 2,
  TIDAK_LOLOS: 1,
};

function getGradeLabel(grade: Validated1to4dGrade): string {
  switch (grade) {
    case 'PRIORITAS_KETAT':
      return 'Prioritas Ketat (6/6)';
    case 'LOLOS_VALID':
      return 'Lolos Valid (6/6)';
    case 'PANTAU_DEKAT':
      return 'Pantau Dekat';
    default:
      return 'Belum Lolos';
  }
}

function getGradeTextClass(grade: Validated1to4dGrade): string {
  switch (grade) {
    case 'PRIORITAS_KETAT':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'LOLOS_VALID':
      return 'text-teal-700 dark:text-teal-400';
    case 'PANTAU_DEKAT':
      return 'text-amber-700 dark:text-amber-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function Validated1to4dView({
  stocks,
  ihsg,
  loading,
  onInspectStock,
  onAddToPortfolio,
}: Validated1to4dViewProps) {
  const [filterMode, setFilterMode] = useState<FilterMode>('QUALIFIED');
  const [affordableOnly, setAffordableOnly] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pilar_idx_under2m_v1') === '1';
    } catch {
      return false;
    }
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const counts = useMemo(() => {
    let qualified = 0;
    let strict = 0;
    let watch = 0;
    for (const s of stocks) {
      if (s.validated1to4d.qualified) {
        qualified++;
        if (s.validated1to4d.grade === 'PRIORITAS_KETAT') strict++;
      } else if (s.validated1to4d.grade === 'PANTAU_DEKAT') {
        watch++;
      }
    }
    return { qualified, strict, watch };
  }, [stocks]);

  const filteredStocks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stocks
      .filter((s) => {
        if (filterMode === 'QUALIFIED' && !s.validated1to4d.qualified) return false;
        if (filterMode === 'WATCH' && s.validated1to4d.grade !== 'PANTAU_DEKAT') return false;
        if (affordableOnly && s.lastClose > 3000) return false;
        if (q && !s.symbol.toLowerCase().includes(q) && !s.name.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const gDiff = GRADE_RANK[b.validated1to4d.grade] - GRADE_RANK[a.validated1to4d.grade];
        if (gDiff !== 0) return gDiff;
        if (b.validated1to4d.passedChecks !== a.validated1to4d.passedChecks) {
          return b.validated1to4d.passedChecks - a.validated1to4d.passedChecks;
        }
        // Match validated portfolio-cap ranking: highest 20-day liquidity first
        return b.validated1to4d.avgValue20Idr - a.validated1to4d.avgValue20Idr;
      });
  }, [stocks, filterMode, affordableOnly, searchQuery]);

  const activeStock = useMemo(() => {
    if (filteredStocks.length === 0) return null;
    if (selectedSymbol) {
      const found = filteredStocks.find((s) => s.symbol === selectedSymbol);
      if (found) return found;
    }
    return filteredStocks[0];
  }, [filteredStocks, selectedSymbol]);

  const ihsgRsi5 = ihsg?.rsi5 ?? null;
  const ihsgDistEma20 = ihsg?.distanceToEma20Pct ?? null;
  const ihsgCrashCaution =
    (ihsg !== null && ihsg.changePct <= -1.5) ||
    (ihsgDistEma20 !== null && ihsgDistEma20 <= -8.0);
  const ihsgBlocked = ihsgRsi5 !== null && ihsgRsi5 > 55.0;

  if (loading && stocks.length === 0) {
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

  return (
    <div className="space-y-6">
      {/* 4-Column Regime & Empirical Validation Strip */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Filter Rezim IHSG RSI(5)
          </div>
          <div className="mt-1.5 flex items-baseline gap-2.5 font-mono tabular-nums">
            <span
              className={`text-2xl font-semibold ${
                ihsgRsi5 === null
                  ? 'text-slate-900 dark:text-slate-100'
                  : ihsgRsi5 <= 50
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : ihsgRsi5 <= 55
                      ? 'text-teal-700 dark:text-teal-400'
                      : 'text-red-700 dark:text-red-400'
              }`}
            >
              {ihsgRsi5 !== null ? ihsgRsi5.toFixed(1) : '—'}
            </span>
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              {ihsgRsi5 === null
                ? 'Menunggu data'
                : ihsgRsi5 <= 50
                  ? 'Prioritas Ketat (≤50)'
                  : ihsgRsi5 <= 55
                    ? 'Valid Standar (≤55)'
                    : 'Pucuk (>55 — Tahan)'}
            </span>
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {ihsg
              ? `IHSG ${ihsg.lastClose.toLocaleString('id-ID')} (${formatSignedPct(ihsg.changePct)}) · dEMA20 ${
                  ihsgDistEma20 !== null ? formatSignedPct(ihsgDistEma20) : '—'
                }`
              : 'Indeks IHSG belum termuat'}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Lolos 6/6 Valid &amp; Reliabel
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {counts.qualified} emiten
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Prioritas Ketat: {counts.strict} · Pantau Dekat: {counts.watch}
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Validasi Nov–Des 2026 (109 Saham)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            +2,11% net
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            PF 1,89 · Welch t = 3,16 (p &lt; 0,0005) · Nov 1,81 / Des 2,34
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Uji Crash Okt 2026 (IHSG -16,7%)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            +5,66% ATH
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            95,2% capai profit net · 73,6% &ge; +2% · 46% puncak di H+1
          </div>
        </div>
      </div>

      {/* Conditional Crash Circuit Breaker Warning */}
      {ihsgCrashCaution && (
        <div className="border border-amber-300 bg-amber-50/70 px-5 py-3.5 text-xs leading-relaxed text-amber-950 dark:border-amber-800/80 dark:bg-amber-950/30 dark:text-amber-200">
          <span className="font-semibold">Peringatan Mode Crash IHSG:</span>{' '}
          IHSG sedang melemah tajam (
          {ihsg ? `${formatSignedPct(ihsg.changePct)} hari ini` : 'tekanan indeks'}
          {ihsgDistEma20 !== null ? `, jarak EMA20 ${formatSignedPct(ihsgDistEma20)}` : ''}). Sesuai
          audit crash Oktober 2026, perkecil ukuran posisi per saham, prioritaskan ambil profit
          cepat +2,5% s/d +4% pada pantulan intraday H+1/H+2, dan wajib disiplin Cut Loss berbasis
          EOD Close (-6%).
        </div>
      )}

      {/* Formula & Execution Protocol Summary */}
      <div className="border border-slate-200 bg-white px-5 py-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Screener Valid dan Reliabel 1–4 Hari (Rubber-Band Absorption)
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Horison 1–4 hari bursa · Urutan prioritas: likuiditas 20H terbesar (maks 3–5 posisi)
          </span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
          Enam syarat kausal wajib: (1) Harga &gt; Rp 50 &amp; rata-rata transaksi 20H &ge; Rp 5
          Miliar/hari, (2) Return 10 hari &le; -8,0%, (3) Jarak ke EMA 20 &le; -5,0%, (4) RSI(14)
          &le; 42,0, (5) Candle hijau dengan CLV &ge; 60% (bukti penyerapan, bukan pisau jatuh), dan
          (6) IHSG RSI(5) &le; 55,0 (Prioritas Ketat &le; 50,0). Target bertahap TP1 (+3%) / TP2
          (+5%), Time-Stop H+4, dan Cut Loss berbasis penutupan EOD (-6%).
        </p>
      </div>

      {/* Filter Bar & Table */}
      <div className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800/80">
            {(
              [
                { id: 'QUALIFIED', label: `Lolos 6/6 (${counts.qualified})` },
                { id: 'WATCH', label: `Pantau Dekat (${counts.watch})` },
                { id: 'ALL', label: `Semua Emiten (${stocks.length})` },
              ] as Array<{ id: FilterMode; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filterMode === tab.id
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() =>
                setAffordableOnly((prev) => {
                  const next = !prev;
                  try {
                    localStorage.setItem('pilar_idx_under2m_v1', next ? '1' : '0');
                  } catch {
                    // ignore storage errors
                  }
                  return next;
                })
              }
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                affordableOnly
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800 dark:border-emerald-500/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {affordableOnly ? '✓ Modal < 2 Jt (≤ Rp 3.000)' : 'Modal < 2 Jt (≤ Rp 3.000)'}
            </button>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari emiten..."
                aria-label="Cari emiten screener valid 1-4 hari"
                className="w-40 rounded-md border border-slate-200 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-slate-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        <div className="max-h-[420px] overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Emiten</th>
                <th className="px-3 py-2.5 text-right font-semibold">Harga</th>
                <th className="px-3 py-2.5 font-semibold">Status &amp; Skor</th>
                <th className="px-3 py-2.5 text-right font-semibold">Ret 10H</th>
                <th className="px-3 py-2.5 text-right font-semibold">dEMA 20</th>
                <th className="px-3 py-2.5 text-right font-semibold">RSI 14</th>
                <th className="px-3 py-2.5 text-right font-semibold">CLV</th>
                <th className="px-3 py-2.5 text-right font-semibold">Avg 20H</th>
                <th className="px-3 py-2.5 text-right font-semibold">TP1 (+3%)</th>
                <th className="px-3 py-2.5 text-right font-semibold">TP2 (+5%)</th>
                <th className="px-3 py-2.5 text-right font-semibold">CL EOD (-6%)</th>
                <th className="px-4 py-2.5 text-right font-semibold">BT 6B (&ge;+2%)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredStocks.length === 0 ? (
                <tr>
                  <td
                    colSpan={12}
                    className="px-6 py-10 text-center text-xs leading-relaxed text-slate-500 dark:text-slate-400"
                  >
                    {filterMode === 'QUALIFIED' ? (
                      <div className="space-y-2">
                        <p className="font-medium text-slate-700 dark:text-slate-300">
                          {ihsgBlocked
                            ? `Filter Rezim IHSG sedang menahan entry (IHSG RSI(5) ${ihsgRsi5?.toFixed(1)} > 55,0 — zona pucuk indeks).`
                            : 'Belum ada emiten yang memenuhi seluruh 6/6 syarat Rubber-Band Absorption hari ini.'}
                        </p>
                        <p>
                          Anda dapat memeriksa tab{' '}
                          <button
                            type="button"
                            onClick={() => setFilterMode('WATCH')}
                            className="font-semibold text-slate-900 underline underline-offset-2 dark:text-slate-100"
                          >
                            Pantau Dekat ({counts.watch})
                          </button>{' '}
                          atau{' '}
                          <button
                            type="button"
                            onClick={() => setFilterMode('ALL')}
                            className="font-semibold text-slate-900 underline underline-offset-2 dark:text-slate-100"
                          >
                            Semua Emiten
                          </button>{' '}
                          untuk melihat kandidat yang mendekati ambang validasi.
                        </p>
                      </div>
                    ) : (
                      'Tidak ada emiten yang cocok dengan filter saat ini.'
                    )}
                  </td>
                </tr>
              ) : (
                filteredStocks.map((stock) => {
                  const v = stock.validated1to4d;
                  const isSelected = activeStock?.symbol === stock.symbol;
                  return (
                    <tr
                      key={stock.symbol}
                      onClick={() => setSelectedSymbol(stock.symbol)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-slate-100/90 dark:bg-slate-800/80'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {stock.symbol}
                        </div>
                        <div className="max-w-[140px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {stock.sector}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {formatRp(stock.lastClose)}
                        </div>
                        <div
                          className={`text-[10px] ${
                            stock.changePct >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {formatSignedPct(stock.changePct)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className={`font-semibold ${getGradeTextClass(v.grade)}`}>
                          {getGradeLabel(v.grade)}
                        </div>
                        <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          {v.passedChecks}/{v.totalChecks} syarat
                        </div>
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                          v.return10dPct <= -8
                            ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {formatSignedPct(v.return10dPct)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                          v.distanceToEma20Pct <= -5
                            ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {formatSignedPct(v.distanceToEma20Pct)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                          v.rsi14 <= 42
                            ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {v.rsi14.toFixed(1)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                          v.isGreenCandle && v.clvPct >= 60
                            ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {v.clvPct}% · {v.isGreenCandle ? 'Hijau' : 'Merah'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        Rp {(v.avgValue20Idr / 1e9).toFixed(1)} M
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {v.plan.tp1.toLocaleString('id-ID')}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {v.plan.tp2.toLocaleString('id-ID')}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                        {v.plan.eodCutLoss.toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {v.backtest.sampleCount > 0
                          ? `${v.backtest.athHit2PctRate.toFixed(0)}% (${v.backtest.sampleCount}x)`
                          : '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Selected Stock 6-Rule Audit & 1-4 Day Execution Panel */}
      {activeStock && (
        <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h3 className="font-mono text-base font-bold text-slate-900 dark:text-slate-100">
                  {activeStock.symbol}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {activeStock.name} · {activeStock.sector}
                </span>
                <span
                  className={`text-xs font-semibold ${getGradeTextClass(activeStock.validated1to4d.grade)}`}
                >
                  · {getGradeLabel(activeStock.validated1to4d.grade)}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                {activeStock.validated1to4d.headline}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onInspectStock(activeStock)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                Lihat Grafik &amp; Detail
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onAddToPortfolio(activeStock)}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <Briefcase className="h-3.5 w-3.5" />
                Catat Portofolio
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            {/* 6-Rule Audit Checklist */}
            <div className="p-6 lg:col-span-7">
              <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Audit 6 Syarat Validasi ({activeStock.validated1to4d.passedChecks}/
                {activeStock.validated1to4d.totalChecks})
              </h4>
              <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800/80">
                {activeStock.validated1to4d.checks.map((chk) => (
                  <li key={chk.label} className="flex items-start justify-between gap-4 py-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                        {chk.label}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {chk.detail}
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 text-xs font-semibold ${
                        chk.passed
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {chk.passed ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                      {chk.passed ? 'Lolos' : 'Gagal'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Execution Plan & 6-Month Ticker Self-Backtest */}
            <div className="space-y-5 p-6 lg:col-span-5">
              <div>
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Rencana Eksekusi 1–4 Hari (Tick BEI)
                </h4>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
                  <div className="border border-slate-200 p-3 dark:border-slate-800">
                    <dt className="text-slate-500 dark:text-slate-400">Entry Referensi</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatRp(activeStock.validated1to4d.plan.entryClose)}
                    </dd>
                    <dd className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {formatRp(activeStock.validated1to4d.plan.entryClose * 100)} / lot
                    </dd>
                  </div>
                  <div className="border border-slate-200 p-3 dark:border-slate-800">
                    <dt className="text-slate-500 dark:text-slate-400">Cut Loss EOD Close</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-red-700 dark:text-red-400">
                      {formatRp(activeStock.validated1to4d.plan.eodCutLoss)}
                    </dd>
                    <dd className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      -{activeStock.validated1to4d.plan.riskPct.toFixed(2)}% · Time-Stop H+
                      {activeStock.validated1to4d.plan.timeStopDays}
                    </dd>
                  </div>
                  <div className="border border-slate-200 p-3 dark:border-slate-800">
                    <dt className="text-slate-500 dark:text-slate-400">TP 1 (Rebound H+1/H+2)</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRp(activeStock.validated1to4d.plan.tp1)}
                    </dd>
                    <dd className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      +{activeStock.validated1to4d.plan.rewardTp1Pct.toFixed(2)}%
                    </dd>
                  </div>
                  <div className="border border-slate-200 p-3 dark:border-slate-800">
                    <dt className="text-slate-500 dark:text-slate-400">TP 2 (Swing H+3/H+4)</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRp(activeStock.validated1to4d.plan.tp2)}
                    </dd>
                    <dd className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      +{activeStock.validated1to4d.plan.rewardTp2Pct.toFixed(2)}%
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {activeStock.validated1to4d.executionRule}
                </p>
              </div>

              <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Rekam Jejak 6 Bulan Emiten {activeStock.symbol} (Net Fee 0,4%)
                </h4>
                {activeStock.validated1to4d.backtest.sampleCount > 0 ? (
                  <div className="mt-2.5 grid grid-cols-2 gap-y-2 text-xs font-mono tabular-nums">
                    <div className="text-slate-500 dark:text-slate-400">Jumlah Kejadian</div>
                    <div className="text-right font-semibold text-slate-900 dark:text-slate-100">
                      {activeStock.validated1to4d.backtest.sampleCount} sinyal
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">ATH 1–4H &ge; +2% Net</div>
                    <div className="text-right font-semibold text-emerald-700 dark:text-emerald-400">
                      {activeStock.validated1to4d.backtest.athHit2PctRate.toFixed(1)}%
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">ATH 1–4H &ge; +3% Net</div>
                    <div className="text-right font-semibold text-emerald-700 dark:text-emerald-400">
                      {activeStock.validated1to4d.backtest.athHit3PctRate.toFixed(1)}%
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">Rata-rata ATH 1–4H Net</div>
                    <div className="text-right font-semibold text-slate-900 dark:text-slate-100">
                      {formatSignedPct(activeStock.validated1to4d.backtest.avgAth4dNetPct)}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">Rata-rata Close H+4 Net</div>
                    <div
                      className={`text-right font-semibold ${
                        activeStock.validated1to4d.backtest.avgClose4dNetPct >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {formatSignedPct(activeStock.validated1to4d.backtest.avgClose4dNetPct)}
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                    Belum ada kejadian historis 6 bulan terakhir dengan syarat serendah ini pada{' '}
                    {activeStock.symbol}. Evaluasi mengacu pada validasi populasi 109 emiten BEI.
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
