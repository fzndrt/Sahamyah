import type { RawOhlcv } from './idxIndicators.ts';
import { analyzeHistoricalIpo, computeBeiAraPrice, IPO_PRESET_MAP } from './idxIpo.ts';
import type { AutoDiscoveredIpoItem, AutoIpoRadarResponse } from './idxTypes.ts';

interface RawRssItem {
  title: string;
  link: string;
  publishedAt: string;
  source: string;
}

interface CandidateIpoMeta {
  symbol: string;
  name: string | null;
  ipoPriceMin: number | null;
  ipoPriceMax: number | null;
  ipoSharesMillion: number | null;
  ipoValueBillionIdr: number | null;
  hasDelayOrCancelWarning: boolean;
  mentionsOversubscribed: boolean;
  headline: string;
  source: string;
  publishedAt: string;
  newsLink: string;
  mentionsCount: number;
}

const NON_TICKER_STOPWORDS = new Set([
  'IHSG',
  'BUMN',
  'OJK',
  'KSEI',
  'KPEI',
  'LQ45',
  'IDX3',
  'MSCI',
  'FTSE',
  'ESOP',
  'MSOP',
  'RUPS',
  'RUPST',
  'RUPSLB',
  'HOLD',
  'SELL',
  'JUAL',
  'BELI',
  'SAHAM',
  'DANA',
  'TAHUN',
  'BARU',
  'CEK',
  'CARA',
  'INFO',
  'YANG',
  'AKAN',
  'SIAP',
  'DARI',
  'PADA',
  'UNTUK',
  'JADI',
  'BISA',
  'ATAU',
  'KINI',
  'LAGI',
  'HARI',
  'BULAN',
  'INCO', // avoid false matches on generic words; real IPOs have IPO context
  'SMBC',
  'BTPN', // delisting news
  'GOTO',
  'BBCA',
  'BBRI',
  'BMRI',
  'TLKM',
  'CNBC',
  'SWA',
  'IDN',
  'USD',
  'IDR',
  'IPO',
  'BEI',
  'ARA',
  'ARB',
  'FCA',
  'UMA',
  'TBK',
  'ASEAN',
  'BANK',
  'MASA',
  'TIGA',
  'LIMA',
  'DUA',
  'ENAM',
  'SATU',
  'BUKA',
  'CEK',
  'INTIP',
  'SIMAK',
  'BEDAH',
  'CATAT',
  'TARGET',
  'MODAL',
  'PASAR',
  'BURSA',
  'LIST',
  'DATA',
  'NEWS',
  'FREE',
  'LOCK',
  'REAL',
  'OPEN',
  'HIGH',
  'LOW',
  'SWAP', // failed/cancelled IPO
]);

const IPO_RADAR_CACHE_TTL_MS = 5 * 60 * 1000;
let ipoRadarCache: { data: AutoIpoRadarResponse; expiresAt: number } | null = null;
let lkgIpoRadar: AutoIpoRadarResponse | null = null;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&ndash;|&mdash;|–|—/g, '-')
    .trim();
}

function parseRssItems(xml: string): RawRssItem[] {
  const items: RawRssItem[] = [];
  const matches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const m of matches) {
    const block = m[1];
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '';
    const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '';
    const pubRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '';
    const sourceRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? '';

    const fullTitle = decodeXmlEntities(titleRaw);
    if (!fullTitle) continue;
    const sourceFromTitle = fullTitle.includes(' - ') ? fullTitle.split(' - ').pop()?.trim() : '';
    const cleanTitle = fullTitle.includes(' - ')
      ? fullTitle.slice(0, fullTitle.lastIndexOf(' - ')).trim()
      : fullTitle;

    let publishedAt = '';
    if (pubRaw) {
      const parsed = new Date(decodeXmlEntities(pubRaw));
      if (!Number.isNaN(parsed.getTime())) {
        publishedAt = parsed.toISOString();
      }
    }

    const link = decodeXmlEntities(linkRaw);
    const safeLink = /^https?:\/\//i.test(link) ? link : '';

    items.push({
      title: cleanTitle,
      link: safeLink,
      publishedAt,
      source: decodeXmlEntities(sourceRaw) || sourceFromTitle || 'Berita Pasar Modal',
    });
  }
  return items;
}

