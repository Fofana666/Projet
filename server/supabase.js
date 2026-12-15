/* Supabase est un stockage serveur optionnel. Aucune clé n’est envoyée au navigateur. */
export const SUPABASE_MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
const encoder = new TextEncoder();

export function supabaseRequested(env = process.env) {
  if (String(env.GESTISTOCK_STORAGE || '').trim().toLowerCase() === 'file') return false;
  const mode = String(env.GESTISTOCK_STORAGE || '').trim().toLowerCase();
  return !!(env.SUPABASE_URL || env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || (mode && mode !== 'file'));
}

export function supabaseConfig(env = process.env) {
  if (!supabaseRequested(env)) return null;
  const mode = String(env.GESTISTOCK_STORAGE || '').trim().toLowerCase();
  if (mode && !['file', 'supabase'].includes(mode)) throw new Error('GESTISTOCK_STORAGE doit être file ou supabase.');
  const urlValue = String(env.SUPABASE_URL || '').trim();
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
  const instanceId = String(env.GESTISTOCK_INSTANCE_ID || 'primary').trim();
  if (!urlValue || !key) {
    throw new Error('Supabase : définissez SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY (ou SUPABASE_SECRET_KEY) ensemble.');
  }
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(instanceId)) {
    throw new Error('GESTISTOCK_INSTANCE_ID doit contenir 1 à 80 lettres, chiffres, tirets ou underscores.');
  }
  let url;
  try { url = new URL(urlValue); } catch { throw new Error('SUPABASE_URL est invalide.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('SUPABASE_URL doit être l’adresse HTTPS du projet, sans chemin ni identifiants.');
  }
  return { url: url.origin, key, instanceId };
}

function documentOf(value) {
  const json = typeof value === 'string' ? value : JSON.stringify(value);
  if (typeof json !== 'string') throw new Error('Document GestiStock invalide : JSON attendu.');
  if (encoder.encode(json).byteLength > SUPABASE_MAX_DOCUMENT_BYTES) {
    const error = new Error(`L’état GestiStock dépasse la limite Supabase configurée (${SUPABASE_MAX_DOCUMENT_BYTES} octets).`);
    error.status = 413; throw error;
  }
  let document;
  try { document = JSON.parse(json); } catch { throw new Error('Document GestiStock invalide : JSON attendu.'); }
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error('Document GestiStock invalide : un objet JSON est requis.');
  }
  const compact = JSON.stringify(document);
  const size = encoder.encode(compact).byteLength;
  if (size > SUPABASE_MAX_DOCUMENT_BYTES) {
    const error = new Error(`L’état GestiStock dépasse la limite Supabase configurée (${SUPABASE_MAX_DOCUMENT_BYTES} octets).`);
    error.status = 413; throw error;
  }
  return { document, json: compact, size };
}

function safeFile(file) {
  const value = String(file || '');
  if (!/^db-[A-Za-z0-9_-]+\.json$/.test(value)) {
    const error = new Error('Nom de sauvegarde invalide.'); error.status = 400; throw error;
  }
  return value;
}

function revisionOf(value) {
  if (value === null || value === undefined || value === '') throw new Error('Révision Supabase invalide.');
  const revision = Number(value);
  if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Révision Supabase invalide.');
  return revision;
}

