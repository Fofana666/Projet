/* Abonnement aux notifications push PWA (Web Push standard).
   La clé publique VAPID vient du serveur ; l’abonnement du navigateur
   est enregistré dans GestiStock pour recevoir les alertes même hors onglet. */
import { api, state } from './api.js';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) output[i] = raw.charCodeAt(i);
  return output;
}

export function pushSupported() {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function pushStatus() {
  if (!pushSupported()) return { supported: false, subscribed: false };
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return { supported: true, subscribed: !!sub, endpoint: sub?.endpoint || '' };
  } catch { return { supported: true, subscribed: false }; }
}

/** Demande l’autorisation, crée l’abonnement du navigateur et l’enregistre côté serveur. */
export async function subscribePush(onMessage) {
  if (!pushSupported()) throw new Error('Ce navigateur ne gère pas les notifications push.');
  if (typeof window !== 'undefined' && (window.__GESTISTOCK_DEMO__ || !state.token)) {
    throw new Error('Notifications push indisponibles en démonstration ou hors connexion.');
  }
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Autorisez les notifications dans le navigateur pour continuer.');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await api.get('/api/push/public-key');
  if (!publicKey) throw new Error('Clé push indisponible sur le serveur.');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
  }
  const json = sub.toJSON();
  await api.post('/api/push/subscribe', {
    endpoint: json.endpoint,
    keys: { p256dh: json.keys?.p256dh || '', auth: json.keys?.auth || '' },
  });
  // Prévenir le service worker que l’onglet est prêt à recevoir des messages locaux
  try { reg.active?.postMessage?.({ type: 'notify', title: 'Notifications activées', body: 'Vous recevrez les alertes GestiStock sur cet appareil.' }); } catch { /* ignore */ }
  onMessage?.('Cet appareil est abonné aux notifications push.');
  return true;
}

export async function unsubscribePush() {
  if (!pushSupported()) return false;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return false;
  const endpoint = sub.endpoint;
  try { await sub.unsubscribe(); } catch { /* ignore */ }
  try { await api.del('/api/push/subscribe', { body: { endpoint } }); } catch { /* ignore */ }
  return true;
}