async function fetchGoogleNewsIpoFeed(query: string, timeoutMs = 6000): Promise<RawRssItem[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(
    query
  )}&hl=id&gl=ID&ceid=ID:id`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseRssItems(xml);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function parseIndonesianNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\./g, '').replace(',', '.');
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function extractPricesFromTitle(title: string): { min: number | null; max: number | null } {
  // Pattern 1: Range like "Rp135-Rp190", "Rp 158 - Rp 189", "Rp158–189"
  const rangeMatch = title.match(
    /Rp\.?\s*(\d{2,4}(?:\.\d{3})?)\s*(?:-|s\/d|hingga|sampai|\?)\s*(?:Rp\.?\s*)?(\d{2,4}(?:\.\d{3})?)/i
  );
  if (rangeMatch) {
    const a = parseIndonesianNumber(rangeMatch[1]);
    const b = parseIndonesianNumber(rangeMatch[2]);
    if (a && b && a >= 50 && b >= 50 && a <= 25000 && b <= 25000) {
      return { min: Math.min(a, b), max: Math.max(a, b) };
    }
  }

  // Pattern 2: Single price like "Harga IPO Rp470" or "Mulai Rp158" (exclude Rp 101 Miliar / Triliun)
  const singleMatches = title.matchAll(/Rp\.?\s*(\d{2,4}(?:\.\d{3})?)(?!\s*(?:M|Miliar|Triliun|T|Juta))/gi);
  for (const m of singleMatches) {
    const val = parseIndonesianNumber(m[1]);
    if (val && val >= 50 && val <= 15000) {
      return { min: val, max: val };
    }
  }

  return { min: null, max: null };
}

function extractSharesMillionFromTitle(title: string): number | null {
  const mMatch = title.match(/(\d+(?:[.,]\d+)?)\s*(juta|miliar)\s*(?:lembar\s*)?saham/i);
  if (!mMatch) return null;
  const val = Number(mMatch[1].replace(',', '.'));
  if (!Number.isFinite(val) || val <= 0) return null;
  return mMatch[2].toLowerCase() === 'miliar' ? val * 1000 : val;
}

function extractValueBillionFromTitle(title: string): number | null {
  const mMatch = title.match(/Rp\.?\s*(\d+(?:[.,]\d+)?)\s*(miliar|m\b|triliun)/i);
  if (!mMatch) return null;
  const val = Number(mMatch[1].replace(',', '.'));
  if (!Number.isFinite(val) || val <= 0) return null;
  return mMatch[2].toLowerCase().startsWith('t') ? val * 1000 : val;
}

function extractCompanyName(title: string, symbol: string): string | null {
  const parenRegex = new RegExp(`([A-Z][A-Za-z0-9\\s.&'-]{3,45})\\s*\\(${symbol}\\)`);
  const m = title.match(parenRegex);
  if (m) {
    const cleaned = m[1]
      .replace(/^(?:IPO|Saham|Emiten|Harga|Jadwal|Bedah|Mau|Resmi|Melantai|PT)\s+/i, '')
      .trim();
    if (cleaned.length >= 4) {
      return cleaned.startsWith('PT ') ? cleaned : `PT ${cleaned}`;
    }
  }
  return null;
}

function extractTickersFromTitle(title: string): string[] {
  const lower = title.toLowerCase();
  // Skip non-IPO delisting / foreign US tech IPO articles
  if (
    lower.includes('delisting') ||
    lower.includes('go private') ||
    lower.includes('spacex') ||
    lower.includes('openai') ||
    lower.includes('anthropic') ||
    lower.includes('demutualisasi')
  ) {
    return [];
  }

  const found = new Set<string>();

  // 1. High-confidence parenthesized 4-letter ticker: (BUAT), (ANDA), (PRDL)
  for (const m of title.matchAll(/\(([A-Z]{4})\)/g)) {
    const sym = m[1];
    if (!NON_TICKER_STOPWORDS.has(sym)) found.add(sym);
  }

  // 2. Explicit Indonesian stock phrasing: "Saham PRDL", "IPO BACH", "Emiten RANS", "Harga Saham JELI dan JECX"
  for (const m of title.matchAll(
    /(?:Saham|Emiten|IPO)\s+(?:[A-Za-z]+\s+)?([A-Z]{4})(?:\s+dan\s+([A-Z]{4}))?/g
  )) {
    if (m[1] && !NON_TICKER_STOPWORDS.has(m[1])) found.add(m[1]);
    if (m[2] && !NON_TICKER_STOPWORDS.has(m[2])) found.add(m[2]);
  }

  return Array.from(found);
}

interface QuickYahooCheck {
  listed: boolean;
  shortName: string | null;
  candles: RawOhlcv[];
  provider: string;
}

async function probeYahooListing(symbol: string): Promise<QuickYahooCheck> {
  const yahooTicker = `${symbol}.JK`;
  if (!/^[A-Z0-9]{4}\.JK$/.test(yahooTicker)) {
    return { listed: false, shortName: null, candles: [], provider: 'none' };
  }

  const hosts: Array<'query1.finance.yahoo.com' | 'query2.finance.yahoo.com'> = [
    'query1.finance.yahoo.com',
    'query2.finance.yahoo.com',
  ];

  for (const host of hosts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5500);
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
        yahooTicker
      )}?range=1y&interval=1d&includePrePost=false`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
      });
      clearTimeout(timer);
      if (!res.ok) continue;

      const payload = (await res.json()) as {
        chart?: {
          result?: Array<{
            meta?: { shortName?: string; longName?: string };
            timestamp?: number[];
            indicators?: {
              quote?: Array<{
                open?: Array<number | null>;
                high?: Array<number | null>;
                low?: Array<number | null>;
                close?: Array<number | null>;
                volume?: Array<number | null>;
              }>;
            };
          }>;
        };
      };

      const result = payload.chart?.result?.[0];
      if (!result || !result.timestamp?.length || !result.indicators?.quote?.[0]) {
        return { listed: false, shortName: null, candles: [], provider: host };
      }

      const quote = result.indicators.quote[0];
      const candles: RawOhlcv[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < result.timestamp.length; i++) {
        const o = quote.open?.[i];
        const h = quote.high?.[i];
        const l = quote.low?.[i];
        const c = quote.close?.[i];
        const v = quote.volume?.[i] ?? 0;
        if (
          typeof o !== 'number' ||
          typeof h !== 'number' ||
          typeof l !== 'number' ||
          typeof c !== 'number' ||
          !Number.isFinite(c) ||
          c <= 0
        ) {
          continue;
        }
        const d = new Date((result.timestamp[i] + 7 * 3600) * 1000);
        const date = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(
          2,
          '0'
        )}-${String(d.getUTCDate()).padStart(2, '0')}`;
        const cleanVol = typeof v === 'number' && Number.isFinite(v) ? v : 0;
        if (seen.has(date)) {
          candles[candles.length - 1] = {
            date,
            timestamp: result.timestamp[i],
            open: o,
            high: h,
            low: l,
            close: c,
            volume: cleanVol,
          };
        } else {
          seen.add(date);
          candles.push({
            date,
            timestamp: result.timestamp[i],
            open: o,
            high: h,
            low: l,
            close: c,
            volume: cleanVol,
          });
        }
      }

      return {
        listed: candles.length >= 1,
        shortName: result.meta?.longName || result.meta?.shortName || null,
        candles,
        provider: host === 'query1.finance.yahoo.com' ? 'Yahoo Q1' : 'Yahoo Q2 (Failover)',
      };
    } catch {
      clearTimeout(timer);
    }
  }

  return { listed: false, shortName: null, candles: [], provider: 'unavailable' };
}

