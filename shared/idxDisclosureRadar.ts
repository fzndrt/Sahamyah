import type {
  DisclosureCatalystItem,
  DisclosureCategory,
  DisclosureRadarResponse,
  DisclosureVerdict,
  UseOfProceedsClass,
} from './idxTypes.ts';
import { IDX_SYMBOL_MAP } from './idxUniverse.ts';

interface RawFeedEntry {
  title: string;
  link: string;
  publishedAt: string;
  source: string;
  directArticleUrl: boolean;
}

interface MarketSnapshot {
  longName: string | null;
  sector: string | null;
  lastDate: string;
  lastPrice: number;
  changePct: number;
  ret5dPct: number;
  avgValue20Idr: number;
  marketCapIdr: number | null;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const DISCLOSURE_CACHE_TTL_MS = 4 * 60 * 1000;
let disclosureCache: { data: DisclosureRadarResponse; expiresAt: number } | null = null;
let lkgDisclosureCache: DisclosureRadarResponse | null = null;
let crumbCache: { cookie: string; crumb: string; expiresAt: number } | null = null;

const TICKER_STOPWORDS = new Set([
  'IHSG', 'BUMN', 'LQ45', 'IDX3', 'MSCI', 'FTSE', 'ESOP', 'MSOP', 'RUPS', 'KSEI', 'KPEI',
  'OJK', 'BEI', 'HOLD', 'SELL', 'JUAL', 'BELI', 'DANA', 'BARU', 'CARA', 'INFO', 'YANG',
  'AKAN', 'SIAP', 'DARI', 'PADA', 'JADI', 'BISA', 'ATAU', 'KINI', 'LAGI', 'HARI', 'CNBC',
  'MASA', 'TIGA', 'LIMA', 'ENAM', 'SATU', 'LIST', 'DATA', 'NEWS', 'FREE', 'LOCK', 'REAL',
  'OPEN', 'HIGH', 'CORP', 'GRUP', 'ASET', 'LABA', 'RUGI', 'NAIK', 'REIT', 'BOND', 'DEBT',
  'CASH', 'TECH', 'ASIA', 'INDO', 'YOY', 'QOQ', 'PPJB', 'CSPA', 'MOUS', 'SPPA', 'HMET',
  'PMTH', 'RP10', 'RP20', 'RP50', 'IDR0', 'USDT', 'BANK', 'SAHA', 'EMIT', 'PASAR', 'BIRO',
  'KRL', 'BBM', 'UMKM', 'NATU', 'RDG', 'HSC', 'IPO', 'ARA', 'ARB', 'UMA', 'PEFINDO',
]);

// Administrative / routine noise that almost never drives stock prices up
const ROUTINE_NOISE_REGEX =
  /laporan\s+bulanan\s+registrasi|jadwal\s+rups|hasil\s+rups|pengunduran\s+diri\s+(?:direksi|komisaris)|perubahan\s+susunan\s+(?:direksi|komisaris|pengurus)|paparan\s+publik\s+rutin|public\s+expose\s+rutin|kepatuhan\s+regulasi|keamanan\s+siber|dugaan\s+konflik|delisting\s+vs\s+ipo|tanggapan\s+bei|perjalanan\s+krl|tarif\s+tol|bi\s+rate|kartu\s+kredit|tukar\s+uang/i;

const DISCLOSURE_GOOGLE_QUERIES = [
  '("keterbukaan informasi" OR "transaksi material") ("kontrak baru" OR "akuisisi" OR "triliun" OR "miliar" OR "injeksi") saham BEI when:10d',
  '("kontrak baru" OR "menang tender" OR "proyek baru") ("miliar" OR "triliun" OR "juta dolar" OR "US$") saham Tbk BEI when:10d',
  '("rights issue" OR "PMHMETD" OR "HMETD" OR "prospektus") ("harga pelaksanaan" OR "dilusi" OR "rasio" OR "cum date" OR "pembeli siaga") saham BEI when:10d',
  '("PMTHMETD" OR "private placement" OR "tanpa hak memesan efek" OR "investor strategis") ("harga pelaksanaan" OR "RUPSLB" OR "ekuitas" OR "miliar" OR "triliun") saham BEI when:7d',
  '("stock split" OR "saham bonus" OR "dividen interim" OR "dividen jumbo" OR "borong saham" OR "spin-off" OR "masuk indeks MSCI" OR "masuk indeks FTSE") saham Tbk BEI when:7d',
  '("reverse stock" OR "delisting" OR "PKPU" OR "pailit" OR "suspensi" OR "gagal bayar") saham Tbk BEI when:7d',
  '("tender offer" OR "penawaran tender wajib" OR "tender offer sukarela" OR "buyback") ("Rp" OR "per saham" OR "miliar" OR "triliun") saham BEI when:10d',
  '("ubah KBLI" OR "perubahan KBLI" OR "tambah KBLI" OR "transformasi bisnis" OR "lini usaha baru" OR "backdoor listing") saham Tbk BEI when:14d',
  'site:emitennews.com ("kontrak" OR "buyback" OR "tender offer" OR "rights issue" OR "PMHMETD" OR "PMTHMETD" OR "private placement" OR "stock split" OR "borong saham" OR "akuisisi" OR "KBLI" OR "suspensi") when:7d',
];

const COUNTERPARTY_RULES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(danantara|pertamina|pln|telkom|mind\s+id|bumn)\b/i, label: 'BUMN / Danantara' },
  { pattern: /\b(aguan|agung\s+sedayu|salim|anthoni\s+salim)\b/i, label: 'Grup Agung Sedayu / Salim' },
  { pattern: /\b(prajogo|barito|chandra\s+asri|petrindo)\b/i, label: 'Grup Barito (Prajogo)' },
  { pattern: /\b(happy\s+hapsoro|hapsoro|rukun\s+raharja)\b/i, label: 'Grup Happy Hapsoro' },
  { pattern: /\b(boy\s+thohir|adaro|alamtri|saratoga)\b/i, label: 'Grup Boy Thohir / Saratoga' },
  { pattern: /\b(sinar\s+mas|djarum|bakrie|lippo|astra|indika|emtek)\b/i, label: 'Grup Konglomerasi Nasional' },
  { pattern: /\b(kasikorn|mitsubishi|sumitomo|mufg|temasek|gic|kookmin|posco|china|jepang|korea|singapura|uea|abu\s+dhabi|asing)\b/i, label: 'Investor / Institusi Global' },
];

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#8217;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&ndash;|&mdash;|–|—/g, '-')
    .replace(/&#\d+;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssEntries(xml: string, defaultSource: string, directArticleUrl: boolean): RawFeedEntry[] {
  const out: RawFeedEntry[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const block = m[1];
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? '';
    const linkRaw = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? '';
    const pubRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? '';
    const srcRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? '';

    const fullTitle = decodeXmlEntities(titleRaw);
    if (!fullTitle) continue;
    const splitSource = fullTitle.includes(' - ') ? fullTitle.split(' - ').pop()?.trim() : '';
    const cleanTitle = fullTitle.includes(' - ')
      ? fullTitle.slice(0, fullTitle.lastIndexOf(' - ')).trim()
      : fullTitle;

    let publishedAt = '';
    if (pubRaw) {
      const parsed = new Date(decodeXmlEntities(pubRaw));
      if (!Number.isNaN(parsed.getTime())) publishedAt = parsed.toISOString();
    }

    const link = decodeXmlEntities(linkRaw);
    out.push({
      title: cleanTitle,
      link: /^https?:\/\//i.test(link) ? link : '',
      publishedAt,
      source: decodeXmlEntities(srcRaw) || splitSource || defaultSource,
      directArticleUrl,
    });
  }
  return out;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 5000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': UA,
        Accept: 'application/rss+xml,application/xml,text/html,application/json,*/*',
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchEmitenNewsHomepageEntries(): Promise<RawFeedEntry[]> {
  const html = await fetchTextWithTimeout('https://emitennews.com/', 5500);
  if (!html) return [];
  const out: RawFeedEntry[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/href="(https:\/\/emitennews\.com\/news\/[^"]+)"/gi)) {
    const link = m[1];
    if (seen.has(link)) continue;
    seen.add(link);
    const slug = link.split('/news/')[1]?.replace(/[-_]+/g, ' ').trim() ?? '';
    if (slug.length < 15) continue;
    out.push({
      title: slug.charAt(0).toUpperCase() + slug.slice(1),
      link,
      publishedAt: new Date().toISOString(),
      source: 'EmitenNews.com',
      directArticleUrl: true,
    });
    if (out.length >= 25) break;
  }
  return out;
}

