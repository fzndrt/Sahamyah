import type {
  AcquisitionCandidate,
  AcquisitionNewsItem,
  AcquisitionPhase,
  AcquisitionRadarResponse,
  Candle,
  ConfluenceCheck,
  CorporateCatalystType,
  MultiWaveStage,
} from './idxTypes.ts';
import { IDX_SYMBOL_MAP, normalizeIdxSymbol, roundToBeiTick } from './idxUniverse.ts';

interface RawRssItem {
  title: string;
  link: string;
  publishedAt: string;
  source: string;
}

interface RawDailyBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface YahooCompanyMeta {
  longName: string | null;
  sector: string | null;
  marketCapIdr: number | null;
  insiderPct: number | null;
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
}

const YAHOO_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const ACQ_CACHE_TTL_MS = 6 * 60 * 1000;
let acqCache: { data: AcquisitionRadarResponse; expiresAt: number } | null = null;
let lkgAcqCache: AcquisitionRadarResponse | null = null;

// Yahoo crumb session cache for ownership / market cap metadata
let crumbSession: { cookie: string; crumb: string; expiresAt: number } | null = null;

const ACQ_STOPWORDS = new Set([
  'IHSG', 'BUMN', 'LQ45', 'IDX3', 'MSCI', 'FTSE', 'ESOP', 'MSOP', 'RUPS', 'KSEI', 'KPEI',
  'HOLD', 'SELL', 'JUAL', 'BELI', 'DANA', 'BARU', 'CARA', 'INFO', 'YANG', 'AKAN', 'SIAP',
  'DARI', 'PADA', 'JADI', 'BISA', 'ATAU', 'KINI', 'LAGI', 'HARI', 'CNBC', 'MASA', 'TIGA',
  'LIMA', 'ENAM', 'SATU', 'LIST', 'DATA', 'NEWS', 'FREE', 'LOCK', 'REAL', 'OPEN', 'HIGH',
  'CORP', 'GRUP', 'ASET', 'LABA', 'RUGI', 'NAIK', 'REIT', 'BOND', 'DEBT', 'CASH', 'TECH',
  'ASIA', 'INDO', 'YOY', 'QOQ', 'EBITDA', 'PPJB', 'CSPA', 'MOUS', 'SPPA', 'HMET', 'PMTH',
]);

interface CatalystRule {
  pattern: RegExp;
  label: string;
  type: CorporateCatalystType;
  weight: number;
}

const CATALYST_RULES: CatalystRule[] = [
  {
    pattern: /backdoor\s*listing|ubah\s+kegiatan\s+usaha|ganti\s+nama|transformasi\s+bisnis|injeksi\s+aset|divestasi\s+anak\s+usaha/i,
    label: 'Backdoor / Transformasi Bisnis',
    type: 'BACKDOOR_TRANSFORMASI',
    weight: 4,
  },
  {
    pattern: /pengendali\s+baru|pengambilalihan|ambil\s+alih|akuisisi\s+mayoritas|cspa|perjanjian\s+jual\s+beli\s+saham\s+bersyarat/i,
    label: 'Akuisisi Pengendali Baru',
    type: 'AKUISISI_PENGENDALI',
    weight: 3,
  },
  {
    pattern: /tender\s+offer|penawaran\s+tender\s+wajib|negosiasi\s+akuisisi|rencana\s+pengambilalihan/i,
    label: 'Negosiasi / Tender Offer Wajib',
    type: 'TENDER_OFFER_NEGOSIASI',
    weight: 3,
  },
  {
    pattern: /rights\s+issue|pmthmetd|private\s+placement|investor\s+strategis|standby\s+buyer|pembeli\s+siaga/i,
    label: 'Rights Issue / Investor Strategis',
    type: 'RIGHTS_ISSUE_STRATEGIS',
    weight: 2,
  },
  {
    pattern: /akuisisi|caplok|borong\s+saham|masuk\s+jadi\s+pemegang\s+saham/i,
    label: 'Aksi Akuisisi / Masuk Investor Besar',
    type: 'AKUISISI_PENGENDALI',
    weight: 2,
  },
];

const ACQ_DISCOVERY_QUERIES = [
  '("pengendali baru" OR "pengambilalihan" OR "CSPA") saham BEI when:45d',
  '("backdoor listing" OR "injeksi aset" OR "ubah kegiatan usaha" OR "ganti nama") saham BEI when:45d',
  '("penawaran tender wajib" OR "tender offer" OR "negosiasi akuisisi") saham BEI when:45d',
  '("akuisisi" OR "caplok") ("pengendali" OR "mayoritas") saham Tbk BEI when:35d',
  '("rights issue" OR "PMTHMETD" OR "private placement") ("investor strategis" OR "pengendali") saham BEI when:45d',
  '("rights issue" OR "PMHMETD" OR "inbreng" OR "injeksi aset") ("lahan" OR "proyek" OR "tambang" OR "energi" OR "data center" OR "pengendali") saham BEI when:60d',
  '("Aguan" OR "Salim" OR "Prajogo" OR "Hapsoro" OR "Bakrie" OR "Boy Thohir" OR "Sinar Mas" OR "Djarum" OR "Saratoga") ("akuisisi" OR "pengendali" OR "rights issue" OR "backdoor" OR "caplok") saham BEI when:60d',
];

