import { DurableObject } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import { loadState } from './persistence.js';

const NODE_HTTP_PORT = 3000;
const APP_INSTANCE_NAME = 'gestistock-singleton-v1';
const SCHEDULE_INTERVAL_MS = 30 * 60 * 1000;
const AUTH_PEPPER_KEY = 'gestistock-auth-pepper-v1';

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function loadOrCreateAuthPepper(storage) {
  const existing = await storage.get(AUTH_PEPPER_KEY);
  if (existing !== undefined) {
    if (typeof existing !== 'string' || !/^[0-9a-f]{64}$/i.test(existing)) {
      throw new Error('Le secret d’authentification du Durable Object est invalide.');
    }
    return existing;
  }

  const random = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const pepper = toHex(random);
  await storage.put(AUTH_PEPPER_KEY, pepper);
  return pepper;
}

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
    const [initialState, authPepper] = await Promise.all([
      loadState(this.env.DB),
      loadOrCreateAuthPepper(this.ctx.storage),
    ]);
    const runtime = {
      mode: 'cloudflare',
      database: this.env.DB,
      initialState,
      authPepper,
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