export function createSupabaseClient(options = {}) {
  const config = options.url && options.key ? supabaseConfig({
    SUPABASE_URL: options.url, SUPABASE_SERVICE_ROLE_KEY: options.key, GESTISTOCK_INSTANCE_ID: options.instanceId || 'primary',
  }) : supabaseConfig();
  if (!config) throw new Error('Supabase n’est pas configuré.');
  const { url, key, instanceId } = config;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number(options.timeoutMs ?? 10000);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error('Délai Supabase invalide.');
  if (typeof fetchImpl !== 'function') throw new Error('Fetch est indisponible pour Supabase.');
  const base = new URL(url).origin;

  async function request(route, { method = 'GET', body, prefer } = {}) {
    const headers = { Accept: 'application/json', apikey: key, Authorization: `Bearer ${key}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (prefer) headers.Prefer = prefer;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(new URL(`/rest/v1/${route}`, base), {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal, redirect: 'error',
      });
      const text = await response.text();
      let data = null;
      if (text) { try { data = JSON.parse(text); } catch { data = null; } }
      if (!response.ok) {
        const messages = {
          401: 'Supabase : clé serveur refusée. Vérifiez la clé secrète configurée.',
          403: 'Supabase : accès refusé à GestiStock. Vérifiez les droits du rôle service_role.',
          404: 'Supabase : table ou fonction GestiStock introuvable. Appliquez la migration.',
          409: 'Supabase : une sauvegarde ou une écriture est en conflit.',
          413: 'Supabase : document trop volumineux.',
        };
        const message = messages[response.status] || `Supabase indisponible (${response.status}).`;
        const error = new Error(message);
        error.status = [409, 413].includes(response.status) ? response.status : 503;
        error.code = 'GS_SUPABASE_HTTP';
        throw error;
      }
      return data;
    } catch (error) {
      if (error.name === 'AbortError') {
        const timeout = new Error('Supabase ne répond pas dans le délai imparti.');
        timeout.code = 'GS_SUPABASE_TIMEOUT'; timeout.status = 503;
        throw timeout;
      }
      if (error.code === 'GS_SUPABASE_HTTP') throw error;
      const network = new Error('Impossible de joindre Supabase. Vérifiez la connexion et l’adresse du projet.');
      network.code = 'GS_SUPABASE_NETWORK'; network.status = 503;
      throw network;
    } finally { clearTimeout(timer); }
  }

  function filter(value) { return `eq.${encodeURIComponent(value)}`; }

  return {
    instanceId,

    async loadState() {
      const rows = await request(`gestistock_state?instance_id=${filter(instanceId)}&select=document,revision,updated_at&limit=1`);
      if (!Array.isArray(rows)) { const error = new Error('Réponse Supabase invalide pour l’état GestiStock.'); error.status = 503; throw error; }
      if (!rows.length) return null;
      const row = rows[0];
      const { document } = documentOf(row.document);
      return { document, revision: revisionOf(row.revision), updatedAt: row.updated_at || null };
    },

    async saveState(value, expectedRevision = 0) {
      const { document } = documentOf(value);
      const response = await request('rpc/gestistock_save_state', {
        method: 'POST', body: { p_instance_id: instanceId, p_expected_revision: revisionOf(expectedRevision), p_document: document },
      });
      const result = Array.isArray(response) ? response[0] : response;
      if (result?.conflict === true) {
        const error = new Error('Conflit Supabase : une autre instance a modifié cet état. Utilisez un identifiant d’instance distinct par serveur.');
        error.code = 'GS_SUPABASE_CONFLICT'; error.status = 409;
        throw error;
      }
      if (!result || result.conflict !== false) {
        const error = new Error('Réponse Supabase invalide lors de l’enregistrement.');
        error.status = 503; throw error;
      }
      return { revision: revisionOf(result.revision) };
    },

    async createBackup({ file, label = 'manuel', json, createdAt = new Date().toISOString() }) {
      const safe = safeFile(file);
      const { document, size } = documentOf(json);
      await request('gestistock_backups', {
        method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal',
        body: { instance_id: instanceId, file: safe, label: String(label).slice(0, 40), size, document, created_at: createdAt },
      });
      return { file: safe, size, date: createdAt };
    },

    async listBackups(limit = 40) {
      const parsed = Number(limit);
      const bounded = Math.max(1, Math.min(Number.isFinite(parsed) ? parsed : 40, 40));
      const rows = await request(`gestistock_backups?instance_id=${filter(instanceId)}&select=file,size,created_at&order=created_at.desc,file.desc&limit=${bounded}`);
      if (!Array.isArray(rows)) { const error = new Error('Réponse Supabase invalide pour les sauvegardes.'); error.status = 503; throw error; }
      return rows.map((row) => ({ file: String(row.file), size: Number(row.size) || 0, date: String(row.created_at || '') }));
    },

    async loadBackup(file) {
      const safe = safeFile(file);
      const rows = await request(`gestistock_backups?instance_id=${filter(instanceId)}&file=${filter(safe)}&select=document,size,created_at&limit=1`);
      if (!Array.isArray(rows)) { const error = new Error('Réponse Supabase invalide pour la sauvegarde.'); error.status = 503; throw error; }
      if (!rows.length) return null;
      const row = rows[0];
      const { json, size } = documentOf(row.document);
      if (Number(row.size) !== size) throw new Error('Taille invalide dans la sauvegarde Supabase GestiStock.');
      return { json, size, date: row.created_at || null };
    },
  };
}
