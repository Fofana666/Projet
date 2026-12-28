/* =================================================================
   Rôles de l’équipe et codes d’accès
   -----------------------------------------------------------------
   Le propriétaire crée un compte par employé (nom + rôle + code
   d’accès à 6 chiffres généré). Chaque employé se connecte ensuite
   avec son nom et son code. Les droits ci-dessous doivent rester en
   phase avec ROLES dans server/auth.js (vérifié par test).
   ================================================================= */

export const ROLE_INFO = {
  owner: {
    label: 'Propriétaire',
    description: 'Accès complet : réglages, équipe et codes d’accès, comptabilité, marges et rapports.',
    can: [
      'Tout faire, sur toutes les boutiques',
      'Créer les comptes et générer les codes d’accès des employés',
      'Voir marges, dépenses, comptabilité et rapports complets',
      'Valider les corrections sensibles (retours, annulations, stock)',
    ],
  },
  gerant: {
    label: 'Gérant',
    description: 'Bras droit du propriétaire dans SA boutique : encaisse, suit les ventes de sa boutique et l’équipe. Pas de marges ni de comptabilité.',
    can: [
      'Encaisser les ventes (caisse) et gérer clients et pressing',
      'Voir toutes les ventes de SA boutique et le détail par caissier',
      'Consulter produits, stock et couverture de stock',
      'Code propre à lui — le propriétaire peut le régénérer à tout moment',
    ],
  },
  caissier: {
    label: 'Caissier',
    description: 'Encaisse les ventes ; voit ses ventes du jour et le stock en consultation. Pas de réglages, pas de marges.',
    can: [
      'Encaisser les ventes (caisse)',
      'Voir ses ventes et enregistrer clients et crédits',
      'Consulter produits et niveaux de stock (lecture)',
      'Faire un retour/échange sur ses ventes (code du propriétaire requis si réglé ainsi)',
    ],
  },
  magasinier: {
    label: 'Magasinier',
    description: 'Stock uniquement : réceptionne les marchandises (facture fournisseur), inventaire, lots et fournisseurs. Pas de caisse.',
    can: [
      'Réceptionner les livraisons et saisir les factures fournisseurs',
      'Inventaire, lots/péremption et mouvements de stock',
      'Gérer fournisseurs et consulter la couverture de stock',
      'Pas d’accès à la caisse ni aux ventes',
    ],
  },
  developer: {
    label: 'Développeur (support)',
    description: 'Accès temporaire en lecture seule, autorisé par le propriétaire.',
    can: ['Consulter en lecture seule, le temps de l’invitation'],
  },
};

/* Droits effectifs — même matrice que ROLES côté serveur (server/auth.js). */
export const ROLE_PERMS = {
  owner: ['*', 'stores.manage', 'settings.manage', 'users.manage', 'reports.view'],
  caissier: ['pos.use', 'sales.create', 'sales.view.own',
    'products.view', 'stock.view', 'clients.manage', 'notifications.view.own',
    'reports.daily'],
  gerant: ['pos.use', 'sales.create', 'sales.view.own', 'products.view',
    'stock.view', 'clients.manage', 'notifications.view.own',
    'reports.daily', 'reports.store', 'reports.stock', 'pressing.manage'],
  magasinier: ['products.view', 'stock.view', 'stock.manage',
    'purchases.manage', 'suppliers.manage', 'reports.stock', 'notifications.view.own'],
  developer: ['support.view'],
};

const WEAK_CODES = new Set([
  '123456', '654321', '12345', '1234', '1111', '0000', '2222', '3333',
  '4444', '5555', '6666', '7777', '8888', '9999', '112233', '121212', '123123',
]);

function isWeakCode(code) {
  if (WEAK_CODES.has(code)) return true;
  if (/^(\d)\1+$/.test(code)) return true; /* 777777 */
  const digits = [...code].map(Number);
  const ascending = digits.every((d, i) => i === 0 || d === digits[i - 1] + 1);
  const descending = digits.every((d, i) => i === 0 || d === digits[i - 1] - 1);
  return ascending || descending; /* 123456, 654321… */
}

/** Génère un code d’accès à 6 chiffres, ni faible ni devinable. */
export function generateAccessCode() {
  let code = '';
  do {
    let n;
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      n = buf[0] % 900000 + 100000;
    } else {
      n = Math.floor(Math.random() * 900000) + 100000;
    }
    code = String(n);
  } while (isWeakCode(code));
  return code;
}
