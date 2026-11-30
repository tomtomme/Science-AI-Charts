import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import {
  getPricingMonitorStatus,
  runPricingCheck,
} from './server/pricingMonitor.ts';
import {
  getGdpxMonitorStatus,
  runGdpxCheck,
  updateGdpxPreferences,
} from './server/gdpxMonitor.ts';
import {
  getIntegrityMonitorStatus,
  runIntegrityCheck,
  updateIntegrityPreferences,
} from './server/integrityMonitor.ts';
import {
  getValsMonitorStatus,
  runValsCheck,
  updateValsPreferences,
} from './server/valsMonitor.ts';
import {
  getSimpleBenchMonitorStatus,
  runSimpleBenchCheck,
  updateSimpleBenchPreferences,
} from './server/simpleBenchMonitor.ts';
import {
  getAaMonitorStatus,
  runAaCheck,
  updateAaPreferences,
} from './server/aaMonitor.ts';
import {
  researchNewModelRowDraft,
  resolveBatchApiModelIds,
} from './server/modelRowResearcher.ts';
import {
  getOrRefreshLabTiersEnTranslation,
  getOrRefreshWeeklyTranslation,
} from './server/sheetTranslator.ts';
import { fetchLabsGridFromPublishedHtml, fetchMainO1LinksFromPublishedHtml } from './server/labsGrid.ts';
import {
  getWeeklyFallbackSnapshot,
  startWeeklySnapshotMaintenance,
} from './server/weeklySnapshot.ts';

