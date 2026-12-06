import { ArrowRight, BookmarkPlus, Check, ShieldCheck, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { StockAnalysis } from '../../shared/idxTypes.ts';
import { formatRp, formatSignedPct } from '../lib/formatters.ts';

interface BuffettValueViewProps {
  stocks: StockAnalysis[];
  loading: boolean;
  onInspectStock: (stock: StockAnalysis) => void;
  onAddToPortfolio: (stock: StockAnalysis) => void;
}

type BuffettFilterMode = 'BUY' | 'QUALITY' | 'ALL';

export function BuffettValueView({
  stocks,
  loading,
  onInspectStock,
  onAddToPortfolio,
}: BuffettValueViewProps) {
  const [mode, setMode] = useState<BuffettFilterMode>('BUY');
  const [affordableOnly, setAffordableOnly] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pilar_idx_under2m_v1') === '1';
    } catch {
      return false;
    }
  });
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);

  const sectors = useMemo(() => {
    return Array.from(new Set(stocks.map((s) => s.sector))).sort();
  }, [stocks]);

  const sortedStocks = useMemo(() => {
    const gradeRank = { BELI_DISKON: 3, PANTAU_NILAI: 2, BUKAN_BUFFETT: 1 } as const;
    return [...stocks].sort((a, b) => {
      const gDiff = gradeRank[b.buffett.grade] - gradeRank[a.buffett.grade];
      if (gDiff !== 0) return gDiff;
      if (b.buffett.score !== a.buffett.score) return b.buffett.score - a.buffett.score;
      return (b.buffett.marginOfSafetyPct ?? -999) - (a.buffett.marginOfSafetyPct ?? -999);
    });
  }, [stocks]);

  const visibleStocks = useMemo(() => {
    return sortedStocks.filter((s) => {
      if (mode === 'BUY' && s.buffett.grade !== 'BELI_DISKON') return false;
      if (mode === 'QUALITY' && s.buffett.grade === 'BUKAN_BUFFETT') return false;
      if (affordableOnly && s.lastClose > 3000) return false;
      if (sectorFilter !== 'ALL' && s.sector !== sectorFilter) return false;
      return true;
    });
  }, [sortedStocks, mode, affordableOnly, sectorFilter]);

  const activeStock = useMemo(() => {
    if (visibleStocks.length === 0) return sortedStocks[0] ?? null;
    if (selectedSymbol) {
      const found = visibleStocks.find((s) => s.symbol === selectedSymbol);
      if (found) return found;
    }
    return visibleStocks[0];
  }, [visibleStocks, sortedStocks, selectedSymbol]);

  const stats = useMemo(() => {
    const buys = stocks.filter((s) => s.buffett.grade === 'BELI_DISKON');
    const watches = stocks.filter((s) => s.buffett.grade === 'PANTAU_NILAI');
    const basis = buys.length > 0 ? buys : watches;

    const mosItems = basis.filter((s) => s.buffett.marginOfSafetyPct !== null);
    const upsideItems = basis.filter((s) => s.buffett.upsideToIntrinsicPct !== null);
    const roeItems = basis.filter((s) => s.buffett.fundamentals?.roePct !== null);
    const divItems = basis.filter((s) => s.buffett.fundamentals?.dividendYieldPct !== null);

    const avgMos =
      mosItems.length > 0
        ? mosItems.reduce((sum, s) => sum + (s.buffett.marginOfSafetyPct ?? 0), 0) /
          mosItems.length
        : 0;
    const avgUpside =
      upsideItems.length > 0
        ? upsideItems.reduce((sum, s) => sum + (s.buffett.upsideToIntrinsicPct ?? 0), 0) /
          upsideItems.length
        : 0;
    const avgRoe =
      roeItems.length > 0
        ? roeItems.reduce((sum, s) => sum + (s.buffett.fundamentals?.roePct ?? 0), 0) /
          roeItems.length
        : 0;
    const avgDiv =
      divItems.length > 0
        ? divItems.reduce((sum, s) => sum + (s.buffett.fundamentals?.dividendYieldPct ?? 0), 0) /
          divItems.length
        : 0;

    return {
      buyCount: buys.length,
      qualityCount: buys.length + watches.length,
      avgMos,
      avgUpside,
      avgRoe,
      avgDiv,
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
      {/* 4-Column Warren Buffett Summary Strip */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Beli Diskon Warren Buffett
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {stats.buyCount} emiten
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Lulus &ge; 6/7 pilar Moat &amp; Margin of Safety &ge; 25%
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Rata-Rata Margin of Safety
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {stats.avgMos.toFixed(0)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Potensi capital gain ke nilai wajar: +{stats.avgUpside.toFixed(0)}%
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Kualitas Bisnis (ROE &amp; Dividen)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            ROE {stats.avgRoe.toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Perisai dividen tunai rata-rata {stats.avgDiv.toFixed(1)}%/tahun
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Strategi Rule #1 Anti-Rugi
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
            <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <span>Cicil 3 Termin (DCA)</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Bukan trading harian; tahan 6–24 bulan untuk compounding
          </div>
        </div>
      </div>

      {/* Methodology Note */}
      <div className="border border-slate-200 bg-white px-5 py-3.5 text-xs leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          Metodologi Value Compounder (Gaya Warren Buffett):
        </span>{' '}
        Menggabungkan prinsip <span className="font-medium text-slate-800 dark:text-slate-200">Rule #1: Jangan Kehilangan Uang</span> (beli di bawah nilai intrinsik dengan diskon <span className="font-mono">Margin of Safety &ge; 25%</span>, utang rendah <span className="font-mono">DER &le; 1x</span>, dan perisai dividen tunai) dengan mesin pelipatgandaan <span className="font-medium text-slate-800 dark:text-slate-200">Capital Gain</span> (<span className="font-mono">ROE &ge; 15%</span>, margin laba kuat, dan arus kas bebas positif). Saham siklikal komoditas otomatis dinilai dengan kelipatan laba lebih konservatif agar Anda tidak terjebak laba puncak sesaat.
      </div>

      {/* Main Buffett Value Screener Table */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Peringkat Saham Diskon Berkualitas (7 Pilar Warren Buffett)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Klik baris emiten untuk melihat hitungan Nilai Wajar Konservatif, rencana cicil 3 termin, dan audit 7 pilar fundamental.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sectorFilter}
              onChange={(e) => setSectorFilter(e.target.value)}
              aria-label="Filter sektor"
              className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-slate-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
            >
              <option value="ALL">Semua Sektor</option>
              {sectors.map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>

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

            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1 dark:bg-slate-800/80">
              <button
                type="button"
                onClick={() => setMode('BUY')}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'BUY'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Beli Diskon ({stats.buyCount})
              </button>
              <button
                type="button"
                onClick={() => setMode('QUALITY')}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'QUALITY'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                Kualitas ({stats.qualityCount})
              </button>
              <button
                type="button"
                onClick={() => setMode('ALL')}
                className={`rounded px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'ALL'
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
                <th className="px-4 py-2.5 font-semibold">Emiten &amp; Harga/Lot</th>
                <th className="px-3 py-2.5 text-right font-semibold">Harga &amp; Diskon 52M</th>
                <th className="px-3 py-2.5 font-semibold">Status Buffett</th>
                <th className="px-3 py-2.5 text-right font-semibold">PER / PBV</th>
                <th className="px-3 py-2.5 text-right font-semibold">ROE / DER</th>
                <th className="px-3 py-2.5 text-right font-semibold">Dividen</th>
                <th className="px-3 py-2.5 text-right font-semibold">Nilai Wajar</th>
                <th className="px-3 py-2.5 text-right font-semibold">Margin of Safety</th>
                <th className="px-4 py-2.5 text-right font-semibold">Potensi Upside</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {visibleStocks.length === 0 ? (
                <tr>
                  <td
                    colSpan={9}
                    className="px-6 py-10 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    <p className="font-medium text-slate-700 dark:text-slate-300">
                      Tidak ada emiten pada filter ini yang lolos syarat ketat Value Compounder.
                    </p>
                    <p className="mt-1 text-xs">
                      Klik &ldquo;Kualitas&rdquo; atau matikan filter sektor/harga untuk melihat seluruh bisnis ber-ROE tinggi.
                    </p>
                  </td>
                </tr>
              ) : (
                visibleStocks.map((stock) => {
                  const isSelected = activeStock?.symbol === stock.symbol;
                  const { buffett } = stock;
                  const f = buffett.fundamentals;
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
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {formatRp(stock.lastClose * 100)}/lot · {stock.sector}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {formatRp(stock.lastClose)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {f?.discountFrom52wHighPct !== null && f?.discountFrom52wHighPct !== undefined
                            ? `-${f.discountFrom52wHighPct.toFixed(0)}% dr 52M High`
                            : formatSignedPct(stock.changePct)}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div
                          className={`font-semibold ${
                            buffett.grade === 'BELI_DISKON'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : buffett.grade === 'PANTAU_NILAI'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {buffett.grade === 'BELI_DISKON'
                            ? 'Beli Diskon'
                            : buffett.grade === 'PANTAU_NILAI'
                              ? 'Pantau Nilai'
                              : 'Belum Layak'}{' '}
                          <span className="font-mono font-normal">
                            ({buffett.score}/{buffett.totalPillars})
                          </span>
                        </div>
                        <div className="max-w-[210px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {buffett.capitalGainHorizon}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div className="text-slate-900 dark:text-slate-100">
                          {f?.peRatio !== null && f?.peRatio !== undefined ? `${f.peRatio.toFixed(1)}x` : '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          PBV {f?.pbvRatio !== null && f?.pbvRatio !== undefined ? `${f.pbvRatio.toFixed(2)}x` : '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <div
                          className={`font-semibold ${
                            (f?.roePct ?? 0) >= 15
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {f?.roePct !== null && f?.roePct !== undefined ? `${f.roePct.toFixed(1)}%` : '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          DER {f?.derRatio !== null && f?.derRatio !== undefined ? `${f.derRatio.toFixed(2)}x` : '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {f?.dividendYieldPct !== null && f?.dividendYieldPct !== undefined
                          ? `${f.dividendYieldPct.toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {buffett.intrinsicValue ? formatRp(buffett.intrinsicValue) : '—'}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        {buffett.marginOfSafetyPct !== null ? (
                          <span
                            className={`font-semibold ${
                              buffett.marginOfSafetyPct >= 25
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : buffett.marginOfSafetyPct < 0
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {buffett.marginOfSafetyPct.toFixed(0)}%
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {buffett.upsideToIntrinsicPct !== null ? (
                          <span
                            className={`font-semibold ${
                              buffett.upsideToIntrinsicPct > 0
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {buffett.upsideToIntrinsicPct >= 0 ? '+' : ''}
                            {buffett.upsideToIntrinsicPct.toFixed(0)}%
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Selected Stock Buffett Deep Audit & Accumulation Plan */}
      {activeStock && (
        <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {activeStock.symbol}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {activeStock.name} · {activeStock.sector}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                {activeStock.buffett.headline}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onInspectStock(activeStock)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                Buka Grafik &amp; Teknikal
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onAddToPortfolio(activeStock)}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
              >
                <BookmarkPlus className="h-3.5 w-3.5" />
                Catat ke Portofolio
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
            {/* Left: Intrinsic Valuation & Accumulation Strategy */}
            <div className="space-y-5 p-6 lg:col-span-6">
              <div>
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Valuasi Intrinsik &amp; Kesehatan Fundamental ({activeStock.symbol})
                </h4>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Menggunakan Nilai Wajar Konservatif (kombinasi Graham Number &amp; Earning Power) agar perhitungan diskon anti-rugi tetap realistis.
                </p>

                <dl className="mt-4 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 text-xs sm:grid-cols-3 dark:border-slate-800">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Harga Saat Ini</dt>
                    <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {formatRp(activeStock.lastClose)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Nilai Wajar Konservatif</dt>
                    <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {activeStock.buffett.intrinsicValue
                        ? formatRp(activeStock.buffett.intrinsicValue)
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Batas Beli Aman (MoS 25%)</dt>
                    <dd className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeStock.buffett.buyZoneMax
                        ? formatRp(activeStock.buffett.buyZoneMax)
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">PER / PBV</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeStock.buffett.fundamentals?.peRatio?.toFixed(1) ?? '—'}x /{' '}
                      {activeStock.buffett.fundamentals?.pbvRatio?.toFixed(2) ?? '—'}x
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">ROE / Net Margin</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {activeStock.buffett.fundamentals?.roePct?.toFixed(1) ?? '—'}% /{' '}
                      {activeStock.buffett.fundamentals?.netMarginPct !== null &&
                      activeStock.buffett.fundamentals?.netMarginPct !== undefined
                        ? `${activeStock.buffett.fundamentals.netMarginPct.toFixed(1)}%`
                        : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">DER / Dividen</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {activeStock.buffett.fundamentals?.derRatio !== null &&
                      activeStock.buffett.fundamentals?.derRatio !== undefined
                        ? `${activeStock.buffett.fundamentals.derRatio.toFixed(2)}x`
                        : '—'}{' '}
                      /{' '}
                      {activeStock.buffett.fundamentals?.dividendYieldPct !== null &&
                      activeStock.buffett.fundamentals?.dividendYieldPct !== undefined
                        ? `${activeStock.buffett.fundamentals.dividendYieldPct.toFixed(1)}%`
                        : '0%'}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Rencana Akumulasi &amp; Pelipatgandaan Modal
                  </h4>
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {activeStock.buffett.capitalGainHorizon}
                  </span>
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  {activeStock.buffett.actionPlan}
                </p>
                <div className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  Estimasi biaya 1 lot saat ini:{' '}
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {formatRp(activeStock.lastClose * 100)}
                  </span>{' '}
                  · Cocok untuk cicil bertahap pada modal ritel tanpa risiko margin call.
                </div>
              </div>
            </div>

            {/* Right: 7-Pillar Warren Buffett Checklist */}
            <div className="p-6 lg:col-span-6">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Audit 7 Pilar Warren Buffett
                </h4>
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                  {activeStock.buffett.score}/{activeStock.buffett.totalPillars} terpenuhi
                </span>
              </div>

              {activeStock.buffett.pillars.length === 0 ? (
                <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                  Data laporan keuangan kuartalan belum tersedia untuk emiten ini.
                </p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {activeStock.buffett.pillars.map((pillar) => (
                    <li key={pillar.label} className="flex items-start gap-2.5 text-xs">
                      {pillar.passed ? (
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                      )}
                      <div>
                        <div
                          className={
                            pillar.passed
                              ? 'font-medium text-slate-900 dark:text-slate-100'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                        >
                          {pillar.label}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {pillar.detail}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