async function fetchCleanArticleBody(url: string): Promise<string> {
  if (!url || url.includes('news.google.com')) return '';
  const html = await fetchTextWithTimeout(url, 4500);
  if (!html) return '';
  const paragraphs: string[] = [];
  for (const m of html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)) {
    const clean = decodeXmlEntities(m[1].replace(/<[^>]+>/g, ' '));
    if (clean.length < 40) continue;
    if (/independent market research|haluan media group|baca juga|scroll to continue/i.test(clean)) {
      continue;
    }
    paragraphs.push(clean);
    if (paragraphs.length >= 10) break;
  }
  return paragraphs.join(' ');
}

function extractCandidateTickers(text: string): string[] {
  // Split subject clause before counterparty prepositions ("dari PTBA", "dengan XXX", "kepada YYY")
  // so a subcontractor's contract is attributed to the recipient, not the client.
  const subjectClause = text.split(/\s+(?:dari|dengan|kepada|oleh)\s+/i)[0] ?? text;

  // Pattern 1: Explicit parenthesized 4-letter ticker like "(WEGE)" or "(BREN)".
  // When present in the subject clause, trust it exclusively (avoids "WIKA Gedung (WEGE)" bleeding into WIKA).
  const subjectParen = new Set<string>();
  for (const m of subjectClause.matchAll(/\(([A-Z]{4})\)/g)) {
    const code = m[1];
    if (!TICKER_STOPWORDS.has(code)) subjectParen.add(code);
  }
  if (subjectParen.size > 0) return Array.from(subjectParen);

  const anyParen = new Set<string>();
  for (const m of text.matchAll(/\(([A-Z]{4})\)/g)) {
    const code = m[1];
    if (!TICKER_STOPWORDS.has(code)) anyParen.add(code);
  }
  if (anyParen.size > 0) return Array.from(anyParen).slice(0, 1);

  const found = new Set<string>();
  // Pattern 2: "Saham XXXX" / "Emiten XXXX" in subject clause
  for (const m of subjectClause.matchAll(/\b(?:saham|emiten|kode|ticker)\s+([A-Z]{4})\b/gi)) {
    const code = m[1];
    if (code === code.toUpperCase() && !TICKER_STOPWORDS.has(code)) found.add(code);
  }
  // Pattern 3: Leading uppercase 4-letter ticker at start of headline ("DEWA Kantongi...", "SMCB Tawarkan...")
  const lead = subjectClause.match(/^([A-Z]{4})\b/);
  if (lead && !TICKER_STOPWORDS.has(lead[1])) {
    found.add(lead[1]);
  }
  // Pattern 4: Standalone uppercase 4-letter word matching known IDX universe in subject clause
  if (found.size === 0) {
    for (const m of subjectClause.matchAll(/\b([A-Z]{4})\b/g)) {
      const code = m[1];
      if (TICKER_STOPWORDS.has(code)) continue;
      if (IDX_SYMBOL_MAP.has(code)) {
        found.add(code);
      }
    }
  }
  return Array.from(found).slice(0, 2);
}

