export interface IdxStockMeta {
  symbol: string;
  yahooTicker: string;
  name: string;
  sector: string;
}

export const IDX_UNIVERSE: IdxStockMeta[] = [
  // Perbankan & Keuangan Likuid
  { symbol: 'BBCA', yahooTicker: 'BBCA.JK', name: 'Bank Central Asia Tbk', sector: 'Perbankan' },
  { symbol: 'BBRI', yahooTicker: 'BBRI.JK', name: 'Bank Rakyat Indonesia Tbk', sector: 'Perbankan' },
  { symbol: 'BMRI', yahooTicker: 'BMRI.JK', name: 'Bank Mandiri Tbk', sector: 'Perbankan' },
  { symbol: 'BBNI', yahooTicker: 'BBNI.JK', name: 'Bank Negara Indonesia Tbk', sector: 'Perbankan' },
  { symbol: 'BRIS', yahooTicker: 'BRIS.JK', name: 'Bank Syariah Indonesia Tbk', sector: 'Perbankan' },
  // Telekomunikasi & Teknologi Likuid
  { symbol: 'TLKM', yahooTicker: 'TLKM.JK', name: 'Telkom Indonesia Tbk', sector: 'Telekomunikasi' },
  { symbol: 'EXCL', yahooTicker: 'EXCL.JK', name: 'XL Axiata Tbk', sector: 'Telekomunikasi' },
  { symbol: 'ISAT', yahooTicker: 'ISAT.JK', name: 'Indosat Tbk', sector: 'Telekomunikasi' },
  // Energi, Batu Bara & Kontraktor Tambang Aktif
  { symbol: 'ASII', yahooTicker: 'ASII.JK', name: 'Astra International Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'UNTR', yahooTicker: 'UNTR.JK', name: 'United Tractors Tbk', sector: 'Energi & Tambang' },
  { symbol: 'ADRO', yahooTicker: 'ADRO.JK', name: 'Alamtri Resources Indonesia Tbk', sector: 'Energi & Tambang' },
  { symbol: 'PTBA', yahooTicker: 'PTBA.JK', name: 'Bukit Asam Tbk', sector: 'Energi & Tambang' },
  { symbol: 'ITMG', yahooTicker: 'ITMG.JK', name: 'Indo Tambangraya Megah Tbk', sector: 'Energi & Tambang' },
  { symbol: 'PGAS', yahooTicker: 'PGAS.JK', name: 'Perusahaan Gas Negara Tbk', sector: 'Energi & Tambang' },
  { symbol: 'MEDC', yahooTicker: 'MEDC.JK', name: 'Medco Energi Internasional Tbk', sector: 'Energi & Tambang' },
  { symbol: 'DOID', yahooTicker: 'DOID.JK', name: 'BUMA Internasional Grup Tbk', sector: 'Energi & Tambang' },
  { symbol: 'BUMI', yahooTicker: 'BUMI.JK', name: 'Bumi Resources Tbk', sector: 'Energi & Tambang' },
  { symbol: 'ENRG', yahooTicker: 'ENRG.JK', name: 'Energi Mega Persada Tbk', sector: 'Energi & Tambang' },
  { symbol: 'HRUM', yahooTicker: 'HRUM.JK', name: 'Harum Energy Tbk', sector: 'Energi & Tambang' },
  { symbol: 'BYAN', yahooTicker: 'BYAN.JK', name: 'Bayan Resources Tbk', sector: 'Energi & Tambang' },
  { symbol: 'RAJA', yahooTicker: 'RAJA.JK', name: 'Rukun Raharja Tbk', sector: 'Distribusi Energi' },
  // Mineral, Logam & Petrokimia Aktif
  { symbol: 'ANTM', yahooTicker: 'ANTM.JK', name: 'Aneka Tambang Tbk', sector: 'Mineral & Logam' },
  { symbol: 'INCO', yahooTicker: 'INCO.JK', name: 'Vale Indonesia Tbk', sector: 'Mineral & Logam' },
  { symbol: 'MDKA', yahooTicker: 'MDKA.JK', name: 'Merdeka Copper Gold Tbk', sector: 'Mineral & Logam' },
  { symbol: 'PSAB', yahooTicker: 'PSAB.JK', name: 'J Resources Asia Pasifik Tbk', sector: 'Mineral & Logam' },
  { symbol: 'BRPT', yahooTicker: 'BRPT.JK', name: 'Barito Pacific Tbk', sector: 'Petrokimia & Energi' },
  { symbol: 'TPIA', yahooTicker: 'TPIA.JK', name: 'Chandra Asri Pacific Tbk', sector: 'Petrokimia & Energi' },
  { symbol: 'ESSA', yahooTicker: 'ESSA.JK', name: 'ESSA Industries Indonesia Tbk', sector: 'Petrokimia & Energi' },
  { symbol: 'BREN', yahooTicker: 'BREN.JK', name: 'Barito Renewables Energy Tbk', sector: 'Energi Terbarukan' },
  { symbol: 'PGEO', yahooTicker: 'PGEO.JK', name: 'Pertamina Geothermal Energy Tbk', sector: 'Energi Terbarukan' },
  // Konsumer, Ritel & Kesehatan Likuid
  { symbol: 'ICBP', yahooTicker: 'ICBP.JK', name: 'Indofood CBP Sukses Makmur Tbk', sector: 'Konsumer' },
  { symbol: 'INDF', yahooTicker: 'INDF.JK', name: 'Indofood Sukses Makmur Tbk', sector: 'Konsumer' },
  { symbol: 'MYOR', yahooTicker: 'MYOR.JK', name: 'Mayora Indah Tbk', sector: 'Konsumer' },
  { symbol: 'AMRT', yahooTicker: 'AMRT.JK', name: 'Sumber Alfaria Trijaya Tbk', sector: 'Ritel' },
  { symbol: 'MAPA', yahooTicker: 'MAPA.JK', name: 'MAP Aktif Adiperkasa Tbk', sector: 'Ritel' },
  { symbol: 'ACES', yahooTicker: 'ACES.JK', name: 'Aspirasi Hidup Indonesia Tbk', sector: 'Ritel' },
  { symbol: 'KLBF', yahooTicker: 'KLBF.JK', name: 'Kalbe Farma Tbk', sector: 'Kesehatan' },
  { symbol: 'MIKA', yahooTicker: 'MIKA.JK', name: 'Mitra Keluarga Karyasehat Tbk', sector: 'Kesehatan' },
  { symbol: 'CPIN', yahooTicker: 'CPIN.JK', name: 'Charoen Pokphand Indonesia Tbk', sector: 'Agribisnis & Pakan' },
  { symbol: 'AKRA', yahooTicker: 'AKRA.JK', name: 'AKR Corporindo Tbk', sector: 'Distribusi Energi' },
  // Mid-Cap Likuid & Kandidat Momentum Multi-Bagger BEI
  { symbol: 'BRMS', yahooTicker: 'BRMS.JK', name: 'Bumi Resources Minerals Tbk', sector: 'Mineral & Logam' },
  { symbol: 'ARCI', yahooTicker: 'ARCI.JK', name: 'Archi Indonesia Tbk', sector: 'Mineral & Logam' },
  { symbol: 'MBMA', yahooTicker: 'MBMA.JK', name: 'Merdeka Battery Materials Tbk', sector: 'Mineral & Logam' },
  { symbol: 'NCKL', yahooTicker: 'NCKL.JK', name: 'Trimegah Bangun Persada Tbk', sector: 'Mineral & Logam' },
  { symbol: 'CUAN', yahooTicker: 'CUAN.JK', name: 'Petrindo Jaya Kreasi Tbk', sector: 'Energi & Tambang' },
  { symbol: 'PTRO', yahooTicker: 'PTRO.JK', name: 'Petrosea Tbk', sector: 'Energi & Tambang' },
  { symbol: 'DEWA', yahooTicker: 'DEWA.JK', name: 'Darma Henwa Tbk', sector: 'Energi & Tambang' },
  { symbol: 'ELSA', yahooTicker: 'ELSA.JK', name: 'Elnusa Tbk', sector: 'Energi & Tambang' },
  { symbol: 'RATU', yahooTicker: 'RATU.JK', name: 'Raharja Energi Cepu Tbk', sector: 'Distribusi Energi' },
  { symbol: 'PANI', yahooTicker: 'PANI.JK', name: 'Pantai Indah Kapuk Dua Tbk', sector: 'Properti & Kawasan' },
  // Teknologi, Media, Telco & Ritel Terjangkau (Ramah Modal < 2 Jt)
  { symbol: 'WIFI', yahooTicker: 'WIFI.JK', name: 'Solusi Sinergi Digital Tbk', sector: 'Teknologi & Media' },
  { symbol: 'INET', yahooTicker: 'INET.JK', name: 'Sinergi Inti Andalan Prima Tbk', sector: 'Teknologi & Media' },
  { symbol: 'EMTK', yahooTicker: 'EMTK.JK', name: 'Elang Mahkota Teknologi Tbk', sector: 'Teknologi & Media' },
  { symbol: 'BUKA', yahooTicker: 'BUKA.JK', name: 'Bukalapak.com Tbk', sector: 'Teknologi & Media' },
  { symbol: 'SCMA', yahooTicker: 'SCMA.JK', name: 'Surya Citra Media Tbk', sector: 'Teknologi & Media' },
  { symbol: 'MNCN', yahooTicker: 'MNCN.JK', name: 'Media Nusantara Citra Tbk', sector: 'Teknologi & Media' },
  { symbol: 'TOWR', yahooTicker: 'TOWR.JK', name: 'Sarana Menara Nusantara Tbk', sector: 'Telekomunikasi' },
  { symbol: 'MTEL', yahooTicker: 'MTEL.JK', name: 'Dayamitra Telekomunikasi Tbk', sector: 'Telekomunikasi' },
  { symbol: 'ERAA', yahooTicker: 'ERAA.JK', name: 'Erajaya Swasembada Tbk', sector: 'Ritel' },
  { symbol: 'MAPI', yahooTicker: 'MAPI.JK', name: 'Mitra Adiperkasa Tbk', sector: 'Ritel' },
  { symbol: 'MIDI', yahooTicker: 'MIDI.JK', name: 'Midi Utama Indonesia Tbk', sector: 'Ritel' },
  // Properti, Kawasan Industri & Konstruksi
  { symbol: 'CTRA', yahooTicker: 'CTRA.JK', name: 'Ciputra Development Tbk', sector: 'Properti & Kawasan' },
  { symbol: 'BSDE', yahooTicker: 'BSDE.JK', name: 'Bumi Serpong Damai Tbk', sector: 'Properti & Kawasan' },
  { symbol: 'PWON', yahooTicker: 'PWON.JK', name: 'Pakuwon Jati Tbk', sector: 'Properti & Kawasan' },
  { symbol: 'SMRA', yahooTicker: 'SMRA.JK', name: 'Summarecon Agung Tbk', sector: 'Properti & Kawasan' },
  { symbol: 'DMAS', yahooTicker: 'DMAS.JK', name: 'Puradelta Lestari Tbk', sector: 'Properti & Kawasan' },
  { symbol: 'SSIA', yahooTicker: 'SSIA.JK', name: 'Surya Semesta Internusa Tbk', sector: 'Properti & Kawasan' },
  { symbol: 'KIJA', yahooTicker: 'KIJA.JK', name: 'Kawasan Industri Jababeka Tbk', sector: 'Properti & Kawasan' },
  { symbol: 'TOTL', yahooTicker: 'TOTL.JK', name: 'Total Bangun Persada Tbk', sector: 'Properti & Kawasan' },
  // Pelayaran, Logistik & Transportasi
  { symbol: 'BULL', yahooTicker: 'BULL.JK', name: 'Buana Lintas Lautan Tbk', sector: 'Pelayaran & Logistik' },
  { symbol: 'SMDR', yahooTicker: 'SMDR.JK', name: 'Samudera Indonesia Tbk', sector: 'Pelayaran & Logistik' },
  { symbol: 'SOCI', yahooTicker: 'SOCI.JK', name: 'Soechi Lines Tbk', sector: 'Pelayaran & Logistik' },
  { symbol: 'HUMI', yahooTicker: 'HUMI.JK', name: 'Humpuss Maritim Internasional Tbk', sector: 'Pelayaran & Logistik' },
  { symbol: 'ASSA', yahooTicker: 'ASSA.JK', name: 'Adi Sarana Armada Tbk', sector: 'Pelayaran & Logistik' },
  // Energi, Tambang, Mineral, Sawit & Industri Dasar
  { symbol: 'TINS', yahooTicker: 'TINS.JK', name: 'Timah Tbk', sector: 'Mineral & Logam' },
  { symbol: 'ADMR', yahooTicker: 'ADMR.JK', name: 'Alamtri Minerals Indonesia Tbk', sector: 'Mineral & Logam' },
  { symbol: 'NICL', yahooTicker: 'NICL.JK', name: 'PAM Mineral Tbk', sector: 'Mineral & Logam' },
  { symbol: 'INDY', yahooTicker: 'INDY.JK', name: 'Indika Energy Tbk', sector: 'Energi & Tambang' },
  { symbol: 'TOBA', yahooTicker: 'TOBA.JK', name: 'TBS Energi Utama Tbk', sector: 'Energi & Tambang' },
  { symbol: 'BIPI', yahooTicker: 'BIPI.JK', name: 'Astrindo Nusantara Infrastruktur Tbk', sector: 'Energi & Tambang' },
  { symbol: 'TAPG', yahooTicker: 'TAPG.JK', name: 'Triputra Agro Persada Tbk', sector: 'Agribisnis & Pakan' },
  { symbol: 'LSIP', yahooTicker: 'LSIP.JK', name: 'PP London Sumatra Indonesia Tbk', sector: 'Agribisnis & Pakan' },
  { symbol: 'DSNG', yahooTicker: 'DSNG.JK', name: 'Dharma Satya Nusantara Tbk', sector: 'Agribisnis & Pakan' },
  { symbol: 'NSSS', yahooTicker: 'NSSS.JK', name: 'Nusantara Sawit Sejahtera Tbk', sector: 'Agribisnis & Pakan' },
  { symbol: 'JPFA', yahooTicker: 'JPFA.JK', name: 'Japfa Comfeed Indonesia Tbk', sector: 'Agribisnis & Pakan' },
  { symbol: 'INKP', yahooTicker: 'INKP.JK', name: 'Indah Kiat Pulp & Paper Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'SMGR', yahooTicker: 'SMGR.JK', name: 'Semen Indonesia Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'AVIA', yahooTicker: 'AVIA.JK', name: 'Avia Avian Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'ISSP', yahooTicker: 'ISSP.JK', name: 'Steel Pipe Industry of Indonesia Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'KRAS', yahooTicker: 'KRAS.JK', name: 'Krakatau Steel Tbk', sector: 'Otomotif & Industri' },
  // Bank Mid/Digital, Multifinance, Otomotif & Kesehatan Terjangkau
  { symbol: 'ARTO', yahooTicker: 'ARTO.JK', name: 'Bank Jago Tbk', sector: 'Perbankan' },
  { symbol: 'BBYB', yahooTicker: 'BBYB.JK', name: 'Bank Neo Commerce Tbk', sector: 'Perbankan' },
  { symbol: 'BTPS', yahooTicker: 'BTPS.JK', name: 'Bank BTPN Syariah Tbk', sector: 'Perbankan' },
  { symbol: 'BNGA', yahooTicker: 'BNGA.JK', name: 'Bank CIMB Niaga Tbk', sector: 'Perbankan' },
  { symbol: 'NISP', yahooTicker: 'NISP.JK', name: 'Bank OCBC NISP Tbk', sector: 'Perbankan' },
  { symbol: 'PNBN', yahooTicker: 'PNBN.JK', name: 'Bank Pan Indonesia Tbk', sector: 'Perbankan' },
  { symbol: 'BFIN', yahooTicker: 'BFIN.JK', name: 'BFI Finance Indonesia Tbk', sector: 'Perbankan' },
  { symbol: 'SRTG', yahooTicker: 'SRTG.JK', name: 'Saratoga Investama Sedaya Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'VKTR', yahooTicker: 'VKTR.JK', name: 'VKTR Teknologi Mobilitas Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'AUTO', yahooTicker: 'AUTO.JK', name: 'Astra Otoparts Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'GJTL', yahooTicker: 'GJTL.JK', name: 'Gajah Tunggal Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'MPMX', yahooTicker: 'MPMX.JK', name: 'Mitra Pinasthika Mustika Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'SIDO', yahooTicker: 'SIDO.JK', name: 'Industri Jamu & Farmasi Sido Muncul Tbk', sector: 'Konsumer' },
  { symbol: 'WIIM', yahooTicker: 'WIIM.JK', name: 'Wismilak Inti Makmur Tbk', sector: 'Konsumer' },
  { symbol: 'HEAL', yahooTicker: 'HEAL.JK', name: 'Medikaloka Hermina Tbk', sector: 'Kesehatan' },
  // Emiten Aktif Akumulasi Diam-Diam & Studi Kasus Multi-Bagger (GPRA, FUTR, SMIL, MGLV)
  { symbol: 'GPRA', yahooTicker: 'GPRA.JK', name: 'Perdana Gapuraprima Tbk', sector: 'Properti & Kawasan' },
  { symbol: 'FUTR', yahooTicker: 'FUTR.JK', name: 'Futura Energi Global Tbk', sector: 'Energi Terbarukan' },
  { symbol: 'SMIL', yahooTicker: 'SMIL.JK', name: 'Sarana Mitra Luas Tbk', sector: 'Otomotif & Industri' },
  { symbol: 'MGLV', yahooTicker: 'MGLV.JK', name: 'Panca Anugrah Wisesa Tbk', sector: 'Konsumer' },
];

export const IDX_SYMBOL_MAP = new Map<string, IdxStockMeta>(
  IDX_UNIVERSE.map((item) => [item.symbol, item])
);

/**
 * Aturan Fraksi Harga (Tick Size) resmi Bursa Efek Indonesia (BEI):
 * < Rp 200      : Rp 1
 * Rp 200 - <500 : Rp 2
 * Rp 500 - <2000: Rp 5
 * Rp 2000 -<5000: Rp 10
 * >= Rp 5000    : Rp 25
 */
export function getBeiTickSize(price: number): number {
  if (price < 200) return 1;
  if (price < 500) return 2;
  if (price < 2000) return 5;
  if (price < 5000) return 10;
  return 25;
}

/**
 * Aturan Auto Rejection Simetris BEI (ARA & ARB):
 * Rp 50 - Rp 200   : +/- 35%
 * > Rp 200 - 5000  : +/- 25%
 * > Rp 5000        : +/- 20%
 */
export function getBeiAraLimitPct(price: number): number {
  if (price <= 200) return 35;
  if (price <= 5000) return 25;
  return 20;
}

export function roundToBeiTick(price: number, mode: 'nearest' | 'floor' | 'ceil' = 'nearest'): number {
  const safePrice = Math.max(50, price);
  const tick = getBeiTickSize(safePrice);
  if (mode === 'floor') return Math.max(50, Math.floor(safePrice / tick) * tick);
  if (mode === 'ceil') return Math.max(50, Math.ceil(safePrice / tick) * tick);
  return Math.max(50, Math.round(safePrice / tick) * tick);
}

export function normalizeIdxSymbol(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/\.JK$/, '');
  if (!/^[A-Z0-9]{4}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}
