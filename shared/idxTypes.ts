export type SignalStatus = 'SETUP_BELI' | 'ALERT_KELUAR' | 'PANTAU' | 'HINDARI';

export type ExitUrgency = 'KRITIS' | 'TINGGI' | 'WASPADA' | 'AMAN';

export type ManipulationRisk = 'RENDAH' | 'SEDANG' | 'TINGGI';

export type BsjpGrade = 'PRIORITAS' | 'KANDIDAT' | 'TIDAK_LAYAK';

export type TrendRegime =
  | 'Uptrend Kuat'
  | 'Pullback Sehat'
  | 'Konsolidasi'
  | 'Distribusi / Lemah'
  | 'Downtrend';

export interface Candle {
  date: string; // YYYY-MM-DD
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ema20: number | null;
  ema50: number | null;
  rsi14: number | null;
}

export interface TechnicalSnapshot {
  ema20: number;
  ema50: number;
  rsi14: number;
  macd: number;
  macdSignal: number;
  macdHistogram: number;
  prevMacdHistogram: number;
  atr14: number;
  atrPercent: number;
  volumeMa20: number;
  volumeRatio: number;
  support20: number;
  resistance20: number;
  distanceToEma20Pct: number;
  distanceToSupportPct: number;
  // Institutional flow & invisible pattern proxies
  cmf20: number; // Chaikin Money Flow (-1..+1)
  mfi14: number; // Money Flow Index (0..100)
  obvTrend: 'Akumulasi' | 'Netral' | 'Distribusi';
  relativeStrengthVsIhsg20d: number | null; // % alpha vs IHSG 20 sessions
  avgValue20Idr: number; // Average daily transaction value (Rp)
  vcpRatio: number; // ATR5 / ATR20 (< 0.78 indicates volatility contraction squeeze)
  closeLocationValue: number; // 0..1 position of close within day's high-low
  araLimitPct: number; // Official BEI Auto Rejection limit (35, 25, or 20)
}

export interface TradePlan {
  entryMin: number;
  entryMax: number;
  cutLoss: number;
  trailingStop: number;
  tp1: number;
  tp2: number;
  riskPct: number;
  rewardTp1Pct: number;
  rewardTp2Pct: number;
  riskRewardRatio: number;
  estimatedHorizonDays: string;
}

export interface ConfluenceCheck {
  label: string;
  passed: boolean;
  detail: string;
}

export interface ExitWarning {
  code: string;
  severity: 'KRITIS' | 'TINGGI' | 'WASPADA';
  title: string;
  detail: string;
}

export interface InvisiblePattern {
  code: string;
  type: 'AKUMULASI' | 'JEBAKAN' | 'MOMENTUM_ARA';
  title: string;
  detail: string;
}

export interface AraWatchInfo {
  isCandidate: boolean;
  stage: 'TIDAK' | 'KOMPRESI_VCP' | 'BREAKOUT_KUAT' | 'DEKAT_ARA';
  araPriceEstimate: number;
  arbPriceEstimate: number;
  expansionStreak: number;
  headline: string;
  riskNote: string;
}

export type MultiBaggerStage = 'SIAP_BREAKOUT' | 'BASE_AKUMULASI' | 'TIDAK';

export type MultiBaggerFundamentalProfile =
  | 'SUPER_RUNNER_FUNDAMENTAL'
  | 'SPEKULATIF_POLA_MGLV'
  | 'DATA_TERBATAS';

export interface MultiBaggerAnalysis {
  isCandidate: boolean;
  stage: MultiBaggerStage;
  fundamentalProfile: MultiBaggerFundamentalProfile;
  score: number;
  totalSymptoms: number;
  upDownVolumeRatio15d: number;
  distanceFrom6mHighPct: number;
  recoveryFrom6mLowPct: number;
  pivotPrice: number;
  obvBreakout: boolean;
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
  derRatio: number | null;
  netMarginPct: number | null;
  revenueGrowthPct: number | null;
  financialAuditSummary: string;
  headline: string;
  trailingStrategy: string;
  symptoms: ConfluenceCheck[];
}

export interface BsjpBacktestStats {
  sampleCount: number; // Number of historical BSJP-like days in last 6 months
  winRateNextDayPct: number; // % of times next day's High >= +1.5% above close
  gapUpRatePct: number; // % of times next day's Open > close
  avgNextHighPct: number; // Average next-day high % above close
  avgNextLowPct: number; // Average next-day low % below close (negative number)
  avgNextClosePct: number; // Average next-day close % vs entry close
  morningFadeRatePct: number; // % of times next day closed red despite BSJP close (Bandar morning dump rate)
}

export interface BsjpPlan {
  entryClose: number;
  morningTp1: number;
  morningTp2: number;
  morningCutLoss: number;
  riskPct: number;
  rewardTp1Pct: number;
}

export type BsjpMode = 'MOMENTUM' | 'REBOUND_PULLBACK' | 'AKUMULASI_DIAM' | 'TIDAK_LAYAK';

export interface BsjpAnalysis {
  qualified: boolean;
  grade: BsjpGrade;
  mode: BsjpMode;
  passedChecks: number;
  totalChecks: number;
  checks: ConfluenceCheck[];
  bandarSignal: 'AKUMULASI_KUAT' | 'NETRAL_TEKNIKAL' | 'RAWAN_GUYURAN';
  bandarNote: string;
  headline: string;
  executionRule: string;
  backtest: BsjpBacktestStats;
  plan: BsjpPlan;
}

export type Validated1to4dGrade =
  | 'PRIORITAS_KETAT'
  | 'LOLOS_VALID'
  | 'PANTAU_DEKAT'
  | 'TIDAK_LOLOS';

export interface Validated1to4dPlan {
  entryClose: number;
  tp1: number; // +3% quick rebound H+1/H+2 (BEI tick-rounded)
  tp2: number; // +5% swing target H+3/H+4 (BEI tick-rounded)
  eodCutLoss: number; // -6% EOD Close Cut Loss (anti-whipsaw intraday)
  riskPct: number;
  rewardTp1Pct: number;
  rewardTp2Pct: number;
  timeStopDays: number;
}