function classifyDisclosureCategory(text: string): {
  category: DisclosureCategory;
  label: string;
  baseWeight: number;
} | null {
  const isUnsuspend = /\b(buka(?:\s+kembali)?|cabut|pencabutan|lepas)\s+(?:suspensi|gembok)/i.test(text);
  if (
    /reverse\s+stock|penggabungan\s+saham|\bpkpu\b|pailit|gagal\s+bayar|default\s+obligasi|terancam\s+delisting|potensi\s+delisting/i.test(
      text
    ) ||
    (!isUnsuspend && /suspensi\s+saham|digembok\s+bei|lanjutkan\s+suspensi|hentikan\s+sementara/i.test(text))
  ) {
    return {
      category: 'RISIKO_DILUSI_KORPORASI',
      label: 'Bahaya Korporasi / Suspensi / PKPU / Reverse Split',
      baseWeight: 48,
    };
  }
  if (/rights\s+issue|pmhmetd|pmthmetd|hmetd|private\s+placement|tanpa\s+hak\s+memesan\s+efek|inbreng|injeksi\s+aset/i.test(text)) {
    const isPrivatePlacement = /pmthmetd|private\s+placement|tanpa\s+hak\s+memesan\s+efek/i.test(text);
    const hasSpecificTerms = /harga\s+(?:pelaksanaan|tebus|ri)|dilusi|rasio|prospektus|cum\s+date|rupslb|rp\.?\s*\d+/i.test(
      text
    );
    return {
      category: 'RIGHTS_ISSUE_EKSPANSI',
      label: isPrivatePlacement ? 'Private Placement (PMTHMETD)' : 'Rights Issue / PMHMETD',
      baseWeight: hasSpecificTerms ? 47 : 42,
    };
  }
  if (/tender\s+offer|penawaran\s+tender\s+wajib|\bmto\b/i.test(text)) {
    return { category: 'MTO_TENDER_OFFER', label: 'MTO / Tender Offer', baseWeight: 43 };
  }
  if (/buyback|pembelian\s+kembali\s+saham/i.test(text)) {
    return { category: 'BUYBACK_SAHAM', label: 'Buyback Saham', baseWeight: 38 };
  }
  if (/kontrak\s+baru|menang\s+tender|raih\s+kontrak|transaksi\s+material|proyek\s+baru|kerja\s+sama\s+strategis|teken\s+(?:kontrak|mou|kesepakatan)/i.test(text)) {
    return {
      category: 'KONTRAK_TRANSAKSI_MATERIAL',
      label: 'Kontrak Baru / Transaksi Material',
      baseWeight: 44,
    };
  }
  if (/stock\s+split|pemecahan\s+nilai\s+nominal|saham\s+bonus|spin[\s-]?off|ipo\s+anak\s+usaha|masuk\s+indeks\s+(?:msci|ftse|lq45|idx30)/i.test(text)) {
    return {
      category: 'DIVIDEN_LABA_LONJAK',
      label: 'Stock Split / Saham Bonus / Indeks / Spin-Off',
      baseWeight: 43,
    };
  }
  if (
    !/(?:investor\s+asing|asing\s+borong|net\s+buy\s+asing|dana\s+asing|ihsg\s+(?:naik|turun|menguat|melemah))/i.test(text) &&
    (/(?:pengendali|direksi|direktur|komisaris|bos|founder|pendiri|pemegang\s+saham\s+utama|petinggi|manajemen).{0,45}(?:borong|serok|beli|tambah\s+kepemilikan|akumulasi)\s+saham|tambah\s+kepemilikan\s+saham/i.test(text) ||
      /(?:borong|serok)\s+saham.{0,45}(?:pengendali|direksi|direktur|komisaris|bos|founder|pendiri)/i.test(text))
  ) {
    return {
      category: 'AKUISISI_INVESTOR_STRATEGIS',
      label: 'Pengendali / Direksi Borong Saham',
      baseWeight: 43,
    };
  }
  if (/ubah\s+kbli|perubahan\s+kbli|tambah\s+kbli|ekspansi\s+kbli|pivot\s+(?:bisnis|usaha)|transformasi\s+bisnis|lini\s+usaha\s+baru|banting\s+setir|backdoor\s+listing/i.test(text)) {
    return {
      category: 'AKUISISI_INVESTOR_STRATEGIS',
      label: 'Pivot Sektor / Ubah KBLI / Backdoor',
      baseWeight: 46,
    };
  }
  if (/akuisisi|pengendali\s+baru|caplok|investor\s+(?:baru|strategis)|ambil\s+alih|cspa|keluar\s+(?:dari\s+)?fca|ekuitas\s+positif/i.test(text)) {
    return {
      category: 'AKUISISI_INVESTOR_STRATEGIS',
      label: 'Akuisisi / Investor Strategis',
      baseWeight: 42,
    };
  }
  if (/laba\s+(?:melonjak|naik|meroket)\s+(?:[5-9]\d|\d{3,})%|dividen\s+(?:jumbo|perdana|final|interim)/i.test(text)) {
    return {
      category: 'DIVIDEN_LABA_LONJAK',
      label: 'Lonjakan Laba / Dividen Jumbo',
      baseWeight: 36,
    };
  }
  return null;
}

function parseIndoNumber(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  // Handle Indonesian decimal comma like "6,21" or thousand dots like "1.200"
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) {
    const normalized = s.replace(/\./g, '').replace(',', '.');
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
  }
  const normalized = s.replace(',', '.');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

function extractTransactionValueIdr(
  text: string,
  usdIdrRate: number
): { valueIdr: number | null; textLabel: string | null } {
  const candidates: Array<{ valueIdr: number; label: string }> = [];

  // Rupiah with unit (triliun / miliar / juta)
  const rpUnitRe =
    /\bRp\.?\s*([\d.,]+)\s*(triliun|t\b|miliar|milyar|m\b|juta)\b(?!\s*(?:lembar|saham))/gi;
  for (const m of text.matchAll(rpUnitRe)) {
    const num = parseIndoNumber(m[1]);
    if (!num || num <= 0) continue;
    const unit = m[2].toLowerCase();
    let mult = 1;
    let unitNice = '';
    if (unit === 'triliun' || unit === 't') {
      mult = 1e12;
      unitNice = 'T';
    } else if (unit === 'miliar' || unit === 'milyar' || unit === 'm') {
      mult = 1e9;
      unitNice = 'M';
    } else if (unit === 'juta') {
      mult = 1e6;
      unitNice = 'Jt';
    }
    const idr = num * mult;
    // Ignore tiny per-share or trivial amounts < Rp 5 miliar
    if (idr >= 5e9 && idr <= 500e12) {
      candidates.push({
        valueIdr: Math.round(idr),
        label: `Rp ${num.toLocaleString('id-ID', { maximumFractionDigits: 2 })} ${unitNice}`,
      });
    }
  }

  // USD with unit (miliar / juta / billion / million)
  const usdRe =
    /\b(?:US\$|USD|\$)\s*([\d.,]+)\s*(miliar|milyar|billion|juta|million)\b/gi;
  for (const m of text.matchAll(usdRe)) {
    const num = parseIndoNumber(m[1]);
    if (!num || num <= 0) continue;
    const unit = m[2].toLowerCase();
    const mult =
      unit === 'miliar' || unit === 'milyar' || unit === 'billion' ? 1e9 : 1e6;
    const idr = num * mult * usdIdrRate;
    if (idr >= 5e9 && idr <= 500e12) {
      const rpBillion = idr / 1e9;
      const label =
        rpBillion >= 1000
          ? `US$ ${num}${mult === 1e9 ? 'M' : 'Jt'} (~Rp ${(rpBillion / 1000).toFixed(2)} T)`
          : `US$ ${num}${mult === 1e9 ? 'M' : 'Jt'} (~Rp ${rpBillion.toFixed(0)} M)`;
      candidates.push({ valueIdr: Math.round(idr), label });
    }
  }

  if (candidates.length === 0) return { valueIdr: null, textLabel: null };
  // Prefer the first meaningful transaction value mentioned (usually the headline/lead disclosure value)
  return { valueIdr: candidates[0].valueIdr, textLabel: candidates[0].label };
}

function classifyUseOfProceeds(
  text: string,
  category: DisclosureCategory
): { code: UseOfProceedsClass; label: string } {
  if (category !== 'RIGHTS_ISSUE_EKSPANSI' && !/penggunaan\s+dana|rights\s+issue|pmhmetd|pmthmetd/i.test(text)) {
    return { code: 'TIDAK_RELEVAN', label: 'Bukan Rights Issue' };
  }
  const hasExpansion =
    /ekspansi|akuisisi|injeksi\s+aset|inbreng|belanja\s+modal|capex|bangun\s+(?:pabrik|proyek|pembangkit|data\s+center)|lahan|tambang|setor\s+saham|pengembangan\s+bisnis|kapal|investasi\s+strategis/i.test(
      text
    );
  const hasDebtWorkingCap =
    /bayar\s+(?:utang|pinjaman)|pembayaran\s+(?:utang|pinjaman)|pelunasan\s+(?:utang|pinjaman)|melunasi\s+(?:utang|pinjaman)|pinjaman\s+perpetual|refinancing|modal\s+kerja\s+rutin|kebutuhan\s+operasional|kejar\s+free\s+float/i.test(
      text
    );

  if (hasExpansion && !hasDebtWorkingCap) {
    return { code: 'EKSPANSI_PRODUKTIF', label: 'Ekspansi / Akuisisi Aset Produktif (Positif)' };
  }
  if (hasDebtWorkingCap && !hasExpansion) {
    return { code: 'UTANG_MODAL_KERJA', label: 'Bayar Utang / Pinjaman / Modal Kerja Rutin (Negatif)' };
  }
  if (hasExpansion && hasDebtWorkingCap) {
    return { code: 'CAMPURAN', label: 'Campuran (Ekspansi + Bayar Pinjaman/Modal Kerja)' };
  }
  return { code: 'CAMPURAN', label: 'Perlu Cek Prospektus Penggunaan Dana' };
}

