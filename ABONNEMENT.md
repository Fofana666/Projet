# 📅 Abonnement — GestiStock (paiement avant l’accès aux menus)

GestiStock fonctionne comme un **logiciel par abonnement** : un propriétaire de pressing,
de boutique ou de commerce qui veut utiliser l’application doit **régler son abonnement
avant de pouvoir accéder aux menus**. Tant que l’abonnement n’est pas payé (ou s’il a
expiré / a été résilié), l’application affiche uniquement un **écran de paiement** — pour
tous les rôles, **propriétaire compris**. Les ventes et données sont conservées et
reviennent dès que l’abonnement est réglé.

L’abonnement couvre **toute l’instance** : toutes les boutiques et tous les comptes de
l’installation. L’**encaissement se fait au nom de l’éditeur** de GestiStock (celui qui
vend l’application), et non avec les clés de paiement du commerçant : les clés du
commerçant servent uniquement à encaisser **ses** ventes en ligne.

L’abonnement est **actif par défaut** (`subscriptionEnabled: true`) et **sans essai
gratuit** (`subscriptionTrialDays: 0`) : dès l’installation, l’abonnement est « à payer ».

---

## 1. Offres

| Offre | Durée | Prix par défaut | Remise |
|---|---|---|---|
| **Mensuel** | 30 jours | 5 000 FCFA | — |
| **Annuel** | 365 jours | 50 000 FCFA | 17 % par rapport à 12 mois |

Les deux offres donnent accès aux **mêmes fonctions**, sans limite (caisse, stock, clients,
multi-boutiques, équipe, rapports, comptabilité, dépenses, paiements en ligne, push,
sauvegardes, IA locale…). La devise est celle de l’installation (`settings.currency`) ou
`GESTISTOCK_BILLING_CURRENCY`.

### Configuration éditeur (variables d’environnement)

L’éditeur configure l’abonnement et **encaisse lui-même** via des variables dédiées
(portées par le serveur, **jamais** par les clés du commerçant) :

| Variable | Rôle | Défaut |
|---|---|---|
| `GESTISTOCK_BILLING` | `1` = abonnement **imposé** par l’éditeur (config verrouillée côté commerçant : ni désactivation, ni changement de prix/essai/grâce) ; `off` = application gratuite (installation locale sans péage) ; absent = péage par défaut, réglages modifiables tant qu’ils restent payés/actifs | absent |
| `GESTISTOCK_BILLING_SELLER` | Nom de l’éditeur affiché sur la page de paiement | `GestiStock` |
| `GESTISTOCK_BILLING_CURRENCY` | Devise des offres (`FCFA`, `EUR`…) | devise de l’instance |
| `GESTISTOCK_BILLING_MONTHLY_PRICE` / `GESTISTOCK_BILLING_ANNUAL_PRICE` | Prix des offres | `5000` / `50000` |
| `GESTISTOCK_BILLING_TRIAL_DAYS` | Jours d’essai gratuit (0 = aucun) | `0` |
| `GESTISTOCK_BILLING_GRACE_DAYS` | Délai de grâce après l’échéance avant blocage | `3` |
| `GESTISTOCK_BILLING_REMINDER_DAYS` | Premier rappel avant l’échéance (puis J-3 et J-1) | `7` |
| `GESTISTOCK_BILLING_PROVIDER` | `stripe`, `mollie`, `paystack` ou `demo` (page locale de test) | `demo` si aucune clé |
| `GESTISTOCK_BILLING_STRIPE_SECRET_KEY` / `GESTISTOCK_BILLING_STRIPE_WEBHOOK_SECRET` | Clés **éditeur** Stripe pour encaisser l’abonnement | — |
| `GESTISTOCK_BILLING_MOLLIE_API_KEY` | Clé **éditeur** Mollie | — |
| `GESTISTOCK_BILLING_PAYSTACK_SECRET_KEY` | Clé **éditeur** Paystack | — |
| `GESTISTOCK_BILLING_COUNTRY` | Pays de l’éditeur (zone du prestataire) | — |

