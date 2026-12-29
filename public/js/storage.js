/* =================================================================
   Stockage local tolérant
   -----------------------------------------------------------------
   Certains navigateurs (navigation privée, iframe restreinte, iOS en
   mode « bloqueur ») refusent localStorage : sans ce garde-fou,
   l'application ne s'affichait pas du tout (page blanche).
   On bascule alors sur un stockage en mémoire pour la session.
   ================================================================= */

const memory = new Map();
let localOk = null;

function probe() {
  if (localOk !== null) return localOk;
  try {
    const key = '__gs_test__';
    window.localStorage.setItem(key, '1');
    window.localStorage.removeItem(key);
    localOk = true;
  } catch {
    localOk = false;
  }
  return localOk;
}

export const storage = {
  available() { return probe(); },

  get(key) {
    if (probe()) {
      try {
        const v = window.localStorage.getItem(key);
        if (v !== null) return v;
      } catch { /* bascule mémoire */ }
    }
    /* Repli mémoire même quand le stockage semble disponible : un refus
       transitoire au démarrage ne doit pas faire perdre la session. */
    return memory.has(key) ? memory.get(key) : null;
  },

  set(key, value) {
    memory.set(key, String(value));
    try {
      window.localStorage.setItem(key, String(value));
      localOk = true;
      return true;
    } catch {
      localOk = false;
      return false;
    }
  },

  remove(key) {
    memory.delete(key);
    try { window.localStorage.removeItem(key); } catch { /* mémoire seule */ }
  },
};

export default storage;
