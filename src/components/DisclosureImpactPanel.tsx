import { ArrowUpRight, ExternalLink, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { DisclosureRadarResponse } from '../../shared/idxTypes.ts';
import { formatRp, formatSignedPct, formatWibTime } from '../lib/formatters.ts';

interface DisclosureImpactPanelProps {
  onInspectSymbol: (symbol: string) => void;
}

export function DisclosureImpactPanel({ onInspectSymbol }: DisclosureImpactPanelProps) {
  const [data, setData] = useState<DisclosureRadarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [driversOnly, setDriversOnly] = useState(true);

  const fetchRadar = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const url = force
        ? '/api/market/disclosure-radar?refresh=1'
        : '/api/market/disclosure-radar';
      const res = await fetch(url);
      const raw = await res.text();
      const parsed = raw ? (JSON.parse(raw) as DisclosureRadarResponse & { error?: string }) : null;
      if (!res.ok || !parsed || !Array.isArray(parsed.items)) {
        throw new Error(parsed?.error || `Gagal memuat Radar Keterbukaan (HTTP ${res.status})`);
      }
      setData(parsed);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Gagal mengambil data keterbukaan informasi penggerek harga BEI.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchRadar(false);
  }, [fetchRadar]);

  const visibleItems = useMemo(() => {
    const list = data?.items ?? [];
    if (driversOnly) {
      return list.filter((x) => x.verdict === 'KATALIS_PENGGEREK');
    }
    return list;
  }, [data, driversOnly]);

  return (
    <section className="border border-emerald-200 bg-white dark:border-emerald-900/60 dark:bg-slate-900">
      <div className="border-b border-emerald-200 bg-emerald-50/60 px-5 py-4 dark:border-emerald-900/50 dark:bg-emerald-950/25">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Sub-Judul Khusus · Auto Bedah Keterbukaan Informasi BEI (Tanpa Unggah Manual)
            </p>
            <h2 className="mt-0.5 text-base font-bold text-slate-900 dark:text-slate-100">
              Katalis Keterbukaan Informasi — Penggerek Harga (Masuk Alert [2B])
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              Memindai otomatis transkrip keterbukaan korporasi BEI, membuang pengumuman rutin/administratif &amp; Rights Issue bayar utang, lalu menyaring hanya emiten dengan pendorong harga nyata: <strong className="text-slate-800 dark:text-slate-100">Nilai Transaksi/Kontrak &ge;20% Market Cap</strong>, <strong className="text-slate-800 dark:text-slate-100">Tujuan Dana Ekspansi Produktif</strong>, <strong className="text-slate-800 dark:text-slate-100">Harga MTO/Buyback di atas pasar</strong>, dan <strong className="text-slate-800 dark:text-slate-100">Belum Priced-In</strong>.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setDriversOnly((v) => !v)}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                driversOnly
                  ? 'border-emerald-600 bg-emerald-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
              }`}
            >
              {driversOnly
                ? `✓ Penggerek Harga Saja (${data?.summary.highImpactDriversCount ?? 0})`
                : `Semua Tersaring (${data?.summary.totalFilteredCatalysts ?? 0})`}
            </button>
            <button
              type="button"
              onClick={() => void fetchRadar(true)}
              disabled={loading || refreshing}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Memindai...' : 'Pindai Ulang'}
            </button>
          </div>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-slate-200 border-b border-slate-200 sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-slate-800 dark:border-slate-800">
        <div className="p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Dokumen / Berita Dipindai
          </p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {loading ? '—' : data?.summary.totalRawScanned ?? 0}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
            Kurs USD/IDR Rp {(data?.usdIdrRate ?? 16300).toLocaleString('id-ID')}
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Lolos Penggerek Harga (Alert)
          </p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
            {loading ? '—' : data?.summary.highImpactDriversCount ?? 0}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
            Otomatis masuk blok [2B] Telegram/Discord
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Transaksi &ge; 20% MCap
          </p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-violet-700 dark:text-violet-400">
            {loading ? '—' : data?.summary.highTxRatioCount ?? 0}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
            Sinyal Dampak Material Tinggi
          </p>
        </div>
        <div className="p-4">
          <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            MTO / Buyback Di Atas Pasar
          </p>
          <p className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700 dark:text-amber-400">
            {loading ? '—' : data?.summary.mtoOrBuybackUpsideCount ?? 0}
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
            {data?.scannedAt ? `Update ${formatWibTime(data.scannedAt)}` : 'Memuat...'}
          </p>
        </div>
      </div>

      {error && (
        <div className="p-5 text-xs text-red-600 dark:text-red-400">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          Memindai keterbukaan informasi, mengekstrak nilai transaksi, klasifikasi penggunaan dana &amp; harga pelaksanaan terhadap Market Cap real-time...
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          Belum ada keterbukaan informasi yang lolos filter ketat Penggerek Harga saat ini. Klik tombol <strong className="text-slate-800 dark:text-slate-200">Penggerek Harga Saja</strong> di atas untuk melihat seluruh keterbukaan tersaring (termasuk yang moderat/disaring).
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                <th className="px-4 py-2.5">Emiten</th>
                <th className="px-4 py-2.5 text-right">Harga &amp; 5H</th>
                <th className="px-4 py-2.5">Kategori &amp; Skor Dampak</th>
                <th className="px-4 py-2.5 text-right">Nilai vs MCap</th>
                <th className="px-4 py-2.5">Tujuan Dana / Harga Patokan</th>
                <th className="px-4 py-2.5">Sumber Keterbukaan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {visibleItems.map((item) => (
                <tr
                  key={`${item.symbol}-${item.sourceTitle.slice(0, 20)}`}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onInspectSymbol(item.symbol)}
                        className="inline-flex items-center gap-1 font-mono text-sm font-bold text-slate-900 hover:text-emerald-700 dark:text-slate-100 dark:hover:text-emerald-400"
                      >
                        {item.symbol}
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </button>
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
                        item.pricedInStatus === 'RAWAN_SELL_ON_NEWS'
                          ? 'font-semibold text-red-600 dark:text-red-400'
                          : item.ret5dPct >= 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      1H {formatSignedPct(item.changePct)} · 5H {formatSignedPct(item.ret5dPct)}
                    </div>
                  </td>

                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`font-semibold ${
                          item.verdict === 'KATALIS_PENGGEREK'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : item.verdict === 'PANTAU_MODERAT'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {item.categoryLabel}
                      </span>
                      <span className="font-mono text-[11px] font-bold tabular-nums text-slate-800 dark:text-slate-200">
                        · {item.impactScore}/100
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      {item.verdictLabel}
                      {item.pricedInStatus === 'BELUM_PRICED_IN'
                        ? ' · Belum Priced-In'
                        : item.pricedInStatus === 'RAWAN_SELL_ON_NEWS'
                          ? ' · Rawan Sell on News'
                          : ''}
                    </div>
                  </td>

                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    <div
                      className={
                        (item.txToMarketCapPct ?? 0) >= 20
                          ? 'font-bold text-emerald-700 dark:text-emerald-400'
                          : 'font-medium text-slate-800 dark:text-slate-200'
                      }
                    >
                      {item.transactionValueText ?? '—'}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {item.txToMarketCapPct !== null
                        ? `${item.txToMarketCapPct}% dr MCap`
                        : item.marketCapTrillionIdr !== null
                          ? `MCap Rp ${item.marketCapTrillionIdr}T`
                          : 'MCap N/A'}
                    </div>
                  </td>

                  <td className="px-4 py-3">
                    {item.exerciseOrTenderPrice !== null && item.priceGapVsMarketPct !== null ? (
                      <div className="font-mono text-[11px] font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        Patokan {formatRp(item.exerciseOrTenderPrice)} (
                        <span
                          className={
                            item.priceGapVsMarketPct >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {formatSignedPct(item.priceGapVsMarketPct)}
                        </span>
                        )
                      </div>
                    ) : (
                      <div
                        className={`text-[11px] font-medium ${
                          item.useOfProceeds === 'EKSPANSI_PRODUKTIF'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : item.useOfProceeds === 'UTANG_MODAL_KERJA'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {item.useOfProceeds !== 'TIDAK_RELEVAN'
                          ? item.useOfProceedsLabel
                          : item.counterparty
                            ? `Pihak: ${item.counterparty}`
                            : 'Katalis Korporasi'}
                      </div>
                    )}
                    {item.isGoPrivateOrDelisting && (
                      <div className="mt-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-400">
                        Catatan: Go Private / Voluntary Delisting
                      </div>
                    )}
                  </td>

                  <td className="px-4 py-3">
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group inline-flex max-w-[270px] items-start gap-1 text-[11px] font-medium text-slate-800 hover:text-emerald-700 dark:text-slate-200 dark:hover:text-emerald-400"
                    >
                      <span className="line-clamp-2 leading-snug">{item.sourceTitle}</span>
                      <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-slate-400 group-hover:text-emerald-600" />
                    </a>
                    <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                      {item.sourceName}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