export interface Validated1to4dBacktestStats {
  sampleCount: number; // Historical Rubber-Band triggers on this ticker (6M)
  athHit2PctRate: number; // % hitting >= +2% net (after 0.4% BEI fee) within 1-4 trading days
  athHit3PctRate: number; // % hitting >= +3% net within 1-4 trading days
  avgAth4dNetPct: number; // Avg max high return 1-4D net of 0.4% fee
  avgClose4dNetPct: number; // Avg close H+4 return net of 0.4% fee
}

export interface Validated1to4dAnalysis {
  qualified: boolean; // True ONLY when all 6/6 empirically validated rules pass
  grade: Validated1to4dGrade;
  passedChecks: number;
  totalChecks: number;
  checks: ConfluenceCheck[];
  return10dPct: number;
  distanceToEma20Pct: number;
  rsi14: number;
  clvPct: number;
  isGreenCandle: boolean;
  avgValue20Idr: number;
  ihsgRsi5: number | null;
  ihsgChangePct: number | null;
  ihsgDistanceToEma20Pct: number | null;
  ihsgCrashCaution: boolean;
  crashCautionNote: string | null;
  headline: string;
  executionRule: string;
  plan: Validated1to4dPlan;
  backtest: Validated1to4dBacktestStats;
}

export interface MacroDriverItem {
  id: 'USDIDR' | 'GOLD' | 'OIL' | 'SP500' | 'US10Y';
  symbol: string;
  name: string;
  unit: string;
  lastValue: number;
  change1dPct: number;
  change5dPct: number;
  idxImpact: 'POSITIF' | 'NETRAL' | 'NEGATIF';
  affectedSectors: string[];
  affectedSymbols: string[];
  summary: string;
  lastDate: string;
}

export interface MacroRadarSummary {
  fetchedAt: string;
  foreignFlowEnvironment: 'MENDUKUNG' | 'NETRAL' | 'TERTEKAN';
  headline: string;
  favoredSectors: string[];
  pressuredSectors: string[];
  drivers: MacroDriverItem[];
}

export interface StockMacroAlignment {
  status: 'TAILWIND' | 'NETRAL' | 'HEADWIND';
  detail: string;
}

export interface StockFundamentals {
  peRatio: number | null; // Trailing PER (x)
  forwardPe: number | null;
  pbvRatio: number | null; // Price to Book Value (x)
  epsTtm: number | null; // Earnings per share (Rp)
  bookValuePerShare: number | null; // BVPS (Rp)
  roePct: number | null; // Return on Equity (%)
  derRatio: number | null; // Debt-to-Equity ratio (x)
  netMarginPct: number | null; // Net Profit Margin (%)
  operatingMarginPct: number | null; // Operating Margin (%)
  dividendYieldPct: number | null; // Trailing Annual Dividend Yield (%)
  revenueGrowthPct: number | null; // YoY Revenue Growth (%)
  earningsGrowthPct: number | null; // YoY Earnings Growth (%)
  freeCashFlowIdr: number | null; // Free Cash Flow (Rp)
  marketCapIdr: number | null; // Market Cap (Rp)
  fiftyTwoWeekHigh: number | null;
  fiftyTwoWeekLow: number | null;
  discountFrom52wHighPct: number | null; // % below 52-week high
  enriched: boolean; // true if quoteSummary financialData was fetched
}

export type BuffettGrade = 'BELI_DISKON' | 'PANTAU_NILAI' | 'BUKAN_BUFFETT';

export interface BuffettAnalysis {
  available: boolean;
  qualified: boolean; // true for BELI_DISKON
  grade: BuffettGrade;
  score: number; // 0 to 7
  totalPillars: number;
  pillars: ConfluenceCheck[];
  intrinsicValue: number | null; // Conservative Graham/Earnings intrinsic value (Rp)
  marginOfSafetyPct: number | null; // % discount below intrinsic value
  upsideToIntrinsicPct: number | null; // % upside to intrinsic value
  buyZoneMax: number | null; // Max buy price keeping >= 25% Margin of Safety
  capitalGainHorizon: string; // e.g. "6–24 bulan (Compounding)"
  headline: string;
  actionPlan: string;
  fundamentals: StockFundamentals | null;
}

export interface StockAnalysis {
  symbol: string;
  yahooTicker: string;
  name: string;
  sector: string;
  lastDate: string;
  lastClose: number;
  prevClose: number;
  change: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  volume: number;
  valueTradedIdr: number;
  trend: TrendRegime;
  signal: SignalStatus;
  exitUrgency: ExitUrgency;
  setupLabel: string;
  confluencePassed: number;
  confluenceTotal: number;
  confluenceChecks: ConfluenceCheck[];
  exitWarnings: ExitWarning[];
  manipulationRisk: ManipulationRisk;
  manipulationFlags: string[];
  invisiblePatterns: InvisiblePattern[];
  araWatch: AraWatchInfo;
  multiBagger: MultiBaggerAnalysis;
  bsjp: BsjpAnalysis;
  validated1to4d: Validated1to4dAnalysis;
  buffett: BuffettAnalysis;
  macroAlignment: StockMacroAlignment;
  indicators: TechnicalSnapshot;
  tradePlan: TradePlan;
  candles: Candle[];
  dataProvider: string;
  isStale: boolean;
}

export interface IndexSummary {
  symbol: string;
  name: string;
  lastDate: string;
  lastClose: number;
  change: number;
  changePct: number;
  return20dPct: number;
  ema20: number | null;
  ema50: number | null;
  rsi5?: number | null;
  distanceToEma20Pct?: number | null;
  regime: 'Bullish' | 'Sideways' | 'Bearish';
}

export interface MarketScanResponse {
  scannedAt: string;
  source: string;
  cached: boolean;
  stale: boolean;
  failoverUsed: boolean;
  providerNotes: string;
  ihsg: IndexSummary | null;
  macroRadar: MacroRadarSummary | null;
  stocks: StockAnalysis[];
  failedSymbols: string[];
  summary: {
    totalScanned: number;
    setupBeliCount: number;
    alertKeluarCount: number;
    pantauCount: number;
    araWatchCount: number;
    multiBaggerCount: number;
    trapBlockedCount: number;
    bsjpPriorityCount: number;
    bsjpCandidateCount: number;
    validated1to4dCount: number;
    validated1to4dWatchCount: number;
    buffettBuyCount: number;
    buffettWatchCount: number;
  };
}

