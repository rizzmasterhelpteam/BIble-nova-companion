import dotenv from 'dotenv';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app.js';
import { attachLiveWebSocketServer } from './server/live/liveBridge.js';
import { JsonFileStoreRepository } from './server/storage/repository.js';
import {
  getSupabaseServerConfig,
  SupabaseStoreRepository,
} from './server/storage/supabaseRepository.js';

dotenv.config({ path: '.env.local' });
dotenv.config();

const PORT = Number.parseInt(process.env.PORT || '3000', 10);
const isProd = process.env.NODE_ENV === 'production';
const testingPremiumUnlocked = process.env.BIBLE_NOVA_TESTING_UNLOCK === 'true';

async function startServer() {
  const supabaseCfg = getSupabaseServerConfig();
  const repo = supabaseCfg
    ? new SupabaseStoreRepository()
    : new JsonFileStoreRepository();

  const liveTokenMode =
    process.env.LIVE_BRIDGE_MODE === 'ws_proxy'
      ? 'ws_proxy'
      : process.env.GEMINI_API_KEY?.trim()
        ? 'ephemeral'
        : 'ws_proxy';

  const { app, liveTokenService, liveSessionManager } = createApp(repo, {
    testingPremiumUnlocked,
    liveTokenMode,
  });

  // Cache static WebP mentor sprites & biblical environments aggressively for smooth zero-flicker rendering
  app.use('/assets', (_req, res, next) => {
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
    next();
  });

  const httpServer = http.createServer(app);

  attachLiveWebSocketServer({
    httpServer,
    repo,
    tokenService: liveTokenService,
    sessionManager: liveSessionManager,
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        maxAge: '1d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (/\.(webp|png|svg|woff2|js|css)$/.test(filePath)) {
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Bible Nova Voice listening on http://0.0.0.0:${PORT} (storage=${
        supabaseCfg ? 'supabase' : 'json-file'
      }, live=${liveTokenMode})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start Bible Nova Voice server:', err);
  process.exit(1);
});
