import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import { loadState } from './persistence.js';

const NODE_HTTP_PORT = 3000;
const APP_INSTANCE_NAME = 'gestistock-singleton-v1';
const SCHEDULE_INTERVAL_MS = 30 * 60 * 1000;

function isDynamicRequest(request) {
  const { pathname } = new URL(request.url);
  return pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/r/');
}

export class GestiStockApp extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ready = ctx.blockConcurrencyWhile(() => this.initialize());
  }

  async initialize() {
    const initialState = await loadState(this.env.DB);
    const runtime = {
      mode: 'cloudflare',
      database: this.env.DB,
      initialState,
      schedulePersist: null,
    };
    globalThis.__GESTISTOCK_CLOUDFLARE_RUNTIME = runtime;

    for (const [key, value] of Object.entries(this.env)) {
      if (typeof value === 'string') process.env[key] = value;
    }
    process.env.PORT = String(NODE_HTTP_PORT);
    process.env.GESTISTOCK_RUNTIME = 'cloudflare';

    runtime.schedulePersist = () => {
      const task = Promise.resolve().then(() => this.store?.persistStore());
      this.ctx.waitUntil(task);
      return task;
    };

    this.serverModule = await import('../server/index.js');
    this.store = await import('../server/store.js');

    await this.serverModule.startCloudflareServer();
    await this.store.persistStore();
    await this.ctx.storage.setAlarm(Date.now() + SCHEDULE_INTERVAL_MS);
  }

  async alarm() {
    await this.ready;
    try {
      await this.serverModule.runCloudflareScheduledTasks();
      await this.store.persistStore();
    } catch (error) {
      console.error('Tâches planifiées GestiStock :', error?.message || error);
    } finally {
      await this.ctx.storage.setAlarm(Date.now() + SCHEDULE_INTERVAL_MS);
    }
  }

  async fetch(request) {
    await this.ready;
    const response = await handleAsNodeRequest(NODE_HTTP_PORT, request, this.env, this.ctx);
    try {
      await this.store.persistStore();
      return response;
    } catch (error) {
      console.error('Échec de persistance D1 :', error?.message || error);
      return Response.json(
        { error: 'Écriture non confirmée dans le stockage persistant. Réessayez.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }
}

export default {
  async fetch(request, env) {
    if (!isDynamicRequest(request)) return env.ASSETS.fetch(request);
    const id = env.APP.idFromName(APP_INSTANCE_NAME);
    return env.APP.get(id).fetch(request);
  },
};