export interface NewsArticle {
  title: string;
  link: string;
  publishedAt: string;
  source: string;
  sentiment: 'POSITIF' | 'NETRAL' | 'NEGATIF';
  matchedKeywords: string[];
}

export interface SentimentReport {
  symbol: string;
  fetchedAt: string;
  provider: string;
  overall: 'POSITIF' | 'NETRAL' | 'NEGATIF' | 'TIDAK_TERSEDIA';
  score: number; // -100 to +100
  positiveCount: number;
  negativeCount: number;
  neutralCount: number;
  articles: NewsArticle[];
  note?: string;
}

export interface ForeignFlowManualNote {
  foreignFlow: 'NET_BUY' | 'NETRAL' | 'NET_SELL';
  brokerFlow: 'AKUMULASI' | 'CAMPURAN' | 'DISTRIBUSI';
  updatedAt: string;
}

export interface PortfolioPosition {
  id: string;
  symbol: string;
  entryPrice: number;
  lots: number;
  cutLoss: number;
  targetProfit: number;
  entryDate: string;
  notes?: string;
}

export interface CronScanReport {
  ok: boolean;
  executedAt: string;
  stale: boolean;
  failoverUsed: boolean;
  ihsg: IndexSummary | null;
  macroRadar: {
    foreignFlowEnvironment: 'MENDUKUNG' | 'NETRAL' | 'TERTEKAN';
    headline: string;
    favoredSectors: string[];
    pressuredSectors: string[];
  } | null;
  buySetups: Array<{
    symbol: string;
    lastClose: number;
    changePct: number;
    setupLabel: string;
    entryMin: number;
    entryMax: number;
    cutLoss: number;
    tp1: number;
    tp2: number;
    riskRewardRatio: number;
    confluence: string;
    cmf20: number;
    manipulationRisk: ManipulationRisk;
  }>;
  bsjpCandidates: Array<{
    symbol: string;
    lastClose: number;
    changePct: number;
    grade: BsjpGrade;
    mode?: BsjpMode;
    clvPct: number;
    winRateNextDayPct: number;
    avgNextHighPct: number;
    morningFadeRatePct: number;
    bandarSignal: BsjpAnalysis['bandarSignal'];
    sampleCount: number;
    morningTp1: number;
    morningCutLoss: number;
  }>;
  araWatchCandidates: Array<{
    symbol: string;
    lastClose: number;
    changePct: number;
    stage: AraWatchInfo['stage'];
    headline: string;
    araPriceEstimate: number;
  }>;
  multiBaggerCandidates: Array<{
    symbol: string;
    lastClose: number;
    changePct: number;
    stage: MultiBaggerStage;
    fundamentalProfile?: MultiBaggerFundamentalProfile;
    score: number;
    totalSymptoms: number;
    upDownVolumeRatio15d: number;
    pivotPrice: number;
    ema20: number;
    cutLoss: number;
    peRatio?: number | null;
    pbvRatio?: number | null;
    roePct?: number | null;
    derRatio?: number | null;
    financialAuditSummary?: string;
    headline: string;
  }>;
  buffettCandidates?: Array<{
    symbol: string;
    lastClose: number;
    grade: BuffettGrade;
    score: number;
    totalPillars: number;
    peRatio: number | null;
    pbvRatio: number | null;
    roePct: number | null;
    derRatio: number | null;
    dividendYieldPct: number | null;
    intrinsicValue: number | null;
    marginOfSafetyPct: number | null;
    upsideToIntrinsicPct: number | null;
    headline: string;
  }>;
  dayTradeCandidates?: Array<{
    symbol: string;
    lastPrice: number;
    changePct: number;
    grade: DayTradeGrade;
    setupType: DayTradeSetupType;
    isStaircase?: boolean;
    staircaseSteps?: number;
    roomToAraPct?: number;
    rvolIntraday: number;
    vwap: number;
    distToVwapPct: number;
    avgRange5dPct: number;
    tp1: number;
    cutLoss: number;
    headline: string;
  }>;
  exitAlerts: Array<{
    symbol: string;
    lastClose: number;
    changePct: number;
    exitUrgency: ExitUrgency;
    manipulationRisk: ManipulationRisk;
    reasons: string[];
  }>;
  notifications: {
    telegramSent: boolean;
    discordSent: boolean;
    telegramParts?: number;
    discordParts?: number;
    message?: string;
  };
  ipoRadar?: {
    exitAlerts: Array<{
      symbol: string;
      name: string;
      tradingDay: number;
      livePrice: number;
      ipoPrice: number | null;
      gainFromIpoPct: number | null;
      athPrice: number | null;
      drawdownFromAthPct: number | null;
      urgency: IpoExitUrgency;
      dangerScore: number;
      headline: string;
      actionPlan: string;
      trailingStopPrice: number;
      triggers: string[];
      brokerCheckReminder: string;
    }>;
    activeNewListings: Array<{
      symbol: string;
      name: string;
      tradingDay: number;
      livePrice: number;
      gainFromIpoPct: number | null;
      autoVerdictLabel: string;
      autoDecisionSummary: string;
    }>;
    upcomingIpos: Array<{
      symbol: string;
      name: string;
      priceRangeText: string;
      ipoValueBillionIdr: number | null;
      estimatedAraPrice: number | null;
      araLimitPct: number | null;
      autoVerdictLabel: string;
      autoDecisionSummary: string;
    }>;
  };
  acquisitionRadar?: Array<{
    symbol: string;
    name: string;
    lastPrice: number;
    changePct: number;
    phase: AcquisitionPhase;
    catalystType: CorporateCatalystType;
    catalystLabel: string;
    score: number;
    totalChecks: number;
    marketCapTrillionIdr: number | null;
    insiderPct: number | null;
    gainFrom52wLowPct: number;
    volExpansionRatio: number;
    ema20: number;
    headline: string;
    newsTitle: string;
    isMultiWavePaniCandidate?: boolean;
    multiWaveStage?: MultiWaveStage;
    multiWaveStageLabel?: string;
    conglomerateGroup?: string | null;
    hasAssetInjectionCycle?: boolean;
    weeklyEma20?: number;
    weeksAboveWeeklyEma20?: number;
    baseOnBaseDetected?: boolean;
    paniScore?: number;
    paniSummary?: string;
  }>;
  stealthBaseRadar?: Array<{
    symbol: string;
    name: string;
    lastPrice: number;
    changePct: number;
    status: StealthBaseStatus;
    convictionStage: StealthBaseConvictionStage;
    convictionLabel: string;
    weeksInZone: number;
    firstTriggerDate: string | null;
    firstTriggerPrice: number | null;
    gainSinceFirstTriggerPct: number | null;
    discoverySource: StealthBaseDiscoverySource;
    bucket: StealthBaseBucket;
    bucketLabel: string;
    volSurge4wVs20w: number;
    upDownVolRatio8w: number;
    gainFrom52wLowPct: number;
    marketCapTrillionIdr: number | null;
    insiderPct: number | null;
    roePct: number | null;
    revenueGrowthPct: number | null;
    earningsGrowthPct: number | null;
    trailingStopWeeklyEma20: number;
    cutLossBase?: number;
    stage2Reason: string;
    stealthPatternType?: StealthBasePatternType;
    probeCount60d?: number;
    probeMaxVolRatio?: number;
    boxLow60d?: number;
    boxHigh60d?: number;
    boxRangePct60d?: number;
    awakeningDayValIdr?: number;
  }>;
  preSurgeRadar?: Array<{
    symbol: string;
    name: string;
    lastPrice: number;
    changePct: number;
    subPattern: PreSurgeSubPattern;
    subPatternLabel: string;
    grade: PreSurgeGrade;
    score: number;
    totalChecks: number;
    species?: StockSpecies;
    speciesLabel?: string;
    maxAllocationPct?: number;
    winProbabilityPct?: number;
    backtestWinRate2dPct?: number;
    backtestSampleCount?: number;
    backtestQuality?: PreSurgeBacktestStats['qualityTag'];
    relativeStrength5dVsIhsgPct?: number | null;
    insidersPct?: number | null;
    rocketAwakeningVolX?: number | null;
    rocketDaysSinceAwakening?: number | null;
    clvHighCount10d?: number;
    distributionStatus?: DistributionStatus;
    distributionWarnings?: string[];
    sellTriggerPrice?: number;
    dryUpPct: number;
    volRatio20d: number;
    lastHourVolSharePct: number | null;
    lastHourAction: string;
    rsi14: number;
    distToSupportPct: number;
    distToEma20Pct: number;
    floorDays: number;
    peRatio: number | null;
    roePct: number | null;
    dividendYieldPct: number | null;
    entryAreaMax: number;
    cutLoss: number;
    tp1: number;
    brokerChecklist: string;
    sympathyGroupName?: string | null;
    sympathyLeaderSymbol?: string | null;
    sympathyLeaderChangePct?: number | null;
    greenStreakDays?: number;
  }>;
  disclosureCatalysts?: Array<{
    symbol: string;
    name: string;
    lastPrice: number;
    changePct: number;
    ret5dPct: number;
    marketCapTrillionIdr: number | null;
    category: DisclosureCategory;
    categoryLabel: string;
    verdict: DisclosureVerdict;
    impactScore: number;
    transactionValueText: string | null;
    txToMarketCapPct: number | null;
    useOfProceeds: UseOfProceedsClass;
    useOfProceedsLabel: string;
    exerciseOrTenderPrice: number | null;
    priceGapVsMarketPct: number | null;
    pricedInStatus: 'BELUM_PRICED_IN' | 'MULAI_GERAK' | 'RAWAN_SELL_ON_NEWS';
    isGoPrivateOrDelisting: boolean;
    counterparty: string | null;
    dilutionPct?: number | null;
    corporateDangerLevel?: 'KRITIS' | 'WASPADA' | null;
    dangerReasons?: string[];
    reasonSummary: string;
    sourceTitle: string;
    sourceName: string;
    sourceUrl: string;
  }>;
  hundredXRadar?: Array<{
    symbol: string;
    name: string;
    lastPrice: number;
    changePct: number;
    marketCapTrillionIdr: number | null;
    insiderPct: number | null;
    verdict: HundredXVerdict;
    verdictLabel: string;
    score100x: number;
    gainFrom52wLowPct: number;
    themeSector: string | null;
    conglomerateOrInvestor: string | null;
    txToMarketCapPct: number | null;
    internalSummary: string;
    externalSummary: string;
    sharpThesis: string;
    riskNote: string;
    trailingEma20w: number;
    peakDrawdownStop?: number | null;
    dnaScientificPassed?: boolean;
    dnaScientificTags?: string[];
    hasKbliOrSectorPivot?: boolean;
    probes60dCount?: number;
    multiDayStatus?: MultiDayTrendStatus;
    multiDayLabel?: string;
    trackedTradingDays?: number;
    firstSignalDate?: string | null;
    firstSignalPrice?: number | null;
    gainSinceFirstSignalPct?: number | null;
    sourceUrl: string | null;
  }>;
  validated1to4dCandidates?: Array<{
    symbol: string;
    name: string;
    lastClose: number;
    changePct: number;
    grade: Validated1to4dGrade;
    return10dPct: number;
    distanceToEma20Pct: number;
    rsi14: number;
    clvPct: number;
    avgValue20Idr: number;
    ihsgRsi5: number | null;
    ihsgCrashCaution: boolean;
    tp1: number;
    tp2: number;
    eodCutLoss: number;
    backtestSampleCount: number;
    backtestAthHit2PctRate: number;
    backtestAvgAth4dNetPct: number;
    headline: string;
  }>;
}

