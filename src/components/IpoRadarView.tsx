import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RefreshCw,
  Rocket,
  Search,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { evaluateDay1LiveIpo } from '../../shared/idxIpo.ts';
import type {
  AutoDiscoveredIpoItem,
  AutoIpoRadarResponse,
  AutoIpoVerdict,
  IpoDay1LiveInput,
  IpoDayState,
  IpoDecisionVerdict,
  IpoHistoricalReport,
} from '../../shared/idxTypes.ts';
import { formatCompactIdr, formatRp, formatSignedPct, formatWibTime } from '../lib/formatters.ts';

const PRESET_DAY1_RLCO: IpoDay1LiveInput = {
  symbol: 'RLCO',
  ipoPrice: 168,
  ipoSharesMillion: 625,
  openPrice: 226,
  highPrice: 226,
  lowPrice: 226,
  currentPrice: 226,
  volumeLots: 11_270,
  bidQueueStatus: 'TEBAL_TERKUNCI',
  underwriterFlow: 'TAHAN_AKUMULASI',
};

const PRESET_DAY1_EMMI: IpoDay1LiveInput = {
  symbol: 'EMMI',
  ipoPrice: 470,
  ipoSharesMillion: 522.86,
  openPrice: 480,
  highPrice: 585,
  lowPrice: 474,
  currentPrice: 550,
  volumeLots: 8_084_812,
  bidQueueStatus: 'BONGKAR',
  underwriterFlow: 'DISTRIBUSI',
};

function getAutoVerdictClass(verdict: AutoIpoVerdict): string {
  switch (verdict) {
    case 'HOLD_MULTI_ARA':
    case 'SIAP_PANTAU_RLCO_PROFILE':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'HOLD_KETAT_TRAILING':
    case 'SIAP_PANTAU_HATI_HATI':
    case 'WASPADA_DITUNDA':
      return 'text-amber-700 dark:text-amber-400';
    case 'JUAL_CEPAT_EXIT':
    case 'HINDARI_DISTRIBUSI':
      return 'text-red-700 dark:text-red-400';
  }
}

function getVerdictBannerClass(verdict: IpoDecisionVerdict): string {
  switch (verdict) {
    case 'HOLD_MULTI_ARA':
      return 'border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200';
    case 'HOLD_KETAT_TRAILING':
      return 'border-amber-200 bg-amber-50/70 text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200';
    case 'JUAL_CEPAT_EXIT':
    case 'HINDARI_DISTRIBUSI':
      return 'border-red-200 bg-red-50/70 text-red-950 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200';
  }
}

function getVerdictTextClass(verdict: IpoDecisionVerdict): string {
  switch (verdict) {
    case 'HOLD_MULTI_ARA':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'HOLD_KETAT_TRAILING':
      return 'text-amber-700 dark:text-amber-400';
    case 'JUAL_CEPAT_EXIT':
    case 'HINDARI_DISTRIBUSI':
      return 'text-red-700 dark:text-red-400';
  }
}

function getVerdictShortLabel(verdict: IpoDecisionVerdict): string {
  switch (verdict) {
    case 'HOLD_MULTI_ARA':
      return 'TAHAN (HOLD MULTI-ARA)';
    case 'HOLD_KETAT_TRAILING':
      return 'TAHAN KETAT / TRAILING';
    case 'JUAL_CEPAT_EXIT':
      return 'JUAL CEPAT (EXIT HARI-1)';
    case 'HINDARI_DISTRIBUSI':
      return 'KELUAR / HINDARI';
  }
}

function getDayStateLabel(state: IpoDayState): { text: string; cls: string } {
  switch (state) {
    case 'LOCKED_ARA':
      return { text: 'LOCKED ARA', cls: 'font-semibold text-emerald-700 dark:text-emerald-400' };
    case 'RECOVERED_ARA':
      return { text: 'RE-LOCK ARA', cls: 'font-semibold text-emerald-700 dark:text-emerald-400' };
    case 'CRACKED_ARA':
      return { text: 'ARA BONGKAR', cls: 'font-semibold text-red-700 dark:text-red-400' };
    case 'LOCKED_ARB':
      return { text: 'LOCKED ARB', cls: 'font-semibold text-red-700 dark:text-red-400' };
    case 'SUSPENDED':
      return { text: 'SUSPENSI BEI', cls: 'font-medium text-amber-700 dark:text-amber-400' };
    default:
      return { text: 'REGULER', cls: 'text-slate-500 dark:text-slate-400' };
  }
}