Sans clé éditeur, l’abonnement s’encaisse sur la **page de démonstration** `/p/<jeton>`
(aucun montant réel n’est débité) : les clés du commerçant ne sont **jamais** utilisées
pour l’abonnement.

### Réglages locaux (application de démonstration / auto-hébergée)

En l’absence de `GESTISTOCK_BILLING=1`, l’instance garde des réglages modifiables :

| Clé | Défaut | Rôle |
|---|---|---|
| `subscriptionEnabled` | `true` | `false` = application gratuite (hors date où l’abonnement est dû) |
| `subscriptionMonthlyPrice` | `5000` | Prix de l’offre mensuelle |
| `subscriptionAnnualPrice` | `50000` | Prix de l’offre annuelle |
| `subscriptionTrialDays` | `0` | Jours d’essai gratuit (`0` = l’abonnement est à payer dès l’installation) |
| `subscriptionGraceDays` | `3` | Délai de grâce après l’échéance avant blocage |
| `subscriptionReminderDays` | `7` | Premier rappel avant l’échéance (puis J-3 et J-1) |

> Tant que l’abonnement est **bloqué**, ces réglages ne peuvent pas être modifiés par
> l’API (impossible de désactiver le péage ou de mettre le prix à 1 pour contourner) :
> il faut d’abord payer l’abonnement. Une base existante qui portait l’ancien essai par
> défaut (14 jours) est migrée une seule fois vers `0`.

---

## 2. Cycle de vie

L’état est **calculé à partir des dates** enregistrées (`db.subscription`) ; aucune tâche
n’est nécessaire pour bloquer l’application à l’échéance.

| État | Signification | Accès aux menus |
|---|---|---|
| `free` | Abonnement désactivé (mode local / `GESTISTOCK_BILLING=off`) | Ouvert (gratuit) |
| `trial` | Essai gratuit en cours (`trialEndsAt`, seulement si `subscriptionTrialDays > 0`) | Ouvert |
| `active` | Période payée en cours (`paidUntil`) | Ouvert |
| `grace` | Échéance dépassée, délai de grâce (`graceEndsAt`) | Ouvert + rappel |
| `expired` | **Jamais payé** (`statusLabel: « Abonnement requis »`), ou période payée terminée sans renouvellement | **Bloqué (402)** |
| `cancelled` | Résilié (`cancelAtPeriodEnd`) ou remboursé | **Bloqué (402)** |

Règles :

- **Paiement d’abord** : sans paiement confirmé, l’état est `expired` (bloqué) — même
  juste après `POST /api/setup`.
- **Les paiements s’additionnent** : une nouvelle souscription ajoute sa période à
  l’échéance en cours (`paidUntil`) si elle est encore future, sinon à la date du paiement.
- À l’**activation** de l’abonnement (passage de désactivé à activé, mode local), un essai
  démarre uniquement si `subscriptionTrialDays > 0`, sinon l’abonnement est à payer.
  Modifier les prix ou l’échéance ne relance jamais un essai.
- **Désactiver le renouvellement** (`POST /api/subscription/cancel`) laisse l’accès ouvert
  jusqu’à l’échéance, puis l’état passe à `cancelled`. `POST /api/subscription/resume`
  réactive le renouvellement.
- **Remboursement** d’un paiement d’abonnement : suspension immédiate (sans délai de
  grâce), état `cancelled`, application bloquée.

---

## 3. Encaissement

Une demande d’abonnement est une **commande de paiement en ligne** (`db.paymentOrders`,
`purpose: 'subscription'`, numéro `ABO-AAAA-NNNN`) qui réutilise tout le circuit existant
de [PAIEMENTS.md](PAIEMENTS.md), avec les **clés éditeur** (`GESTISTOCK_BILLING_*`) :

1. **Écran de paiement → Payer le mensuel / l’annuel** (ou écran Abonnement)
   → `POST /api/subscription/checkout`
   `{ planId: 'monthly' | 'annual', customerName?, customerPhone?, customerEmail? }`
   → `201 { order, publicUrl: '/p/<jeton>', checkoutUrl, subscription }`.