export type IpoDecisionVerdict =
  | 'HOLD_MULTI_ARA'
  | 'HOLD_KETAT_TRAILING'
  | 'JUAL_CEPAT_EXIT'
  | 'HINDARI_DISTRIBUSI';

export type IpoDayState =
  | 'LOCKED_ARA'
  | 'RECOVERED_ARA'
  | 'CRACKED_ARA'
  | 'LOCKED_ARB'
  | 'SUSPENDED'
  | 'NORMAL';

export interface IpoDayRecord {
  dayNumber: number;
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  changePctFromPrev: number;
  gainFromIpoPct: number;
  volume: number;
  turnoverOfIpoPct: number | null;
  cumulativeTurnoverPct: number | null;
  dayState: IpoDayState;
}

export interface IpoAuditCheck {
  label: string;
  passed: boolean;
  detail: string;
}

export interface IpoDay1LiveInput {
  symbol: string;
  ipoPrice: number;
  ipoSharesMillion: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  currentPrice: number;
  volumeLots: number;
  bidQueueStatus: 'TEBAL_TERKUNCI' | 'MENIPIS' | 'BONGKAR';
  underwriterFlow: 'TAHAN_AKUMULASI' | 'NETRAL' | 'DISTRIBUSI';
}

export interface IpoDay1Evaluation {
  symbol: string;
  ipoPrice: number;
  ipoShares: number;
  ipoValueIdr: number;
  araLimitPct: number;
  araPrice: number;
  arbPrice: number;
  currentGainPct: number;
  turnoverPct: number;
  clvPct: number;
  isLockedAra: boolean;
  touchedAraThenCracked: boolean;
  verdict: IpoDecisionVerdict;
  verdictTitle: string;
  verdictAction: string;
  pyramidingRule: string;
  exitTriggerRule: string;
  checks: IpoAuditCheck[];
}

