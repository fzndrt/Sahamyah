import express from 'express';
import {
  buildCompactCronResponse,
  dispatchServerNotifications,
  executeCronScan,
  fetchIpoAnalysis,
  fetchSingleStockAnalysis,
  getNotificationConfigStatus,
  scanIdxMarket,
  verifyCronAuthorization,
} from './idxFetcher.ts';
import {
  auditSingleAcquisitionCandidate,
  discoverAcquisitionCandidates,
} from './idxAcquisitionRadar.ts';
import { auditCustomDayTradeSymbols, scanIntradayDayTrade } from './idxDayTrade.ts';
import { scanDisclosureImpactRadar } from './idxDisclosureRadar.ts';
import {
  auditSingleHundredXSymbol,
  scanHundredXRadar,
} from './idxHundredXRadar.ts';
import { discoverAndAnalyzeIpos } from './idxIpoRadar.ts';
import { fetchStockSentiment } from './idxSentiment.ts';
import {
  auditSingleStealthBase,
  scanStealthBaseRadar,
} from './idxStealthBaseRadar.ts';
import {
  auditSinglePreSurgeSymbol,
  scanPreSurgeAfternoonRadar,
} from './idxPreSurgeRadar.ts';

export function createApiApp(): express.Express {
  const app = express();

  // Restore original /api/* route path when Vercel rewrites /api/(.*) -> /api/index?__path=$1
  app.use((req, _res, next) => {
    const rawUrl = req.url || '/';
    const qIdx = rawUrl.indexOf('?');
    const pathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const rawSearch = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '';
    const params = new URLSearchParams(rawSearch);
    const rewrittenPath = params.get('__path');
    const hadRewriteParam = params.has('__path');
    if (hadRewriteParam) {
      params.delete('__path');
    }

    const isRewriteEntry =
      pathname === '/' ||
      pathname === '/index' ||
      pathname === '/api' ||
      pathname === '/api/' ||
      pathname === '/api/index' ||
      pathname === '/api/index/';

    if (isRewriteEntry) {
      const headerOriginal =
        (typeof req.headers['x-vercel-original-path'] === 'string' &&
          req.headers['x-vercel-original-path']) ||
        (typeof req.headers['x-matched-path'] === 'string' &&
        req.headers['x-matched-path'] !== '/api/index'
          ? req.headers['x-matched-path']
          : '') ||
        (typeof req.headers['x-invoke-path'] === 'string' &&
        req.headers['x-invoke-path'] !== '/api/index'
          ? req.headers['x-invoke-path']
          : '');

      let restoredPath = '';
      if (rewrittenPath) {
        const sanitized = rewrittenPath
          .replace(/^\/+/, '')
          .replace(/\/{2,}/g, '/');
        if (
          sanitized &&
          sanitized !== 'index' &&
          !sanitized.includes('..') &&
          !/[\r\n\0]/.test(sanitized)
        ) {
          restoredPath = `/api/${sanitized}`;
        }
      } else if (headerOriginal) {
        const headerPath = headerOriginal.split('?')[0];
        if (
          headerPath.startsWith('/api/') &&
          headerPath !== '/api/index' &&
          !headerPath.includes('..') &&
          !/[\r\n\0]/.test(headerPath)
        ) {
          restoredPath = headerPath;
        }
      }

      if (restoredPath) {
        const cleanQuery = params.toString();
        req.url = cleanQuery ? `${restoredPath}?${cleanQuery}` : restoredPath;
      }
    } else if (hadRewriteParam) {
      const cleanQuery = params.toString();
      req.url = cleanQuery ? `${pathname}?${cleanQuery}` : pathname;
    }

    next();
  });

  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'pilar-idx',
      failoverReady: true,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/config/status', (_req, res) => {
    res.json(getNotificationConfigStatus());
  });

  app.get('/api/market/scan', async (req, res) => {
    try {
      const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols : '';
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const symbols = rawSymbols
        ? rawSymbols
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : undefined;

      const result = await scanIdxMarket({ symbols, forceRefresh: force });
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memindai pasar IDX';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/market/stock', async (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol : '';
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const analysis = await fetchSingleStockAnalysis(rawSymbol, force);
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
      res.json(analysis);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memuat data emiten IDX';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/market/stock/:symbol', async (req, res) => {
    try {
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const analysis = await fetchSingleStockAnalysis(req.params.symbol, force);
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
      res.json(analysis);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memuat data emiten IDX';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/market/sentiment', async (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol : '';
      const report = await fetchStockSentiment(rawSymbol);
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memuat sentimen berita';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/market/ipo', async (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol : '';
      const ipoPriceRaw = typeof req.query.ipoPrice === 'string' ? Number(req.query.ipoPrice) : NaN;
      const ipoSharesMillionRaw =
        typeof req.query.ipoSharesMillion === 'string' ? Number(req.query.ipoSharesMillion) : NaN;

      const report = await fetchIpoAnalysis(rawSymbol, {
        ipoPrice: Number.isFinite(ipoPriceRaw) && ipoPriceRaw > 0 ? ipoPriceRaw : undefined,
        ipoShares:
          Number.isFinite(ipoSharesMillionRaw) && ipoSharesMillionRaw > 0
            ? Math.round(ipoSharesMillionRaw * 1_000_000)
            : undefined,
      });

      res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
      res.json(report);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menganalisis emiten IPO IDX';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/market/ipo-radar', async (req, res) => {
    try {
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await discoverAndAnalyzeIpos(force);
      res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=600');
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memindai radar IPO otomatis';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/market/acquisition-radar', async (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
      if (rawSymbol) {
        const candidate = await auditSingleAcquisitionCandidate(rawSymbol);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ candidate });
        return;
      }
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await discoverAcquisitionCandidates(force);
      res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=600');
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal memindai radar dini akuisisi / backdoor BEI';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/market/disclosure-radar', async (req, res) => {
    try {
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await scanDisclosureImpactRadar(force);
      res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=600');
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal memindai katalis keterbukaan informasi penggerek harga BEI';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/market/hundred-x-radar', async (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
      if (rawSymbol) {
        const candidate = await auditSingleHundredXSymbol(rawSymbol);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ candidate });
        return;
      }
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const [disclosureData, acquisitionData, stealthData] = await Promise.all([
        scanDisclosureImpactRadar(false).catch(() => null),
        discoverAcquisitionCandidates(false).catch(() => null),
        scanStealthBaseRadar(false).catch(() => null),
      ]);
      const result = await scanHundredXRadar({
        forceRefresh: force,
        disclosureData,
        acquisitionData,
        stealthData,
      });
      res.setHeader('Cache-Control', 's-maxage=180, stale-while-revalidate=600');
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal memindai Radar Pemburu 100x Micro-Cap Transformasi BEI';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/market/stealth-base', async (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
      if (rawSymbol) {
        const candidate = await auditSingleStealthBase(rawSymbol);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ candidate });
        return;
      }
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const acq = await discoverAcquisitionCandidates(false).catch(() => null);
      const extraSymbols = (acq?.candidates ?? []).map((c) => c.symbol);
      const result = await scanStealthBaseRadar(force, extraSymbols);
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=900');
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal memindai Radar Stealth Base Mingguan 2-Tahap BEI';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/market/pre-surge-sore', async (req, res) => {
    try {
      const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : '';
      if (rawSymbol) {
        const candidate = await auditSinglePreSurgeSymbol(rawSymbol);
        res.setHeader('Cache-Control', 'no-store');
        res.json({ candidate });
        return;
      }
      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await scanPreSurgeAfternoonRadar(force);
      res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=300');
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Gagal memindai Radar Pra-Lonjakan Sore (Pola 1)';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/market/daytrade', async (req, res) => {
    try {
      const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols : '';
      const customList = rawSymbols
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      if (customList.length > 0) {
        const result = await auditCustomDayTradeSymbols(customList);
        res.setHeader('Cache-Control', 'no-store');
        res.json(result);
        return;
      }

      const force = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await scanIntradayDayTrade(force);
      res.setHeader('Cache-Control', 's-maxage=30, stale-while-revalidate=60');
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal memindai radar day trader 5m';
      res.status(502).json({ error: message });
    }
  });

  const handleCron = async (req: express.Request, res: express.Response) => {
    if (!verifyCronAuthorization(req.headers)) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized. Sertakan header Authorization: Bearer <CRON_SECRET>.',
      });
      return;
    }

    try {
      const mode = req.query.mode === 'intraday' ? 'intraday' : 'full';
      const forceDaily = req.query.forceDaily === '1' || req.query.forceDaily === 'true';
      const verbose = req.query.verbose === '1' || req.query.verbose === 'true';
      const report = await executeCronScan({ mode, forceDaily });
      res.setHeader('Cache-Control', 'no-store');
      res.json(verbose ? report : buildCompactCronResponse(report, mode));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menjalankan cron scan IDX';
      res.status(502).json({ ok: false, error: message });
    }
  };

  app.get('/api/cron/scan', handleCron);
  app.post('/api/cron/scan', handleCron);

  app.post('/api/alerts/test', async (req, res) => {
    if (!verifyCronAuthorization(req.headers)) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized. Sertakan header Authorization: Bearer <CRON_SECRET>.',
      });
      return;
    }

    try {
      const nowWib = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
      const result = await dispatchServerNotifications(
        `PILAR IDX — Uji Koneksi Alert Berhasil\nWaktu: ${nowWib} WIB\nStatus: Server & jalur failover siap mengirim sinyal swing, anti-jebakan, dan peringatan dini keluar.`
      );
      res.json({ ok: result.telegramSent || result.discordSent, ...result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengirim uji alert';
      res.status(502).json({ ok: false, error: message });
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({
      ok: false,
      error: `Endpoint API tidak ditemukan: ${req.method} ${req.path}`,
    });
  });

  // Global safe error guard so unexpected request errors never crash Express
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const message = err instanceof Error ? err.message : 'Terjadi kesalahan internal server';
      if (!res.headersSent) {
        res.status(500).json({ error: message });
      }
    }
  );

  return app;
}