2. Le prestataire éditeur (Stripe, Mollie, Paystack ou **Démonstration**) encaisse :
   - prestataires réels : lien hébergé `checkoutUrl` ;
   - démonstration : page locale `/p/<jeton>` + bouton « Payer » (`…/demo-pay`).
3. Au paiement confirmé (webhook signé avec le secret éditeur ou du commerçant,
   vérification `POST /api/subscription/payments/:id/verify`, retour
   `GET /api/subscription/return/:token` ou page de démonstration), **l’abonnement est
   activé** : `paidUntil` est prolongé, **l’accès aux menus est rouvert automatiquement**
   (l’écran de paiement se recharge tout seul), une notification « Abonnement activé » est
   créée.
4. Une commande d’abonnement **ne crée jamais de vente caisse** et ne réserve pas de stock :
   elle est exclue de la liste boutique `GET /api/payment-orders`, du rapprochement et de
   l’expiration automatique des commandes (le lien expiré est simplement marqué `expired`).

Une demande en attente peut être annulée : `POST /api/subscription/payments/:id/cancel`.

> Le **renouvellement est manuel** (pas de prélèvement récurrent enregistré) : des rappels
> sont envoyés avant l’échéance (J-7, J-3, J-1, idempotents), puis pendant le délai de grâce,
> puis un dernier message au blocage.

---

## 4. Blocage de l’application (péage)

Quand l’état est `expired` ou `cancelled` :

- Toutes les routes métier `/api/*` répondent **402** avec
  `{ error, code: 'SUBSCRIPTION_REQUIRED', subscription }` — **pour tout le monde,
  propriétaire compris** (produits, ventes, stock, boutiques, équipe, statistiques, flux
  temps réel `/api/events`…).
- Restent joignables : santé (`/api/health`), installation (`/api/setup*`), connexion
  (`/api/auth/*`), **abonnement** (`/api/subscription*`), pages publiques et webhooks de
  paiement (`/api/payment-orders/public/*`, `/api/payments/webhook/*`, `/p/:token`),
  support (`/api/support/*`), clé push (`/api/push/public-key`).
- Seule exception pour le propriétaire : **lecture des réglages** (`GET /api/settings`),
  pour connaître l’état, et `PUT /api/settings` qui **ignore les clés d’abonnement** tant
  que l’abonnement est dû (aucun autre réglage n’est requis avant paiement).
- Côté interface : un **écran de paiement plein écran** (« Activez votre abonnement pour
  ouvrir l’application ») remplace toute la coquille — **pour le propriétaire aussi** :
  cartes **Mensuel / Annuel**, bouton **Payer** (ouvre `/p/<jeton>` ou le lien du
  prestataire), bouton **Vérifier le paiement**, **Se déconnecter** ; vérification
  automatique toutes les 15 s et réouverture dès que le paiement est confirmé. Les employés
  voient le même écran sans les offres (« Seul le propriétaire peut régler l’abonnement »).
- Une réponse **402** reçue en cours d’utilisation (abonnement expiré pendant une session)
  bascule immédiatement sur l’écran de paiement.
- Le **support** (rôle `developer`) n’est jamais bloqué et ne voit jamais l’abonnement
  (ni dans `/api/auth/me`, ni dans `/api/settings` qui reste `{ businessName, currency }`).

---

## 5. API

| Méthode | Route | Accès | Rôle |
|---|---|---|---|
| `GET` | `/api/subscription` | connecté | État, offres, prestataire éditeur ; + `payments` et `settings` pour le propriétaire |
| `POST` | `/api/subscription/checkout` | propriétaire | Crée la demande de paiement (`planId`) |
| `POST` | `/api/subscription/payments/:id/verify` | propriétaire | Interroge le prestataire et confirme si payé |
| `GET` | `/api/subscription/return/:token` | propriétaire | Retour après paiement hébergé : vérifie et confirme l’abonnement |
| `POST` | `/api/subscription/payments/:id/cancel` | propriétaire | Annule une demande en attente |
| `POST` | `/api/subscription/cancel` | propriétaire | Désactive le renouvellement |
| `POST` | `/api/subscription/resume` | propriétaire | Réactive le renouvellement |