function buildUpcomingDecision(c: CandidateIpoMeta): AutoDiscoveredIpoItem {
  const refPrice = c.ipoPriceMax ?? c.ipoPriceMin;
  const araCalc = refPrice ? computeBeiAraPrice(refPrice) : null;

  const estimatedValueB =
    c.ipoValueBillionIdr ??
    (refPrice && c.ipoSharesMillion ? Number(((refPrice * c.ipoSharesMillion) / 1000).toFixed(1)) : null);

  const priceRangeText =
    c.ipoPriceMin && c.ipoPriceMax && c.ipoPriceMin !== c.ipoPriceMax
      ? `Rp ${c.ipoPriceMin.toLocaleString('id-ID')}–Rp ${c.ipoPriceMax.toLocaleString('id-ID')}`
      : refPrice
        ? `Rp ${refPrice.toLocaleString('id-ID')}`
        : 'Menunggu harga final';

  let autoVerdict: AutoDiscoveredIpoItem['autoVerdict'];
  let autoVerdictLabel: string;
  let autoDecisionSummary: string;

  if (c.hasDelayOrCancelWarning) {
    autoVerdict = 'WASPADA_DITUNDA';
    autoVerdictLabel = 'WASPADA — Jadwal Molor / Menunggu BEI';
    autoDecisionSummary = `Terdeteksi berita penundaan/molor pada ${c.symbol}. Jangan buru-buru mengunci modal besar sebelum jadwal efektif e-IPO terbaru terbit. Jika nanti melantai, wajib cek Locked ARA & Turnover <5% di Hari-1.`;
  } else if (
    estimatedValueB !== null &&
    estimatedValueB <= 150 &&
    refPrice !== null &&
    refPrice <= 200
  ) {
    autoVerdict = 'SIAP_PANTAU_RLCO_PROFILE';
    autoVerdictLabel = 'LAYAK PESAN — Profil Emisi Mirip RLCO';
    autoDecisionSummary = `Nilai emisi kecil (~Rp ${estimatedValueB.toFixed(1)} M) & harga ≤ Rp 200 (batas ARA 35%, estimasi ARA H1 Rp ${araCalc?.araPrice.toLocaleString('id-ID')}). Struktur float ketat seperti RLCO — layak ikut e-IPO, lalu TAHAN jika Hari-1 terkunci ARA + Turnover <5%, atau JUAL CEPAT jika ARA bongkar.`;
  } else {
    autoVerdict = 'SIAP_PANTAU_HATI_HATI';
    autoVerdictLabel = 'PANTAU SELEKTIF — Wajib Cek Turnover H1';
    autoDecisionSummary = `${
      estimatedValueB ? `Nilai emisi ~Rp ${estimatedValueB.toFixed(1)} M` : 'Ukuran emisi belum rilis penuh'
    }${araCalc ? ` (estimasi ARA H1 Rp ${araCalc.araPrice.toLocaleString('id-ID')} / +${araCalc.araLimitPct}%)` : ''}. Waspada pola bongkar Hari-1 seperti EMMI — jika ikut e-IPO, siapkan jual cepat bila ARA gagal terkunci atau Turnover Hari-1 >25%.`;
  }

  const telegramLine = `- [AKAN IPO] ${c.symbol} (${priceRangeText}${
    estimatedValueB ? `, Emisi Rp ${estimatedValueB.toFixed(1)}M` : ''
  }) -> ${autoVerdictLabel}`;

  return {
    symbol: c.symbol,
    name: c.name || `Calon Emiten ${c.symbol} Tbk`,
    stage: 'AKAN_IPO',
    stageLabel: c.hasDelayOrCancelWarning ? 'Pipeline / Molor' : 'Akan IPO (Bookbuilding / e-IPO)',
    ipoPriceMin: c.ipoPriceMin,
    ipoPriceMax: c.ipoPriceMax,
    priceRangeText,
    ipoSharesMillion: c.ipoSharesMillion,
    ipoValueBillionIdr: estimatedValueB,
    estimatedAraPrice: araCalc?.araPrice ?? null,
    araLimitPct: araCalc?.araLimitPct ?? null,
    hasDelayOrCancelWarning: c.hasDelayOrCancelWarning,
    headline: c.headline,
    source: c.source,
    publishedAt: c.publishedAt,
    newsLink: c.newsLink,
    listingDate: null,
    tradingDaysSinceIpo: null,
    livePrice: null,
    gainFromIpoPct: null,
    day1LockedAra: null,
    day1TurnoverPct: null,
    lockedAraStreak: null,
    athPrice: null,
    drawdownFromAthPct: null,
    exitAlert: null,
    autoVerdict,
    autoVerdictLabel,
    autoDecisionSummary,
    telegramLine,
  };
}

