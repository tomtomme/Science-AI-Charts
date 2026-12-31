import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import {
  createRateLimiter,
  requireAuthenticatedUser,
  resolveOptionalAuthUser,
} from './server/utils/authAndRateLimit.ts';

// Keep background fetch/network glitches from crashing the long-running dev server
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection in server:', reason);
});

async function createAppServer() {
  const app = express();
  app.disable('x-powered-by');
  const httpServer = http.createServer(app);
  const port =
    process.env.NODE_ENV === 'production' ? Number(process.env.PORT) || 3000 : 3000;

  // Baseline browser security headers (keeps iframe compatibility for AI Studio preview)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), payment=(), usb=()');
    if (
      process.env.NODE_ENV === 'production' &&
      (req.secure || req.headers['x-forwarded-proto'] === 'https')
    ) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  const aiEndpointLimiter = createRateLimiter({
    name: 'ai',
    maxRequests: 20,
    windowMs: 10 * 60_000,
  });
  const auditBatchLimiter = createRateLimiter({
    name: 'audit-batch',
    maxRequests: 120,
    windowMs: 10 * 60_000,
  });
  const monitorCheckLimiter = createRateLimiter({
    name: 'monitor-check',
    maxRequests: 25,
    windowMs: 5 * 60_000,
  });
  const monitorPrefsLimiter = createRateLimiter({
    name: 'monitor-prefs',
    maxRequests: 180,
    windowMs: 5 * 60_000,
  });
  const translationLimiter = createRateLimiter({
    name: 'translations',
    maxRequests: 30,
    windowMs: 10 * 60_000,
  });
  const publicProxyReadLimiter = createRateLimiter({
    name: 'proxy-read',
    maxRequests: 90,
    windowMs: 5 * 60_000,
  });
  const publicProxyRefreshLimiter = createRateLimiter({
    name: 'proxy-refresh',
    maxRequests: 6,
    windowMs: 5 * 60_000,
  });

  const limitRefreshQuery: express.RequestHandler = (req, res, next) => {
    const isRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    if (isRefresh) {
      return publicProxyRefreshLimiter(req, res, next);
    }
    return publicProxyReadLimiter(req, res, next);
  };

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
      ),
    });
  });

  app.get('/api/labs-grid', limitRefreshQuery, async (req, res) => {
    try {
      const { fetchLabsGridFromPublishedHtml } = await import('./server/labsGrid.ts');
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const grid = await fetchLabsGridFromPublishedHtml(forceRefresh);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json(grid);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch labs formatting grid.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/sheet-o1-links', limitRefreshQuery, async (req, res) => {
    try {
      const { fetchMainO1LinksFromPublishedHtml } = await import('./server/labsGrid.ts');
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const data = await fetchMainO1LinksFromPublishedHtml(forceRefresh);
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.json(data);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch sheet cell O1 links.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/snapshots/weekly', limitRefreshQuery, async (req, res) => {
    try {
      const { getWeeklyFallbackSnapshot } = await import('./server/weeklySnapshot.ts');
      const wantsRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const forceRefresh = wantsRefresh && Boolean(await resolveOptionalAuthUser(req));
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

  app.post('/api/translations/sheet', translationLimiter, async (req, res) => {
    try {
      const { getOrRefreshWeeklyTranslation } = await import('./server/sheetTranslator.ts');
      const body = req.body || {};
      const payload = {
        a1: String(body.a1 || '').slice(0, 400),
        c1: String(body.c1 || '').slice(0, 4000),
        categoryNames: Array.isArray(body.categoryNames)
          ? body.categoryNames.slice(0, 16).map((s: unknown) => String(s || '').slice(0, 160))
          : [],
        compositeScoreNames: Array.isArray(body.compositeScoreNames)
          ? body.compositeScoreNames.slice(0, 8).map((s: unknown) => String(s || '').slice(0, 120))
          : [],
        retiredCategoryNames: Array.isArray(body.retiredCategoryNames)
          ? body.retiredCategoryNames.slice(0, 12).map((s: unknown) => String(s || '').slice(0, 160))
          : [],
        b34: String(body.b34 || '').slice(0, 400),
        c34: String(body.c34 || '').slice(0, 30_000),
        n34: String(body.n34 || '').slice(0, 400),
        o34: String(body.o34 || '').slice(0, 30_000),
      };
      const user = await resolveOptionalAuthUser(req);
      const force = body.force === true;
      if (force && !user) {
        return res.status(401).json({
          error: 'Authentication required to force-refresh translations.',
        });
      }
      const result = await getOrRefreshWeeklyTranslation(payload, force, Boolean(user));
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sheet translation failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/translations/lab-tiers', translationLimiter, async (req, res) => {
    try {
      const { getOrRefreshLabTiersEnTranslation } = await import('./server/sheetTranslator.ts');
      const rawEntries = req.body?.entries;
      const entries: Record<string, string> = Object.create(null);
      const forbiddenKeys = new Set(['__proto__', 'constructor', 'prototype']);
      if (rawEntries && typeof rawEntries === 'object' && !Array.isArray(rawEntries)) {
        let count = 0;
        for (const [key, value] of Object.entries(rawEntries)) {
          if (count >= 120) break;
          if (typeof key === 'string' && typeof value === 'string' && value.trim()) {
            const cleanKey = key.trim().slice(0, 120);
            const cleanVal = value.trim().slice(0, 2000);
            if (cleanKey && !forbiddenKeys.has(cleanKey) && cleanVal) {
              entries[cleanKey] = cleanVal;
              count += 1;
            }
          }
        }
      }
      const user = await resolveOptionalAuthUser(req);
      const result = await getOrRefreshLabTiersEnTranslation(entries, Boolean(user));
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Lab tiers translation failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/translations/storylines', translationLimiter, async (req, res) => {
    try {
      const { getOrRefreshStorylinesTranslation } = await import('./server/sheetTranslator.ts');
      const body = req.body || {};
      const rawStorylines = Array.isArray(body.storylines) ? body.storylines : [];
      const storylines: string[] = [];
      for (const item of rawStorylines) {
        if (storylines.length >= 300) break;
        if (typeof item === 'string') {
          const clean = item.trim().slice(0, 400);
          if (clean) storylines.push(clean);
        }
      }
      const user = await resolveOptionalAuthUser(req);
      const force = body.force === true;
      if (force && !user) {
        return res.status(401).json({
          error: 'Authentication required to force-refresh storyline translations.',
        });
      }
      const result = await getOrRefreshStorylinesTranslation(storylines, force, Boolean(user));
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Storyline translation failed.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/pricing-monitor/status', async (_req, res) => {
    try {
      const { getPricingMonitorStatus } = await import('./server/pricingMonitor.ts');
      const status = await getPricingMonitorStatus();
      res.json(status);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load pricing monitor status.';
      res.status(500).json({ error: message });
    }
  });

  const MAX_MONITOR_MODELS = 800;
  const MAX_PREF_IDS = 500;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const boundModels = (raw: unknown): any[] | undefined =>
    Array.isArray(raw) ? raw.slice(0, MAX_MONITOR_MODELS) : undefined;
  const boundIds = (raw: unknown): string[] | undefined =>
    Array.isArray(raw) ? raw.slice(0, MAX_PREF_IDS).map((s) => String(s || '')) : undefined;

  app.post('/api/pricing-monitor/check', requireAuthenticatedUser, aiEndpointLimiter, async (req, res) => {
    try {
      const { runPricingCheck } = await import('./server/pricingMonitor.ts');
      const models = boundModels(req.body?.models);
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
      const { getGdpxMonitorStatus } = await import('./server/gdpxMonitor.ts');
      const status = await getGdpxMonitorStatus();
      res.json(status);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load GDPx monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gdpx-monitor/check', requireAuthenticatedUser, monitorCheckLimiter, async (req, res) => {
    try {
      const { runGdpxCheck } = await import('./server/gdpxMonitor.ts');
      const models = boundModels(req.body?.models);
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = replaceAll ? boundIds(req.body?.ignoredIds) : undefined;
      const manualMappings =
        replaceAll && req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runGdpxCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'GDPx check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/gdpx-monitor/preferences', requireAuthenticatedUser, monitorPrefsLimiter, async (req, res) => {
    try {
      const { updateGdpxPreferences } = await import('./server/gdpxMonitor.ts');
      const report = await updateGdpxPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: boundIds(req.body?.ignoredIds),
        ignoreIds: boundIds(req.body?.ignoreIds),
        unignoreIds: boundIds(req.body?.unignoreIds),
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: boundIds(req.body?.unmapIds),
        models: boundModels(req.body?.models),
      });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update GDPx preferences.';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/integrity-monitor/status', async (_req, res) => {
    try {
      const { getIntegrityMonitorStatus } = await import('./server/integrityMonitor.ts');
      const status = await getIntegrityMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load Integrity-Bench monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/integrity-monitor/check', requireAuthenticatedUser, monitorCheckLimiter, async (req, res) => {
    try {
      const { runIntegrityCheck } = await import('./server/integrityMonitor.ts');
      const models = boundModels(req.body?.models);
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = replaceAll ? boundIds(req.body?.ignoredIds) : undefined;
      const manualMappings =
        replaceAll && req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runIntegrityCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Integrity-Bench check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/integrity-monitor/preferences', requireAuthenticatedUser, monitorPrefsLimiter, async (req, res) => {
    try {
      const { updateIntegrityPreferences } = await import('./server/integrityMonitor.ts');
      const report = await updateIntegrityPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: boundIds(req.body?.ignoredIds),
        ignoreIds: boundIds(req.body?.ignoreIds),
        unignoreIds: boundIds(req.body?.unignoreIds),
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: boundIds(req.body?.unmapIds),
        models: boundModels(req.body?.models),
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
      const { getValsMonitorStatus } = await import('./server/valsMonitor.ts');
      const status = await getValsMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load Vals Index monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/vals-monitor/check', requireAuthenticatedUser, monitorCheckLimiter, async (req, res) => {
    try {
      const { runValsCheck } = await import('./server/valsMonitor.ts');
      const models = boundModels(req.body?.models);
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = replaceAll ? boundIds(req.body?.ignoredIds) : undefined;
      const manualMappings =
        replaceAll && req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runValsCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Vals Index check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/vals-monitor/preferences', requireAuthenticatedUser, monitorPrefsLimiter, async (req, res) => {
    try {
      const { updateValsPreferences } = await import('./server/valsMonitor.ts');
      const report = await updateValsPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: boundIds(req.body?.ignoredIds),
        ignoreIds: boundIds(req.body?.ignoreIds),
        unignoreIds: boundIds(req.body?.unignoreIds),
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: boundIds(req.body?.unmapIds),
        models: boundModels(req.body?.models),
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
      const { getSimpleBenchMonitorStatus } = await import('./server/simpleBenchMonitor.ts');
      const status = await getSimpleBenchMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load SimpleBench monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/simplebench-monitor/check', requireAuthenticatedUser, monitorCheckLimiter, async (req, res) => {
    try {
      const { runSimpleBenchCheck } = await import('./server/simpleBenchMonitor.ts');
      const models = boundModels(req.body?.models);
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = replaceAll ? boundIds(req.body?.ignoredIds) : undefined;
      const manualMappings =
        replaceAll && req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runSimpleBenchCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'SimpleBench check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/simplebench-monitor/preferences', requireAuthenticatedUser, monitorPrefsLimiter, async (req, res) => {
    try {
      const { updateSimpleBenchPreferences } = await import('./server/simpleBenchMonitor.ts');
      const report = await updateSimpleBenchPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: boundIds(req.body?.ignoredIds),
        ignoreIds: boundIds(req.body?.ignoreIds),
        unignoreIds: boundIds(req.body?.unignoreIds),
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: boundIds(req.body?.unmapIds),
        models: boundModels(req.body?.models),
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
      const { getAaMonitorStatus } = await import('./server/aaMonitor.ts');
      const status = await getAaMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load Artificial Analysis monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/aa-monitor/check', requireAuthenticatedUser, monitorCheckLimiter, async (req, res) => {
    try {
      const { runAaCheck } = await import('./server/aaMonitor.ts');
      const models = boundModels(req.body?.models);
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = replaceAll ? boundIds(req.body?.ignoredIds) : undefined;
      const manualMappings =
        replaceAll && req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runAaCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Artificial Analysis check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/aa-monitor/preferences', requireAuthenticatedUser, monitorPrefsLimiter, async (req, res) => {
    try {
      const { updateAaPreferences } = await import('./server/aaMonitor.ts');
      const report = await updateAaPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: boundIds(req.body?.ignoredIds),
        ignoreIds: boundIds(req.body?.ignoreIds),
        unignoreIds: boundIds(req.body?.unignoreIds),
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: boundIds(req.body?.unmapIds),
        models: boundModels(req.body?.models),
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

  app.post(
    '/api/aa-monitor/resolve-reasoning',
    requireAuthenticatedUser,
    monitorCheckLimiter,
    async (req, res) => {
      try {
        const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
        if (rows.length > 600) {
          res.status(400).json({ error: 'Too many rows requested (max 600).' });
          return;
        }
        const { resolveReasoningForRows } = await import('./server/reasoningResolver.ts');
        const result = await resolveReasoningForRows(rows);
        res.json(result);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to resolve multi-source reasoning flags.';
        res.status(500).json({ error: message });
      }
    }
  );


  const sanitizeFutureRumorsBody = (body: Record<string, unknown> | undefined) => {
    const existingModelNames = Array.isArray(body?.existingModelNames)
      ? body.existingModelNames
          .map((n: unknown) => String(n || '').trim())
          .filter(Boolean)
          .slice(0, 300)
      : [];
    const existingExpectationsNote =
      typeof body?.existingExpectationsNote === 'string'
        ? body.existingExpectationsNote.slice(0, 800)
        : undefined;
    const targetCount =
      typeof body?.targetCount === 'number'
        ? Math.max(5, Math.min(12, Math.round(body.targetCount)))
        : 10;
    const labTrajectories = Array.isArray(body?.labTrajectories)
      ? body.labTrajectories.slice(0, 32)
      : undefined;
    const existingFutureModels = Array.isArray(body?.existingFutureModels)
      ? body.existingFutureModels.slice(0, 40)
      : undefined;
    return {
      existingModelNames,
      existingFutureModels,
      existingExpectationsNote,
      labTrajectories,
      targetCount,
    };
  };

  app.post(
    '/api/future-rumors/jobs',
    requireAuthenticatedUser,
    monitorCheckLimiter,
    async (req, res) => {
      try {
        const ownerUid = (req as express.Request & { authUser?: { uid: string } }).authUser?.uid;
        if (!ownerUid) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        const { startFutureRumorsJob } = await import('./server/futureRumorsResearcher.ts');
        const payload = sanitizeFutureRumorsBody(req.body);
        const job = startFutureRumorsJob(payload, ownerUid);
        res.status(202).json({ job });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to start future rumors job.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.get(
    '/api/future-rumors/jobs/:jobId',
    requireAuthenticatedUser,
    auditBatchLimiter,
    async (req, res) => {
      try {
        const ownerUid = (req as express.Request & { authUser?: { uid: string } }).authUser?.uid;
        const jobId = String(req.params?.jobId || '').trim();
        if (!ownerUid || !jobId || jobId.length > 80) {
          res.status(404).json({ error: 'Job not found.' });
          return;
        }
        const { getFutureRumorsJob } = await import('./server/futureRumorsResearcher.ts');
        const job = getFutureRumorsJob(jobId, ownerUid);
        if (!job) {
          res.status(404).json({ error: 'Job not found or expired.' });
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.json({ job });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to read future rumors job status.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/future-rumors/research',
    requireAuthenticatedUser,
    monitorCheckLimiter,
    async (req, res) => {
      try {
        const { researchFutureRumoredModels } = await import('./server/futureRumorsResearcher.ts');
        const payload = sanitizeFutureRumorsBody(req.body);
        const report = await researchFutureRumoredModels(payload);
        res.json({ report });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Future rumors research failed.';
        res.status(500).json({ error: message });
      }
    }
  );

  app.get('/api/free-api-monitor/status', async (_req, res) => {
    try {
      const { getFreeApiMonitorStatus } = await import('./server/freeApiMonitor.ts');
      const status = await getFreeApiMonitorStatus();
      res.json(status);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load Free-API monitor status.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/free-api-monitor/check', requireAuthenticatedUser, monitorCheckLimiter, async (req, res) => {
    try {
      const { runFreeApiCheck } = await import('./server/freeApiMonitor.ts');
      const rawModels = Array.isArray(req.body?.models) ? req.body.models.slice(0, 800) : undefined;
      const models = rawModels
        ? rawModels
            .map((m: any) => ({
              id: String(m?.id || '').trim().slice(0, 160),
              name: String(m?.name || '').trim().slice(0, 160),
              displayName: String(m?.displayName || '').trim().slice(0, 160),
              companyName: String(m?.companyName || '').trim().slice(0, 100),
              releaseDate: String(m?.releaseDate || '').trim().slice(0, 20),
              sheetRowNumber: Number(m?.sheetRowNumber ?? 0),
              storyline: String(m?.storyline || '').trim().slice(0, 400),
              apiLink: String(m?.apiLink || '').trim().slice(0, 320),
              apiModelId: String(m?.apiModelId || '').trim().slice(0, 160),
              apiModelSource: String(m?.apiModelSource || '').trim().slice(0, 120),
              apiEndpointUrl: String(m?.apiEndpointUrl || '').trim().slice(0, 320),
            }))
            .filter((m: { sheetRowNumber: number; id: string }) => m.sheetRowNumber >= 2 && Boolean(m.id))
        : undefined;
      const trigger = req.body?.trigger === 'daily_auto' ? 'daily_auto' : 'manual';
      const replaceAll = req.body?.replaceAll === true;
      const ignoredIds = replaceAll && Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined;
      const manualMappings =
        replaceAll && req.body?.manualMappings && typeof req.body.manualMappings === 'object'
          ? req.body.manualMappings
          : undefined;
      const report = await runFreeApiCheck({ models, trigger, replaceAll, ignoredIds, manualMappings });
      res.json({ report });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Free-API check failed.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/free-api-monitor/preferences', requireAuthenticatedUser, monitorPrefsLimiter, async (req, res) => {
    try {
      const { updateFreeApiPreferences } = await import('./server/freeApiMonitor.ts');
      const rawModels = Array.isArray(req.body?.models) ? req.body.models.slice(0, 800) : undefined;
      const models = rawModels
        ? rawModels
            .map((m: any) => ({
              id: String(m?.id || '').trim().slice(0, 160),
              name: String(m?.name || '').trim().slice(0, 160),
              displayName: String(m?.displayName || '').trim().slice(0, 160),
              companyName: String(m?.companyName || '').trim().slice(0, 100),
              releaseDate: String(m?.releaseDate || '').trim().slice(0, 20),
              sheetRowNumber: Number(m?.sheetRowNumber ?? 0),
              storyline: String(m?.storyline || '').trim().slice(0, 400),
              apiLink: String(m?.apiLink || '').trim().slice(0, 320),
              apiModelId: String(m?.apiModelId || '').trim().slice(0, 160),
              apiModelSource: String(m?.apiModelSource || '').trim().slice(0, 120),
              apiEndpointUrl: String(m?.apiEndpointUrl || '').trim().slice(0, 320),
            }))
            .filter((m: { sheetRowNumber: number; id: string }) => m.sheetRowNumber >= 2 && Boolean(m.id))
        : undefined;
      const report = await updateFreeApiPreferences({
        replaceAll: req.body?.replaceAll === true,
        ignoredIds: Array.isArray(req.body?.ignoredIds) ? req.body.ignoredIds : undefined,
        ignoreIds: Array.isArray(req.body?.ignoreIds) ? req.body.ignoreIds : undefined,
        unignoreIds: Array.isArray(req.body?.unignoreIds) ? req.body.unignoreIds : undefined,
        manualMappings:
          req.body?.manualMappings && typeof req.body.manualMappings === 'object'
            ? req.body.manualMappings
            : undefined,
        unmapIds: Array.isArray(req.body?.unmapIds) ? req.body.unmapIds : undefined,
        models,
      });
      res.json({ report });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to update Free-API preferences.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/model-research/draft', requireAuthenticatedUser, aiEndpointLimiter, async (req, res) => {
    try {
      const { researchNewModelRowDraft } = await import('./server/modelRowResearcher.ts');
      const body = req.body || {};
      const validMonitors = new Set(['aa', 'gdpx', 'vals', 'simpleBench', 'integrity', 'freeApi']);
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

  app.post('/api/lab-research/missing', requireAuthenticatedUser, aiEndpointLimiter, async (req, res) => {
    try {
      const { researchMissingLabs } = await import('./server/labResearcher.ts');
      const rawLabs = Array.isArray(req.body?.missingLabs) ? req.body.missingLabs : [];
      if (rawLabs.length === 0) {
        return res.status(400).json({ error: 'missingLabs array is required.' });
      }
      const sanitized = rawLabs
        .slice(0, 25)
        .map((item: any) => ({
          companyName: String(item?.companyName || '').trim().slice(0, 120),
          sampleModels: Array.isArray(item?.sampleModels)
            ? item.sampleModels.slice(0, 8).map((m: unknown) => String(m || '').trim().slice(0, 120)).filter(Boolean)
            : [],
          sampleUrls: Array.isArray(item?.sampleUrls)
            ? item.sampleUrls.slice(0, 6).map((u: unknown) => String(u || '').trim().slice(0, 240)).filter(Boolean)
            : [],
          existingDomain:
            typeof item?.existingDomain === 'string'
              ? item.existingDomain.trim().slice(0, 120)
              : undefined,
          existingFlag:
            typeof item?.existingFlag === 'string'
              ? item.existingFlag.trim().slice(0, 16)
              : undefined,
          knownCountry:
            typeof item?.knownCountry === 'string'
              ? item.knownCountry.trim().slice(0, 60)
              : undefined,
        }))
        .filter((item: { companyName: string }) => Boolean(item.companyName));

      if (sanitized.length === 0) {
        return res.status(400).json({ error: 'No valid company names provided.' });
      }

      const drafts = await researchMissingLabs(sanitized);
      res.json({ drafts });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Missing lab research failed.';
      const statusCode = message.includes('GEMINI_API_KEY')
        ? 400
        : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : message.includes('503') || message.includes('high demand') || message.includes('UNAVAILABLE')
        ? 503
        : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  app.post('/api/chat-links-audit/research', requireAuthenticatedUser, auditBatchLimiter, async (req, res) => {
    try {
      const { auditHistoricalChatLinks } = await import('./server/chatLinkAudit.ts');
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0) {
        return res.status(400).json({ error: 'rows array is required.' });
      }
      if (rawRows.length > 400) {
        return res.status(400).json({ error: 'Too many rows requested (max 400).' });
      }
      const result = await auditHistoricalChatLinks(rawRows);
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Historical chat-link audit failed.';
      const statusCode = message.includes('GEMINI_API_KEY')
        ? 400
        : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  app.post('/api/open-weights-audit/research', requireAuthenticatedUser, auditBatchLimiter, async (req, res) => {
    try {
      const { auditOpenWeights } = await import('./server/openWeightsAudit.ts');
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0) {
        return res.status(400).json({ error: 'rows array is required.' });
      }
      if (rawRows.length > 600) {
        return res.status(400).json({ error: 'Too many rows requested (max 600).' });
      }
      const result = await auditOpenWeights(rawRows);
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Open/Closed Weights audit failed.';
      const statusCode = message.includes('GEMINI_API_KEY')
        ? 400
        : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  app.post('/api/architecture-audit/research', requireAuthenticatedUser, auditBatchLimiter, async (req, res) => {
    try {
      const { auditModelArchitectures } = await import('./server/architectureAudit.ts');
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0) {
        return res.status(400).json({ error: 'rows array is required.' });
      }
      if (rawRows.length > 600) {
        return res.status(400).json({ error: 'Too many rows requested (max 600).' });
      }
      const result = await auditModelArchitectures(rawRows);
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Model architecture audit failed.';
      const statusCode = message.includes('GEMINI_API_KEY')
        ? 400
        : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  app.post('/api/metadata-audit/research', requireAuthenticatedUser, auditBatchLimiter, async (req, res) => {
    try {
      const { auditColumnMetadata } = await import('./server/metadataAudit.ts');
      const kind = req.body?.kind;
      const allowedKinds = new Set(['release_date', 'api_link', 'model_creator']);
      if (typeof kind !== 'string' || !allowedKinds.has(kind)) {
        return res.status(400).json({ error: 'Valid metadata audit kind is required.' });
      }
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0) {
        return res.status(400).json({ error: 'rows array is required.' });
      }
      if (rawRows.length > 600) {
        return res.status(400).json({ error: 'Too many rows requested (max 600).' });
      }
      const lookupCompanies = Array.isArray(req.body?.lookupCompanies)
        ? req.body.lookupCompanies
            .map((c: unknown) => String(c || '').trim())
            .filter((c: string) => c.length > 0)
            .slice(0, 200)
        : [];
      const result = await auditColumnMetadata(
        kind as 'release_date' | 'api_link' | 'model_creator',
        rawRows,
        lookupCompanies
      );
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Column metadata audit failed.';
      const statusCode = message.includes('GEMINI_API_KEY')
        ? 400
        : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  app.post('/api/metadata-audit/basics', requireAuthenticatedUser, auditBatchLimiter, async (req, res) => {
    try {
      const { auditBasicsCombined } = await import('./server/metadataAudit.ts');
      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      if (rawRows.length === 0) {
        return res.status(400).json({ error: 'rows array is required.' });
      }
      if (rawRows.length > 600) {
        return res.status(400).json({ error: 'Too many rows requested (max 600).' });
      }
      const lookupCompanies = Array.isArray(req.body?.lookupCompanies)
        ? req.body.lookupCompanies
            .map((c: unknown) => String(c || '').trim())
            .filter((c: string) => c.length > 0)
            .slice(0, 200)
        : [];
      const result = await auditBasicsCombined(rawRows, lookupCompanies);
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Basics metadata audit failed.';
      const statusCode = message.includes('GEMINI_API_KEY')
        ? 400
        : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : 500;
      res.status(statusCode).json({ error: message });
    }
  });

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';

    // Initialize Vite asynchronously so port 3000 binds immediately on cold starts
    const viteReady = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          hmr: isHmrDisabled ? false : { server: httpServer },
          ws: isHmrDisabled ? (false as const) : undefined,
          watch: isHmrDisabled ? null : undefined,
        },
        appType: 'spa',
      })
    );

    viteReady.catch((err) => {
      console.error('Failed to initialize Vite middleware:', err);
      process.exit(1);
    });

    if (isHmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const vite = await viteReady;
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

    app.use(async (req, res, next) => {
      try {
        const vite = await viteReady;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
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
    // Defer background cache & snapshot maintenance until initial dev server startup has settled
    const cacheTimer = setTimeout(() => {
      import('./server/utils/cacheMaintenance.ts')
        .then(({ startServerCacheMaintenance }) => startServerCacheMaintenance())
        .catch((err) => console.warn('Could not start cache maintenance:', err));
    }, 3_000);
    cacheTimer.unref();
    const initTimer = setTimeout(() => {
      import('./server/weeklySnapshot.ts')
        .then(({ startWeeklySnapshotMaintenance }) => startWeeklySnapshotMaintenance())
        .catch((err) => console.warn('Could not start weekly snapshot maintenance:', err));
    }, 15_000);
    initTimer.unref();
  });
}

createAppServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
