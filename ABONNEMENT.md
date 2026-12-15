# 📅 Abonnement — GestiStock (offres mensuelle et annuelle)

GestiStock peut être proposé sous **abonnement** : l’accès à toutes les fonctions de
l’application (caisse, stock, multi-boutiques, rapports, comptabilité, paiements en ligne,
push, sauvegardes) est alors conditionné à une période d’essai ou à une offre **mensuelle**
ou **annuelle** payée. L’abonnement couvre **toute l’instance** : toutes les boutiques et
tous les comptes de l’installation.

L’abonnement est **activé par défaut** (essai gratuit de 14 jours au démarrage). Le
propriétaire peut le désactiver dans **Paramètres → Abonnement** pour revenir à une
application gratuite, sans échéance ni blocage.

---

## 1. Offres

| Offre | Durée | Prix par défaut | Remise |
|---|---|---|---|
| **Mensuel** | 30 jours | 5 000 FCFA | — |
| **Annuel** | 365 jours | 50 000 FCFA | 17 % par rapport à 12 mois |

Les deux offres donnent accès aux **mêmes fonctions**, sans limite. Les prix se règlent
dans **Abonnement → Réglages de l’abonnement** (ou `PUT /api/settings`) :

| Clé | Défaut | Rôle |
|---|---|---|
| `subscriptionEnabled` | `true` | `false` = application gratuite, aucune échéance |
| `subscriptionMonthlyPrice` | `5000` | Prix de l’offre mensuelle (devise de l’instance) |
| `subscriptionAnnualPrice` | `50000` | Prix de l’offre annuelle |
| `subscriptionTrialDays` | `14` | Jours d’essai gratuit à l’activation (0 = pas d’essai) |
| `subscriptionGraceDays` | `3` | Délai de grâce après l’échéance avant blocage |
| `subscriptionReminderDays` | `7` | Premier rappel avant l’échéance (puis J-3 et J-1) |

La devise des paiements est celle de l’installation (`settings.currency`).

---

## 2. Cycle de vie

L’état est **calculé à partir des dates** enregistrées (`db.subscription`) ; aucune tâche
n’est nécessaire pour bloquer l’application à l’échéance.

| État | Signification | Accès |
|---|---|---|
| `free` | Abonnement désactivé | Ouvert (gratuit) |
| `trial` | Essai gratuit en cours (`trialEndsAt`) | Ouvert |
| `active` | Période payée en cours (`paidUntil`) | Ouvert |
| `grace` | Échéance dépassée, délai de grâce (`graceEndsAt`) | Ouvert + rappel |
| `expired` | Essai ou période terminée sans paiement | **Bloqué (402)** |
| `cancelled` | Résilié (`cancelAtPeriodEnd`) ou remboursé | **Bloqué (402)** |

Règles :

- **Les paiements s’additionnent** : une nouvelle souscription ajoute sa période à
  l’échéance en cours (`paidUntil`) si elle est encore future, sinon à la date du paiement.
- À l’**activation de l’abonnement** (passage de désactivé à activé), un essai gratuit
  démarre si aucun abonnement en cours n’existe. Modifier les prix ou l’échéance ne relance
  jamais un essai.
- **Désactiver le renouvellement** (`POST /api/subscription/cancel`) laisse l’accès ouvert
  jusqu’à l’échéance, puis l’état passe à `cancelled`. `POST /api/subscription/resume`
  réactive le renouvellement.
- **Remboursement** du dernier paiement d’abonnement : suspension immédiate (sans délai de
  grâce), état `cancelled`.

---

## 3. Encaissement

Une demande d’abonnement est une **commande de paiement en ligne** (`db.paymentOrders`,
`purpose: 'subscription'`, numéro `ABO-AAAA-NNNN`) qui réutilise tout le circuit existant
de [PAIEMENTS.md](PAIEMENTS.md) :

1. **Abonnement → Choisir le mensuel / l’annuel** → `POST /api/subscription/checkout`
   `{ planId: 'monthly' | 'annual', customerName?, customerPhone?, customerEmail? }`
   → `201 { order, publicUrl: '/p/<jeton>', checkoutUrl, subscription }`.
2. Le prestataire configuré (Stripe, Mollie, Paystack ou **Démonstration**) encaisse :
   - prestataires réels : lien hébergé `checkoutUrl` ;
   - démonstration : page locale `/p/<jeton>` + bouton « Payer » (`…/demo-pay`).
3. Au paiement confirmé (webhook signé, vérification `POST /api/subscription/payments/:id/verify`,
   ou page de démonstration), **l’abonnement est activé** : `paidUntil` est prolongé, l’accès
   rouvert, une notification « Abonnement activé » est créée.
4. Une commande d’abonnement **ne crée jamais de vente caisse** et ne réserve pas de stock :
   elle est exclue de la liste boutique `GET /api/payment-orders`, du rapprochement et de
   l’expiration automatique des commandes (le lien expiré est simplement marqué `expired`).

Une demande en attente peut être annulée : `POST /api/subscription/payments/:id/cancel`.