export type IpoExitUrgency = 'KELUAR_DARURAT' | 'WASPADA_DISTRIBUSI' | 'AMAN_TAHAN';

export interface IpoExitAlert {
  urgency: IpoExitUrgency;
  dangerScore: number;
  headline: string;
  actionPlan: string;
  trailingStopPrice: number;
  triggers: string[];
  brokerCheckReminder: string;
}

export interface IpoHistoricalReport {
  symbol: string;
  name: string;
  sector: string;
  listingDate: string;
  ipoPrice: number;
  ipoPriceEstimated: boolean;
  ipoShares: number | null;
  ipoValueIdr: number | null;
  tradingDaysSinceIpo: number;
  currentPrice: number;
  lastDate: string;
  gainFromIpoPct: number;
  athPrice: number;
  athDate: string;
  gainToAthPct: number;
  drawdownFromAthPct: number;
  lockedAraStreakFromDay1: number;
  suspendedDays: number;
  day1Evaluation: IpoDay1Evaluation;
  currentPhaseVerdict: IpoDecisionVerdict;
  currentPhaseTitle: string;
  currentPhaseNote: string;
  exitAlert: IpoExitAlert;
  firstCrackDay: {
    dayNumber: number;
    date: string;
    high: number;
    close: number;
    turnoverPct: number | null;
  } | null;
  history: IpoDayRecord[];
  dataProvider: string;
  isStale: boolean;
}

export type AutoIpoVerdict =
  | IpoDecisionVerdict
  | 'SIAP_PANTAU_RLCO_PROFILE'
  | 'SIAP_PANTAU_HATI_HATI'
  | 'WASPADA_DITUNDA';

export interface AutoDiscoveredIpoItem {
  symbol: string;
  name: string;
  stage: 'SEDANG_IPO_HARI_AWAL' | 'AKAN_IPO' | 'PASCA_IPO_TERBARU';
  stageLabel: string;
  ipoPriceMin: number | null;
  ipoPriceMax: number | null;
  priceRangeText: string;
  ipoSharesMillion: number | null;
  ipoValueBillionIdr: number | null;
  estimatedAraPrice: number | null;
  araLimitPct: number | null;
  hasDelayOrCancelWarning: boolean;
  headline: string;
  source: string;
  publishedAt: string;
  newsLink: string;
  listingDate: string | null;
  tradingDaysSinceIpo: number | null;
  livePrice: number | null;
  gainFromIpoPct: number | null;
  day1LockedAra: boolean | null;
  day1TurnoverPct: number | null;
  lockedAraStreak: number | null;
  athPrice: number | null;
  drawdownFromAthPct: number | null;
  exitAlert: IpoExitAlert | null;
  autoVerdict: AutoIpoVerdict;
  autoVerdictLabel: string;
  autoDecisionSummary: string;
  telegramLine: string;
}

export interface AutoIpoRadarResponse {
  scannedAt: string;
  provider: string;
  stale: boolean;
  exitAlerts: AutoDiscoveredIpoItem[];
  activeNewListings: AutoDiscoveredIpoItem[];
  upcomingIpos: AutoDiscoveredIpoItem[];
  recentListings: AutoDiscoveredIpoItem[];
}

export type DayTradeGrade = 'SIAP_EKSEKUSI' | 'PANTAU_VWAP' | 'JEBAKAN_FOMO' | 'TIDAK_LAYAK';

export type DayTradeSetupType =
  | 'STAIRCASE_VWAP'
  | 'BREAKOUT_AWAL'
  | 'PULLBACK_VWAP'
  | 'JEBAKAN_PUCUK'
  | 'JEBAKAN_GUYURAN'
  | 'NETRAL';

export interface IntradayBar {
  timeWib: string; // HH:mm
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  vwap: number;
}

export interface DayTradePlan {
  entryIdeal: number;
  entryMax: number;
  cutLoss: number;
  tp1: number;
  tp2: number;
  riskPct: number;
  rewardTp1Pct: number;
  netRewardAfterFeePct: number; // Net after ~0.40% BEI buy+sell fee
  riskRewardNet: number;
  lotCostIdr: number;
}

export interface DayTradeCandidate {
  symbol: string;
  name: string;
  sector: string;
  tradingDate: string;
  lastBarTimeWib: string;
  lastPrice: number;
  prevClose: number;
  changePct: number;
  dayHigh: number;
  dayLow: number;
  vwap: number;
  distToVwapPct: number;
  orb15High: number;
  orb15Low: number;
  intradayRangePct: number;
  avgRange5dPct: number;
  upperWickPct: number;
  rvolIntraday: number;
  intradayValueIdr: number;
  momentum5m: 'MENGUAT' | 'KONSOLIDASI' | 'MELEMAH';
  isStaircase: boolean;
  staircaseSteps: number;
  staircaseLow: number;
  roomToAraPct: number;
  grade: DayTradeGrade;
  setupType: DayTradeSetupType;
  score: number;
  totalChecks: number;
  checks: ConfluenceCheck[];
  headline: string;
  trapWarning: string | null;
  executionRule: string;
  plan: DayTradePlan;
  bars: IntradayBar[];
}

export interface DayTradeIhsgStatus {
  tradingDate: string;
  lastTimeWib: string;
  lastPrice: number;
  prevClose: number;
  changePct: number;
  vwap: number;
  aboveVwap: boolean;
  mode: 'AGRESIF_TERUKUR' | 'DEFENSIF_IHSG_MERAH';
  note: string;
}

