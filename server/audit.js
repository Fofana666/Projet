import { getDb, uid, nowISO, save } from './store.js';
import { sealAuditEntry } from './firewall.js';

/* =================================================================
   Journal d'audit — qui a corrigé quoi, quand, avec quel PIN
   -----------------------------------------------------------------
   Toute action sensible (correction de stock, modification de
   produit, annulation, réglage, gestion d'équipe…) est tracée de
   façon immuable. Seul le propriétaire peut consulter ce journal.
   ================================================================= */

export const AUDIT_LABELS = {
  product_create: 'Création de produit',
  product_update: 'Modification de produit',
  product_delete: 'Archivage de produit',
  product_image: 'Photo de produit',
  stock_adjust: 'Correction de stock',
  sale_create: 'Vente encaissée',
  sale_cancel: 'Annulation de vente',
  purchase_create: 'Réception de marchandise',
  transfer_create: 'Création de transfert inter-boutiques',
  transfer_dispatch: 'Expédition de stock inter-boutiques',
  transfer_receive: 'Réception de stock inter-boutiques',
  transfer_cancel: 'Annulation de transfert inter-boutiques',
  relational_sync: 'Synchronisation du miroir PostgreSQL',
  expense_create: 'Dépense enregistrée',
  settings_update: 'Modification des paramètres',
  user_create: 'Création de compte',
  user_update: 'Modification de compte',
  user_delete: 'Suppression de compte',
  access_code_reset: 'Code d’accès régénéré',
  store_create: 'Création de boutique',
  store_update: 'Modification de boutique',
  store_activity_update: 'Changement d’activité',
  pressing_order_create: 'Commande de pressing créée',
  pressing_order_update: 'Commande de pressing modifiée',
  client_create: 'Création de client',
  client_pay: 'Règlement client',
  backup_create: 'Sauvegarde',
  backup_restore: 'Restauration',
  alert_test: 'Test d’alerte',
  stock_guard: 'Tentative de vente au-delà du stock',
  owner_pin_ok: 'Code propriétaire validé',
  owner_pin_refused: 'Code propriétaire refusé',
  server_error: 'Erreur interne',
  login: 'Connexion',
  logout: 'Déconnexion',
  owner_unlock_denied: 'Déverrouillage refusé',
  login_failed_named: 'Échec de connexion',
  login_failed: 'Échec de connexion',
  support_invite_created: 'Invitation développeur créée',
  support_invite_used: 'Accès développeur activé',
  support_invite_revoked: 'Accès développeur révoqué',
  support_session_ended: 'Session développeur fermée',
  support_diagnostics: 'Diagnostic technique consulté',
  support_instance_view: 'Données de l’instance consultées',
  payment_order_create: 'Demande de paiement en ligne',
  payment_paid: 'Paiement en ligne confirmé',
  payment_failed: 'Paiement en ligne échoué',
  payment_expire: 'Paiement en ligne expiré',
  payment_cancel: 'Demande de paiement annulée',
  payment_refund: 'Paiement en ligne remboursé',
  payment_webhook_ignored: 'Webhook de paiement ignoré',
  replenishment_create: 'Demande de réassort',
  replenishment_approve: 'Réassort approuvé',
  replenishment_reject: 'Réassort refusé',
  replenishment_cancel: 'Réassort annulé',
  return_create: 'Retour marchandise',
  lot_create: 'Lot enregistré',
  lot_dispose: 'Lot périmé retiré',
  daily_summary: 'Résumé quotidien envoyé',
  subscription_checkout: 'Demande d’abonnement',
  subscription_paid: 'Abonnement payé',
  subscription_trial: 'Ouverture de l’abonnement (paiement requis)',
  subscription_trial_session: 'Console concepteur ouverte',
  subscription_trial_code_issued: 'Code d’essai émis par le concepteur',
  subscription_trial_redeemed: 'Période d’essai accordée par le concepteur',
  subscription_reminder: 'Rappel d’abonnement',
  subscription_grace: 'Abonnement en période de grâce',
  subscription_expired: 'Abonnement expiré',
  subscription_cancel: 'Renouvellement de l’abonnement désactivé',
  subscription_resume: 'Renouvellement de l’abonnement réactivé',
  subscription_revoked: 'Abonnement suspendu (remboursement)',
  subscription_payment_expire: 'Demande d’abonnement annulée',
};

/**
 * Enregistre une entrée d'audit.
 * @param {object} opts
 * @param {string} opts.action      clé de AUDIT_LABELS
 * @param {object} [opts.actor]     utilisateur (req.user)
 * @param {string} [opts.storeId]   boutique concernée
 * @param {string} [opts.target]    id de l'objet modifié
 * @param {string} [opts.label]     libellé lisible (nom du produit…)
 * @param {object} [opts.before]    état avant
 * @param {object} [opts.after]     état après
 * @param {string} [opts.reason]    motif saisi
 * @param {boolean} [opts.ownerAuthorized] correction validée par le PIN du propriétaire
 */
export function audit({
  action,
  actor = null,
  storeId = '',
  target = '',
  label = '',
  before = null,
  after = null,
  reason = '',
  ownerAuthorized = false,
  severity = 'info',
} = {}) {
  const db = getDb();
  const entry = {
    id: uid('aud_'),
    action,
    actionLabel: AUDIT_LABELS[action] || action,
    // jamais l'objet utilisateur complet : il contient les hachages de codes
    actorId: actor?.id || '',
    actorName: actor?.name || 'Système',
    actorRole: actor?.role || 'system',
    actor: undefined,
    storeId: storeId || db.meta.currentStoreId || '',
    target,
    label,
    before,
    after,
    reason,
    ownerAuthorized: !!ownerAuthorized,
    severity,
    createdAt: nowISO(),
  };
  db.audit = db.audit || [];
  // empreinte chaînée : toute modification ultérieure casse la chaîne
  sealAuditEntry(entry);
  db.audit.unshift(entry);
  if (db.audit.length > 3000) db.audit.length = 3000;
  save();
  return entry;
}

const SECRET_KEYS = ['pinHash', 'passwordHash', 'totpSecret', 'totpPending', 'backupCodes',
  'actor', 'waToken', 'waAppSecret', 'twilioToken', 'aiApiKey',
  'stripeSecretKey', 'stripeWebhookSecret', 'mollieApiKey', 'paystackSecretKey'];

/** Retire tout secret d'une entrée (défense en profondeur) */
export function sanitizeAuditEntry(entry) {
  const copy = { ...entry };
  for (const k of SECRET_KEYS) delete copy[k];
  return copy;
}

/** Nettoie les entrées anciennes qui contenaient l'objet utilisateur complet */
export function scrubAudit() {
  const db = getDb();
  let changed = 0;
  for (const e of db.audit || []) {
    if (!e) continue;
    if (e.actor && typeof e.actor === 'object') {
      delete e.actor;
      changed += 1;
    }
  }
  if (changed) save();
  return changed;
}

/** Différences lisibles entre deux états (pour l'écran d'audit) */
export function diffFields(before = {}, after = {}, fields = []) {
  const out = [];
  for (const f of fields) {
    const a = before?.[f];
    const b = after?.[f];
    if (a === undefined && b === undefined) continue;
    if (String(a ?? '') === String(b ?? '')) continue;
    out.push({ field: f, before: a ?? '', after: b ?? '' });
  }
  return out;
}