export function IpoRadarView() {
  // 1. Automatic Zero-Input IPO Discovery Radar
  const [autoRadar, setAutoRadar] = useState<AutoIpoRadarResponse | null>(null);
  const [radarLoading, setRadarLoading] = useState(true);
  const [radarError, setRadarError] = useState<string | null>(null);

  // 2. Live Bursa Day-by-Day Audit Report
  const [lookupSymbol, setLookupSymbol] = useState('RLCO');
  const [lookupIpoPrice, setLookupIpoPrice] = useState('');
  const [lookupIpoSharesM, setLookupIpoSharesM] = useState('');
  const [report, setReport] = useState<IpoHistoricalReport | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  // 3. Optional Manual Day-1 Override Simulator (collapsed by default)
  const [showManualSim, setShowManualSim] = useState(false);
  const [liveForm, setLiveForm] = useState<IpoDay1LiveInput>(PRESET_DAY1_RLCO);
  const liveEval = useMemo(() => evaluateDay1LiveIpo(liveForm), [liveForm]);

  const fetchAutoRadar = useCallback(async (forceRefresh = false) => {
    setRadarLoading(true);
    setRadarError(null);
    try {
      const url = forceRefresh ? '/api/market/ipo-radar?refresh=1' : '/api/market/ipo-radar';
      const res = await fetch(url);
      const data = (await res.json()) as AutoIpoRadarResponse & { error?: string };
      if (!res.ok || !Array.isArray(data.upcomingIpos)) {
        throw new Error(data.error || 'Gagal memindai radar IPO otomatis');
      }
      setAutoRadar(data);
    } catch (err) {
      setRadarError(
        err instanceof Error ? err.message : 'Tidak dapat memuat pemindaian IPO otomatis.'
      );
    } finally {
      setRadarLoading(false);
    }
  }, []);

  const fetchHistoricalIpo = useCallback(
    async (sym: string, ipoPriceStr?: string, ipoSharesMStr?: string) => {
      const clean = sym.trim().toUpperCase();
      if (!clean) return;
      setLoadingReport(true);
      setReportError(null);
      try {
        const params = new URLSearchParams({ symbol: clean });
        if (ipoPriceStr && Number(ipoPriceStr) > 0) params.set('ipoPrice', ipoPriceStr);
        if (ipoSharesMStr && Number(ipoSharesMStr) > 0) {
          params.set('ipoSharesMillion', ipoSharesMStr);
        }

        const res = await fetch(`/api/market/ipo?${params.toString()}`);
        const data = (await res.json()) as IpoHistoricalReport & { error?: string };
        if (!res.ok || !data.symbol) {
          throw new Error(data.error || `Gagal memuat data IPO ${clean}`);
        }
        setReport(data);
      } catch (err) {
        setReportError(
          err instanceof Error ? err.message : `Gagal menganalisis emiten IPO ${clean}.`
        );
      } finally {
        setLoadingReport(false);
      }
    },
    []
  );

  useEffect(() => {
    fetchAutoRadar(false);
    fetchHistoricalIpo('RLCO');
  }, [fetchAutoRadar, fetchHistoricalIpo]);

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    fetchHistoricalIpo(lookupSymbol, lookupIpoPrice, lookupIpoSharesM);
  };

  const inspectDiscoveredStock = (item: AutoDiscoveredIpoItem) => {
    setLookupSymbol(item.symbol);
    setLookupIpoPrice(item.ipoPriceMax ? String(item.ipoPriceMax) : '');
    setLookupIpoSharesM(item.ipoSharesMillion ? String(item.ipoSharesMillion) : '');
    fetchHistoricalIpo(
      item.symbol,
      item.ipoPriceMax ? String(item.ipoPriceMax) : undefined,
      item.ipoSharesMillion ? String(item.ipoSharesMillion) : undefined
    );
  };

  const telegramPreviewText = useMemo(() => {
    if (!autoRadar) return '';
    const lines: string[] = ['[5] RADAR IPO OTOMATIS & ALERT KELUAR BANDAR:'];
    if (autoRadar.exitAlerts && autoRadar.exitAlerts.length > 0) {
      lines.push(
        `ALERT KELUAR IPO — DETEKSI DINI BANDAR / DANA BESAR KELUAR (${autoRadar.exitAlerts.length}):`
      );
      autoRadar.exitAlerts.slice(0, 5).forEach((item) => {
        const tag =
          item.exitAlert?.urgency === 'KELUAR_DARURAT' ? 'KELUAR DARURAT' : 'WASPADA DISTRIBUSI';
        const ipoRef = item.ipoPriceMax ?? item.ipoPriceMin;
        const vsIpo =
          ipoRef !== null && item.gainFromIpoPct !== null
            ? `vs IPO ${formatRp(ipoRef)} (${item.gainFromIpoPct >= 0 ? '+' : ''}${item.gainFromIpoPct.toFixed(1)}%)`
            : '';
        const vsAth =
          item.athPrice !== null && item.drawdownFromAthPct !== null
            ? `${item.drawdownFromAthPct.toFixed(1)}% dr ATH ${formatRp(item.athPrice)}`
            : '';
        const ctx = [vsIpo, vsAth].filter(Boolean).join(' · ');
        const triggers =
          item.exitAlert && item.exitAlert.triggers.length > 0
            ? item.exitAlert.triggers.slice(0, 2).join(' · ')
            : item.autoVerdictLabel;
        lines.push(
          `- [IPO ${tag} H+${item.tradingDaysSinceIpo ?? 1} | Skor Bahaya ${item.exitAlert?.dangerScore ?? 0}] ${item.symbol}: ${
            item.livePrice ? formatRp(item.livePrice) : '—'
          }${ctx ? ` (${ctx})` : ''} | Trailing Stop ${
            item.exitAlert ? formatRp(item.exitAlert.trailingStopPrice) : '—'
          }`
        );
        lines.push(`  Pemicu: ${triggers}`);
        if (item.exitAlert?.actionPlan) {
          lines.push(`  Aksi Keluar: ${item.exitAlert.actionPlan}`);
        }
      });
      lines.push(
        '  Cek Broker: Pantau Broker Summary Underwriter & Foreign Net Sell di sekuritas — jangan tunggu ARB jika bid menipis.'
      );
    } else {
      lines.push(
        '- ALERT KELUAR IPO: Semua emiten IPO aktif terpantau aman (belum ada sinyal distribusi bandar / jebol trailing stop).'
      );
    }
    if (autoRadar.activeNewListings.length > 0) {
      autoRadar.activeNewListings.slice(0, 4).forEach((item) => {
        lines.push(item.telegramLine);
        lines.push(`  Keputusan: ${item.autoDecisionSummary}`);
      });
    } else {
      lines.push('- Baru Melantai (H+1..H+15): Belum ada emiten baru melantai hari ini.');
    }
    if (autoRadar.upcomingIpos.length > 0) {
      autoRadar.upcomingIpos.slice(0, 4).forEach((item) => {
        const araText =
          item.estimatedAraPrice && item.araLimitPct
            ? ` · Est. ARA H1 ${formatRp(item.estimatedAraPrice)} (+${item.araLimitPct}%)`
            : '';
        lines.push(`${item.telegramLine}${araText}`);
        if (item.autoDecisionSummary) {
          lines.push(`  Catatan: ${item.autoDecisionSummary}`);
        }
      });
    }
    return lines.join('\n');
  }, [autoRadar]);

  return (
    <div className="space-y-6">
      {/* 4-Column Auto IPO Radar Summary Strip */}
      <div className="grid grid-cols-1 divide-y divide-slate-200 border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-900">
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Alert Keluar IPO (Bandar/Dana Besar)
          </div>
          <div
            className={`mt-1.5 font-mono text-2xl font-semibold tabular-nums ${
              (autoRadar?.exitAlerts?.length ?? 0) > 0
                ? 'text-red-700 dark:text-red-400'
                : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {autoRadar?.exitAlerts?.length ?? 0} alarm
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Pantau ARA bongkar, lonjakan volume &amp; jebol Low
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Baru Melantai (H+1 s/d H+15)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
            {autoRadar?.activeNewListings.length ?? 0} emiten
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Keputusan otomatis Hold vs Jual Hari-1 s/d H+15
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Akan IPO (Bookbuilding / e-IPO)
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {autoRadar?.upcomingIpos.length ?? 0} calon
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Terdeteksi otomatis dari berita pasar modal ID
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Integrasi Bot Telegram
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 font-mono text-sm font-semibold text-emerald-700 dark:text-emerald-400">
            <Send className="h-3.5 w-3.5" />
            <span>Aktif Otomatis</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {autoRadar ? `Pindai ${formatWibTime(autoRadar.scannedAt)}` : 'Menyiapkan radar...'}
          </div>
        </div>
      </div>

      {/* SECTION 1: 100% Automatic IPO Discovery (Active Listings + Upcoming Pipeline + Telegram Output) */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
              <Rocket className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              Radar IPO Otomatis (Tanpa Input Manual — Terhubung ke Bot Telegram)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Sistem otomatis mencari saham yang akan &amp; sedang IPO di BEI, mengecek harga &amp;
              volume live ke bursa, lalu mengirim keputusan Hold (ala RLCO) vs Jual Cepat (ala EMMI)
              langsung ke Telegram setiap kali cronjob berjalan.
            </p>
          </div>

          <button
            type="button"
            onClick={() => fetchAutoRadar(true)}
            disabled={radarLoading}
            className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${radarLoading ? 'animate-spin' : ''}`} />
            {radarLoading ? 'Memindai IPO...' : 'Pindai IPO Sekarang'}
          </button>
        </div>

        {radarError && (
          <div className="border-b border-red-200 bg-red-50/70 px-6 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {radarError}
          </div>
        )}

        {radarLoading && !autoRadar ? (
          <div className="space-y-3 p-6">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-14 w-full animate-pulse rounded bg-slate-100 dark:bg-slate-800/70"
              />
            ))}
          </div>
        ) : autoRadar ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {/* 1.0: IPO Exit Alert (Early Big-Money / Bandar Dumping Detection) */}
            <div className="p-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <ShieldAlert className="h-4 w-4 text-red-600 dark:text-red-400" />
                  Alert Keluar IPO — Deteksi Dini Guyuran Bandar / Dana Besar (H+1 s/d H+90)
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {autoRadar.exitAlerts?.length ?? 0} alarm aktif
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Alarm otomatis menyala ke Telegram bila saham IPO mengalami{' '}
                <strong className="text-slate-700 dark:text-slate-300">ARA bongkar</strong>,{' '}
                <strong className="text-slate-700 dark:text-slate-300">
                  turnover float meledak &ge;20%
                </strong>
                ,{' '}
                <strong className="text-slate-700 dark:text-slate-300">
                  lonjakan volume distribusi &ge;2,2x
                </strong>
                , atau{' '}
                <strong className="text-slate-700 dark:text-slate-300">
                  jebol Low kemarin / turun &ge;10% dari ATH
                </strong>
                . Karena feed bursa publik tidak menampilkan kode broker &amp; foreign net sell
                menit-per-menit, tetap konfirmasi Broker Summary (Underwriter/AK/BK/YP) di sekuritas
                saat alarm berbunyi.
              </p>

              {!autoRadar.exitAlerts || autoRadar.exitAlerts.length === 0 ? (
                <p className="mt-2.5 text-xs text-emerald-700 dark:text-emerald-400">
                  Belum ada emiten IPO aktif (H+1 s/d H+90) yang memicu alarm keluar darurat saat ini.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-200 border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {autoRadar.exitAlerts.map((item) => {
                    const alert = item.exitAlert;
                    const isEmergency = alert?.urgency === 'KELUAR_DARURAT';
                    return (
                      <div
                        key={`exit-${item.symbol}`}
                        className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start lg:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                              {item.symbol}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">
                              H+{item.tradingDaysSinceIpo ?? 1}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span
                              className={`font-bold ${
                                isEmergency
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {isEmergency ? 'KELUAR DARURAT' : 'WASPADA DISTRIBUSI'}
                            </span>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                              ·
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                              Trailing Stop:{' '}
                              <strong className="text-red-700 dark:text-red-400">
                                {alert ? formatRp(alert.trailingStopPrice) : '—'}
                              </strong>
                            </span>
                          </div>
                          {alert && (
                            <ul className="space-y-0.5 text-xs text-slate-600 dark:text-slate-400">
                              {alert.triggers.slice(0, 2).map((t, idx) => (
                                <li key={idx}>• {t}</li>
                              ))}
                            </ul>
                          )}
                          <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                            Aksi: {alert?.actionPlan}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-4">
                          <div className="text-right font-mono tabular-nums">
                            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                              {item.livePrice ? formatRp(item.livePrice) : '—'}
                            </div>
                            <div className="text-[11px] text-red-700 dark:text-red-400">
                              {item.drawdownFromAthPct !== null
                                ? `Dari ATH: ${item.drawdownFromAthPct.toFixed(1)}%`
                                : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => inspectDiscoveredStock(item)}
                            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                          >
                            Audit Detail
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 1A: Active New Listings (Day 1..15) */}
            <div className="p-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  1. Saham Baru Melantai (Hari ke-1 s/d ke-15 — Keputusan Langsung)
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {autoRadar.activeNewListings.length} aktif
                </span>
              </div>

              {autoRadar.activeNewListings.length === 0 ? (
                <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Hari ini belum ada emiten BEI yang berada di fase Hari-1 s/d Hari-15 pencatatan.
                  Begitu calon IPO di bawah ini resmi melantai pada jam 09:00 WIB, radar ini &amp;
                  Bot Telegram otomatis langsung mendeteksi OHLCV live-nya dan mengirim keputusan{' '}
                  <strong className="text-slate-700 dark:text-slate-300">TAHAN (Pola RLCO)</strong>{' '}
                  atau{' '}
                  <strong className="text-slate-700 dark:text-slate-300">
                    JUAL CEPAT (Pola EMMI)
                  </strong>
                  .
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-200 border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {autoRadar.activeNewListings.map((item) => (
                    <div
                      key={item.symbol}
                      className="flex flex-col gap-3 p-4 lg:flex-row lg:items-start lg:justify-between"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                            {item.symbol}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">{item.name}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            {item.stageLabel}
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span className={`font-bold ${getAutoVerdictClass(item.autoVerdict)}`}>
                            {item.autoVerdictLabel}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                          {item.autoDecisionSummary}
                        </p>
                      </div>

                      <div className="flex shrink-0 items-center gap-4">
                        <div className="text-right font-mono tabular-nums">
                          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {item.livePrice ? formatRp(item.livePrice) : '—'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {item.day1TurnoverPct !== null
                              ? `Turnover H1: ${item.day1TurnoverPct.toFixed(2)}%`
                              : item.priceRangeText}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => inspectDiscoveredStock(item)}
                          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        >
                          Audit Detail
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 1B: Upcoming IPOs (Bookbuilding / e-IPO Pipeline) */}
            <div className="p-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  2. Calon Emiten Akan IPO (Bookbuilding / Penawaran Umum BEI)
                </h3>
                <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                  {autoRadar.upcomingIpos.length} terdeteksi otomatis
                </span>
              </div>

              {autoRadar.upcomingIpos.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Belum ada berita bookbuilding / penawaran umum e-IPO baru yang terdeteksi pada
                  feed publik saat ini.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-200 border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {autoRadar.upcomingIpos.map((item) => (
                    <div key={item.symbol} className="p-4 text-xs">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                            {item.symbol}
                          </span>
                          <span className="text-slate-600 dark:text-slate-300">{item.name}</span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                            ·
                          </span>
                          <span className={`font-semibold ${getAutoVerdictClass(item.autoVerdict)}`}>
                            {item.autoVerdictLabel}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                          <span>Harga: {item.priceRangeText}</span>
                          {item.ipoValueBillionIdr && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Emisi: Rp {item.ipoValueBillionIdr.toFixed(1)} M</span>
                            </>
                          )}
                          {item.estimatedAraPrice && item.araLimitPct && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-emerald-700 dark:text-emerald-400">
                                Est. ARA H1: {formatRp(item.estimatedAraPrice)} (+
                                {item.araLimitPct}%)
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <p className="mt-1.5 leading-relaxed text-slate-600 dark:text-slate-400">
                        {item.autoDecisionSummary}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {item.newsLink ? (
                          <a
                            href={item.newsLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-slate-700 hover:underline dark:text-slate-300"
                          >
                            {item.headline}
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        ) : (
                          <span>{item.headline}</span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{item.source}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 1C: Recent 2026 IPOs Auto-Audit Table */}
            {autoRadar.recentListings.length > 0 && (
              <div className="p-6">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    3. Daftar IPO Terbaru BEI (Auto-Audit Hari-1 vs Kondisi Sekarang)
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Klik baris untuk membuka tabel jejak hari-ke-hari
                  </span>
                </div>

                <div className="mt-3 overflow-auto border border-slate-200 dark:border-slate-800">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Emiten</th>
                        <th className="px-3 py-2.5 font-semibold">Listing</th>
                        <th className="px-3 py-2.5 text-right font-semibold">IPO / Est.</th>
                        <th className="px-3 py-2.5 text-right font-semibold">ATH</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Sekarang</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Streak ARA</th>
                        <th className="px-4 py-2.5 font-semibold">Keputusan H1 &amp; Status Kini</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {autoRadar.recentListings.map((item) => (
                        <tr
                          key={item.symbol}
                          onClick={() => inspectDiscoveredStock(item)}
                          className={`cursor-pointer transition-colors ${
                            report?.symbol === item.symbol
                              ? 'bg-slate-100/90 dark:bg-slate-800/80'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="px-4 py-2.5">
                            <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {item.symbol}
                            </div>
                            <div className="max-w-[180px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {item.name}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                            {item.listingDate ?? '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {item.priceRangeText}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-medium tabular-nums text-emerald-700 dark:text-emerald-400">
                            {item.athPrice ? formatRp(item.athPrice) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                            {item.livePrice ? formatRp(item.livePrice) : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {item.lockedAraStreak !== null ? `${item.lockedAraStreak}x` : '—'}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className={`font-semibold ${getAutoVerdictClass(item.autoVerdict)}`}>
                              {item.autoVerdictLabel}
                            </div>
                            <div className="max-w-[290px] truncate text-[11px] text-slate-500 dark:text-slate-400">
                              {item.day1LockedAra
                                ? 'Hari-1 Locked ARA (O=H=L=C)'
                                : 'Hari-1 ARA Bongkar / Terbuka'}
                              {item.day1TurnoverPct !== null
                                ? ` · Turnover H1 ${item.day1TurnoverPct.toFixed(1)}%`
                                : ''}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* 1D: Telegram Cron Message Preview */}
            <div className="bg-slate-50/70 px-6 py-4 dark:bg-slate-950/40">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Send className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                Pratinjau Laporan IPO yang Otomatis Dikirim ke Bot Telegram (/api/cron/scan)
              </div>
              <pre className="mt-2 overflow-x-auto whitespace-pre-wrap border border-slate-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                {telegramPreviewText}
              </pre>
            </div>
          </div>
        ) : null}
      </section>

      {/* SECTION 2: Detailed Day-by-Day Bursa IPO Audit (RLCO vs EMMI + Any IDX Ticker) */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-col gap-3 border-b border-slate-200 px-6 py-4 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Jejak Hari-ke-Hari Emiten IPO ({report?.symbol ?? lookupSymbol})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Audit data aktual BEI mulai Hari-1 listing, streak Locked ARA, retak pertama, hingga
              posisi harga saat ini.
            </p>
          </div>

          <form onSubmit={handleLookupSubmit} className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              maxLength={4}
              value={lookupSymbol}
              onChange={(e) => setLookupSymbol(e.target.value.toUpperCase())}
              placeholder="Kode (RLCO)"
              aria-label="Kode saham IPO BEI"
              className="w-24 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs uppercase text-slate-900 focus:border-slate-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <input
              type="number"
              min={50}
              value={lookupIpoPrice}
              onChange={(e) => setLookupIpoPrice(e.target.value)}
              placeholder="Harga IPO (ops)"
              aria-label="Harga IPO opsional"
              className="w-32 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-400 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={loadingReport || !lookupSymbol.trim()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Search className="h-3.5 w-3.5" />
              {loadingReport ? 'Memuat...' : 'Cek'}
            </button>
          </form>
        </div>

        {reportError && (
          <div className="border-b border-red-200 bg-red-50/70 px-6 py-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
            {reportError}
          </div>
        )}

        {report && (
          <div>
            <div className="grid grid-cols-1 divide-y divide-slate-200 border-b border-slate-200 sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-slate-800 dark:border-slate-800">
              <div className="p-5">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Keputusan Sistem di Hari-1 ({report.listingDate})
                </div>
                <div
                  className={`mt-1.5 text-sm font-bold ${getVerdictTextClass(report.day1Evaluation.verdict)}`}
                >
                  {getVerdictShortLabel(report.day1Evaluation.verdict)}
                </div>
                <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  Turnover H1:{' '}
                  {report.history[0]?.turnoverOfIpoPct !== null
                    ? `${report.history[0].turnoverOfIpoPct.toFixed(2)}%`
                    : '—'}{' '}
                  · {report.day1Evaluation.isLockedAra ? 'Locked ARA' : 'ARA Terbuka/Bongkar'}
                </div>
              </div>

              <div className="p-5">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Harga IPO → Puncak ATH ({report.athDate})
                </div>
                <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatRp(report.ipoPrice)} → {formatRp(report.athPrice)}
                </div>
                <div className="mt-1 font-mono text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  Puncak: +{report.gainToAthPct.toLocaleString('id-ID')}%
                  {report.ipoPriceEstimated ? ' (IPO estimasi)' : ''}
                </div>
              </div>

              <div className="p-5">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Streak Locked ARA &amp; Suspensi BEI
                </div>
                <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {report.lockedAraStreakFromDay1} sesi berturut
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Suspensi: {report.suspendedDays} hari ·{' '}
                  {report.firstCrackDay
                    ? `Retak 1: H+${report.firstCrackDay.dayNumber} (${report.firstCrackDay.date})`
                    : 'Belum pernah retak'}
                </div>
              </div>

              <div className="p-5">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Harga Terbaru ({report.lastDate})
                </div>
                <div className="mt-1.5 font-mono text-base font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {formatRp(report.currentPrice)}{' '}
                  <span
                    className={`text-xs ${
                      report.gainFromIpoPct >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-red-700 dark:text-red-400'
                    }`}
                  >
                    ({formatSignedPct(report.gainFromIpoPct)})
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] tabular-nums text-red-700 dark:text-red-400">
                  Dari ATH: {report.drawdownFromAthPct.toFixed(1)}%
                </div>
              </div>
            </div>

            <div className="space-y-2 border-b border-slate-200 bg-slate-50/70 px-6 py-4 text-xs dark:border-slate-800 dark:bg-slate-950/40">
              <div className="flex items-start gap-2.5">
                <ShieldAlert
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    report.exitAlert.urgency === 'KELUAR_DARURAT'
                      ? 'text-red-600 dark:text-red-400'
                      : report.exitAlert.urgency === 'WASPADA_DISTRIBUSI'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {report.symbol} ({report.name}) — {report.exitAlert.headline}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                      Batas Trailing Stop:{' '}
                      <strong className="text-red-700 dark:text-red-400">
                        {formatRp(report.exitAlert.trailingStopPrice)}
                      </strong>
                    </span>
                  </div>
                  <ul className="mt-1 space-y-0.5 text-slate-600 dark:text-slate-400">
                    {report.exitAlert.triggers.map((t, i) => (
                      <li key={i}>• {t}</li>
                    ))}
                  </ul>
                  <p className="mt-1 font-medium text-slate-800 dark:text-slate-200">
                    Rencana Aksi: {report.exitAlert.actionPlan}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    {report.exitAlert.brokerCheckReminder}
                  </p>
                </div>
              </div>
            </div>

            <div className="max-h-[360px] overflow-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Hari</th>
                    <th className="px-3 py-2.5 font-semibold">Tanggal</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Open</th>
                    <th className="px-3 py-2.5 text-right font-semibold">High</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Low</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Close</th>
                    <th className="px-3 py-2.5 text-right font-semibold">1H %</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Dari IPO</th>
                    <th className="px-3 py-2.5 text-right font-semibold">% Float IPO</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Kumulatif</th>
                    <th className="px-4 py-2.5 font-semibold">Status Sesi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums dark:divide-slate-800/80">
                  {report.history.map((row) => {
                    const stateMeta = getDayStateLabel(row.dayState);
                    return (
                      <tr
                        key={`${row.dayNumber}-${row.date}`}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-2 font-semibold text-slate-700 dark:text-slate-300">
                          H+{row.dayNumber}
                        </td>
                        <td className="px-3 py-2 text-slate-600 dark:text-slate-400">{row.date}</td>
                        <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-300">
                          {row.open.toLocaleString('id-ID')}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-300">
                          {row.high.toLocaleString('id-ID')}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-700 dark:text-slate-300">
                          {row.low.toLocaleString('id-ID')}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-900 dark:text-slate-100">
                          {row.close.toLocaleString('id-ID')}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-medium ${
                            row.changePctFromPrev > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : row.changePctFromPrev < 0
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {formatSignedPct(row.changePctFromPrev)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-medium ${
                            row.gainFromIpoPct >= 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {formatSignedPct(row.gainFromIpoPct)}
                        </td>
                        <td
                          className={`px-3 py-2 text-right ${
                            row.turnoverOfIpoPct !== null && row.turnoverOfIpoPct >= 25
                              ? 'font-semibold text-red-700 dark:text-red-400'
                              : row.turnoverOfIpoPct !== null && row.turnoverOfIpoPct < 5
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {row.turnoverOfIpoPct !== null
                            ? `${row.turnoverOfIpoPct.toFixed(2)}%`
                            : '—'}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-400">
                          {row.cumulativeTurnoverPct !== null
                            ? `${row.cumulativeTurnoverPct.toFixed(1)}%`
                            : '—'}
                        </td>
                        <td className={`px-4 py-2 font-sans text-xs ${stateMeta.cls}`}>
                          {stateMeta.text}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* SECTION 3: Optional Collapsible Manual Simulator (Backup for 09:05 WIB Intraday Override) */}
      <section className="border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <button
          type="button"
          onClick={() => setShowManualSim((prev) => !prev)}
          className="flex w-full items-center justify-between px-6 py-4 text-left transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Simulasi Manual Hari-1 (Cadangan Opsional jika Ingin Cek Orderbook Jam 09:05 WIB)
            </div>
            <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Tidak perlu diisi untuk alert Telegram otomatis — buka hanya jika Anda ingin
              mensimulasikan antrean bid/underwriter secara manual.
            </div>
          </div>
          {showManualSim ? (
            <ChevronUp className="h-4 w-4 shrink-0 text-slate-500" />
          ) : (
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
          )}
        </button>

        {showManualSim && (
          <div className="grid grid-cols-1 divide-y divide-slate-200 border-t border-slate-200 xl:grid-cols-12 xl:divide-x xl:divide-y-0 dark:divide-slate-800 dark:border-slate-800">
            <div className="space-y-4 p-6 xl:col-span-5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setLiveForm(PRESET_DAY1_RLCO)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Simulasi RLCO H1
                </button>
                <button
                  type="button"
                  onClick={() => setLiveForm(PRESET_DAY1_EMMI)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  Simulasi EMMI H1
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Kode Emiten
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    value={liveForm.symbol}
                    onChange={(e) =>
                      setLiveForm((prev) => ({ ...prev, symbol: e.target.value.toUpperCase() }))
                    }
                    className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs uppercase text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Harga IPO (Rp)
                  </label>
                  <input
                    type="number"
                    min={50}
                    value={liveForm.ipoPrice}
                    onChange={(e) =>
                      setLiveForm((prev) => ({ ...prev, ipoPrice: Number(e.target.value) || 0 }))
                    }
                    className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Saham IPO (Juta Lbr)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="0.1"
                    value={liveForm.ipoSharesMillion}
                    onChange={(e) =>
                      setLiveForm((prev) => ({
                        ...prev,
                        ipoSharesMillion: Number(e.target.value) || 0,
                      }))
                    }
                    className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Volume (Lot)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={liveForm.volumeLots}
                    onChange={(e) =>
                      setLiveForm((prev) => ({ ...prev, volumeLots: Number(e.target.value) || 0 }))
                    }
                    className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Open / High (Rp)
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      min={1}
                      value={liveForm.openPrice}
                      onChange={(e) =>
                        setLiveForm((prev) => ({ ...prev, openPrice: Number(e.target.value) || 0 }))
                      }
                      className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="number"
                      min={1}
                      value={liveForm.highPrice}
                      onChange={(e) =>
                        setLiveForm((prev) => ({ ...prev, highPrice: Number(e.target.value) || 0 }))
                      }
                      className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600 dark:text-slate-400">
                    Low / Harga Kini (Rp)
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      type="number"
                      min={1}
                      value={liveForm.lowPrice}
                      onChange={(e) =>
                        setLiveForm((prev) => ({ ...prev, lowPrice: Number(e.target.value) || 0 }))
                      }
                      className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <input
                      type="number"
                      min={1}
                      value={liveForm.currentPrice}
                      onChange={(e) =>
                        setLiveForm((prev) => ({
                          ...prev,
                          currentPrice: Number(e.target.value) || 0,
                        }))
                      }
                      className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col divide-y divide-slate-200 xl:col-span-7 dark:divide-slate-800">
              <div className={`px-6 py-4 text-xs ${getVerdictBannerClass(liveEval.verdict)}`}>
                <div className="text-sm font-bold">{liveEval.verdictTitle}</div>
                <p className="mt-1 leading-relaxed opacity-95">{liveEval.verdictAction}</p>
              </div>
              <div className="grid grid-cols-2 gap-4 p-5 text-xs sm:grid-cols-4">
                <div>
                  <div className="text-slate-500 dark:text-slate-400">ARA BEI</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {formatRp(liveEval.araPrice)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Turnover H1</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {liveEval.turnoverPct.toFixed(2)}%
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Emisi IPO</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {formatCompactIdr(liveEval.ipoValueIdr)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-400">Lolos Filter</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {liveEval.checks.filter((c) => c.passed).length}/6
                  </div>
                </div>
              </div>
              <ul className="grid grid-cols-1 gap-2 p-5 text-xs md:grid-cols-2">
                {liveEval.checks.map((c) => (
                  <li key={c.label} className="flex items-start gap-2">
                    {c.passed ? (
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500 dark:text-red-400" />
                    )}
                    <span className="text-slate-700 dark:text-slate-300">{c.label}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
