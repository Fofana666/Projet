/* Portails privés : aucun lien vers ces adresses dans l’application normale. */
export const DEVELOPER_PATH = '/developpeur';
export const OWNER_SUPPORT_PATH = '/developpeur/autorisation';

export function supportPortal(location = {}) {
  const pathname = String(location.pathname || '/').replace(/\/+$/, '') || '/';
  const search = new URLSearchParams(location.search || '');
  const legacy = pathname === '/' || pathname === '/index.html';
  if (pathname === OWNER_SUPPORT_PATH || pathname === '/developer/authorize' || (legacy && search.get('support') === 'owner')) return 'owner';
  if (pathname === DEVELOPER_PATH || pathname === '/developer' || (legacy && search.get('support') === '1')) return 'developer';
  return '';
}

export function developerUrl(origin) { return new URL(DEVELOPER_PATH, origin).href; }
export function ownerSupportUrl(origin) { return new URL(OWNER_SUPPORT_PATH, origin).href; }

/* Sert uniquement à isoler les anciens jetons côté navigateur ; le serveur reste
   seul responsable de leur signature, de leur expiration et de leur révocation. */
export function isSupportToken(token) {
  if (typeof token !== 'string' || !token.includes('.')) return false;
  try {
    const encoded = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
    const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, '=');
    const decode = typeof globalThis.atob === 'function' ? globalThis.atob : null;
    if (!decode) return false;
    const data = JSON.parse(decode(padded));
    return data?.kind === 'support' && data?.role === 'developer';
  } catch { return false; }
}
