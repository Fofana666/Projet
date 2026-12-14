/* Mise à jour des applications déjà installées, sans effacer les données. */
export function createAppUpdates({ win = window, doc = document, reloadDelay = 1800, checkInterval = 15 * 60 * 1000 } = {}) {
  const sw = win.navigator?.serviceWorker;
  if (!sw || win.__GESTISTOCK_DEMO__ || win.location?.protocol === 'file:') return null;

  let registration = null;
  let registrationPromise = null;
  let checking = null;
  let hadController = !!sw.controller;
  let ready = false;
  let reloading = false;
  let dismissed = false;
  let timer = null;
  let interval = null;
  let disposed = false;
  const observed = new WeakSet();
  const banner = doc.createElement('div');
  banner.id = 'app-update';
  banner.className = 'app-update';
  banner.hidden = true;
  banner.setAttribute('role', 'status');
  banner.innerHTML = '<div><strong>Une mise à jour de GestiStock est disponible.</strong><span>Vos comptes et vos données sont conservés.</span></div><button type="button" class="btn btn-primary btn-sm" id="app-update-now">Mettre à jour</button><button type="button" class="btn btn-ghost btn-sm" id="app-update-later">Plus tard</button>';
  doc.body.appendChild(banner);

  function busy() {
    return !!(doc.querySelector('#cart-items .cart-line') || doc.querySelector('#modal-root .overlay') || doc.querySelector('#pin-dots .on') || doc.querySelector('form input:focus, form select:focus, form textarea:focus') || doc.querySelector('[data-update-busy="true"]'));
  }
  function render() {
    banner.hidden = dismissed || !ready;
    if (ready) banner.querySelector('span').textContent = busy()
      ? 'Terminez votre saisie ou votre panier avant le redémarrage.'
      : 'Vos comptes et vos données sont conservés.';
  }
  function reload() {
    if (reloading || disposed) return;
    reloading = true;
    win.location.reload();
  }
  function schedule() {
    if (timer || !ready || dismissed || reloading || disposed) return;
    timer = win.setTimeout(() => {
      timer = null;
      if (!ready || dismissed || reloading || disposed) return;
      if (busy() || doc.visibilityState === 'hidden' || win.navigator?.onLine === false) { render(); schedule(); return; }
      reload();
    }, reloadDelay);
  }
  function available() {
    if (!sw.controller && !hadController) return;
    if (!ready) dismissed = false;
    ready = true;
    render();
    if (registration?.waiting) registration.waiting.postMessage?.({ type: 'SKIP_WAITING' });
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
  function check(manual = false) {
    if (manual && ready) { dismissed = false; render(); }
    if (disposed) return Promise.resolve('unsupported');
    if (win.navigator?.onLine === false) return Promise.resolve('offline');
    if (checking) return checking;
    checking = (async () => {
      try {
        const reg = await register();
        await reg.update?.();
        observe(reg);
        return ready ? 'available' : 'checked';
      } catch { return 'unavailable'; }
    })().finally(() => { checking = null; });
    return checking;
  }
  function controllerChanged() {
    if (!sw.controller) return;
    if (!hadController) { hadController = true; return; }
    available();
    schedule();
  }
  function apply() {
    if (busy() && typeof win.confirm === 'function' && !win.confirm('Une saisie ou un panier est en cours. Recharger maintenant pourrait le vider. Continuer ?')) return;
    if (registration?.waiting) { registration.waiting.postMessage?.({ type: 'SKIP_WAITING' }); schedule(); return; }
    reload();
  }
  function later() { dismissed = true; if (timer) { win.clearTimeout(timer); timer = null; } render(); }
  function onVisible() { if (doc.visibilityState === 'visible') { check(); if (ready) schedule(); } }
  function onOnline() { check(); if (ready) schedule(); }
  function onClick() { if (ready && busy()) render(); else if (ready) schedule(); }

  banner.querySelector('#app-update-now').addEventListener('click', apply);
  banner.querySelector('#app-update-later').addEventListener('click', later);
  sw.addEventListener?.('controllerchange', controllerChanged);
  doc.addEventListener('visibilitychange', onVisible);
  doc.addEventListener('click', onClick);
  win.addEventListener('online', onOnline);
  if (checkInterval > 0) interval = win.setInterval(() => { if (doc.visibilityState === 'visible') check(); }, checkInterval);
  check();

  return {
    check,
    dispose() {
      disposed = true;
      if (timer) win.clearTimeout(timer);
      if (interval) win.clearInterval(interval);
      sw.removeEventListener?.('controllerchange', controllerChanged);
      doc.removeEventListener('visibilitychange', onVisible);
      doc.removeEventListener('click', onClick);
      win.removeEventListener('online', onOnline);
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