> Le **renouvellement est manuel** (pas de prélèvement récurrent enregistré) : des rappels
> sont envoyés avant l’échéance (J-7, J-3, J-1, idempotents), puis pendant le délai de grâce,
> puis un dernier message au blocage.

---

## 4. Blocage de l’application

Quand l’état est `expired` ou `cancelled` :

- Toutes les routes `/api/*` répondent **402** avec
  `{ error, code: 'SUBSCRIPTION_EXPIRED', subscription }` — pour le propriétaire comme
  pour les employés.
- Restent joignables : santé (`/api/health`), installation, connexion (`/api/auth/*`),
  **abonnement** (`/api/subscription*`), webhooks et pages publiques de paiement
  (`/api/payment-orders/public/*`, `/p/:token`), support (`/api/support/*`), clé push.
- Le **propriétaire** garde en plus la lecture/modification des **réglages**
  (`GET/PUT /api/settings`), la lecture des **boutiques** et de l’**équipe**, pour
  renseigner les clés du prestataire et régulariser.
- Côté interface : un écran « Abonnement expiré » s’affiche pour les employés (avec
  « Vérifier à nouveau » toutes les 15 s et « Se déconnecter ») ; le propriétaire garde
  l’application, une pastille d’échéance dans la barre latérale et l’écran **Abonnement**.
- Le **support** (rôle `developer`) n’est jamais bloqué et ne voit jamais l’abonnement
  (ni dans `/api/auth/me`, ni dans `/api/settings` qui reste `{ businessName, currency }`).

---

## 5. API

| Méthode | Route | Accès | Rôle |
|---|---|---|---|
| `GET` | `/api/subscription` | connecté | État, offres, prestataire ; + `payments` et `settings` pour le propriétaire |
| `POST` | `/api/subscription/checkout` | propriétaire | Crée la demande de paiement (`planId`) |
| `POST` | `/api/subscription/payments/:id/verify` | propriétaire | Interroge le prestataire et confirme si payé |
| `GET` | `/api/subscription/return/:token` | propriétaire | Retour après paiement hébergé : vérifie et confirme l’abonnement |
| `POST` | `/api/subscription/payments/:id/cancel` | propriétaire | Annule une demande en attente |
| `POST` | `/api/subscription/cancel` | propriétaire | Désactive le renouvellement |
| `POST` | `/api/subscription/resume` | propriétaire | Réactive le renouvellement |

L’état abonnement est aussi exposé dans `GET /api/auth/me` (`subscription`) et clé
`subscriptionEnabled` dans `GET /api/settings`.

Audit (`server/audit.js`) : `subscription_checkout`, `subscription_paid`,
`subscription_trial`, `subscription_reminder`, `subscription_grace`, `subscription_expired`,
`subscription_cancel`, `subscription_resume`, `subscription_revoked`,
`subscription_payment_expire`.

---

## 6. Écrans

- **Abonnement** (menu → Alertes & réglages → Abonnement, propriétaire) : état en cours,
  deux cartes d’offre (mensuel / annuel avec économie), liste des paiements (lien à
  copier, vérifier, annuler, export CSV), réglages (activation, prix, essai, grâce,
  rappels). Une pastille d’échéance (`Abonnement · J-N`, `Essai · J-N`) est affichée dans
  la barre latérale du propriétaire et ouvre cet écran.
- **Paramètres** (propriétaire) : carte **Abonnement** avec l’état lisible, « Gérer
  l’abonnement » et « Actualiser l’état ».
- **Paramètres → Paiements en ligne** : les clés du prestataire (Stripe, Mollie, Paystack
  ou mode Démonstration) servent à encaisser l’abonnement ; le mode de démonstration
  fonctionne sans compte pour tester tout le parcours.
- **Démo publique** : l’instance de démonstration est abonnée (offre annuelle) ; un achat
  simulé depuis l’écran Abonnement reste local au navigateur.

---

## 7. Fichiers et tâches

- `server/billing.js` : offres, calcul d’état, commandes d’abonnement, activation,
  résiliation, contrôle d’accès (`subscriptionGate`), routes `/api/subscription*`.
- `server/payments.js` : gestion des objets de commande (`registerOrderPurpose`) — une
  commande `subscription` déclenche l’activation au paiement et la suspension au
  remboursement, sans créer de vente.
- `server/store.js` : réglages `subscription*` dans `defaultSettings()`, enregistrement
  `db.subscription` dans `defaultDb()`.
- `server/index.js` : contrôle d’accès dans `requireAuth` (et sur `/api/events`),
  `subscription` dans `/api/auth/me`, clés dans `PUT /api/settings`, montage des routes,
  et tâche planifiée `runSubscriptionCheck()` appelée par `startBriefingScheduler()` et
  `runCloudflareScheduledTasks()` (rappels, grâce, expiration — idempotente).
- `public/js/views/subscription.js`, `public/js/views/settings.js`, `public/js/app.js`,
  `public/js/api.js`, `public/js/views/notifications.js`, `public/styles.css`.
- Tests : `server/subscription-api.test.js` (parcours HTTP complet et calcul d’états).