function buildListedAutoDecision(
  c: CandidateIpoMeta,
  probe: QuickYahooCheck
): AutoDiscoveredIpoItem | null {
  if (!probe.listed || probe.candles.length === 0) return null;

  // Ignore old non-IPO stocks that already have >= 238 daily candles in the last 1 year
  // (meaning they were already listed before 1 year ago), except known benchmark RLCO
  if (probe.candles.length >= 238 && c.symbol !== 'RLCO') {
    return null;
  }

  const preset = IPO_PRESET_MAP[c.symbol];
  const ipoPrice = preset?.ipoPrice ?? c.ipoPriceMax ?? c.ipoPriceMin ?? undefined;
  const ipoShares =
    preset?.ipoShares ??
    (c.ipoSharesMillion ? Math.round(c.ipoSharesMillion * 1_000_000) : undefined);

  const hist = analyzeHistoricalIpo(c.symbol, probe.candles, {
    ipoPrice,
    ipoShares,
    name: preset?.name || probe.shortName || c.name || undefined,
    dataProvider: probe.provider,
    isStale: false,
  });

  const isEarlyListing = hist.tradingDaysSinceIpo <= 15;
  const stage: AutoDiscoveredIpoItem['stage'] = isEarlyListing
    ? 'SEDANG_IPO_HARI_AWAL'
    : 'PASCA_IPO_TERBARU';

  // Always use currentPhaseVerdict so H+2..H+15 immediately catches live ARA cracks / bandar dumping!
  const activeVerdict = hist.currentPhaseVerdict;
  const day1Rec = hist.history[0];
  const day1Turnover = day1Rec?.turnoverOfIpoPct ?? null;

  let autoVerdictLabel = '';
  let autoDecisionSummary = '';

  if (isEarlyListing) {
    if (hist.exitAlert.urgency === 'KELUAR_DARURAT') {
      autoVerdictLabel = 'ALERT KELUAR DARURAT — Bandar/Dana Besar Distribusi';
      autoDecisionSummary = `Hari ke-${hist.tradingDaysSinceIpo} di Rp ${hist.currentPrice.toLocaleString('id-ID')} (${hist.gainFromIpoPct >= 0 ? '+' : ''}${hist.gainFromIpoPct.toFixed(1)}% dari IPO). ${hist.exitAlert.triggers[0] || ''} ${hist.exitAlert.actionPlan}`.trim();
    } else if (activeVerdict === 'HOLD_MULTI_ARA') {
      autoVerdictLabel = 'TAHAN (HOLD) — Pola Multi-ARA RLCO';
      autoDecisionSummary = `Hari ke-${hist.tradingDaysSinceIpo} di Rp ${hist.currentPrice.toLocaleString('id-ID')} (${hist.gainFromIpoPct >= 0 ? '+' : ''}${hist.gainFromIpoPct.toFixed(1)}% dari IPO). Terkunci ARA ${hist.lockedAraStreakFromDay1} sesi${day1Turnover !== null ? ` (Turnover H1 ${day1Turnover.toFixed(2)}%)` : ''}. Pertahankan posisi & jangan jual dulu sampai muncul ARA bongkar bervolume besar.`;
    } else if (activeVerdict === 'HOLD_KETAT_TRAILING') {
      autoVerdictLabel =
        hist.exitAlert.urgency === 'WASPADA_DISTRIBUSI'
          ? 'WASPADA DISTRIBUSI — TP Bertahap & Trailing'
          : 'TAHAN KETAT / TP BERTAHAP';
      autoDecisionSummary = `Hari ke-${hist.tradingDaysSinceIpo} di Rp ${hist.currentPrice.toLocaleString('id-ID')}. ${hist.exitAlert.triggers[0] || 'ARA sempat goyang'} Pasang Trailing Stop Rp ${hist.exitAlert.trailingStopPrice.toLocaleString('id-ID')}.`;
    } else {
      autoVerdictLabel = 'JUAL CEPAT (EXIT) — Pola Bongkar EMMI';
      autoDecisionSummary = `Hari ke-${hist.tradingDaysSinceIpo} di Rp ${hist.currentPrice.toLocaleString('id-ID')}. ARA gagal terkunci atau distribusi tinggi${day1Turnover !== null ? ` (Turnover H1 ${day1Turnover.toFixed(1)}%)` : ''}. Jual cepat & JANGAN beli tambah.`;
    }
  } else {
    autoVerdictLabel =
      hist.exitAlert.urgency === 'KELUAR_DARURAT'
        ? `ALERT KELUAR · Turun ${Math.abs(hist.drawdownFromAthPct).toFixed(0)}% dari ATH`
        : hist.day1Evaluation.verdict === 'HOLD_MULTI_ARA'
          ? `H1: TAHAN RLCO · Kini ${hist.drawdownFromAthPct.toFixed(0)}% dari ATH`
          : `H1: JUAL CEPAT EMMI · Kini ${hist.drawdownFromAthPct.toFixed(0)}% dari ATH`;
    autoDecisionSummary = `Listing ${hist.listingDate} (IPO Rp ${hist.ipoPrice.toLocaleString('id-ID')} → ATH Rp ${hist.athPrice.toLocaleString('id-ID')} / +${hist.gainToAthPct.toFixed(0)}%, kini Rp ${hist.currentPrice.toLocaleString('id-ID')}). ${hist.currentPhaseNote}`;
  }

  const telegramLine = isEarlyListing
    ? `- [BARU IPO H+${hist.tradingDaysSinceIpo}] ${c.symbol} Rp ${hist.currentPrice.toLocaleString('id-ID')} (${hist.gainFromIpoPct >= 0 ? '+' : ''}${hist.gainFromIpoPct.toFixed(1)}%) | ${autoVerdictLabel}${day1Turnover !== null ? ` | Turnover H1 ${day1Turnover.toFixed(1)}%` : ''}`
    : `- [PASCA IPO H+${hist.tradingDaysSinceIpo}] ${c.symbol} Rp ${hist.currentPrice.toLocaleString('id-ID')} (ATH Rp ${hist.athPrice.toLocaleString('id-ID')}) | ${autoVerdictLabel}`;

  return {
    symbol: c.symbol,
    name: hist.name,
    stage,
    stageLabel: isEarlyListing
      ? `Baru Melantai (Hari ke-${hist.tradingDaysSinceIpo})`
      : `Pasca-IPO (${hist.tradingDaysSinceIpo} hari bursa)`,
    ipoPriceMin: hist.ipoPrice,
    ipoPriceMax: hist.ipoPrice,
    priceRangeText: `Rp ${hist.ipoPrice.toLocaleString('id-ID')}${hist.ipoPriceEstimated ? ' (est)' : ''}`,
    ipoSharesMillion: hist.ipoShares ? Number((hist.ipoShares / 1_000_000).toFixed(1)) : null,
    ipoValueBillionIdr: hist.ipoValueIdr ? Number((hist.ipoValueIdr / 1e9).toFixed(1)) : null,
    estimatedAraPrice: hist.day1Evaluation.araPrice,
    araLimitPct: hist.day1Evaluation.araLimitPct,
    hasDelayOrCancelWarning: false,
    headline: c.headline,
    source: c.source,
    publishedAt: c.publishedAt,
    newsLink: c.newsLink,
    listingDate: hist.listingDate,
    tradingDaysSinceIpo: hist.tradingDaysSinceIpo,
    livePrice: hist.currentPrice,
    gainFromIpoPct: hist.gainFromIpoPct,
    day1LockedAra: hist.day1Evaluation.isLockedAra,
    day1TurnoverPct: day1Turnover,
    lockedAraStreak: hist.lockedAraStreakFromDay1,
    athPrice: hist.athPrice,
    drawdownFromAthPct: hist.drawdownFromAthPct,
    exitAlert: hist.exitAlert,
    autoVerdict: activeVerdict,
    autoVerdictLabel,
    autoDecisionSummary,
    telegramLine,
  };
}