export interface DayTradeScanResponse {
  scannedAt: string;
  cached: boolean;
  stale: boolean;
  ihsgIntraday: DayTradeIhsgStatus | null;
  summary: {
    totalScanned: number;
    staircaseCount: number;
    readyCount: number;
    watchVwapCount: number;
    trapBlockedCount: number;
    highVelocityCount: number;
  };
  candidates: DayTradeCandidate[];
}

export type CorporateCatalystType =
  | 'BACKDOOR_TRANSFORMASI'
  | 'AKUISISI_PENGENDALI'
  | 'TENDER_OFFER_NEGOSIASI'
  | 'RIGHTS_ISSUE_STRATEGIS'
  | 'RUMOR_KORPORASI';

export type AcquisitionPhase =
  | 'FASE_AWAL_AKUMULASI'
  | 'FASE_KONFIRMASI_TREN'
  | 'SUDAH_TERLAMBAT_EUFORIA'
  | 'DISTRIBUSI_PASCA_PUNCAK';

export interface AcquisitionNewsItem {
  title: string;
  source: string;
  publishedAt: string;
  link: string;
  matchedCatalysts: string[];
}

export type MultiWaveStage =
  | 'JILID_1_PENGENDALI_MASUK'
  | 'JILID_2_BASE_ON_BASE'
  | 'JILID_3_EKSPANSI_ASET'
  | 'BELUM_BERJILID';

export interface AcquisitionCandidate {
  symbol: string;
  name: string;
  sector: string;
  lastDate: string;
  lastPrice: number;
  changePct: number;
  marketCapTrillionIdr: number | null;
  insiderPct: number | null;
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
  low52w: number;
  high52w: number;
  gainFrom52wLowPct: number;
  drawdownFrom52wHighPct: number;
  ema20: number;
  ema50: number;
  cmf20: number;
  volExpansionRatio: number;
  avgValue20Idr: number;
  catalystType: CorporateCatalystType;
  catalystLabel: string;
  phase: AcquisitionPhase;
  phaseLabel: string;
  score: number;
  totalChecks: number;
  checks: ConfluenceCheck[];
  headline: string;
  riskWarning: string;
  trailingStopEma20: number;
  isMultiWavePaniCandidate: boolean;
  multiWaveStage: MultiWaveStage;
  multiWaveStageLabel: string;
  conglomerateGroup: string | null;
  hasAssetInjectionCycle: boolean;
  weeklyEma20: number;
  weeksAboveWeeklyEma20: number;
  baseOnBaseDetected: boolean;
  paniScore: number;
  paniSummary: string;
  newsCount: number;
  latestNews: AcquisitionNewsItem[];
  candles: Candle[];
}

export interface AcquisitionRadarResponse {
  scannedAt: string;
  cached: boolean;
  stale: boolean;
  provider: string;
  summary: {
    totalDetected: number;
    earlyPhaseCount: number;
    confirmationPhaseCount: number;
    lateOrDistributionCount: number;
    multiWavePaniCount: number;
  };
  candidates: AcquisitionCandidate[];
}

export type DisclosureCategory =
  | 'KONTRAK_TRANSAKSI_MATERIAL'
  | 'RIGHTS_ISSUE_EKSPANSI'
  | 'MTO_TENDER_OFFER'
  | 'BUYBACK_SAHAM'
  | 'AKUISISI_INVESTOR_STRATEGIS'
  | 'DIVIDEN_LABA_LONJAK'
  | 'RISIKO_DILUSI_KORPORASI';

export type UseOfProceedsClass =
  | 'EKSPANSI_PRODUKTIF'
  | 'UTANG_MODAL_KERJA'
  | 'CAMPURAN'
  | 'TIDAK_RELEVAN';

export type DisclosureVerdict =
  | 'KATALIS_PENGGEREK'
  | 'BAHAYA_KORPORASI'
  | 'PANTAU_MODERAT'
  | 'DISARING_RENDAH';

export interface DisclosureCatalystItem {
  symbol: string;
  name: string;
  sector: string;
  lastDate: string;
  lastPrice: number;
  changePct: number;
  ret5dPct: number;
  marketCapIdr: number | null;
  marketCapTrillionIdr: number | null;
  avgValue20Idr: number;
  category: DisclosureCategory;
  categoryLabel: string;
  verdict: DisclosureVerdict;
  verdictLabel: string;
  impactScore: number;
  transactionValueIdr: number | null;
  transactionValueText: string | null;
  txToMarketCapPct: number | null;
  useOfProceeds: UseOfProceedsClass;
  useOfProceedsLabel: string;
  exerciseOrTenderPrice: number | null;
  priceGapVsMarketPct: number | null;
  pricedInStatus: 'BELUM_PRICED_IN' | 'MULAI_GERAK' | 'RAWAN_SELL_ON_NEWS';
  isGoPrivateOrDelisting: boolean;
  counterparty: string | null;
  dilutionPct?: number | null;
  corporateDangerLevel?: 'KRITIS' | 'WASPADA' | null;
  dangerReasons?: string[];
  reasonSummary: string;
  sourceTitle: string;
  sourceName: string;
  sourceUrl: string;
  publishedAt: string;
}

export interface DisclosureRadarResponse {
  scannedAt: string;
  cached: boolean;
  stale: boolean;
  provider: string;
  usdIdrRate: number;
  summary: {
    totalRawScanned: number;
    totalFilteredCatalysts: number;
    highImpactDriversCount: number;
    corporateDangerCount: number;
    highTxRatioCount: number;
    mtoOrBuybackUpsideCount: number;
  };
  items: DisclosureCatalystItem[];
}

export type HundredXVerdict =
  | 'KANDIDAT_EMAS_100X'
  | 'RADAR_DINI_100X'
  | 'TERLAMBAT_ATAU_BESAR';

export type MultiDayTrendStatus =
  | 'TREN_PANJANG_TERKONFIRMASI'
  | 'UJI_KONSISTENSI'
  | 'DETEKSI_AWAL'
  | 'GAGAL_FOMO_SESAAT';

