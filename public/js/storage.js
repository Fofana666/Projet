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
      try { return window.localStorage.getItem(key); } catch { /* bascule mémoire */ }
    }
    return memory.has(key) ? memory.get(key) : null;
  },

  set(key, value) {
    memory.set(key, String(value));
    if (probe()) {
      try { window.localStorage.setItem(key, String(value)); return true; } catch { /* mémoire seule */ }
    }
    return false;
  },

  remove(key) {
    memory.delete(key);
    if (probe()) {
      try { window.localStorage.removeItem(key); } catch { /* mémoire seule */ }
    }
  },
};

export default storage;