function extractExerciseOrTenderPrice(text: string, lastPrice: number): number | null {
  const patterns = [
    /(?:harga\s+(?:penawaran|tender|pelaksanaan|buyback|eksekusi|tebus|konversi|ri|private\s+placement|pmthmetd|pmhmetd)|tawarkan\s+buyback|tender\s+offer(?:\s+di\s+harga)?|maksimal|dipatok(?:\s+di)?|ditetapkan(?:\s+di)?)\s*(?:sebesar\s*)?(?:di\s*)?Rp\.?\s*([\d.,]+)(?!\s*(?:triliun|t\b|miliar|milyar|m\b|juta))(?:\s*(?:per\s+saham|\/\s*saham|per\s+lembar))?/i,
    /Rp\.?\s*([\d.,]+)\s*(?:per\s+saham|\/\s*saham|per\s+lembar)/i,
    /\bharga\s*(?:di\s*)?Rp\.?\s*([\d.,]+)(?!\s*(?:triliun|t\b|miliar|milyar|m\b|juta))\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (!m) continue;
    const raw = m[1].replace(/\./g, '').replace(',', '.');
    const price = Math.round(Number(raw));
    if (
      Number.isFinite(price) &&
      price >= 50 &&
      price <= 200_000 &&
      lastPrice > 0 &&
      price >= lastPrice * 0.08 &&
      price <= lastPrice * 4.5
    ) {
      return price;
    }
  }
  return null;
}

function extractDilutionPct(text: string): number | null {
  // 1. Explicit percentage near "dilusi" / "terdilusi"
  const explicitRe =
    /(?:dilusi|terdilusi)(?:\s+(?:kepemilikan|saham|maksimal|maksimum|hingga|mencapai|sebesar|sekitar)){0,4}\s*([\d.,]+)\s*%/i;
  const mExplicit = text.match(explicitRe);
  if (mExplicit) {
    const pct = parseIndoNumber(mExplicit[1]);
    if (pct !== null && pct >= 5 && pct <= 99.5) {
      return Number(pct.toFixed(1));
    }
  }
  // 2. Implied dilution from HMETD ratio, e.g. "rasio 627:1.000" or "setiap 627 saham ... 1.000 HMETD"
  const ratioPatterns = [
    /rasio(?:\s+hmetd)?\s*([\d.,]+)\s*:\s*([\d.,]+)/i,
    /setiap\s+([\d.,]+)\s+saham\s+(?:lama\s+)?(?:berhak|mendapat)[^\d]{0,40}([\d.,]+)\s*(?:hmetd|saham\s+baru)/i,
  ];
  for (const re of ratioPatterns) {
    const m = text.match(re);
    if (!m) continue;
    const oldShares = parseIndoNumber(m[1]);
    const newShares = parseIndoNumber(m[2]);
    if (oldShares && newShares && oldShares > 0 && newShares > 0) {
      const implied = (newShares / (oldShares + newShares)) * 100;
      if (implied >= 5 && implied <= 99.5) {
        return Number(implied.toFixed(1));
      }
    }
  }
  return null;
}

function detectCounterparty(text: string): string | null {
  for (const rule of COUNTERPARTY_RULES) {
    if (rule.pattern.test(text)) return rule.label;
  }
  return null;
}