export async function discoverAndAnalyzeIpos(forceRefresh = false): Promise<AutoIpoRadarResponse> {
  if (!forceRefresh && ipoRadarCache && ipoRadarCache.expiresAt > Date.now()) {
    return ipoRadarCache.data;
  }

  try {
    const [feedUpcoming, feedListing, feedRecentAra] = await Promise.all([
      fetchGoogleNewsIpoFeed('e-IPO bookbuilding OR penawaran umum saham BEI when:45d'),
      fetchGoogleNewsIpoFeed('melantai BEI harga IPO saham Tbk when:60d'),
      fetchGoogleNewsIpoFeed('resmi melantai saham ARA perdana BEI when:180d'),
    ]);

    const allArticles = [...feedUpcoming, ...feedListing, ...feedRecentAra];
    const candidateMap = new Map<string, CandidateIpoMeta>();

    for (const art of allArticles) {
      const tickers = extractTickersFromTitle(art.title);
      if (tickers.length === 0) continue;

      const lower = art.title.toLowerCase();
      const prices = extractPricesFromTitle(art.title);
      const sharesM = extractSharesMillionFromTitle(art.title);
      const valB = extractValueBillionFromTitle(art.title);
      const isDelayed =
        lower.includes('molor') ||
        lower.includes('mundur') ||
        lower.includes('ditunda') ||
        lower.includes('batal') ||
        lower.includes('gagal melantai');
      const isOversub = lower.includes('oversubscrib') || lower.includes('antrean');

      for (const sym of tickers) {
        const existing = candidateMap.get(sym);
        const extractedName = extractCompanyName(art.title, sym);

        if (!existing) {
          candidateMap.set(sym, {
            symbol: sym,
            name: extractedName,
            ipoPriceMin: prices.min,
            ipoPriceMax: prices.max,
            ipoSharesMillion: sharesM,
            ipoValueBillionIdr: valB,
            hasDelayOrCancelWarning: isDelayed,
            mentionsOversubscribed: isOversub,
            headline: art.title,
            source: art.source,
            publishedAt: art.publishedAt,
            newsLink: art.link,
            mentionsCount: 1,
          });
        } else {
          existing.mentionsCount++;
          if (!existing.name && extractedName) existing.name = extractedName;
          if (!existing.ipoPriceMin && prices.min) {
            existing.ipoPriceMin = prices.min;
            existing.ipoPriceMax = prices.max;
          }
          if (!existing.ipoSharesMillion && sharesM) existing.ipoSharesMillion = sharesM;
          if (!existing.ipoValueBillionIdr && valB) existing.ipoValueBillionIdr = valB;
          if (isDelayed) existing.hasDelayOrCancelWarning = true;
          if (isOversub) existing.mentionsOversubscribed = true;
          if (art.publishedAt > existing.publishedAt) {
            existing.publishedAt = art.publishedAt;
            existing.headline = art.title;
            existing.source = art.source;
            existing.newsLink = art.link;
          }
        }
      }
    }

    // Ensure real 2026 benchmarks EMMI & RLCO are included as reference if feed is sparse
    for (const bench of ['EMMI', 'RLCO']) {
      if (!candidateMap.has(bench)) {
        const p = IPO_PRESET_MAP[bench];
        candidateMap.set(bench, {
          symbol: bench,
          name: p.name,
          ipoPriceMin: p.ipoPrice,
          ipoPriceMax: p.ipoPrice,
          ipoSharesMillion: Number((p.ipoShares / 1_000_000).toFixed(2)),
          ipoValueBillionIdr: Number(((p.ipoPrice * p.ipoShares) / 1e9).toFixed(1)),
          hasDelayOrCancelWarning: false,
          mentionsOversubscribed: false,
          headline: p.benchmarkTag,
          source: 'Benchmark BEI',
          publishedAt: p.listingDate,
          newsLink: '',
          mentionsCount: 1,
        });
      }
    }

    // Cap to top 12 most-mentioned IPO tickers so scan stays fast (< 2s)
    const topCandidates = Array.from(candidateMap.values())
      .sort((a, b) => b.mentionsCount - a.mentionsCount)
      .slice(0, 12);

    // Verify each ticker against live Yahoo Finance in parallel
    const probed = await Promise.all(
      topCandidates.map(async (c) => ({
        candidate: c,
        yahoo: await probeYahooListing(c.symbol),
      }))
    );

    const exitAlerts: AutoDiscoveredIpoItem[] = [];
    const activeNewListings: AutoDiscoveredIpoItem[] = [];
    const upcomingIpos: AutoDiscoveredIpoItem[] = [];
    const recentListings: AutoDiscoveredIpoItem[] = [];

    for (const { candidate, yahoo } of probed) {
      if (yahoo.listed) {
        const item = buildListedAutoDecision(candidate, yahoo);
        if (!item) continue;
        if (item.stage === 'SEDANG_IPO_HARI_AWAL') {
          activeNewListings.push(item);
        } else {
          recentListings.push(item);
        }
        // Surface early exit alert for any IPO within its first 150 trading sessions (~7 months, covering all active semester IPOs)
        if (
          item.exitAlert &&
          item.exitAlert.urgency !== 'AMAN_TAHAN' &&
          (item.tradingDaysSinceIpo ?? 999) <= 150
        ) {
          exitAlerts.push(item);
        }
      } else {
        // Only keep upcoming IPOs that have at least price/shares/value or >= 2 recent news mentions
        if (
          candidate.ipoPriceMin ||
          candidate.ipoSharesMillion ||
          candidate.ipoValueBillionIdr ||
          candidate.mentionsCount >= 2
        ) {
          upcomingIpos.push(buildUpcomingDecision(candidate));
        }
      }
    }

    exitAlerts.sort((a, b) => {
      const aEarly = (a.tradingDaysSinceIpo ?? 999) <= 30 ? 1 : 0;
      const bEarly = (b.tradingDaysSinceIpo ?? 999) <= 30 ? 1 : 0;
      if (bEarly !== aEarly) return bEarly - aEarly;

      const urgRank = (u?: string) =>
        u === 'KELUAR_DARURAT' ? 3 : u === 'WASPADA_DISTRIBUSI' ? 2 : 1;
      const urgDiff = urgRank(b.exitAlert?.urgency) - urgRank(a.exitAlert?.urgency);
      if (urgDiff !== 0) return urgDiff;

      const scoreDiff = (b.exitAlert?.dangerScore ?? 0) - (a.exitAlert?.dangerScore ?? 0);
      if (scoreDiff !== 0) return scoreDiff;

      return (a.tradingDaysSinceIpo ?? 999) - (b.tradingDaysSinceIpo ?? 999);
    });
    activeNewListings.sort((a, b) => (a.tradingDaysSinceIpo ?? 99) - (b.tradingDaysSinceIpo ?? 99));
    upcomingIpos.sort((a, b) => {
      if (a.hasDelayOrCancelWarning !== b.hasDelayOrCancelWarning) {
        return a.hasDelayOrCancelWarning ? 1 : -1;
      }
      return (a.ipoValueBillionIdr ?? 9999) - (b.ipoValueBillionIdr ?? 9999);
    });
    recentListings.sort((a, b) => (a.tradingDaysSinceIpo ?? 999) - (b.tradingDaysSinceIpo ?? 999));

    const response: AutoIpoRadarResponse = {
      scannedAt: new Date().toISOString(),
      provider: 'Auto-Radar Berita e-IPO ID + Yahoo Finance Live (.JK)',
      stale: false,
      exitAlerts,
      activeNewListings,
      upcomingIpos,
      recentListings,
    };

    ipoRadarCache = {
      data: response,
      expiresAt: Date.now() + IPO_RADAR_CACHE_TTL_MS,
    };
    lkgIpoRadar = response;
    return response;
  } catch {
    if (lkgIpoRadar) {
      return {
        ...lkgIpoRadar,
        stale: true,
        provider: 'Cache Cadangan Auto-Radar IPO',
      };
    }
    return {
      scannedAt: new Date().toISOString(),
      provider: 'Fallback Aman Auto-Radar IPO',
      stale: true,
      exitAlerts: [],
      activeNewListings: [],
      upcomingIpos: [],
      recentListings: [],
    };
  }
}