export interface MultiDayPersistenceMetrics {
  status: MultiDayTrendStatus;
  statusLabel: string;
  shortTag: string;
  trackedTradingDays: number;
  firstSignalDate: string | null;
  firstSignalPrice: number | null;
  gainSinceFirstSignalPct: number | null;
  peakSinceFirstSignal: number | null;
  drawdownFromPeakPct: number | null;
  baseFloorPrice: number | null;
  heldAboveBase: boolean;
  higherLowsConfirmed: boolean;
  daysAboveEma20Last15: number;
  upDownVolRatioSinceSignal: number | null;
  peakDrawdownStop: number | null;
  verdictDetail: string;
}

export interface HundredXCandidate {
  symbol: string;
  name: string;
  sector: string;
  lastDate: string;
  lastPrice: number;
  changePct: number;
  ret5dPct: number;
  marketCapIdr: number | null;
  marketCapTrillionIdr: number | null;
  insiderPct: number | null;
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
  revenueGrowthPct: number | null;
  netMarginPct: number | null;
  cashBillionIdr: number | null;
  debtBillionIdr: number | null;
  low52w: number;
  high52w: number;
  gainFrom52wLowPct: number;
  avgValue20Idr: number;
  volSurgeRatio: number;
  weeklyEma20: number;
  aboveWeeklyEma20: boolean;
  verdict: HundredXVerdict;
  verdictLabel: string;
  score100x: number;
  internalScore: number;
  externalScore: number;
  themeSector: string | null;
  conglomerateOrInvestor: string | null;
  txValueText: string | null;
  txToMarketCapPct: number | null;
  /** Scientific 5-Super-Bagger DNA (MGLV/UDNG/CBRE/TRUK/PGUN) */
  dnaScientificPassed: boolean;
  dnaScientificTags: string[];
  hasKbliOrSectorPivot: boolean;
  probes60dCount: number;
  isSupplyInelasticBase: boolean;
  /** Deterministic Multi-Day Persistence Tracker (Anti-FOMO Verification) */
  multiDayTracking: MultiDayPersistenceMetrics;
  discoverySources: string[];
  internalChecks: ConfluenceCheck[];
  externalChecks: ConfluenceCheck[];
  internalSummary: string;
  externalSummary: string;
  sharpThesis: string;
  riskNote: string;
  sourceHeadline: string | null;
  sourceUrl: string | null;
}

export interface HundredXRadarResponse {
  scannedAt: string;
  cached: boolean;
  stale: boolean;
  provider: string;
  summary: {
    totalEvaluated: number;
    goldenCandidatesCount: number;
    earlyRadarCount: number;
    microCapUnder2TCount: number;
    tightFloatCount: number;
    dnaScientificCount: number;
    confirmedLongTrendCount: number;
    consistencyTestCount: number;
    fomoFailedCount: number;
  };
  candidates: HundredXCandidate[];
}

export type StealthBaseBucket =
  | 'BACKDOOR_CANGKANG'
  | 'COMPOUNDER_FUNDAMENTAL'
  | 'SWING_BIASA';

export type StealthBaseStatus = 'TRIGGER_AKTIF' | 'SIAGA_BASE';

export type StealthBaseConvictionStage =
  | 'SIAP_EKSEKUSI_ARAH_JELAS'
  | 'AWAKENING_PRA_BERITA'
  | 'TERKONFIRMASI_BERTAHAN'
  | 'STEALTH_PROBE_KOTAK'
  | 'BARU_MASUK'
  | 'SIAGA_BASE';

export type StealthBasePatternType =
  | 'WEEKLY_BASE'
  | 'STEALTH_PROBE'
  | 'AWAKENING_BREAKOUT';

export type StealthBaseDiscoverySource =
  | 'AUTO_SHELL_BEI'
  | 'BERITA_KORPORASI'
  | 'UNIVERSE_108'
  | 'AUDIT_MANUAL';

export interface StealthBaseCandidate {
  symbol: string;
  name: string;
  sector: string;
  lastDate: string;
  lastPrice: number;
  changePct: number;
  status: StealthBaseStatus;
  statusLabel: string;
  convictionStage: StealthBaseConvictionStage;
  convictionLabel: string;
  stealthPatternType: StealthBasePatternType;
  weeksInZone: number;
  firstTriggerDate: string | null;
  firstTriggerPrice: number | null;
  gainSinceFirstTriggerPct: number | null;
  higherLowCount: number;
  discoverySource: StealthBaseDiscoverySource;
  bucket: StealthBaseBucket;
  bucketLabel: string;
  volSurge4wVs20w: number;
  upDownVolRatio8w: number;
  ema10w: number;
  ema20w: number;
  low52w: number;
  high52w: number;
  gainFrom52wLowPct: number;
  ret20wPct: number;
  /** Daily 45-60d Pre-Catalyst Stealth Probe / Awakening Box metrics (IDEA Jul-Sep DNA) */
  probeCount60d?: number;
  probeMaxVolRatio?: number;
  probeGreenVsRedVolRatio?: number;
  lastProbeDate?: string | null;
  boxLow60d?: number;
  boxHigh60d?: number;
  boxRangePct60d?: number;
  boxFloorHigherLow?: boolean;
  awakeningDayValIdr?: number;
  marketCapTrillionIdr: number | null;
  insiderPct: number | null;
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
  derRatio: number | null;
  revenueGrowthPct: number | null;
  earningsGrowthPct: number | null;
  dividendYieldPct: number | null;
  hasCorporateNews: boolean;
  stage1Score: number;
  stage1Total: number;
  stage1Checks: ConfluenceCheck[];
  stage2Reason: string;
  actionGuide: string;
  trailingStopWeeklyEma20: number;
  cutLossBase: number;
  weeklyCloses: Array<{ date: string; close: number; ema20w: number | null; volume: number }>;
}

export interface StealthBaseRadarResponse {
  scannedAt: string;
  cached: boolean;
  stale: boolean;
  provider: string;
  totalScanned: number;
  autoShellScannedCount: number;
  summary: {
    activeTriggerCount: number;
    watchBaseCount: number;
    directionClearCount: number;
    multiWeekConfirmedCount: number;
    stealthProbeCount: number;
    awakeningBreakoutCount: number;
    autoShellDiscoveredCount: number;
    backdoorBucketCount: number;
    compounderBucketCount: number;
    swingBucketCount: number;
  };
  candidates: StealthBaseCandidate[];
}