async function getYahooCrumb(): Promise<{ cookie: string; crumb: string } | null> {
  if (crumbCache && crumbCache.expiresAt > Date.now()) {
    return { cookie: crumbCache.cookie, crumb: crumbCache.crumb };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const cRes = await fetch('https://fc.yahoo.com', {
      signal: controller.signal,
      headers: { 'User-Agent': UA },
    });
    const setCookies =
      typeof cRes.headers.getSetCookie === 'function' ? cRes.headers.getSetCookie() : [];
    const cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
    if (!cookie) return null;
    const crumbRes = await fetch('https://query2.finance.yahoo.com/v1/test/getcrumb', {
      signal: controller.signal,
      headers: { 'User-Agent': UA, Cookie: cookie },
    });
    if (!crumbRes.ok) return null;
    const crumb = (await crumbRes.text()).trim();
    if (!crumb) return null;
    crumbCache = { cookie, crumb, expiresAt: Date.now() + 20 * 60 * 1000 };
    return { cookie, crumb };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchMarketSnapshot(
  symbol: string,
  session: { cookie: string; crumb: string } | null
): Promise<MarketSnapshot | null> {
  const chartText = await fetchTextWithTimeout(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}.JK?range=3mo&interval=1d&includePrePost=false`,
    5000
  );
  if (!chartText) return null;
  try {
    const json = JSON.parse(chartText) as {
      chart?: {
        result?: Array<{
          meta?: { longName?: string; shortName?: string };
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };
    const r = json.chart?.result?.[0];
    const ts = r?.timestamp ?? [];
    const closes = r?.indicators?.quote?.[0]?.close ?? [];
    const vols = r?.indicators?.quote?.[0]?.volume ?? [];
    const bars: Array<{ date: string; close: number; volume: number }> = [];
    for (let i = 0; i < ts.length; i++) {
      const c = closes[i];
      if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) continue;
      const v = typeof vols[i] === 'number' && Number.isFinite(vols[i]) && vols[i]! > 0 ? vols[i]! : 0;
      const d = new Date((ts[i] + 7 * 3600) * 1000).toISOString().slice(0, 10);
      bars.push({ date: d, close: c, volume: v });
    }
    if (bars.length < 6) return null;
    const last = bars[bars.length - 1];
    const prev = bars[bars.length - 2];
    const prev5 = bars[Math.max(0, bars.length - 6)];
    const changePct = prev.close > 0 ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;
    const ret5dPct = prev5.close > 0 ? Number((((last.close - prev5.close) / prev5.close) * 100).toFixed(1)) : 0;
    const recent20 = bars.slice(-20);
    const avgValue20Idr = Math.round(
      recent20.reduce((s, b) => s + b.close * b.volume, 0) / Math.max(1, recent20.length)
    );

    let marketCapIdr: number | null = null;
    let sector: string | null = null;
    if (session) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        const sRes = await fetch(
          `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}.JK?modules=assetProfile,summaryDetail&crumb=${encodeURIComponent(session.crumb)}`,
          {
            signal: controller.signal,
            headers: { 'User-Agent': UA, Cookie: session.cookie, Accept: 'application/json' },
          }
        );
        clearTimeout(timer);
        if (sRes.ok) {
          const sJson = (await sRes.json()) as {
            quoteSummary?: {
              result?: Array<{
                assetProfile?: { sector?: string };
                summaryDetail?: { marketCap?: { raw?: number } };
              }>;
            };
          };
          const sr = sJson.quoteSummary?.result?.[0];
          const mcap = sr?.summaryDetail?.marketCap?.raw;
          if (typeof mcap === 'number' && Number.isFinite(mcap) && mcap > 0) {
            marketCapIdr = mcap;
          }
          sector = sr?.assetProfile?.sector ?? null;
        }
      } catch {
        // optional metadata
      }
    }

    return {
      longName: r?.meta?.longName ?? r?.meta?.shortName ?? null,
      sector,
      lastDate: last.date,
      lastPrice: last.close,
      changePct,
      ret5dPct,
      avgValue20Idr,
      marketCapIdr,
    };
  } catch {
    return null;
  }
}

async function fetchLiveUsdIdrRate(): Promise<number> {
  const txt = await fetchTextWithTimeout(
    'https://query1.finance.yahoo.com/v8/finance/chart/USDIDR=X?range=5d&interval=1d',
    4000
  );
  if (!txt) return 16_300;
  try {
    const json = JSON.parse(txt) as {
      chart?: {
        result?: Array<{
          meta?: { regularMarketPrice?: number };
          indicators?: { quote?: Array<{ close?: Array<number | null> }> };
        }>;
      };
    };
    const r = json.chart?.result?.[0];
    const mp = r?.meta?.regularMarketPrice;
    if (typeof mp === 'number' && Number.isFinite(mp) && mp > 10_000 && mp < 25_000) {
      return Math.round(mp);
    }
    const closes = (r?.indicators?.quote?.[0]?.close ?? []).filter(
      (n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 10_000
    );
    if (closes.length > 0) return Math.round(closes[closes.length - 1]);
  } catch {
    // fallback
  }
  return 16_300;
}

export async function scanDisclosureImpactRadar(
  forceRefresh = false
): Promise<DisclosureRadarResponse> {
  if (!forceRefresh && disclosureCache && disclosureCache.expiresAt > Date.now()) {
    return { ...disclosureCache.data, cached: true };
  }

  try {
    const [googleFeeds, emitenHome, idxRssRaw, cnbcRssRaw, usdIdrRate, session] = await Promise.all([
      Promise.all(
        DISCLOSURE_GOOGLE_QUERIES.map(async (q) => {
          const xml = await fetchTextWithTimeout(
            `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=id&gl=ID&ceid=ID:id`,
            5500
          );
          return xml ? parseRssEntries(xml, 'Keterbukaan BEI', false) : [];
        })
      ),
      fetchEmitenNewsHomepageEntries(),
      fetchTextWithTimeout('https://www.idxchannel.com/rss', 5000),
      fetchTextWithTimeout('https://www.cnbcindonesia.com/market/rss', 5000),
      fetchLiveUsdIdrRate(),
      getYahooCrumb(),
    ]);

    const allRaw: RawFeedEntry[] = [
      ...emitenHome,
      ...(idxRssRaw ? parseRssEntries(idxRssRaw, 'IDXChannel', true) : []),
      ...(cnbcRssRaw ? parseRssEntries(cnbcRssRaw, 'CNBC Indonesia', true) : []),
      ...googleFeeds.flat(),
    ];

    const totalRawScanned = allRaw.length;
    const seenTitle = new Set<string>();
    const tickerBestEntry = new Map<
      string,
      {
        entry: RawFeedEntry;
        category: DisclosureCategory;
        categoryLabel: string;
        baseWeight: number;
      }
    >();

    for (const entry of allRaw) {
      const normTitle = entry.title.toLowerCase().slice(0, 75);
      if (seenTitle.has(normTitle)) continue;
      seenTitle.add(normTitle);

      // Module 2a: Pre-filter out routine/administrative noise
      const cat = classifyDisclosureCategory(entry.title);
      if (!cat) continue;
      if (ROUTINE_NOISE_REGEX.test(entry.title) && cat.baseWeight < 40) continue;

      const tickers = extractCandidateTickers(entry.title);
      if (tickers.length === 0) continue;

      for (const sym of tickers.slice(0, 2)) {
        const existing = tickerBestEntry.get(sym);
        const entryPriority = cat.baseWeight + (entry.directArticleUrl ? 6 : 0);
        const prevPriority = existing
          ? existing.baseWeight + (existing.entry.directArticleUrl ? 6 : 0)
          : -1;
        if (!existing || entryPriority > prevPriority) {
          tickerBestEntry.set(sym, {
            entry,
            category: cat.category,
            categoryLabel: cat.label,
            baseWeight: cat.baseWeight,
          });
        }
      }
    }

    const sortedAll = Array.from(tickerBestEntry.entries()).sort(
      (a, b) => b[1].baseWeight - a[1].baseWeight
    );
    // Reserve dedicated slots for Rights Issue / PMTHMETD / Corporate Danger + fresh positive catalysts
    const dangerOrRiTargets = sortedAll
      .filter(
        ([, m]) =>
          m.category === 'RISIKO_DILUSI_KORPORASI' || m.category === 'RIGHTS_ISSUE_EKSPANSI'
      )
      .slice(0, 12);
    const dangerSet = new Set(dangerOrRiTargets.map(([sym]) => sym));
    const otherTargets = sortedAll.filter(([sym]) => !dangerSet.has(sym)).slice(0, 16);
    const topTargets = [...dangerOrRiTargets, ...otherTargets];

    // Module 2b + 3: Parallel full-body fetch + live Yahoo Finance Market Cap & Price enrichment
    const evaluated: DisclosureCatalystItem[] = [];
    for (let i = 0; i < topTargets.length; i += 8) {
      const batch = topTargets.slice(i, i + 8);
      const settled = await Promise.all(
        batch.map(async ([symbol, meta]) => {
          const [market, bodyText] = await Promise.all([
            fetchMarketSnapshot(symbol, session),
            meta.entry.directArticleUrl ? fetchCleanArticleBody(meta.entry.link) : Promise.resolve(''),
          ]);
          if (!market) return null;

          const fullText = `${meta.entry.title}. ${bodyText}`.trim();
          const isGoPrivateOrDelisting = /\b(delisting|go\s+private|perusahaan\s+tertutup)\b/i.test(
            fullText
          );
          const isUnsuspendTitle =
            /\b(buka(?:\s+kembali)?|cabut|pencabutan|lepas)\s+(?:suspensi|gembok)/i.test(
              meta.entry.title
            );
          const isSevereDistress =
            /reverse\s+stock|penggabungan\s+saham|\bpkpu\b|pailit|gagal\s+bayar|default\s+obligasi|terancam\s+delisting|potensi\s+delisting/i.test(
              fullText
            ) ||
            (!isUnsuspendTitle &&
              /suspensi\s+saham|digembok\s+bei|lanjutkan\s+suspensi|hentikan\s+sementara/i.test(
                fullText
              ));
          const isCancelled = /\b(batal|dibatalkan|batalkan|tunda|ditunda|gagal)\b/i.test(
            meta.entry.title
          );
          if (isCancelled && !isSevereDistress) return null;

          const isSub50Fca = market.lastPrice < 50;
          const isNonBindingProjection =
            /\b(bidik|membidik|incar|mengincar|targetkan|menargetkan|optimistis\s+raih|proyeksi)\b/i.test(
              meta.entry.title
            ) &&
            !/\b(kantongi|raih|menang|teken|resmi|sepakat|eksekusi|realisasi|caplok|borong)\b/i.test(
              meta.entry.title
            );

          // Metric 1: Transaction / Contract Value vs Market Cap
          const { valueIdr: txVal, textLabel: txText } = extractTransactionValueIdr(
            fullText,
            usdIdrRate
          );
          const txToMarketCapPct =
            txVal !== null && market.marketCapIdr && market.marketCapIdr > 0
              ? Number(((txVal / market.marketCapIdr) * 100).toFixed(1))
              : null;

          // Metric 2: Use of Proceeds (HMETD / PMTHMETD / Rights Issue)
          const uop = classifyUseOfProceeds(fullText, meta.category);

          // Metric 3: Exercise / Tender / Buyback Price vs Current Market Price
          const exercisePrice = extractExerciseOrTenderPrice(fullText, market.lastPrice);
          const priceGapVsMarketPct =
            exercisePrice !== null && market.lastPrice > 0
              ? Number((((exercisePrice - market.lastPrice) / market.lastPrice) * 100).toFixed(1))
              : null;

          // Metric 4: Dilution % (explicit or implied from HMETD ratio)
          const dilutionPct = extractDilutionPct(fullText);

          const counterparty = detectCounterparty(fullText);

          // Corporate Action Danger Assessment (Rights Issue Deep Discount / Mega Dilution / Debt / Reverse Split / PKPU / Suspension)
          const dangerReasons: string[] = [];
          const isRightsIssue =
            meta.category === 'RIGHTS_ISSUE_EKSPANSI' ||
            /rights\s+issue|pmhmetd|pmthmetd|hmetd/i.test(fullText);

          if (isRightsIssue && exercisePrice !== null && priceGapVsMarketPct !== null && priceGapVsMarketPct <= -15) {
            dangerReasons.push(
              `Harga tebus RI Rp ${exercisePrice.toLocaleString('id-ID')} diskon ${priceGapVsMarketPct}% di bawah pasar (rawan re-pricing turun)`
            );
          }
          const isPremiumRi = priceGapVsMarketPct !== null && priceGapVsMarketPct >= 10;
          if (isRightsIssue && dilutionPct !== null && dilutionPct >= 25 && !isPremiumRi) {
            dangerReasons.push(
              `Dilusi kepemilikan jumbo ${dilutionPct}% bagi pemegang saham yang tidak menebus`
            );
          } else if (
            isRightsIssue &&
            txToMarketCapPct !== null &&
            txToMarketCapPct >= 40 &&
            !isPremiumRi &&
            uop.code !== 'EKSPANSI_PRODUKTIF'
          ) {
            dangerReasons.push(
              `Nilai RI jumbo ${txToMarketCapPct}% dari Market Cap — potensi dilusi sangat besar`
            );
          }
          if (isRightsIssue && uop.code === 'UTANG_MODAL_KERJA') {
            dangerReasons.push('Dana Rights Issue untuk bayar utang / modal kerja rutin (bukan ekspansi)');
          } else if (isRightsIssue && uop.code === 'CAMPURAN' && uop.label.includes('Bayar')) {
            dangerReasons.push('Sebagian dana RI untuk pelunasan pinjaman/modal kerja');
          }
          if (isRightsIssue && (market.changePct <= -5 || market.ret5dPct <= -8)) {
            dangerReasons.push(
              `Pasar merespons negatif prospektus RI (${market.changePct.toFixed(1)}% hari ini, 5H ${market.ret5dPct.toFixed(1)}%)`
            );
          }
          if (isSevereDistress) {
            if (/reverse\s+stock|penggabungan\s+saham/i.test(fullText)) {
              dangerReasons.push('Aksi Reverse Stock Split — secara historis rawan tekanan jual lanjutan');
            } else if (/\bpkpu\b|pailit|gagal\s+bayar|default/i.test(fullText)) {
              dangerReasons.push('Risiko PKPU / Pailit / Gagal Bayar — bahaya fundamental ekstrem');
            } else if (/suspensi|digembok|hentikan\s+sementara/i.test(fullText)) {
              dangerReasons.push('Suspensi / Penghentian Sementara Perdagangan BEI — risiko likuiditas terkunci');
            } else {
              dangerReasons.push('Peringatan Delisting / Risiko Korporasi Kritis');
            }
          }
          if (isGoPrivateOrDelisting && (priceGapVsMarketPct === null || priceGapVsMarketPct < 5)) {
            dangerReasons.push('Rencana Go Private / Delisting tanpa premi harga jelas di atas pasar');
          }

          const isCriticalCorporateDanger =
            isSevereDistress ||
            (isGoPrivateOrDelisting && (priceGapVsMarketPct === null || priceGapVsMarketPct < 5)) ||
            (isRightsIssue &&
              ((priceGapVsMarketPct !== null && priceGapVsMarketPct <= -18) ||
                (dilutionPct !== null && dilutionPct >= 30) ||
                uop.code === 'UTANG_MODAL_KERJA' ||
                (market.changePct <= -5 &&
                  ((priceGapVsMarketPct !== null && priceGapVsMarketPct <= -10) ||
                    (dilutionPct !== null && dilutionPct >= 20) ||
                    (txToMarketCapPct !== null && txToMarketCapPct >= 40)))));

          const isModerateCorporateDanger = !isCriticalCorporateDanger && dangerReasons.length > 0;
          const corporateDangerLevel: 'KRITIS' | 'WASPADA' | null = isCriticalCorporateDanger
            ? 'KRITIS'
            : isModerateCorporateDanger
              ? 'WASPADA'
              : null;

          // Early positive catalyst flags (Pola FLMC: PMTHMETD premium / equity turnaround, stock split, insider buy, index inclusion)
          const isPremiumCapitalRaise =
            meta.category === 'RIGHTS_ISSUE_EKSPANSI' &&
            priceGapVsMarketPct !== null &&
            priceGapVsMarketPct >= 10;
          const isEquityTurnaroundOrFcaExit =
            /ekuitas\s+(?:menjadi\s+|berubah\s+|kembali\s+)?positif|keluar\s+(?:dari\s+)?(?:fca|pemantauan\s+khusus)|lepas\s+notasi\s+khusus|perbaikan\s+(?:posisi\s+)?keuangan/i.test(
              fullText
            );
          const isStockSplitOrBonusOrSpinOff =
            /stock\s+split|pemecahan\s+nilai\s+nominal|saham\s+bonus|spin[\s-]?off|ipo\s+anak\s+usaha/i.test(
              fullText
            );
          const isIndexInclusion =
            /masuk\s+(?:daftar\s+)?indeks\s+(?:msci|ftse|lq45|idx30)|penghuni\s+baru\s+(?:msci|ftse|lq45|idx30)/i.test(
              fullText
            );
          const isInsiderOpenMarketBuy =
            !/(?:investor\s+asing|asing\s+borong|net\s+buy\s+asing|dana\s+asing)/i.test(fullText) &&
            /(?:pengendali|direksi|direktur|komisaris|bos|founder|pendiri|pemegang\s+saham\s+utama|petinggi|manajemen).{0,45}(?:borong|beli|serok|tambah\s+kepemilikan)/i.test(
              fullText
            );
          const isThinLiquidity = market.avgValue20Idr < 500_000_000;

          // Anti-Sell-on-News check (also catches FLMC-like premium PMTHMETD once price already chased close to exercise price)
          const chasedCloseToExercise =
            meta.category === 'RIGHTS_ISSUE_EKSPANSI' &&
            exercisePrice !== null &&
            priceGapVsMarketPct !== null &&
            priceGapVsMarketPct > 0 &&
            priceGapVsMarketPct < 6 &&
            market.ret5dPct >= 15;
          const pricedInStatus: DisclosureCatalystItem['pricedInStatus'] =
            market.ret5dPct > 28 || chasedCloseToExercise
              ? 'RAWAN_SELL_ON_NEWS'
              : market.ret5dPct > 14
                ? 'MULAI_GERAK'
                : 'BELUM_PRICED_IN';

          // Quantitative Impact Score (0..100)
          let score = meta.baseWeight;
          if (txToMarketCapPct !== null) {
            if (txToMarketCapPct >= 20) score += 32;
            else if (txToMarketCapPct >= 10) score += 18;
            else if (txToMarketCapPct >= 4) score += 10;
            else if (txToMarketCapPct < 1.5 && !isPremiumCapitalRaise) score -= 10;
          }
          if (uop.code === 'EKSPANSI_PRODUKTIF') score += 18;
          else if (uop.code === 'UTANG_MODAL_KERJA') score -= 28;

          if (
            priceGapVsMarketPct !== null &&
            (meta.category === 'MTO_TENDER_OFFER' ||
              meta.category === 'BUYBACK_SAHAM' ||
              meta.category === 'RIGHTS_ISSUE_EKSPANSI')
          ) {
            if (priceGapVsMarketPct >= 15) score += 28;
            else if (priceGapVsMarketPct >= 8) score += 22;
            else if (priceGapVsMarketPct >= 2 && meta.category !== 'RIGHTS_ISSUE_EKSPANSI') score += 14;
            else if (priceGapVsMarketPct < -8) score -= 18;
          }

          if (isEquityTurnaroundOrFcaExit) score += 14;
          if (isStockSplitOrBonusOrSpinOff) score += 16;
          if (isIndexInclusion) score += 22;
          if (isInsiderOpenMarketBuy) score += 18;
          if (counterparty) score += 10;
          if (pricedInStatus === 'BELUM_PRICED_IN') score += 10;
          else if (pricedInStatus === 'RAWAN_SELL_ON_NEWS') score -= 22;

          if (isGoPrivateOrDelisting && (priceGapVsMarketPct === null || priceGapVsMarketPct < 6)) {
            score -= 28;
          }
          if (isSub50Fca) {
            score -= 30;
          }
          if (isNonBindingProjection) {
            score -= 22;
          }
          if (market.avgValue20Idr < 250_000_000) {
            // Keep thin-liquidity warning instead of burying genuine high-premium PMTHMETD catalysts (like FLMC @ Rp 75)
            score -= isPremiumCapitalRaise ? 4 : 14;
          }

          score = Math.max(5, Math.min(98, Math.round(score)));

          // Strict Filtering: separate Corporate Danger Alarms from Positive Price Drivers
          const hasHardQuantDriver =
            (txToMarketCapPct !== null && txToMarketCapPct >= 15) ||
            isPremiumCapitalRaise ||
            isEquityTurnaroundOrFcaExit ||
            isStockSplitOrBonusOrSpinOff ||
            isIndexInclusion ||
            isInsiderOpenMarketBuy ||
            (priceGapVsMarketPct !== null &&
              priceGapVsMarketPct >= 5 &&
              (meta.category === 'MTO_TENDER_OFFER' || meta.category === 'BUYBACK_SAHAM')) ||
            uop.code === 'EKSPANSI_PRODUKTIF' ||
            (counterparty !== null &&
              (meta.category === 'AKUISISI_INVESTOR_STRATEGIS' ||
                meta.category === 'KONTRAK_TRANSAKSI_MATERIAL' ||
                meta.category === 'RIGHTS_ISSUE_EKSPANSI')) ||
            (meta.category === 'BUYBACK_SAHAM' && txVal !== null && txVal >= 200e9);

          let verdict: DisclosureVerdict = 'DISARING_RENDAH';
          let verdictLabel = 'Dampak Rendah / Disaring';
          if (isCriticalCorporateDanger || isModerateCorporateDanger) {
            verdict = 'BAHAYA_KORPORASI';
            verdictLabel = isCriticalCorporateDanger
              ? 'ALARM BAHAYA KORPORASI (Kritis)'
              : 'Waspada Dilusi / Risiko Korporasi';
            // Reflect danger severity in score so critical alarms surface first
            score = isCriticalCorporateDanger ? Math.max(score, 85) : Math.max(score, 68);
          } else if (
            score >= 62 &&
            hasHardQuantDriver &&
            !isSub50Fca &&
            !isNonBindingProjection &&
            uop.code !== 'UTANG_MODAL_KERJA' &&
            (!isGoPrivateOrDelisting || (priceGapVsMarketPct !== null && priceGapVsMarketPct >= 6))
          ) {
            verdict = 'KATALIS_PENGGEREK';
            verdictLabel = isPremiumCapitalRaise
              ? 'Penggerek Harga · Premi Pelaksanaan (Pola FLMC)'
              : 'Penggerek Harga (Masuk Alert)';
          } else if (score >= 46 && !isSub50Fca && uop.code !== 'UTANG_MODAL_KERJA') {
            verdict = 'PANTAU_MODERAT';
            verdictLabel = 'Pantau Moderat';
          }

          const parts: string[] = [];
          if (dangerReasons.length > 0) {
            parts.push(...dangerReasons);
          }
          if (isPremiumCapitalRaise && exercisePrice !== null && priceGapVsMarketPct !== null) {
            parts.push(
              `Magnet Arbitrase Premi +${priceGapVsMarketPct}% ke Harga Pelaksanaan Rp ${exercisePrice.toLocaleString('id-ID')}`
            );
          }
          if (isEquityTurnaroundOrFcaExit) {
            parts.push('Sentimen Perbaikan Ekuitas / Potensi Keluar FCA');
          }
          if (isStockSplitOrBonusOrSpinOff) {
            parts.push('Katalis Aksi Korporasi Positif (Stock Split / Bonus / Spin-Off)');
          }
          if (isIndexInclusion) {
            parts.push('Katalis Masuk Indeks Global / Utama (Potensi Inflow Institusi)');
          }
          if (isInsiderOpenMarketBuy) {
            parts.push('Sinyal Kuat: Pengendali / Direksi Borong Saham Sendiri');
          }
          if (txText) {
            parts.push(
              txToMarketCapPct !== null
                ? `Nilai ${txText} (${txToMarketCapPct}% MCap${txToMarketCapPct >= 20 ? ' — DAMPAK TINGGI' : ''})`
                : `Nilai ${txText}`
            );
          }
          if (uop.code !== 'TIDAK_RELEVAN') {
            parts.push(`Dana: ${uop.label}`);
          }
          if (exercisePrice !== null && priceGapVsMarketPct !== null && !isPremiumCapitalRaise) {
            parts.push(
              `Harga Patokan Rp ${exercisePrice.toLocaleString('id-ID')} (${priceGapVsMarketPct >= 0 ? '+' : ''}${priceGapVsMarketPct}% vs pasar)`
            );
          }
          if (dilutionPct !== null) {
            parts.push(`Dilusi ${dilutionPct}%`);
          }
          if (counterparty) parts.push(`Pihak: ${counterparty}`);
          if (isThinLiquidity && verdict === 'KATALIS_PENGGEREK') {
            parts.push('Peringatan: Likuiditas tipis / cek papan FCA (atur porsi kecil)');
          }
          if (isSub50Fca) parts.push('Disaring: Harga < Rp 50 (FCA/Pemantauan Khusus)');
          if (isNonBindingProjection) parts.push('Disaring: Masih Target/Proyeksi (Belum Kontrak Resmi)');
          if (isGoPrivateOrDelisting) parts.push('Catatan: Rencana Go Private/Delisting');
          if (pricedInStatus === 'RAWAN_SELL_ON_NEWS') {
            parts.push(
              chasedCloseToExercise
                ? `Sudah dekat harga pelaksanaan (sisa +${priceGapVsMarketPct}%) — rawan Sell on News`
                : `Rawan Sell on News (5H sudah +${market.ret5dPct}%)`
            );
          } else if (pricedInStatus === 'BELUM_PRICED_IN' && verdict !== 'BAHAYA_KORPORASI') {
            parts.push(`Belum Priced-In (5H ${market.ret5dPct >= 0 ? '+' : ''}${market.ret5dPct}%)`);
          }

          const known = IDX_SYMBOL_MAP.get(symbol);
          return {
            symbol,
            name: known?.name ?? market.longName ?? `PT ${symbol} Tbk`,
            sector: known?.sector ?? market.sector ?? 'Bursa Efek Indonesia',
            lastDate: market.lastDate,
            lastPrice: market.lastPrice,
            changePct: market.changePct,
            ret5dPct: market.ret5dPct,
            marketCapIdr: market.marketCapIdr,
            marketCapTrillionIdr:
              market.marketCapIdr !== null
                ? Number((market.marketCapIdr / 1e12).toFixed(2))
                : null,
            avgValue20Idr: market.avgValue20Idr,
            category: meta.category,
            categoryLabel: meta.categoryLabel,
            verdict,
            verdictLabel,
            impactScore: score,
            transactionValueIdr: txVal,
            transactionValueText: txText,
            txToMarketCapPct,
            useOfProceeds: uop.code,
            useOfProceedsLabel: uop.label,
            exerciseOrTenderPrice: exercisePrice,
            priceGapVsMarketPct,
            pricedInStatus,
            isGoPrivateOrDelisting,
            counterparty,
            dilutionPct,
            corporateDangerLevel,
            dangerReasons,
            reasonSummary: parts.join(' · ') || meta.entry.title,
            sourceTitle: meta.entry.title,
            sourceName: meta.entry.source,
            sourceUrl: meta.entry.link,
            publishedAt: meta.entry.publishedAt || new Date().toISOString(),
          } satisfies DisclosureCatalystItem;
        })
      );

      for (const item of settled) {
        if (item) evaluated.push(item);
      }
    }

    const verdictRank: Record<DisclosureVerdict, number> = {
      BAHAYA_KORPORASI: 4,
      KATALIS_PENGGEREK: 3,
      PANTAU_MODERAT: 2,
      DISARING_RENDAH: 1,
    };
    evaluated.sort((a, b) => {
      const vDiff = verdictRank[b.verdict] - verdictRank[a.verdict];
      if (vDiff !== 0) return vDiff;
      return b.impactScore - a.impactScore;
    });

    const response: DisclosureRadarResponse = {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: false,
      provider:
        'Auto Keterbukaan BEI (Penggerek Harga + Alarm Bahaya RI Diskon/Dilusi/Suspensi) + Yahoo Finance MCap',
      usdIdrRate: Math.round(usdIdrRate),
      summary: {
        totalRawScanned,
        totalFilteredCatalysts: evaluated.length,
        highImpactDriversCount: evaluated.filter((x) => x.verdict === 'KATALIS_PENGGEREK').length,
        corporateDangerCount: evaluated.filter((x) => x.verdict === 'BAHAYA_KORPORASI').length,
        highTxRatioCount: evaluated.filter((x) => (x.txToMarketCapPct ?? 0) >= 20).length,
        mtoOrBuybackUpsideCount: evaluated.filter(
          (x) =>
            (x.category === 'MTO_TENDER_OFFER' || x.category === 'BUYBACK_SAHAM') &&
            (x.priceGapVsMarketPct ?? 0) >= 3
        ).length,
      },
      items: evaluated,
    };

    if (evaluated.length > 0) {
      disclosureCache = { data: response, expiresAt: Date.now() + DISCLOSURE_CACHE_TTL_MS };
      lkgDisclosureCache = response;
    }

    return response;
  } catch {
    if (lkgDisclosureCache) {
      return { ...lkgDisclosureCache, cached: true, stale: true };
    }
    return {
      scannedAt: new Date().toISOString(),
      cached: false,
      stale: true,
      provider: 'Auto Keterbukaan BEI',
      usdIdrRate: 16_300,
      summary: {
        totalRawScanned: 0,
        totalFilteredCatalysts: 0,
        highImpactDriversCount: 0,
        corporateDangerCount: 0,
        highTxRatioCount: 0,
        mtoOrBuybackUpsideCount: 0,
      },
      items: [],
    };
  }
}