L’état abonnement est aussi exposé dans `GET /api/auth/me` (`subscription`) et les clés
`subscriptionEnabled` / `subscription*` dans `GET /api/settings`.

Audit (`server/audit.js`) : `subscription_checkout`, `subscription_paid`,
`subscription_trial`, `subscription_reminder`, `subscription_grace`, `subscription_expired`,
`subscription_cancel`, `subscription_resume`, `subscription_revoked`,
`subscription_payment_expire`.

---

## 6. Écrans

- **Écran de paiement (péage) plein écran** : affiché avant toute coquille quand
  l’abonnement est requis/expiré/résilié (propriétaire et employés). Pour le propriétaire :
  offres mensuelle et annuelle, paiement, « Vérifier le paiement », déconnexion.
- **Abonnement** (menu → Alertes & réglages → Abonnement, propriétaire) : état en cours,
  deux cartes d’offre, liste des paiements (lien à copier, vérifier, annuler, export CSV),
  et réglages locaux (verrouillés et remplacés par un encart « Éditeur » quand
  `GESTISTOCK_BILLING=1`). Une pastille d’échéance est affichée dans la barre latérale du
  propriétaire et ouvre cet écran.
- **Paramètres** (propriétaire) : carte **Abonnement** avec l’état lisible (« à payer »,
  « essai gratuit », « abonnement actif », « paiement en retard »…), « Gérer l’abonnement »
  et « Actualiser l’état ».
- **Page publique `/p/:jeton`** : page de paiement de l’abonnement (montant, durée, bouton
  de paiement du prestataire ou paiement de démonstration, confirmation « abonnement
  actif jusqu’au … »).
- **Démo publique** : l’instance de démonstration est abonnée (offre annuelle) pour que les
  menus restent explorables ; un achat simulé depuis l’écran Abonnement reste local au
  navigateur.

---

## 7. Fichiers et tâches

- `server/billing.js` : configuration éditeur (`billingEnv`, `billingSettings`,
  `paywallEnabled`), offres, calcul d’état, commandes d’abonnement, activation,
  résiliation, contrôle d’accès (`subscriptionGate`), routes `/api/subscription*`.
- `server/payments.js` : gestion des objets de commande (`registerOrderPurpose`,
  `credentialsFor`) — une commande `subscription` utilise les **clés éditeur** pour la
  session, la vérification, les signatures de webhook et le remboursement, et déclenche
  l’activation au paiement / la suspension au remboursement, sans créer de vente.
- `server/store.js` : réglages `subscription*` dans `defaultSettings()` (essai `0`),
  enregistrement `db.subscription` dans `defaultDb()`, migration de l’ancien essai 14 j.
- `server/index.js` : contrôle d’accès dans `requireAuth` et sur `/api/events`, verrou des
  clés d’abonnement dans `PUT /api/settings` (éditeur ou abonnement dû), `subscription`
  dans `/api/auth/me`, montage des routes, page `/p/:token`, tâche planifiée
  `runSubscriptionCheck()` (rappels, grâce, expiration — idempotente, inactive avant
  l’installation) appelée par `startBriefingScheduler()` et `runCloudflareScheduledTasks()`.
- `server/seed.js` : la démo est abonnée (annuel `ABO-DEMO-0001`).
- `public/js/app.js` (écran de péage `subscriptionWall`), `public/js/api.js` (gestion du
  402 `SUBSCRIPTION_*`), `public/js/views/subscription.js`, `public/js/views/settings.js`,
  `public/styles.css`, `public/demo/demo.js`.
- Tests : `server/subscription-api.test.js` (parcours HTTP complet : blocage propriétaire,
  paiement, ouverture, remboursement ; mode éditeur `GESTISTOCK_BILLING=1` ; calcul
  d’états dans le temps et clés éditeur).
