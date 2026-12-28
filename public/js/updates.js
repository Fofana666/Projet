/* Mise à jour automatique des applications déjà installées, sans effacer
   les données et sans demander de confirmation :
   - en ligne, le serveur publie sa version sur /api/version : un nouveau
     déploiement est détecté en moins d’une minute par les postes ouverts ;
   - le navigateur vérifie aussi le service worker (15 min, retour au
     premier plan, retour du réseau) ;
   - la nouvelle version s’installe et s’active aussitôt (skipWaiting) ;
   - la page se recharge automatiquement dès qu’aucune saisie n’est en
     cours (panier, modale ouverte, champ en cours d’édition, code PIN) ;
     sinon, le rechargement est simplement différé jusqu’au moment libre. */
export function createAppUpdates({ win = window, doc = document, reloadDelay = 1800, checkInterval = 15 * 60 * 1000, versionCheckInterval = 60 * 1000 } = {}) {
  const sw = win.navigator?.serviceWorker;
  if (!sw || win.__GESTISTOCK_DEMO__ || win.location?.protocol === 'file:') return null;

  let registration = null;
  let registrationPromise = null;
  let checking = null;
  let hadController = !!sw.controller;
  let ready = false;
  let reloading = false;
  let timer = null;
  let interval = null;
  let versionTimer = null;
  let disposed = false;
  /* Version réellement affichée par cette page (balise de l’index servi). */
  const runningVersion = doc.querySelector('meta[name="application-version"]')?.getAttribute?.('content') || null;
  const observed = new WeakSet();
  const banner = doc.createElement('div');
  banner.id = 'app-update';
  banner.className = 'app-update';
  banner.hidden = true;
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.innerHTML = '<div><strong>Mise à jour automatique</strong><span>Vos comptes et vos données sont conservés.</span></div>';
  doc.body.appendChild(banner);

  function busy() {
    return !!(doc.querySelector('#cart-items .cart-line') || doc.querySelector('#modal-root .overlay') || doc.querySelector('#pin-dots .on') || doc.querySelector('form input:focus, form select:focus, form textarea:focus') || doc.querySelector('[data-update-busy="true"]'));
  }
  function render() {
    banner.hidden = !ready;
    if (ready) banner.querySelector('span').textContent = busy()
      ? 'Nouvelle version téléchargée — rechargement automatique dès que votre saisie ou votre panier sera terminé. Vos données sont conservées.'
      : 'Nouvelle version téléchargée — l’application se recharge automatiquement. Vos données sont conservées.';
  }
  function reload() {
    if (reloading || disposed) return;
    reloading = true;
    win.location.reload();
  }
  function schedule() {
    if (timer || !ready || reloading || disposed) return;
    timer = win.setTimeout(() => {
      timer = null;
      if (!ready || reloading || disposed) return;
      if (busy() || doc.visibilityState === 'hidden' || win.navigator?.onLine === false) { render(); schedule(); return; }
      reload();
    }, reloadDelay);
  }
  function available() {
    if (!sw.controller && !hadController) return;
    ready = true;
    render();
    if (registration?.waiting) registration.waiting.postMessage?.({ type: 'SKIP_WAITING' });
    schedule();
  }
  function observe(reg) {
    if (!reg || observed.has(reg)) return;
    observed.add(reg);
    if (reg.active) hadController = true;
    const watch = (worker) => {
      if (!worker) return;
      const check = () => { if (worker.state === 'installed' && sw.controller) available(); };
      worker.addEventListener?.('statechange', check);
      check();
    };
    if (reg.waiting) { watch(reg.waiting); available(); }
    if (reg.installing) watch(reg.installing);
    reg.addEventListener?.('updatefound', () => watch(reg.installing));
  }
  async function register() {
    if (registration) return registration;
    if (!registrationPromise) registrationPromise = sw.register('/sw.js', { scope: '/' }).then((reg) => {
      if (disposed) return reg;
      registration = reg;
      observe(reg);
      return reg;
    }).catch((error) => { registrationPromise = null; throw error; });
    return registrationPromise;
  }
  /* Détection en ligne : le serveur publie sa version sur /api/version.
     Si elle est plus récente que celle affichée ici, la mise à jour est
     prête — le rechargement (quand la saisie est terminée) récupère les
     nouveaux fichiers en réseau, sans attendre le service worker. */
  async function fetchOnlineVersion() {
    if (typeof win.fetch !== 'function' || !runningVersion) return null;
    try {
      const res = await win.fetch('/api/version', { cache: 'no-cache' });
      if (!res?.ok) return null;
      const data = await res.json();
      return typeof data?.version === 'string' && data.version ? data.version : null;
    } catch { return null; }
  }
  async function checkOnline() {
    if (disposed || win.navigator?.onLine === false) return false;
    const remote = await fetchOnlineVersion();
    if (!remote || remote === runningVersion) return false;
    available();
    return true;
  }
  function check(manual = false) {
    if (disposed) return Promise.resolve('unsupported');
    if (win.navigator?.onLine === false) return Promise.resolve('offline');
    if (checking) return checking;
    checking = (async () => {
      const ahead = await checkOnline();
      try {
        const reg = await register();
        await reg.update?.();
        observe(reg);
        if (ready) schedule();
        return ready || ahead ? 'available' : 'checked';
      } catch { return ready || ahead ? 'available' : 'unavailable'; }
    })().finally(() => { checking = null; });
    return checking;
  }
  function controllerChanged() {
    if (!sw.controller) return;
    if (!hadController) { hadController = true; return; }
    available();
  }
  function onVisible() { if (doc.visibilityState === 'visible') { check(); if (ready) schedule(); } }
  function onOnline() { check(); if (ready) schedule(); }
  function onClick() { if (ready) { render(); schedule(); } }

  sw.addEventListener?.('controllerchange', controllerChanged);
  doc.addEventListener('visibilitychange', onVisible);
  doc.addEventListener('click', onClick);
  win.addEventListener('online', onOnline);
  win.addEventListener?.('focus', onVisible);
  if (checkInterval > 0 && typeof win.setInterval === 'function') interval = win.setInterval(() => { if (doc.visibilityState === 'visible') check(); }, checkInterval);
  if (versionCheckInterval > 0 && typeof win.setInterval === 'function') versionTimer = win.setInterval(() => { if (doc.visibilityState === 'visible') checkOnline(); }, versionCheckInterval);
  check();

  return {
    check,
    dispose() {
      disposed = true;
      if (timer) win.clearTimeout(timer);
      if (interval) win.clearInterval(interval);
      if (versionTimer) win.clearInterval(versionTimer);
      sw.removeEventListener?.('controllerchange', controllerChanged);
      doc.removeEventListener('visibilitychange', onVisible);
      doc.removeEventListener('click', onClick);
      win.removeEventListener('online', onOnline);
      win.removeEventListener?.('focus', onVisible);
      banner.remove();
    },
  };
}

let active = null;
export function startAppUpdates() {
  if (!active) active = createAppUpdates();
  return active;
}
export function checkForAppUpdate() {
  return active ? active.check(true) : Promise.resolve('unsupported');
}