async function createAppServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const port =
    process.env.NODE_ENV === 'production' ? Number(process.env.PORT) || 3000 : 3000;

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  app.get('/api/labs-grid', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const grid = await fetchLabsGridFromPublishedHtml(forceRefresh);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json(grid);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch labs formatting grid.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/sheet-o1-links', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const data = await fetchMainO1LinksFromPublishedHtml(forceRefresh);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch sheet cell O1 links.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/snapshots/weekly', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const snapshot = await getWeeklyFallbackSnapshot(forceRefresh);
      if (!snapshot) {
        return res.status(404).json({ error: 'Weekly fallback snapshot not yet available.' });
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json(snapshot);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load weekly fallback snapshot.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/translations/sheet', async (req, res) => {
    try {
      const body = req.body || {};
      const payload = {
        a1: String(body.a1 || ''),
        c1: String(body.c1 || ''),
        categoryNames: Array.isArray(body.categoryNames) ? body.categoryNames.map(String) : [],
        compositeScoreNames: Array.isArray(body.compositeScoreNames) ? body.compositeScoreNames.map(String) : [],
        retiredCategoryNames: Array.isArray(body.retiredCategoryNames) ? body.retiredCategoryNames.map(String) : [],
        b34: String(body.b34 || ''),
        c34: String(body.c34 || ''),
        n34: String(body.n34 || ''),
        o34: String(body.o34 || ''),
      };
      const force = body.force === true;
      const result = await getOrRefreshWeeklyTranslation(payload, force);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sheet translation failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/translations/lab-tiers', async (req, res) => {
    try {
      const rawEntries = req.body?.entries;
      const entries: Record<string, string> = {};
      if (rawEntries && typeof rawEntries === 'object') {
        for (const [key, value] of Object.entries(rawEntries)) {
          if (typeof key === 'string' && typeof value === 'string' && value.trim()) {
            entries[key] = value.trim();
          }
        }
      }
      const result = await getOrRefreshLabTiersEnTranslation(entries);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Lab tiers translation failed.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/pricing-monitor/status', async (_req, res) => {
    try {
      const status = await getPricingMonitorStatus();
      res.json(status);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load pricing monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/pricing-monitor/check', async (req, res) => {
    try {
      const models = Array.isArray(req.body?.models) ? req.body.models : undefined;
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const report = await runPricingCheck({ models, trigger });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Pricing check failed.';
      const statusCode =
        message.includes('GEMINI_API_KEY') || message.includes('Google Sheets connection required')
          ? 400
          : message.includes('429')
          ? 429
          : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  app.get('/api/gdpx-monitor/status', async (_req, res) => {
    try {
      const status = await getGdpxMonitorStatus();
      res.json(status);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load GDPx monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gdpx-monitor/check', async (req, res) => {
    try {
      const models = Array.isArray(req.body?.models) ? req.body.models : undefined;
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined;
      const manualMappings =
        req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runGdpxCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'GDPx check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gdpx-monitor/preferences', async (req, res) => {
    try {
      const report = await updateGdpxPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined,
        ignoreIds: Array.isArray(req.body?.ignoreIds) ? req.body.ignoreIds : undefined,
        unignoreIds: Array.isArray(req.body?.unignoreIds) ? req.body.unignoreIds : undefined,
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: Array.isArray(req.body?.unmapIds) ? req.body.unmapIds : undefined,
        models: Array.isArray(req.body?.models) ? req.body.models : undefined,
      });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update GDPx preferences.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/integrity-monitor/status', async (_req, res) => {
    try {
      const status = await getIntegrityMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load Integrity-Bench monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/integrity-monitor/check', async (req, res) => {
    try {
      const models = Array.isArray(req.body?.models) ? req.body.models : undefined;
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined;
      const manualMappings =
        req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runIntegrityCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Integrity-Bench check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/integrity-monitor/preferences', async (req, res) => {
    try {
      const report = await updateIntegrityPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined,
        ignoreIds: Array.isArray(req.body?.ignoreIds) ? req.body.ignoreIds : undefined,
        unignoreIds: Array.isArray(req.body?.unignoreIds) ? req.body.unignoreIds : undefined,
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: Array.isArray(req.body?.unmapIds) ? req.body.unmapIds : undefined,
        models: Array.isArray(req.body?.models) ? req.body.models : undefined,
      });
      res.json({ report });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update Integrity-Bench preferences.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/vals-monitor/status', async (_req, res) => {
    try {
      const status = await getValsMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load Vals Index monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/vals-monitor/check', async (req, res) => {
    try {
      const models = Array.isArray(req.body?.models) ? req.body.models : undefined;
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined;
      const manualMappings =
        req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runValsCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Vals Index check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/vals-monitor/preferences', async (req, res) => {
    try {
      const report = await updateValsPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined,
        ignoreIds: Array.isArray(req.body?.ignoreIds) ? req.body.ignoreIds : undefined,
        unignoreIds: Array.isArray(req.body?.unignoreIds) ? req.body.unignoreIds : undefined,
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: Array.isArray(req.body?.unmapIds) ? req.body.unmapIds : undefined,
        models: Array.isArray(req.body?.models) ? req.body.models : undefined,
      });
      res.json({ report });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update Vals Index preferences.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/simplebench-monitor/status', async (_req, res) => {
    try {
      const status = await getSimpleBenchMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load SimpleBench monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/simplebench-monitor/check', async (req, res) => {
    try {
      const models = Array.isArray(req.body?.models) ? req.body.models : undefined;
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined;
      const manualMappings =
        req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runSimpleBenchCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SimpleBench check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/simplebench-monitor/preferences', async (req, res) => {
    try {
      const report = await updateSimpleBenchPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined,
        ignoreIds: Array.isArray(req.body?.ignoreIds) ? req.body.ignoreIds : undefined,
        unignoreIds: Array.isArray(req.body?.unignoreIds) ? req.body.unignoreIds : undefined,
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: Array.isArray(req.body?.unmapIds) ? req.body.unmapIds : undefined,
        models: Array.isArray(req.body?.models) ? req.body.models : undefined,
      });
      res.json({ report });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update SimpleBench preferences.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/aa-monitor/status', async (_req, res) => {
    try {
      const status = await getAaMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load Artificial Analysis monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/aa-monitor/check', async (req, res) => {
    try {
      const models = Array.isArray(req.body?.models) ? req.body.models : undefined;
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined;
      const manualMappings =
        req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runAaCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Artificial Analysis check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/aa-monitor/preferences', async (req, res) => {
    try {
      const report = await updateAaPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined,
        ignoreIds: Array.isArray(req.body?.ignoreIds) ? req.body.ignoreIds : undefined,
        unignoreIds: Array.isArray(req.body?.unignoreIds) ? req.body.unignoreIds : undefined,
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: Array.isArray(req.body?.unmapIds) ? req.body.unmapIds : undefined,
        models: Array.isArray(req.body?.models) ? req.body.models : undefined,
      });
      res.json({ report });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Failed to update Artificial Analysis preferences.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/model-research/draft', async (req, res) => {
    try {
      const body = req.body || {};
      const validMonitors = new Set(['aa', 'gdpx', 'vals', 'simpleBench', 'integrity']);
      const sourceMonitor = validMonitors.has(body.sourceMonitor) ? body.sourceMonitor : 'aa';
      const sourceId = String(body.sourceId || '').trim().slice(0, 160);
      const modelName = String(body.modelName || '').trim().slice(0, 160);
      if (!modelName) {
        return res.status(400).json({ error: 'modelName is required.' });
      }
      const draft = await researchNewModelRowDraft({
        sourceMonitor,
        sourceId,
        modelName,
        creatorHint: typeof body.creatorHint === 'string' ? body.creatorHint.slice(0, 100) : undefined,
        releaseDateHint:
          typeof body.releaseDateHint === 'string' ? body.releaseDateHint.slice(0, 20) : undefined,
        isOpenWeightsHint:
          typeof body.isOpenWeightsHint === 'boolean' ? body.isOpenWeightsHint : undefined,
        knownScores:
          body.knownScores && typeof body.knownScores === 'object' ? body.knownScores : undefined,
        existingCompanies: Array.isArray(body.existingCompanies)
          ? body.existingCompanies.slice(0, 60)
          : undefined,
      });
      res.json({ draft });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Model row research failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/model-research/backfill-api-ids', async (req, res) => {
    try {
      const body = req.body || {};
      const rawModels = Array.isArray(body.models) ? body.models : [];
      if (rawModels.length === 0) {
        return res.status(400).json({ error: 'models array is required.' });
      }
      const sanitized = rawModels
        .slice(0, 400)
        .map((m: any) => ({
          sheetRowNumber: Number(m?.sheetRowNumber ?? 0),
          name: String(m?.name || '').trim().slice(0, 160),
          aaModelName:
            typeof m?.aaModelName === 'string' ? m.aaModelName.trim().slice(0, 160) : undefined,
          companyName: String(m?.companyName || '').trim().slice(0, 100),
          releaseDate:
            typeof m?.releaseDate === 'string' ? m.releaseDate.trim().slice(0, 20) : undefined,
          existingApiModelId:
            typeof m?.existingApiModelId === 'string'
              ? m.existingApiModelId.trim().slice(0, 160)
              : undefined,
          existingApiModelSource:
            typeof m?.existingApiModelSource === 'string'
              ? m.existingApiModelSource.trim().slice(0, 120)
              : undefined,
          existingApiEndpointUrl:
            typeof m?.existingApiEndpointUrl === 'string'
              ? m.existingApiEndpointUrl.trim().slice(0, 260)
              : undefined,
        }))
        .filter((m: { sheetRowNumber: number; name: string }) => m.sheetRowNumber > 0 && m.name);

      const data = await resolveBatchApiModelIds(sanitized);
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Batch API model ID lookup failed.';
      res.status(500).json({ error: message });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: isHmrDisabled ? false : { server: httpServer },
        ws: isHmrDisabled ? (false as const) : undefined,
      },
      appType: 'spa',
    });

    if (isHmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) return next();
          const code = result.code.replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket connection disabled via DISABLE_HMR=true */'
          );
          res.status(200).type('application/javascript').send(code);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err);
    process.exit(1);
  });

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
    startWeeklySnapshotMaintenance();
  });
}

createAppServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