export type PreSurgeSubPattern =
  | 'ROKET_BANGUN'
  | 'KEREK_PELAN'
  | 'ESKALASI_BREAKOUT'
  | 'REVERSAL_SAPU_LANTAI'
  | 'SIMPATI_GRUP'
  | 'IGNITION_1_2H'
  | 'VOLUME_DRY_UP'
  | 'JENUH_TAMPUNG_SORE'
  | 'ALARM_DISTRIBUSI';

export type DistributionStatus = 'AMAN_DIKEREK' | 'WASPADA_CHURNING' | 'SIAP_JUAL_DISTRIBUSI';

export type PreSurgeGrade = 'SIAP_SORE' | 'PANTAU_1530';

export type PreSurgeDiscoverySource = 'UNIVERSE_108' | 'ACTIVE_BEI_SCAN' | 'AUDIT_MANUAL';

export type StockSpecies =
  | 'BIG_CAP_INSTITUSI'
  | 'KONGLOMERASI_NARASI'
  | 'SIKLIKAL_KOMODITAS'
  | 'LAPIS_3_MOMENTUM';

export type MarketRegimeMode = 'AGRESIF' | 'SELEKTIF' | 'DEFENSIF_TAHAN_CASH';

export interface MarketRegimeGate {
  mode: MarketRegimeMode;
  modeLabel: string;
  ihsgClose: number | null;
  ihsgChangePct: number | null;
  ihsgReturn5dPct: number | null;
  ihsgAboveEma20: boolean | null;
  usdIdr: number | null;
  usdIdrChangePct: number | null;
  sizeMultiplier: number; // 1.0 (AGRESIF), 0.75 (SELEKTIF), 0.5 (DEFENSIF)
  minProbabilityThreshold: number; // 60 / 65 / 70
  actionSummary: string;
}

export interface PreSurgeBacktestStats {
  sampleCount: number; // Number of historical triggers over ~1 year on this exact ticker
  winRate2dPct: number; // % of triggers hitting >= +2.5% within 1-2 trading days before -3.5% breakdown
  avgMaxGain2dPct: number; // Average max high % within T+1..T+2
  avgMaxDrawdown2dPct: number; // Average max low % within T+1..T+2 (negative)
  expectancyPct: number; // Estimated net average return per trade after 0.4% BEI fee
  qualityTag: 'TERUJI_TINGGI' | 'CUKUP_TERUJI' | 'SAMPEL_SEDIKIT' | 'RAWAN_FAKEOUT';
}

export interface PreSurgeDailyBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ema20: number | null;
}

export interface PreSurgeCandidate {
  symbol: string;
  name: string;
  sector: string;
  lastDate: string;
  lastPrice: number;
  changePct: number;
  subPattern: PreSurgeSubPattern;
  subPatternLabel: string;
  grade: PreSurgeGrade;
  gradeLabel: string;
  discoverySource: PreSurgeDiscoverySource;
  score: number;
  totalChecks: number;
  checks: ConfluenceCheck[];
  // Species & Accuracy Calibration
  species: StockSpecies;
  speciesLabel: string;
  speciesPlaybook: string;
  maxAllocationPct: number;
  relativeStrength5dVsIhsgPct: number | null;
  winProbabilityPct: number;
  backtest1y: PreSurgeBacktestStats;
  // Key microstructure metrics
  peakVol12d: number;
  peakVolDate: string;
  todayVol: number;
  avgVol20d: number;
  avgValue20Idr: number;
  todayValueIdr: number;
  dryUpPct: number; // % contraction vs 12d peak volume (e.g., 75% - 95% for COIN/DGNS)
  volRatio20d: number; // projected todayVol / avgVol20d
  lastHourVolSharePct: number | null; // % of today's volume occurring >= 14:45 WIB (e.g., 41% for HEAL)
  lastHourAction: string;
  rsi14: number;
  ema10: number;
  ema20: number;
  ema50: number;
  support20: number;
  distToSupportPct: number;
  distToEma20Pct: number;
  floorDays: number;
  floorRange3dPct: number;
  clvPct: number;
  clvHighCount10d: number; // How many of last 10 sessions closed >= 68% CLV (DEWI marking-the-close signature)
  obvHolding: boolean;
  // Distribution & Daily Exit Radar
  distributionStatus: DistributionStatus;
  distributionLabel: string;
  distributionWarnings: string[];
  sellTriggerPrice: number; // Exact EMA10 / 3-day floor where daily trader must exit before ARB
  // Fundamental safety shield & Tight-Float Rocket DNA
  peRatio: number | null;
  pbvRatio: number | null;
  roePct: number | null;
  dividendYieldPct: number | null;
  insidersPct: number | null; // % held by controlling insiders (>=50% = tight float like MGLV/JARR/PGUN/CBRE)
  rocketAwakeningVolX: number | null; // Awakening volume surge vs sleeping 20d avg
  rocketDaysSinceAwakening: number | null; // 0 = waking up today, 1..5 = T+1..T+5 holding above awakening Low
  greenStreakDays: number; // Consecutive green sessions (used for ESKALASI_BREAKOUT Pola RATU/MGLV)
  sympathyGroupName: string | null; // Conglomerate group name when triggered by SIMPATI_GRUP
  sympathyLeaderSymbol: string | null; // Breakout sibling/child ticker driving sympathy (e.g. RATU -> RAJA)
  sympathyLeaderChangePct: number | null;
  fundamentalNote: string;
  // Tight execution plan
  entryAreaMin: number;
  entryAreaMax: number;
  cutLoss: number;
  tp1: number;
  tp2: number;
  riskPct: number;
  rewardTp1Pct: number;
  lotCostIdr: number;
  headline: string;
  brokerChecklist: string;
  recentBars: PreSurgeDailyBar[];
}

export interface PreSurgeRadarResponse {
  scannedAt: string;
  cached: boolean;
  stale: boolean;
  provider: string;
  totalScanned: number;
  dynamicScannedCount: number;
  marketRegime: MarketRegimeGate;
  summary: {
    totalDetected: number;
    readySoreCount: number;
    watch1530Count: number;
    rocketAwakeningCount: number;
    kerekPelanCount: number;
    eskalasiBreakoutCount: number;
    reversalSapuLantaiCount: number;
    simpatiGrupCount: number;
    ignition12hCount: number;
    volumeDryUpCount: number;
    jenuhTampungCount: number;
    alarmDistribusiCount: number;
    highProbCount: number;
  };
  candidates: PreSurgeCandidate[];
}
