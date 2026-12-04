import { ArrowRight, BookmarkPlus, Check, Clock, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { MacroRadarSummary, StockAnalysis } from '../../shared/idxTypes.ts';
import {
  formatCompactIdr,
  formatRp,
  formatSignedPct,
  getManipulationRiskClass,
  getManipulationRiskLabel,
} from '../lib/formatters.ts';
import { MacroRadarStrip } from './MacroRadarStrip.tsx';

interface BsjpViewProps {
  stocks: StockAnalysis[];
  macroRadar: MacroRadarSummary | null;
  loading: boolean;
  onInspectStock: (stock: StockAnalysis) => void;
  onAddToPortfolio: (stock: StockAnalysis) => void;
}

export function BsjpView({
  stocks,
  macroRadar,
  loading,
  onInspectStock,
  onAddToPortfolio,
}: BsjpViewProps) {
  const [showMode, setShowMode] = useState<
    'QUALIFIED' | 'AKUMULASI_DIAM' | 'MOMENTUM' | 'REBOUND' | 'ALL'
  >('QUALIFIED');
  const [affordableOnly, setAffordableOnly] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const sortedStocks = useMemo(() => {
    const gradeRank = { PRIORITAS: 3, KANDIDAT: 2, TIDAK_LAYAK: 1 };
    const modeRank = { AKUMULASI_DIAM: 3, MOMENTUM: 2, REBOUND_PULLBACK: 1, TIDAK_LAYAK: 0 };
    return [...stocks].sort((a, b) => {
      const gDiff = gradeRank[b.bsjp.grade] - gradeRank[a.bsjp.grade];
      if (gDiff !== 0) return gDiff;
      if (b.bsjp.passedChecks !== a.bsjp.passedChecks) {
        return b.bsjp.passedChecks - a.bsjp.passedChecks;
      }
      if (a.bsjp.mode !== b.bsjp.mode) {
        return modeRank[b.bsjp.mode] - modeRank[a.bsjp.mode];
      }
      return b.bsjp.backtest.winRateNextDayPct - a.bsjp.backtest.winRateNextDayPct;
    });
  }, [stocks]);

  const visibleStocks = useMemo(() => {
    const base =
      showMode === 'QUALIFIED'
        ? sortedStocks.filter((s) => s.bsjp.qualified)
        : showMode === 'AKUMULASI_DIAM'
          ? sortedStocks.filter((s) => s.bsjp.qualified && s.bsjp.mode === 'AKUMULASI_DIAM')
          : showMode === 'MOMENTUM'
            ? sortedStocks.filter((s) => s.bsjp.qualified && s.bsjp.mode === 'MOMENTUM')
            : showMode === 'REBOUND'
              ? sortedStocks.filter((s) => s.bsjp.qualified && s.bsjp.mode === 'REBOUND_PULLBACK')
              : sortedStocks;
    return affordableOnly ? base.filter((s) => s.lastClose <= 1500) : base;
  }, [sortedStocks, showMode, affordableOnly]);

  const activeStock = useMemo(() => {
    if (visibleStocks.length === 0) return sortedStocks[0] ?? null;
    if (selectedSymbol) {
      const found = visibleStocks.find((s) => s.symbol === selectedSymbol);
      if (found) return found;
    }
    return visibleStocks[0];
  }, [visibleStocks, sortedStocks, selectedSymbol]);

  const stats = useMemo(() => {
    const priority = stocks.filter((s) => s.bsjp.grade === 'PRIORITAS');
    const qualified = stocks.filter((s) => s.bsjp.qualified);
    const silentAccum = qualified.filter((s) => s.bsjp.mode === 'AKUMULASI_DIAM');
    const momentum = qualified.filter((s) => s.bsjp.mode === 'MOMENTUM');
    const rebound = qualified.filter((s) => s.bsjp.mode === 'REBOUND_PULLBACK');
    const withSamples = (qualified.length > 0 ? qualified : stocks).filter(
      (s) => s.bsjp.backtest.sampleCount > 0
    );
    const avgWinRate =
      withSamples.length > 0
        ? withSamples.reduce((sum, s) => sum + s.bsjp.backtest.winRateNextDayPct, 0) /
          withSamples.length
        : 0;
    const avgPeak =
      withSamples.length > 0
        ? withSamples.reduce((sum, s) => sum + s.bsjp.backtest.avgNextHighPct, 0) /
          withSamples.length
        : 0;

    return {
      priorityCount: priority.length,
      qualifiedCount: qualified.length,
      silentAccumCount: silentAccum.length,
      momentumCount: momentum.length,
      reboundCount: rebound.length,
      avgWinRate,
      avgPeak,
    };
  }, [stocks]);

  if (loading && stocks.length === 0) {
    return (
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
    );
  }

  return (
    <div className="space-y-6">
      {/* 4-Column BSJP Summary Strip */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            BSJP Trio Prioritas Sore Ini
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {stats.priorityCount} emiten
          </div>
          <div className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">
            {stats.silentAccumCount} Akumulasi Diam · {stats.momentumCount} Momentum · {stats.reboundCount} Rebound
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Kandidat Layak BSJP
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {stats.qualifiedCount} emiten
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Dari {stocks.length} emiten likuid BEI (&ge; Rp 3–5 M/hari)
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Rata-Rata Win Rate Besok (6B)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {stats.avgWinRate.toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Avg puncak naik H+1: +{stats.avgPeak.toFixed(2)}% (data 6 bulan)
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Jendela Eksekusi Dual
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            <span>15:40–15:50 WIB</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Momentum TP 09:00–09:30 · Rebound 09:00–11:30 WIB
          </div>
        </div>
      </div>

      {/* Overnight Global Risk Context (S&P 500, USD/IDR, US 10Y) */}
      <MacroRadarStrip macroRadar={macroRadar} compactOvernight />

      {/* Trio BSJP Explanation */}
      <div className="border border-slate-200 bg-white px-5 py-3.5 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          Mode Trio BSJP (Akumulasi Diam-Diam · Momentum · Rebound IHSG Merah):
        </span>{' '}
        <span className="font-medium text-slate-800 dark:text-slate-200">1) Akumulasi Diam-Diam</span>{' '}
        menangkap saham yang harganya masih tenang/flat (<span className="font-mono">-1,5% s.d. +2,8%</span>) namun volume sore meledak <span className="font-mono">&ge; 1,8x</span> dengan <span className="font-mono">CMF &ge; +0,12</span> (pola GPRA &amp; FUTR sebelum lonjakan esok hari).{' '}
        <span className="font-medium text-slate-800 dark:text-slate-200">2) Momentum</span> menyaring penutupan kuat untuk jual cepat 09:00–09:30 WIB.{' '}
        <span className="font-medium text-slate-800 dark:text-slate-200">3) Rebound Merah</span> aktif menangkap saham likuid terkoreksi sehat dekat EMA20 saat IHSG merah. Tetap cek net buy Broker Summary (YP/AK/BK/MG) jam 15:45 WIB.
      </div>

      {/* BSJP Table */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Peringkat Mode Trio BSJP (Beli Sore Jual Pagi–Siang)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Klik baris emiten untuk melihat audit 7 syarat Akumulasi Diam / Momentum / Rebound Merah, jejak bandar, dan tingkat guyuran sore (Fade H+1).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
                onClick={() => setShowMode('QUALIFIED')}
                className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showMode === 'QUALIFIED'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Layak ({stats.qualifiedCount})
              </button>
              <button
                type="button"
                onClick={() => setShowMode('AKUMULASI_DIAM')}
                className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showMode === 'AKUMULASI_DIAM'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Akumulasi Diam ({stats.silentAccumCount})
              </button>
              <button
                type="button"
                onClick={() => setShowMode('MOMENTUM')}
                className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showMode === 'MOMENTUM'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Momentum ({stats.momentumCount})
              </button>
              <button
                type="button"
                onClick={() => setShowMode('REBOUND')}
                className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showMode === 'REBOUND'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Rebound Merah ({stats.reboundCount})
              </button>
              <button
                type="button"
                onClick={() => setShowMode('ALL')}
                className={`rounded px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showMode === 'ALL'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Semua ({stocks.length})
              </button>
            </div>
          </div>
        </div>

        <div className="max-h-[380px] overflow-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Emiten</th>
                <th className="px-3 py-2.5 text-right font-semibold">Harga &amp; 1H</th>
                <th className="px-3 py-2.5 font-semibold">Status BSJP</th>
                <th className="px-3 py-2.5 font-semibold">Jejak Bandar</th>
                <th className="px-3 py-2.5 text-right font-semibold">Tutup (CLV)</th>
                <th className="px-3 py-2.5 text-right font-semibold">Win Rate H+1 (6B)</th>
                <th className="px-3 py-2.5 text-right font-semibold">Avg High / Fade</th>
                <th className="px-3 py-2.5 text-right font-semibold">Avg Low H+1</th>
                <th className="px-3 py-2.5 text-right font-semibold">TP Pagi</th>
                <th className="px-4 py-2.5 text-right font-semibold">CL Pagi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleStocks.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="px-6 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    <p className="font-medium text-slate-700 dark:text-slate-300">
                      Belum ada emiten likuid yang lulus syarat ketat BSJP pada penutupan terakhir.
                    </p>
                    <p className="mt-1 text-xs">
                      Disiplin tidak memaksakan beli saat pasar lesu adalah bagian dari melindungi
                      modal. Klik &ldquo;Semua Emiten&rdquo; untuk melihat statistik backtest 6
                      bulan seluruh saham.
                    </p>
                  </td>
                </tr>
              ) : (
                visibleStocks.map((stock) => {
                  const isSelected = activeStock?.symbol === stock.symbol;
                  const { bsjp } = stock;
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
                        <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {stock.symbol}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatCompactIdr(stock.indicators.avgValue20Idr)}/hari
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {formatRp(stock.lastClose)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            stock.changePct >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {formatSignedPct(stock.changePct)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div
                          className={`font-semibold ${
                            bsjp.grade === 'PRIORITAS'
                              ? bsjp.mode === 'AKUMULASI_DIAM'
                                ? 'text-teal-700 dark:text-teal-400'
                                : bsjp.mode === 'REBOUND_PULLBACK'
                                  ? 'text-indigo-700 dark:text-indigo-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              : bsjp.grade === 'KANDIDAT'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {bsjp.qualified
                            ? `${
                                bsjp.mode === 'AKUMULASI_DIAM'
                                  ? 'Akumulasi Diam'
                                  : bsjp.mode === 'REBOUND_PULLBACK'
                                    ? 'Rebound Merah'
                                    : 'Momentum'
                              } · ${bsjp.grade === 'PRIORITAS' ? 'Prioritas' : 'Kandidat'}`
                            : 'Tidak Layak'}{' '}
                          <span className="font-mono font-normal">
                            ({bsjp.passedChecks}/{bsjp.totalChecks})
                          </span>
                        </div>
                        <div className="max-w-[230px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {bsjp.headline}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div
                          className={`font-medium ${
                            bsjp.bandarSignal === 'AKUMULASI_KUAT'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : bsjp.bandarSignal === 'RAWAN_GUYURAN'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {bsjp.bandarSignal === 'AKUMULASI_KUAT'
                            ? 'Akumulasi Kuat'
                            : bsjp.bandarSignal === 'RAWAN_GUYURAN'
                              ? 'Rawan Guyuran'
                              : 'Netral Teknikal'}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          CMF {stock.indicators.cmf20 >= 0 ? '+' : ''}
                          {stock.indicators.cmf20.toFixed(2)} · Vol {stock.indicators.volumeRatio.toFixed(1)}x
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {Math.round(stock.indicators.closeLocationValue * 100)}%
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {bsjp.backtest.sampleCount > 0 ? (
                          <div>
                            <span
                              className={`font-semibold ${
                                bsjp.backtest.winRateNextDayPct >= 60
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : bsjp.backtest.winRateNextDayPct < 50
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-slate-900 dark:text-slate-100'
                              }`}
                            >
                              {bsjp.backtest.winRateNextDayPct.toFixed(0)}%
                            </span>
                            <span className="ml-1 text-[11px] text-slate-500 dark:text-slate-400">
                              ({bsjp.backtest.sampleCount}x)
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {bsjp.backtest.sampleCount > 0 ? (
                          <div>
                            <div className="text-emerald-700 dark:text-emerald-400">
                              +{bsjp.backtest.avgNextHighPct.toFixed(2)}%
                            </div>
                            <div
                              className={`text-[11px] ${
                                bsjp.backtest.morningFadeRatePct >= 60
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              Fade {bsjp.backtest.morningFadeRatePct.toFixed(0)}%
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                        {bsjp.backtest.sampleCount > 0
                          ? `${bsjp.backtest.avgNextLowPct.toFixed(2)}%`
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {bsjp.plan.morningTp1.toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-red-700 dark:text-red-400">
                        {bsjp.plan.morningCutLoss.toLocaleString('id-ID')}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Active BSJP Stock Detail & 6-Month Backtest Breakdown */}
      {activeStock && (
        <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {activeStock.symbol}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {activeStock.name} · {activeStock.sector} ·{' '}
                  <span
                    className={`font-semibold ${
                      activeStock.bsjp.mode === 'AKUMULASI_DIAM'
                        ? 'text-teal-700 dark:text-teal-400'
                        : activeStock.bsjp.mode === 'REBOUND_PULLBACK'
                          ? 'text-indigo-700 dark:text-indigo-400'
                          : activeStock.bsjp.mode === 'MOMENTUM'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {activeStock.bsjp.mode === 'AKUMULASI_DIAM'
                      ? 'Mode Akumulasi Diam-Diam (Pola GPRA/FUTR)'
                      : activeStock.bsjp.mode === 'REBOUND_PULLBACK'
                        ? 'Mode Rebound Merah (Anti-IHSG Merah)'
                        : activeStock.bsjp.mode === 'MOMENTUM'
                          ? 'Mode Momentum Smart-Money'
                          : 'Belum Lolos Mode Trio'}
                  </span>
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                {activeStock.bsjp.headline}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onInspectStock(activeStock)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                Buka Grafik &amp; Sentimen
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onAddToPortfolio(activeStock)}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                Catat Posisi BSJP
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            {/* Left: 6-Month Backtest Evidence & Morning Plan */}
            <div className="space-y-5 p-6 lg:col-span-6">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Basis Data Backtest Pola 6 Bulan ({activeStock.symbol})
                </h4>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {activeStock.bsjp.mode === 'AKUMULASI_DIAM'
                    ? `Dihitung langsung dari seluruh hari bursa 6 bulan terakhir saat ${activeStock.symbol} harganya tenang (-1,5% s.d. +2,8%) tetapi volume melonjak ≥ 1,8x (akumulasi diam-diam).`
                    : activeStock.bsjp.mode === 'REBOUND_PULLBACK'
                      ? `Dihitung langsung dari seluruh hari bursa 6 bulan terakhir saat ${activeStock.symbol} terkoreksi sehat (-2% s.d. -7,8%) dekat support EMA20 tanpa panik volume.`
                      : `Dihitung langsung dari seluruh hari bursa 6 bulan terakhir saat ${activeStock.symbol} mencetak penutupan kuat (+1,8%+, CLV ≥ 70%, Vol ≥ 1,2x).`}
                </p>

                <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 text-xs sm:grid-cols-3 dark:border-slate-800">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Sampel Pola (6B)</dt>
                    <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeStock.bsjp.backtest.sampleCount} hari
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Win Rate Pagi &ge;+1.5%</dt>
                    <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {activeStock.bsjp.backtest.sampleCount > 0
                        ? `${activeStock.bsjp.backtest.winRateNextDayPct.toFixed(0)}%`
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Frekuensi Gap Up</dt>
                    <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeStock.bsjp.backtest.sampleCount > 0
                        ? `${activeStock.bsjp.backtest.gapUpRatePct.toFixed(0)}%`
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Avg High / Low H+1</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums">
                      <span className="text-emerald-700 dark:text-emerald-400">
                        +{activeStock.bsjp.backtest.avgNextHighPct.toFixed(1)}%
                      </span>{' '}
                      /{' '}
                      <span className="text-red-700 dark:text-red-400">
                        {activeStock.bsjp.backtest.avgNextLowPct.toFixed(1)}%
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Avg Tutup Sore H+1</dt>
                    <dd
                      className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                        activeStock.bsjp.backtest.avgNextClosePct >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {activeStock.bsjp.backtest.sampleCount > 0
                        ? `${activeStock.bsjp.backtest.avgNextClosePct >= 0 ? '+' : ''}${activeStock.bsjp.backtest.avgNextClosePct.toFixed(2)}%`
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Fade Merah Sore H+1</dt>
                    <dd
                      className={`mt-1 font-mono text-sm font-semibold tabular-nums ${
                        activeStock.bsjp.backtest.morningFadeRatePct >= 60
                          ? 'text-amber-700 dark:text-amber-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {activeStock.bsjp.backtest.sampleCount > 0
                        ? `${activeStock.bsjp.backtest.morningFadeRatePct.toFixed(0)}%`
                        : '—'}
                    </dd>
                  </div>
                </dl>

                <div className="mt-4 border-t border-slate-100 pt-3.5 text-xs dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Pembacaan Smart Money / Bandar
                    </span>
                    <span
                      className={`font-semibold ${
                        activeStock.bsjp.bandarSignal === 'AKUMULASI_KUAT'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : activeStock.bsjp.bandarSignal === 'RAWAN_GUYURAN'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {activeStock.bsjp.bandarSignal === 'AKUMULASI_KUAT'
                        ? 'Akumulasi Kuat'
                        : activeStock.bsjp.bandarSignal === 'RAWAN_GUYURAN'
                          ? 'Rawan Guyuran Bandar'
                          : 'Netral Teknikal'}
                    </span>
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-600 dark:text-slate-400">
                    {activeStock.bsjp.bandarNote}
                  </p>
                </div>
              </div>

              <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Rencana Eksekusi BSJP (Fraksi BEI)
                  </h4>
                  <span
                    className={`text-xs font-medium ${getManipulationRiskClass(activeStock.manipulationRisk)}`}
                  >
                    Risiko Jebakan: {getManipulationRiskLabel(activeStock.manipulationRisk)}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Estimasi Beli Sore</dt>
                    <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatRp(activeStock.bsjp.plan.entryClose)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Cut Loss Pagi (Ketat)</dt>
                    <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-red-700 dark:text-red-400">
                      {formatRp(activeStock.bsjp.plan.morningCutLoss)} (-
                      {activeStock.bsjp.plan.riskPct.toFixed(2)}%)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Target Jual Pagi (TP1)</dt>
                    <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRp(activeStock.bsjp.plan.morningTp1)} (+
                      {activeStock.bsjp.plan.rewardTp1Pct.toFixed(2)}%)
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Target Ekstensi (TP2)</dt>
                    <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatRp(activeStock.bsjp.plan.morningTp2)}
                    </dd>
                  </div>
                </dl>

                <p className="mt-3 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {activeStock.bsjp.executionRule}
                </p>
              </div>
            </div>

            {/* Right: 7-Rule Smart-Money BSJP Checklist */}
            <div className="p-6 lg:col-span-6">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {activeStock.bsjp.mode === 'AKUMULASI_DIAM'
                    ? 'Audit 7 Syarat BSJP Akumulasi Diam-Diam (Pola GPRA/FUTR)'
                    : activeStock.bsjp.mode === 'REBOUND_PULLBACK'
                      ? 'Audit 7 Syarat BSJP Rebound Merah (Anti-IHSG Merah)'
                      : 'Audit 7 Syarat Smart-Money BSJP Momentum'}
                </h4>
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                  {activeStock.bsjp.passedChecks}/{activeStock.bsjp.totalChecks} terpenuhi
                </span>
              </div>

              <ul className="mt-4 space-y-3">
                {activeStock.bsjp.checks.map((check) => (
                  <li key={check.label} className="flex items-start gap-2.5 text-xs">
                    {check.passed ? (
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                    )}
                    <div>
                      <div
                        className={
                          check.passed
                            ? 'font-medium text-slate-900 dark:text-slate-100'
                            : 'text-slate-500 dark:text-slate-400'
                        }
                      >
                        {check.label}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {check.detail}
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