const CONGLOMERATE_RULES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(aguan|agung\s+sedayu|pik\s*2|pantai\s+indah\s+kapuk|multi\s+artha\s+pratama)\b/i, label: 'Grup Agung Sedayu (Aguan)' },
  { pattern: /\b(salim|anthoni\s+salim|indofood|indomobil|dci\s+indonesia)\b/i, label: 'Grup Salim' },
  { pattern: /\b(prajogo\s+pangestu|barito\s+pacific|chandra\s+asri|petrindo)\b/i, label: 'Grup Barito (Prajogo)' },
  { pattern: /\b(happy\s+hapsoro|hapsoro|rukun\s+raharja|basis\s+utama|sanurhasta)\b/i, label: 'Grup Happy Hapsoro' },
  { pattern: /\b(boy\s+thohir|garibaldi\s+thohir|alamtri|adaro|saratoga|edwin\s+soeryadjaya|triputra)\b/i, label: 'Grup Boy Thohir / Saratoga' },
  { pattern: /\b(sinar\s+mas|widjaja|dian\s+swastatika)\b/i, label: 'Grup Sinar Mas' },
  { pattern: /\b(djarum|hartono|dwimuria)\b/i, label: 'Grup Djarum' },
  { pattern: /\b(bakrie|aburizal|anindya\s+bakrie|bumi\s+resources|daruma)\b/i, label: 'Grup Bakrie' },
  { pattern: /\b(lippo|riady|multipolar)\b/i, label: 'Grup Lippo' },
  { pattern: /\b(low\s+tuck\s+kwong|bayan\s+resources|harita|lim\s+hariyanto|medco|panigoro|indika|emtek|astra\s+international)\b/i, label: 'Grup Konglomerat Nasional' },
  { pattern: /\b(danantara|pertamina|mind\s+id|telkom|pln|bumn)\b/i, label: 'Grup BUMN / Danantara' },
  { pattern: /\b(temasek|gic|mitsubishi|sumitomo|mufg|kookmin|posco|china\s+merchants|investor\s+asing|investor\s+strategis\s+global|singapura|jepang|korea|uea|abu\s+dhabi)\b/i, label: 'Investor Strategis Global' },
];

const ASSET_INJECTION_REGEX =
  /rights\s+issue|pmhmetd|pmthmetd|private\s+placement|inbreng|injeksi\s+aset|suntik\s+aset|akuisisi\s+(?:lahan|tambang|proyek|anak\s+usaha|pembangkit|kapal|data\s+center)|landbank|ubah\s+kegiatan\s+usaha|ganti\s+nama|backdoor\s*listing/i;

function detectConglomerateGroup(text: string): string | null {
  for (const rule of CONGLOMERATE_RULES) {
    if (rule.pattern.test(text)) return rule.label;
  }
  return null;
}

interface WeeklyMultiWaveMetrics {
  weeklyEma20: number;
  weeksAboveWeeklyEma20: number;
  baseOnBaseDetected: boolean;
  recentBaseRangePct: number;
}

function analyzeWeeklyBaseOnBase(
  bars: RawDailyBar[],
  gainFrom52wLowPct: number,
  drawdownFrom52wHighPct: number
): WeeklyMultiWaveMetrics {
  // Aggregate daily bars into weekly bars (Mon-Sun bucket)
  const weeklyMap = new Map<string, RawDailyBar>();
  for (const b of bars) {
    const dt = new Date(`${b.date}T00:00:00Z`);
    const day = dt.getUTCDay();
    const diffToMon = (day + 6) % 7;
    dt.setUTCDate(dt.getUTCDate() - diffToMon);
    const weekKey = dt.toISOString().slice(0, 10);
    const prev = weeklyMap.get(weekKey);
    if (!prev) {
      weeklyMap.set(weekKey, { ...b, date: weekKey });
    } else {
      prev.high = Math.max(prev.high, b.high);
      prev.low = Math.min(prev.low, b.low);
      prev.close = b.close;
      prev.volume += b.volume;
    }
  }

  const weeklyBars = Array.from(weeklyMap.values());
  const wCloses = weeklyBars.map((w) => w.close);
  const wEma20Arr = calcEmaSeries(wCloses, 20);
  const lastW = weeklyBars[weeklyBars.length - 1];
  const lastWEma20 = wEma20Arr[weeklyBars.length - 1] ?? lastW?.close ?? 0;

  let weeksAboveWeeklyEma20 = 0;
  for (let i = weeklyBars.length - 1; i >= 0; i--) {
    const e20 = wEma20Arr[i];
    if (e20 === null) break;
    if (weeklyBars[i].close >= e20 * 0.985) {
      weeksAboveWeeklyEma20++;
    } else {
      break;
    }
  }

  // Base-on-Base check: after Wave 1 (+35% off 52W low), price holds elevated shelf above Weekly EMA20 >= 3 weeks
  // without collapsing > -30% from 52W High and recent 5-week range stays controlled (<= 42%)
  const last5w = weeklyBars.slice(-5);
  const high5w = last5w.length > 0 ? Math.max(...last5w.map((w) => w.high)) : lastW?.high ?? 1;
  const low5w = last5w.length > 0 ? Math.min(...last5w.map((w) => w.low)) : lastW?.low ?? 1;
  const recentBaseRangePct = low5w > 0 ? Number((((high5w - low5w) / low5w) * 100).toFixed(1)) : 0;

  const baseOnBaseDetected =
    weeklyBars.length >= 22 &&
    gainFrom52wLowPct >= 35 &&
    drawdownFrom52wHighPct >= -30 &&
    weeksAboveWeeklyEma20 >= 3 &&
    recentBaseRangePct <= 42 &&
    (lastW?.close ?? 0) >= lastWEma20 * 0.985;

  return {
    weeklyEma20: Math.round(lastWEma20),
    weeksAboveWeeklyEma20,
    baseOnBaseDetected,
    recentBaseRangePct,
  };
}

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
      source: decodeXmlEntities(sourceRaw) || sourceFromTitle || 'Keterbukaan / Berita BEI',
    });
  }
  return items;
}

