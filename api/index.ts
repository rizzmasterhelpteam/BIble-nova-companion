import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp, type AppContext } from '../server/app.js';
import { InMemoryStoreRepository } from '../server/storage/repository.js';
import {
  getSupabaseServerConfig,
  SupabaseStoreRepository,
} from '../server/storage/supabaseRepository.js';

let cachedContext: AppContext | null = null;

function getAppContext(): AppContext {
  if (cachedContext) return cachedContext;

  const supabaseCfg = getSupabaseServerConfig();
  const repo = supabaseCfg
    ? new SupabaseStoreRepository()
    : new InMemoryStoreRepository();

  cachedContext = createApp(repo, {
    testingPremiumUnlocked: process.env.BIBLE_NOVA_TESTING_UNLOCK === 'true',
    liveTokenMode: 'ephemeral',
  });
  return cachedContext;
}

function restoreRewrittenApiUrl(req: IncomingMessage): void {
  const rawUrl = req.url || '/';
  if (!rawUrl.startsWith('/api/index')) return;

  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const pathParam = parsed.searchParams.get('__path');
    if (pathParam !== null) {
      parsed.searchParams.delete('__path');
      const remainingQuery = parsed.searchParams.toString();
      const normalizedPath = pathParam.replace(/^\/+/, '');
      req.url = `/api/${normalizedPath}${remainingQuery ? `?${remainingQuery}` : ''}`;
    }
  } catch {
    // Keep original URL if parsing fails
  }
}

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  restoreRewrittenApiUrl(req);
  const { app } = getAppContext();
  app(req as never, res as never);
}