async function fetchGoogleNewsFeed(query: string, timeoutMs = 6000): Promise<RawRssItem[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(
    query
  )}&hl=id&gl=ID&ceid=ID:id`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': YAHOO_UA,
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

function matchCatalysts(title: string): {
  matched: string[];
  primaryType: CorporateCatalystType;
  primaryLabel: string;
} {
  const matched: string[] = [];
  let bestWeight = 0;
  let primaryType: CorporateCatalystType = 'RUMOR_KORPORASI';
  let primaryLabel = 'Aksi Korporasi / Rumor Pasar';

  for (const rule of CATALYST_RULES) {
    if (rule.pattern.test(title)) {
      if (!matched.includes(rule.label)) matched.push(rule.label);
      if (rule.weight > bestWeight) {
        bestWeight = rule.weight;
        primaryType = rule.type;
        primaryLabel = rule.label;
      }
    }
  }
  return { matched, primaryType, primaryLabel };
}

function extractIdxTickersFromHeadline(title: string): string[] {
  const found = new Set<string>();
  // High-confidence pattern 1: Parenthesized 4-letter ticker like "(MGLV)" or "(PANI)"
  for (const m of title.matchAll(/\(([A-Z]{4})\)/g)) {
    const code = m[1];
    if (!ACQ_STOPWORDS.has(code)) found.add(code);
  }
  // High-confidence pattern 2: "Saham XXXX" or "Emiten XXXX"
  for (const m of title.matchAll(/\b(?:saham|emiten|kode|ticker)\s+([A-Z]{4})\b/gi)) {
    const raw = m[1];
    if (raw === raw.toUpperCase() && !ACQ_STOPWORDS.has(raw)) {
      found.add(raw);
    }
  }
  return Array.from(found);
}

async function getYahooCrumbSession(): Promise<{ cookie: string; crumb: string } | null> {
  if (crumbSession && crumbSession.expiresAt > Date.now()) {
    return { cookie: crumbSession.cookie, crumb: crumbSession.crumb };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const cRes = await fetch('https://fc.yahoo.com', {
      signal: controller.signal,
      headers: { 'User-Agent': YAHOO_UA },
    });
    const setCookies =
      typeof cRes.headers.getSetCookie === 'function' ? cRes.headers.getSetCookie() : [];
    const cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    if (!cookie) return null;

    const crumbRes = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
      signal: controller.signal,
      headers: { 'User-Agent': YAHOO_UA, Cookie: cookie },
    });
    if (!crumbRes.ok) return null;
    const crumb = (await crumbRes.text()).trim();
    if (!crumb) return null;

    crumbSession = { cookie, crumb, expiresAt: Date.now() + 20 * 60 * 1000 };
    return { cookie, crumb };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchYahoo1yDaily(symbol: string): Promise<{
  bars: RawDailyBar[];
  longName: string | null;
} | null> {
  const yahooTicker = `${symbol}.JK`;
  const hosts = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'] as const;
  for (const host of hosts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const url = `https://${host}/v8/finance/chart/${encodeURIComponent(
        yahooTicker
      )}?range=1y&interval=1d&includePrePost=false`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': YAHOO_UA, Accept: 'application/json' },
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        chart?: {
          result?: Array<{
            meta?: { longName?: string; shortName?: string };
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
      const result = json.chart?.result?.[0];
      const ts = result?.timestamp ?? [];
      const q = result?.indicators?.quote?.[0];
      if (!q || ts.length < 20) continue;

      const bars: RawDailyBar[] = [];
      const seen = new Set<string>();
      for (let i = 0; i < ts.length; i++) {
        const o = q.open?.[i];
        const h = q.high?.[i];
        const l = q.low?.[i];
        const c = q.close?.[i];
        const v = q.volume?.[i] ?? 0;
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
        const d = new Date((ts[i] + 7 * 3600) * 1000).toISOString().slice(0, 10);
        const bar: RawDailyBar = {
          date: d,
          open: o,
          high: h,
          low: l,
          close: c,
          volume: typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0,
        };
        if (seen.has(d)) bars[bars.length - 1] = bar;
        else {
          seen.add(d);
          bars.push(bar);
        }
      }
      if (bars.length >= 20) {
        return {
          bars,
          longName: result?.meta?.longName ?? result?.meta?.shortName ?? null,
        };
      }
    } catch {
      // failover
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

async function fetchYahooCompanyMeta(
  symbol: string,
  session: { cookie: string; crumb: string } | null
): Promise<YahooCompanyMeta> {
  const empty: YahooCompanyMeta = {
    longName: null,
    sector: null,
    marketCapIdr: null,
    insiderPct: null,
    peRatio: null,
    pbvRatio: null,
    roePct: null,
  };
  if (!session) return empty;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(
      `${symbol}.JK`
    )}?modules=assetProfile,summaryDetail,defaultKeyStatistics,financialData,majorHoldersBreakdown&crumb=${encodeURIComponent(
      session.crumb
    )}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': YAHOO_UA, Cookie: session.cookie, Accept: 'application/json' },
    });
    if (!res.ok) return empty;
    const json = (await res.json()) as {
      quoteSummary?: {
        result?: Array<{
          assetProfile?: { sector?: string; industry?: string };
          summaryDetail?: { marketCap?: { raw?: number }; trailingPE?: { raw?: number } };
          defaultKeyStatistics?: { priceToBook?: { raw?: number } };
          financialData?: { returnOnEquity?: { raw?: number } };
          majorHoldersBreakdown?: { insidersPercentHeld?: { raw?: number } };
        }>;
      };
    };
    const r = json.quoteSummary?.result?.[0];
    if (!r) return empty;

    const mcap = r.summaryDetail?.marketCap?.raw;
    const insiderRaw = r.majorHoldersBreakdown?.insidersPercentHeld?.raw;
    const peRaw = r.summaryDetail?.trailingPE?.raw;
    const pbvRaw = r.defaultKeyStatistics?.priceToBook?.raw;
    const roeRaw = r.financialData?.returnOnEquity?.raw;

    return {
      longName: null,
      sector: r.assetProfile?.sector ?? r.assetProfile?.industry ?? null,
      marketCapIdr: typeof mcap === 'number' && Number.isFinite(mcap) && mcap > 0 ? mcap : null,
      insiderPct:
        typeof insiderRaw === 'number' && Number.isFinite(insiderRaw) && insiderRaw >= 0
          ? Number((insiderRaw * 100).toFixed(1))
          : null,
      peRatio:
        typeof peRaw === 'number' && Number.isFinite(peRaw) && peRaw > 0
          ? Number(peRaw.toFixed(1))
          : null,
      pbvRatio:
        typeof pbvRaw === 'number' && Number.isFinite(pbvRaw) && pbvRaw > 0
          ? Number(pbvRaw.toFixed(2))
          : null,
      roePct:
        typeof roeRaw === 'number' && Number.isFinite(roeRaw)
          ? Number((roeRaw * 100).toFixed(1))
          : null,
    };
  } catch {
    return empty;
  } finally {
    clearTimeout(timer);
  }
}

function calcEmaSeries(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let ema = sum / period;
  out[period - 1] = ema;
  const k = 2 / (period + 1);
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcCmf20(bars: RawDailyBar[]): number {
  const slice = bars.slice(-20);
  let mfvSum = 0;
  let volSum = 0;
  for (const b of slice) {
    const range = b.high - b.low;
    const mfm = range > 0 ? ((b.close - b.low) - (b.high - b.close)) / range : 0;
    mfvSum += mfm * b.volume;
    volSum += b.volume;
  }
  return volSum > 0 ? Number((mfvSum / volSum).toFixed(2)) : 0;
}

function evaluateAcquisitionCandidate(
  symbol: string,
  bars: RawDailyBar[],
  longName: string | null,
  meta: YahooCompanyMeta,
  newsItems: AcquisitionNewsItem[],
  catalystType: CorporateCatalystType,
  catalystLabel: string
): AcquisitionCandidate {
  const known = IDX_SYMBOL_MAP.get(symbol);
  const closes = bars.map((b) => b.close);
  const ema20Arr = calcEmaSeries(closes, 20);
  const ema50Arr = calcEmaSeries(closes, 50);

  const last = bars[bars.length - 1];
  const prev = bars[bars.length - 2] ?? last;
  const changePct = prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;

  const ema20 = Number((ema20Arr[bars.length - 1] ?? last.close).toFixed(0));
  const ema50 = Number((ema50Arr[bars.length - 1] ?? ema20).toFixed(0));
  const cmf20 = calcCmf20(bars);

  const low52w = Math.min(...bars.map((b) => b.low));
  const high52w = Math.max(...bars.map((b) => b.high));
  const gainFrom52wLowPct =
    low52w > 0 ? Number((((last.close - low52w) / low52w) * 100).toFixed(1)) : 0;
  const drawdownFrom52wHighPct =
    high52w > 0 ? Number((((last.close - high52w) / high52w) * 100).toFixed(1)) : 0;

  // Volume expansion: average volume last 10 trading days vs prior 60 trading days
  const recent10 = bars.slice(-10);
  const prior60 = bars.slice(-70, -10);
  const avgVol10 = recent10.reduce((s, b) => s + b.volume, 0) / Math.max(1, recent10.length);
  const avgVolPrior =
    prior60.length > 0
      ? prior60.reduce((s, b) => s + b.volume, 0) / prior60.length
      : avgVol10;
  const volExpansionRatio =
    avgVolPrior > 0 ? Number((avgVol10 / avgVolPrior).toFixed(2)) : 1.0;

  const recent20 = bars.slice(-20);
  const avgValue20Idr = Math.round(
    recent20.reduce((s, b) => s + b.close * b.volume, 0) / Math.max(1, recent20.length)
  );

  const marketCapTrillionIdr =
    meta.marketCapIdr !== null ? Number((meta.marketCapIdr / 1e12).toFixed(2)) : null;

  // --- 6 Syarat DNA Awal Pola MGLV / PANI (Sebelum Terbang Ribuan Persen) ---
  // 1. Katalis Korporasi Nyata (Backdoor / Pengendali Baru / Tender Offer / Rights Issue Strategis)
  const strongCatalystOk =
    newsItems.length > 0 && catalystType !== 'RUMOR_KORPORASI';
  // 2. Ukuran Cangkang / Ruang Multi-Bagger (Market Cap <= Rp 10 T, ideal <= Rp 4 T)
  const smallMidCapOk = marketCapTrillionIdr !== null ? marketCapTrillionIdr <= 10 : true;
  // 3. Free Float Terkunci / Pengendali Tebal (Insider >= 55%)
  const tightFloatOk = meta.insiderPct !== null ? meta.insiderPct >= 55 : false;
  // 4. Ledakan Volume Akumulasi Base (Vol 10H >= 1,45x rata-rata 60H sebelumnya atau CMF20 >= +0,08)
  const accumVolumeOk = volExpansionRatio >= 1.45 || cmf20 >= 0.08;
  // 5. Struktur Tren Naik Terjaga (Harga >= EMA20 & tidak sedang distribusi jebol EMA50)
  const trendStructureOk = last.close >= ema20 * 0.985 && ema20 >= ema50 * 0.97;
  // 6. Masih di Fase Awal / Belum Pucuk Euforia (Naik < +160% dari 52W Low & belum jatuh > -30% dari puncak)
  const earlyEntryWindowOk = gainFrom52wLowPct <= 160 && drawdownFrom52wHighPct >= -30;

  const checks: ConfluenceCheck[] = [
    {
      label: '1. Katalis Korporasi Nyata (Akuisisi / Backdoor / Tender Offer)',
      passed: strongCatalystOk,
      detail:
        newsItems.length > 0
          ? `${catalystLabel} (${newsItems.length} berita 45 hari terakhir): "${newsItems[0].title.slice(0, 88)}..."`
          : 'Belum ditemukan berita akuisisi pengendali / backdoor 45 hari terakhir.',
    },
    {
      label: '2. Ruang Multi-Bagger (Market Cap Awal <= Rp 10 T)',
      passed: smallMidCapOk,
      detail:
        marketCapTrillionIdr !== null
          ? `Market Cap Rp ${marketCapTrillionIdr.toFixed(2)} T (${marketCapTrillionIdr <= 3 ? 'Cangkang ideal ruang lari sangat lebar' : marketCapTrillionIdr <= 10 ? 'Mid-cap masih punya ruang ekspansi' : 'Kapitalisasi sudah besar — sulit naik puluhan kali lipat'}).`
          : 'Data kapitalisasi pasar tidak tersedia di feed publik.',
    },
    {
      label: '3. Barang Terkunci / Insider Tebal (>= 55%)',
      passed: tightFloatOk,
      detail:
        meta.insiderPct !== null
          ? `Kepemilikan pengendali/insider ${meta.insiderPct.toFixed(1)}% (estimasi free float publik ${(100 - meta.insiderPct).toFixed(1)}%).`
          : 'Data kepemilikan pengendali belum tersedia — cek komposisi pemegang saham di IDX/sekuritas.',
    },
    {
      label: '4. Jejak Akumulasi Volume Base (Vol 10H >= 1,45x / CMF >= +0,08)',
      passed: accumVolumeOk,
      detail: `Ekspansi volume 10H vs 60H: ${volExpansionRatio.toFixed(2)}x · CMF20 ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)} · Rata-rata transaksi Rp ${(avgValue20Idr / 1e9).toFixed(1)} M/hari.`,
    },
    {
      label: '5. Struktur Tren Naik Terjaga (Bertahan di Atas EMA20)',
      passed: trendStructureOk,
      detail: `Harga Rp ${last.close.toLocaleString('id-ID')} vs EMA20 Rp ${ema20.toLocaleString('id-ID')} & EMA50 Rp ${ema50.toLocaleString('id-ID')}.`,
    },
    {
      label: '6. Posisi Harga Belum Terlambat (<= +160% dari 52W Low & Anti-Pucuk)',
      passed: earlyEntryWindowOk,
      detail: `Naik +${gainFrom52wLowPct.toFixed(0)}% dari 52W Low (Rp ${low52w.toLocaleString('id-ID')}) · Jarak dari 52W High Rp ${high52w.toLocaleString('id-ID')}: ${drawdownFrom52wHighPct.toFixed(1)}%.`,
    },
  ];

  const score = checks.filter((c) => c.passed).length;

  // --- Phase Classification (Critical so users NEVER buy post-peak euphoria, delisting, or cancelled deals!) ---
  const joinedHeadlines = newsItems
    .slice(0, 3)
    .map((n) => n.title.toLowerCase())
    .join(' | ');
  const isDelistingOrGoPrivate = /\b(delisting|go private|perusahaan tertutup)\b/.test(joinedHeadlines);
  const isCancelledOrDelayed = /\b(batal|dibatalkan|batalkan|tunda|ditunda|menunda|gagal akuisisi|urung)\b/.test(
    joinedHeadlines
  );

  let phase: AcquisitionPhase = 'FASE_AWAL_AKUMULASI';
  let phaseLabel = 'Fase Awal Akumulasi (Zona MGLV Awal)';
  let headline = '';
  let riskWarning = '';

  if (isCancelledOrDelayed) {
    phase = 'DISTRIBUSI_PASCA_PUNCAK';
    phaseLabel = 'Aksi Akuisisi Ditunda / Batal (Waspada)';
    headline = `Berita terbaru mengindikasikan rencana akuisisi/pengambilalihan ditunda atau batal (${drawdownFrom52wHighPct.toFixed(0)}% dari 52W High).`;
    riskWarning =
      'KATALIS TERTUNDA / BATAL: Jangan membeli sebelum ada pengumuman resmi lanjutan di keterbukaan informasi BEI bahwa negosiasi kembali aktif.';
  } else if (isDelistingOrGoPrivate) {
    phase = 'SUDAH_TERLAMBAT_EUFORIA';
    phaseLabel = 'Go Private / Delisting (Bukan Multi-Bagger)';
    headline = `Rencana Go Private / Delisting — ruang kenaikan terbatas di harga tender offer, bukan pola ekspansi multi-bagger.`;
    riskWarning =
      'RISIKO DELISTING: Saham yang akan go private tidak cocok untuk target multi-bagger karena harga tertahan di sekitar harga tender offer & berisiko tidak likuid.';
  } else if (drawdownFrom52wHighPct <= -32 && last.close < ema20) {
    phase = 'DISTRIBUSI_PASCA_PUNCAK';
    phaseLabel = 'Distribusi Pasca-Puncak (Jangan Tangkap Pisau)';
    headline = `Sudah terkoreksi ${drawdownFrom52wHighPct.toFixed(0)}% dari puncak 52W Rp ${high52w.toLocaleString('id-ID')} & di bawah EMA20 — fase euforia sudah lewat.`;
    riskWarning =
      'BAHAYA DISTRIBUSI: Persis seperti MGLV pasca-Rp 17.000. Hindari membeli sebelum harga membentuk base baru & merebut kembali EMA20.';
  } else if (gainFrom52wLowPct > 220) {
    phase = 'SUDAH_TERLAMBAT_EUFORIA';
    phaseLabel = 'Fase Lanjut / Euforia (Sudah Naik >220%)';
    headline = `Katalis ${catalystLabel} aktif, tetapi harga sudah terbang +${gainFrom52wLowPct.toFixed(0)}% dari 52W Low Rp ${low52w.toLocaleString('id-ID')}.`;
    riskWarning =
      'RISIKO PUCUK TINGGI: Harga sudah berlari sangat jauh dari dasar. Hanya untuk kawal posisi lama dengan Trailing Stop EMA20 — jangan kejar all-in!';
  } else if (
    gainFrom52wLowPct <= 95 &&
    drawdownFrom52wHighPct >= -35 &&
    volExpansionRatio >= 0.4 &&
    (marketCapTrillionIdr === null || marketCapTrillionIdr <= 15) &&
    (accumVolumeOk || trendStructureOk)
  ) {
    phase = 'FASE_AWAL_AKUMULASI';
    phaseLabel = 'Fase Awal Akumulasi (Peluang Dini)';
    headline = `${catalystLabel} di area awal (+${gainFrom52wLowPct.toFixed(0)}% dari 52W Low) · Vol 10H ${volExpansionRatio.toFixed(1)}x · CMF ${cmf20 >= 0 ? '+' : ''}${cmf20.toFixed(2)}.`;
    riskWarning =
      'Aksi korporasi bisa batal/tertunda di tengah jalan. Masuk terukur porsi kecil (maks 5–10% modal), verifikasi keterbukaan informasi resmi BEI, dan pasang batas risiko di bawah EMA20/support base.';
  } else {
    phase = 'FASE_KONFIRMASI_TREN';
    phaseLabel = 'Fase Konfirmasi Tren (Breakout Awal)';
    headline = `${catalystLabel} · Naik +${gainFrom52wLowPct.toFixed(0)}% dari dasar 52W · Kawal ketat EMA20 Rp ${ema20.toLocaleString('id-ID')}.`;
    riskWarning =
      'Harga sudah mulai bergerak naik dari base. Jangan kejar saat ARA/hijau tebal — tunggu konsolidasi dekat EMA20 dan wajib pasang Trailing Stop EMA20.';
  }

  const trailingStopEma20 = roundToBeiTick(ema20 * 0.985, 'floor');

  // --- Detektor Berjilid (Pola PANI: Pengendali Besar + Siklus Injeksi Aset + Base-on-Base Mingguan) ---
  const combinedCorpus = `${symbol} ${known?.name ?? longName ?? ''} ${newsItems
    .slice(0, 5)
    .map((n) => n.title)
    .join(' | ')}`;
  const conglomerateGroup = detectConglomerateGroup(combinedCorpus);
  const hasAssetInjectionCycle =
    ASSET_INJECTION_REGEX.test(combinedCorpus) ||
    catalystType === 'BACKDOOR_TRANSFORMASI' ||
    catalystType === 'RIGHTS_ISSUE_STRATEGIS';

  const weeklyMetrics = analyzeWeeklyBaseOnBase(bars, gainFrom52wLowPct, drawdownFrom52wHighPct);
  const tightPaniFloatOk =
    meta.insiderPct !== null
      ? meta.insiderPct >= 60 || (meta.insiderPct >= 50 && (marketCapTrillionIdr ?? 99) <= 10)
      : (marketCapTrillionIdr ?? 99) <= 5;
  const healthyMultiWavePhase =
    !isCancelledOrDelayed &&
    !isDelistingOrGoPrivate &&
    phase !== 'DISTRIBUSI_PASCA_PUNCAK';

  const paniPillars = [
    conglomerateGroup !== null ||
      catalystType === 'BACKDOOR_TRANSFORMASI' ||
      catalystType === 'AKUISISI_PENGENDALI',
    hasAssetInjectionCycle,
    tightPaniFloatOk,
    weeklyMetrics.weeksAboveWeeklyEma20 >= 3 && last.close >= weeklyMetrics.weeklyEma20 * 0.985,
    healthyMultiWavePhase && (accumVolumeOk || trendStructureOk),
  ];
  const paniScore = paniPillars.filter(Boolean).length;

  let multiWaveStage: MultiWaveStage = 'BELUM_BERJILID';
  let multiWaveStageLabel = 'Belum Masuk Pola Berjilid';
  let paniSummary = 'Belum memenuhi struktur berjilid (pengendali besar / injeksi aset / base mingguan).';

  if (healthyMultiWavePhase) {
    if (
      weeklyMetrics.baseOnBaseDetected &&
      paniScore >= 4 &&
      gainFrom52wLowPct >= 140 &&
      hasAssetInjectionCycle
    ) {
      multiWaveStage = 'JILID_3_EKSPANSI_ASET';
      multiWaveStageLabel = 'Jilid 3 · Ekspansi Aset & Base Tinggi';
      paniSummary = `${conglomerateGroup ?? 'Pengendali Aktif'} + siklus injeksi aset bertahan ${weeklyMetrics.weeksAboveWeeklyEma20} minggu di atas EMA20W Rp ${weeklyMetrics.weeklyEma20.toLocaleString('id-ID')} (rentang base ${weeklyMetrics.recentBaseRangePct}%).`;
    } else if (weeklyMetrics.baseOnBaseDetected && paniScore >= 3) {
      multiWaveStage = 'JILID_2_BASE_ON_BASE';
      multiWaveStageLabel = 'Jilid 2 · Base-on-Base Mingguan (Titik Emas)';
      paniSummary = `Pasca-Jilid 1 (+${gainFrom52wLowPct.toFixed(0)}% dr 52W Low), harga konsolidasi sehat ${weeklyMetrics.weeksAboveWeeklyEma20} minggu di atas EMA20W Rp ${weeklyMetrics.weeklyEma20.toLocaleString('id-ID')}${conglomerateGroup ? ` · ${conglomerateGroup}` : ''}${hasAssetInjectionCycle ? ' · Siklus Rights Issue/Injeksi Aset' : ''}.`;
    } else if (
      paniScore >= 3 &&
      (conglomerateGroup !== null ||
        catalystType === 'BACKDOOR_TRANSFORMASI' ||
        (hasAssetInjectionCycle && tightPaniFloatOk))
    ) {
      multiWaveStage = 'JILID_1_PENGENDALI_MASUK';
      multiWaveStageLabel = 'Jilid 1 · Awal Pengendali & Injeksi Aset';
      paniSummary = `${conglomerateGroup ?? catalystLabel}${hasAssetInjectionCycle ? ' + rencana injeksi aset/Rights Issue' : ''} dengan float ketat${meta.insiderPct !== null ? ` (Insider ${meta.insiderPct.toFixed(0)}%)` : ''} — pantau pembentukan base di atas EMA20W Rp ${weeklyMetrics.weeklyEma20.toLocaleString('id-ID')}.`;
    }
  }

  const isMultiWavePaniCandidate = multiWaveStage !== 'BELUM_BERJILID';

  const candles: Candle[] = bars.slice(-90).map((b, idx, arr) => {
    const offset = bars.length - arr.length + idx;
    return {
      date: b.date,
      timestamp: Date.parse(b.date) || Date.now(),
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      ema20: ema20Arr[offset] !== null ? Number(ema20Arr[offset]!.toFixed(2)) : null,
      ema50: ema50Arr[offset] !== null ? Number(ema50Arr[offset]!.toFixed(2)) : null,
      rsi14: null,
    };
  });

  return {
    symbol,
    name: known?.name ?? longName ?? `PT ${symbol} Tbk`,
    sector: known?.sector ?? meta.sector ?? 'Bursa Efek Indonesia',
    lastDate: last.date,
    lastPrice: last.close,
    changePct,
    marketCapTrillionIdr,
    insiderPct: meta.insiderPct,
    peRatio: meta.peRatio,
    pbvRatio: meta.pbvRatio,
    roePct: meta.roePct,
    low52w,
    high52w,
    gainFrom52wLowPct,
    drawdownFrom52wHighPct,
    ema20,
    ema50,
    cmf20,
    volExpansionRatio,
    avgValue20Idr,
    catalystType,
    catalystLabel,
    phase,
    phaseLabel,
    score,
    totalChecks: checks.length,
    checks,
    headline,
    riskWarning,
    trailingStopEma20,
    isMultiWavePaniCandidate,
    multiWaveStage,
    multiWaveStageLabel,
    conglomerateGroup,
    hasAssetInjectionCycle,
    weeklyEma20: weeklyMetrics.weeklyEma20,
    weeksAboveWeeklyEma20: weeklyMetrics.weeksAboveWeeklyEma20,
    baseOnBaseDetected: weeklyMetrics.baseOnBaseDetected,
    paniScore,
    paniSummary,
    newsCount: newsItems.length,
    latestNews: newsItems.slice(0, 4),
    candles,
  };
}

export async function discoverAcquisitionCandidates(
  forceRefresh = false
): Promise<AcquisitionRadarResponse> {
  if (!forceRefresh && acqCache && acqCache.expiresAt > Date.now()) {
    return { ...acqCache.data, cached: true };
  }

  try {
    const [feedResults, session] = await Promise.all([
      Promise.all(ACQ_DISCOVERY_QUERIES.map((q) => fetchGoogleNewsFeed(q))),
      getYahooCrumbSession(),
    ]);

    const tickerNewsMap = new Map<
      string,
      {
        items: AcquisitionNewsItem[];
        primaryType: CorporateCatalystType;
        primaryLabel: string;
        bestWeight: number;
      }
    >();

    const seenTitles = new Set<string>();
    for (const feed of feedResults) {
      for (const item of feed) {
        const key = item.title.toLowerCase().slice(0, 70);
        if (seenTitles.has(key)) continue;
        seenTitles.add(key);

        const tickers = extractIdxTickersFromHeadline(item.title);
        if (tickers.length === 0) continue;

        const { matched, primaryType, primaryLabel } = matchCatalysts(item.title);
        if (matched.length === 0) continue;

        const weight =
          primaryType === 'BACKDOOR_TRANSFORMASI'
            ? 4
            : primaryType === 'AKUISISI_PENGENDALI' || primaryType === 'TENDER_OFFER_NEGOSIASI'
              ? 3
              : 2;

        for (const sym of tickers) {
          const entry = tickerNewsMap.get(sym) ?? {
            items: [],
            primaryType,
            primaryLabel,
            bestWeight: weight,
          };
          entry.items.push({
            title: item.title,
            source: item.source,
            publishedAt: item.publishedAt,
            link: item.link,
            matchedCatalysts: matched,
          });
          if (weight > entry.bestWeight) {
            entry.bestWeight = weight;
            entry.primaryType = primaryType;
            entry.primaryLabel = primaryLabel;
          }
          tickerNewsMap.set(sym, entry);
        }
      }
    }

    // Prioritize top 20 tickers by news frequency & catalyst strength to keep scan fast
    const topTickers = Array.from(tickerNewsMap.entries())
      .sort((a, b) => {
        if (b[1].bestWeight !== a[1].bestWeight) return b[1].bestWeight - a[1].bestWeight;
        return b[1].items.length - a[1].items.length;
      })
      .slice(0, 20);

    const candidates: AcquisitionCandidate[] = [];
    for (let i = 0; i < topTickers.length; i += 10) {
      const batch = topTickers.slice(i, i + 10);
      const settled = await Promise.all(
        batch.map(async ([symbol, newsData]) => {
          const [daily, meta] = await Promise.all([
            fetchYahoo1yDaily(symbol),
            fetchYahooCompanyMeta(symbol, session),
          ]);
          if (!daily || daily.bars.length < 20) return null;

          // Sort news newest first
          newsData.items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
          return evaluateAcquisitionCandidate(
            symbol,
            daily.bars,
            daily.longName,
            meta,
            newsData.items,
            newsData.primaryType,
            newsData.primaryLabel
          );
        })
      );
      for (const c of settled) {
        if (c) candidates.push(c);
      }
    }

    const phaseRank: Record<AcquisitionPhase, number> = {
      FASE_AWAL_AKUMULASI: 4,
      FASE_KONFIRMASI_TREN: 3,
      SUDAH_TERLAMBAT_EUFORIA: 2,
      DISTRIBUSI_PASCA_PUNCAK: 1,
    };

    candidates.sort((a, b) => {
      const pDiff = phaseRank[b.phase] - phaseRank[a.phase];
      if (pDiff !== 0) return pDiff;
      if (b.paniScore !== a.paniScore) return b.paniScore - a.paniScore;
      if (b.score !== a.score) return b.score - a.score;
      return b.volExpansionRatio - a.volExpansionRatio;
    });

    const response: AcquisitionRadarResponse = {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      provider: 'Google News ID (Keterbukaan/Korporasi BEI) + Yahoo Finance 1Y & Ownership',
      summary: {
        totalDetected: candidates.length,
        earlyPhaseCount: candidates.filter((c) => c.phase === 'FASE_AWAL_AKUMULASI').length,
        confirmationPhaseCount: candidates.filter((c) => c.phase === 'FASE_KONFIRMASI_TREN').length,
        lateOrDistributionCount: candidates.filter(
          (c) =>
            c.phase === 'SUDAH_TERLAMBAT_EUFORIA' || c.phase === 'DISTRIBUSI_PASCA_PUNCAK'
        ).length,
        multiWavePaniCount: candidates.filter((c) => c.isMultiWavePaniCandidate).length,
      },
      candidates,
    };

    if (candidates.length > 0) {
      acqCache = { data: response, expiresAt: Date.now() + ACQ_CACHE_TTL_MS };
      lkgAcqCache = response;
    }

    return response;
  } catch {
    if (lkgAcqCache) {
      return { ...lkgAcqCache, cached: true, stale: true };
    }
    return {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: true,
      provider: 'Google News ID + Yahoo Finance',
      summary: {
        totalDetected: 0,
        earlyPhaseCount: 0,
        confirmationPhaseCount: 0,
        lateOrDistributionCount: 0,
        multiWavePaniCount: 0,
      },
      candidates: [],
    };
  }
}

export async function auditSingleAcquisitionCandidate(
  rawSymbol: string
): Promise<AcquisitionCandidate> {
  const symbol = normalizeIdxSymbol(rawSymbol);
  if (!symbol) {
    throw new Error('Kode saham IDX tidak valid. Masukkan 4 huruf (contoh: MGLV, PANI, PACK).');
  }

  const [daily, session, specificFeed] = await Promise.all([
    fetchYahoo1yDaily(symbol),
    getYahooCrumbSession(),
    fetchGoogleNewsFeed(
      `"${symbol}" ("akuisisi" OR "pengendali" OR "backdoor" OR "tender offer" OR "rights issue" OR "injeksi aset" OR "ganti nama") saham BEI when:180d`
    ),
  ]);

  if (!daily || daily.bars.length < 20) {
    throw new Error(`Data historis 1 tahun untuk saham ${symbol} tidak ditemukan di BEI.`);
  }

  const meta = await fetchYahooCompanyMeta(symbol, session);

  const newsItems: AcquisitionNewsItem[] = [];
  let primaryType: CorporateCatalystType = 'RUMOR_KORPORASI';
  let primaryLabel = 'Belum Ada Berita Akuisisi / Backdoor';
  let bestWeight = 0;

  for (const item of specificFeed) {
    if (!item.title.toUpperCase().includes(symbol)) continue;
    const { matched, primaryType: pt, primaryLabel: pl } = matchCatalysts(item.title);
    const weight =
      pt === 'BACKDOOR_TRANSFORMASI'
        ? 4
        : pt === 'AKUISISI_PENGENDALI' || pt === 'TENDER_OFFER_NEGOSIASI'
          ? 3
          : matched.length > 0
            ? 2
            : 1;
    if (weight > bestWeight) {
      bestWeight = weight;
      primaryType = pt;
      primaryLabel = pl;
    }
    newsItems.push({
      title: item.title,
      source: item.source,
      publishedAt: item.publishedAt,
      link: item.link,
      matchedCatalysts: matched.length > 0 ? matched : ['Berita Korporasi'],
    });
  }

  newsItems.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

  return evaluateAcquisitionCandidate(
    symbol,
    daily.bars,
    daily.longName,
    meta,
    newsItems,
    primaryType,
    primaryLabel
  );
}
