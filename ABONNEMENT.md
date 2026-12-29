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
gratuit automatique** : dès l’installation, l’abonnement est « à payer ». Seul le
**concepteur de l’application** peut accorder, à qui il veut et pour la durée qu’il
choisit, une **période d’essai** sous forme de code signé (voir § 2 bis).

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
| `GESTISTOCK_BILLING` | `1` = abonnement **imposé** par l’éditeur (config verrouillée côté commerçant : ni désactivation, ni changement de prix/grâce) ; `off` = application gratuite (installation locale sans péage) ; absent = péage par défaut, réglages modifiables tant qu’ils restent payés/actifs | absent |
| `GESTISTOCK_BILLING_SELLER` | Nom de l’éditeur affiché sur la page de paiement | `GestiStock` |
| `GESTISTOCK_BILLING_CURRENCY` | Devise des offres (`FCFA`, `EUR`…) | devise de l’instance |
| `GESTISTOCK_BILLING_MONTHLY_PRICE` / `GESTISTOCK_BILLING_ANNUAL_PRICE` | Prix des offres | `5000` / `50000` |
| `GESTISTOCK_EDITOR_KEY` | Clé secrète du **concepteur** (16 caractères minimum, identique sur l’instance émettrice et sur celles qui acceptent les codes) : active la console `/developpeur` et l’émission de codes d’essai signés. Sans elle, la console est désactivée et aucun essai ne peut être accordé. | — |
| `GESTISTOCK_BILLING_GRACE_DAYS` | Délai de grâce après l’échéance avant blocage | `3` |
| `GESTISTOCK_BILLING_REMINDER_DAYS` | Premier rappel avant l’échéance (puis J-3 et J-1) | `7` |
| `GESTISTOCK_BILLING_PROVIDER` | `stripe`, `mollie`, `paystack` ou `demo` (page locale de test, uniquement si la démo est explicitement autorisée — voir ci-dessous) | — (aucun paiement possible sans clés) |
| `GESTISTOCK_DEMO_PAYMENTS` | `1` = autorise les **paiements simulés** (démo) sur cette instance, pour tester. **Jamais en production** : un paiement simulé valide la commande sans aucun encaissement réel. | absent (démo interdite) |
| `GESTISTOCK_BILLING_STRIPE_SECRET_KEY` / `GESTISTOCK_BILLING_STRIPE_WEBHOOK_SECRET` | Clés **éditeur** Stripe pour encaisser l’abonnement | — |
| `GESTISTOCK_BILLING_MOLLIE_API_KEY` | Clé **éditeur** Mollie | — |
| `GESTISTOCK_BILLING_PAYSTACK_SECRET_KEY` | Clé **éditeur** Paystack | — |
| `GESTISTOCK_BILLING_COUNTRY` | Pays de l’éditeur (zone du prestataire) | — |

Sans clé éditeur **et sans démo explicitement autorisée par l’opérateur du serveur**
(`GESTISTOCK_DEMO_PAYMENTS=1`, réservé aux tests de l’éditeur), **aucun paiement
d’abonnement n’est possible** : la création de la commande est bloquée plutôt que de
valider un faux paiement. Le réglage boutique « Autoriser les paiements simulés » ne
concerne que les ventes en ligne du commerçant — il ne débloque **jamais** l’abonnement.
Les clés du commerçant ne sont **jamais** utilisées pour l’abonnement.

### Réglages locaux (application de démonstration / auto-hébergée)

En l’absence de `GESTISTOCK_BILLING=1`, l’instance garde des réglages modifiables :

| Clé | Défaut | Rôle |
|---|---|---|
| `subscriptionEnabled` | `true` | `false` = application gratuite (hors date où l’abonnement est dû) |
| `subscriptionMonthlyPrice` | `5000` | Prix de l’offre mensuelle |
| `subscriptionAnnualPrice` | `50000` | Prix de l’offre annuelle |
| `subscriptionGraceDays` | `3` | Délai de grâce après l’échéance avant blocage |
| `subscriptionReminderDays` | `7` | Premier rappel avant l’échéance (puis J-3 et J-1) |

> Tant que l’abonnement est **bloqué**, ces réglages ne peuvent pas être modifiés par
> l’API (impossible de désactiver le péage ou de mettre le prix à 1 pour contourner) :
> il faut d’abord payer l’abonnement. Il n’existe **plus de réglage d’essai** côté
> propriétaire : l’ancien `subscriptionTrialDays` est supprimé (migration unique au
> démarrage, toute valeur envoyée à `PUT /api/settings` est ignorée). Les périodes
> d’essai sont accordées uniquement par le concepteur (§ 2 bis).

---

## 2. Cycle de vie

L’état est **calculé à partir des dates** enregistrées (`db.subscription`) ; aucune tâche
n’est nécessaire pour bloquer l’application à l’échéance.

| État | Signification | Accès aux menus |
|---|---|---|
| `free` | Abonnement désactivé (mode local / `GESTISTOCK_BILLING=off`) | Ouvert (gratuit) |
| `trial` | Période d’essai accordée par le concepteur en cours (`trialEndsAt`, `trialLabel`) | Ouvert |
| `active` | Période payée en cours (`paidUntil`) | Ouvert |
| `grace` | Échéance dépassée, délai de grâce (`graceEndsAt`) | Ouvert + rappel |
| `expired` | **Jamais payé** (`statusLabel: « Abonnement requis »`), ou période payée terminée sans renouvellement | **Bloqué (402)** |
| `cancelled` | Résilié (`cancelAtPeriodEnd`) ou remboursé | **Bloqué (402)** |

Règles :

- **Paiement d’abord** : sans paiement confirmé, l’état est `expired` (bloqué) — même
  juste après `POST /api/setup`.
- **Les paiements s’additionnent** : une nouvelle souscription ajoute sa période à
  l’échéance en cours (`paidUntil`) si elle est encore future, sinon à la date du paiement.
- **Aucun essai automatique** : à l’activation de l’abonnement (passage de désactivé à
  activé, mode local) comme à l’installation, l’abonnement est à payer. Seul un **code
  d’essai émis par le concepteur** ouvre une période d’essai (§ 2 bis).
- Un **paiement confirmé** ou un **remboursement** solde/efface la période d’essai en
  cours ; les codes déjà utilisés restent inscrits dans l’historique (`trialGrants`).
- **Désactiver le renouvellement** (`POST /api/subscription/cancel`) laisse l’accès ouvert
  jusqu’à l’échéance, puis l’état passe à `cancelled`. `POST /api/subscription/resume`
  réactive le renouvellement.
- **Remboursement** d’un paiement d’abonnement : suspension immédiate (sans délai de
  grâce), état `cancelled`, application bloquée.

### 2 bis. Périodes d’essai accordées par le concepteur

Seul le **concepteur de l’application** — celui qui exploite GestiStock et détient
`GESTISTOCK_EDITOR_KEY` — peut accorder une période d’essai. Ni le propriétaire du
commerce, ni un employé, ni un compte `developer` invité par le propriétaire ne peuvent
le faire. Le concepteur l’accorde **à qui il veut** (à distance, par un code) et choisit
**la durée à chaque octroi** (1 à 3650 jours, aucune liste fixe).

**Côté concepteur**

- Variables : `GESTISTOCK_EDITOR_KEY` (≥ 16 caractères, aléatoire, jamais dans Git),
  **identique** sur l’instance qui émet le code et sur celle qui l’accepte (signature
  HMAC-SHA256). Sans clé : console désactivée, émission et saisie de code refusées (403).
- Console : ouvrir **`/developpeur`** (accessible **dès l’installation du serveur**, avant même que le commerçant ait configuré son commerce : le code support attend l’installation, pas l’Espace concepteur) — quand la clé est configurée, l’écran met en avant le bouton **« Espace concepteur »** (et la fenêtre du code support propose aussi un raccourci ; un code `gse_…` y est refusé avec un message explicite car il se saisit dans l’application du commerçant) → saisir la clé.
  Elle est échangée contre un **jeton de session de 120 minutes** (jamais conservée dans
  le navigateur), puis la console demande la **durée en jours** et un libellé facultatif
  (≤ 60 caractères, visible dans l’historique du commerçant) et affiche le code signé
  avec un message prêt à envoyer. `GET /api/subscription/trial/status` indique
  publiquement seulement si la console est configurée (`configured`), la durée maximale
  (`3650`) et la validité d’un code (`30` jours).
- Hors navigateur : `GESTISTOCK_EDITOR_KEY=… npm run trial:code -- --days 30 --label "Boutique Awa"`
  (options `--ttl-days` pour la validité du code à émettre).

**Le code d’essai**

- Format : `gse_<charge base64url>.<signature HMAC-SHA256>` ; la charge contient
  l’identifiant du code, la durée en jours, la date d’émission et de péremption (30 jours
  par défaut). Un code modifié, mal formé ou expiré est refusé (400).
- **Usage unique par installation** : une fois saisi avec succès, le code est inscrit dans
  `db.subscription.trialGrants` ; le saisir à nouveau répond 409. Chaque octroi produit
  donc un code par bénéficiaire.
- Refusé (409) tant qu’un **abonnement payé est actif** (le code n’est pas consommé : il
  reste utilisable plus tard).
- S’il est saisi pendant une période d’essai en cours, les jours **s’ajoutent** au terme
  en cours (`trialEndsAt`).

**Côté commerçant**

- Depuis l’**écran « Abonnement requis »** (bouton **« J’ai un code d’essai »** → saisie
  du code → activation) ou depuis **Abonnement → carte « Code d’essai »**.
  `POST /api/subscription/trial/redeem` (propriétaire seul) → `200 { grant, subscription }`.
- Effets : état `trial`, `trialEndsAt = base + jours` (base = fin de l’essai en cours si
  elle est future, sinon maintenant), `trialLabel`, entrée dans `trialGrants` (50
  derniers conservés), annulation des rappels/grâces en attente, notification
  « Période d’essai accordée », audit `subscription_trial_redeemed`.
- Pendant l’essai, **les menus sont ouverts comme avec un abonnement actif** pour tous les
  comptes de l’installation. À l’échéance, sans paiement, l’état repasse à `expired`
  (« Abonnement requis ») et l’écran de paiement revient ; les rappels avant échéance
  s’appliquent comme pour un abonnement payé (dont « La période d’essai accordée se
  termine »).

Routes : `GET /api/subscription/trial/status` (public), `POST /api/subscription/trial/session`
`{ key }` (clé → jeton éditeur 120 min), `POST /api/subscription/trial/code`
`{ days, label? }` (en-tête `X-Editor-Key` ou `Authorization: Bearer <jeton>` /
`X-Editor-Token`) → `201 { code, grant }`, `POST /api/subscription/trial/redeem`
`{ code }` (propriétaire). Limitation de débit : 5 échecs de clé par IP / 10 min,
8 échecs de code émis ou saisi par IP / 10 min. Audits : `subscription_trial_session`,
`subscription_trial_code_issued`, `subscription_trial_redeemed`.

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
  automatique toutes les 15 s et réouverture dès que le paiement est confirmé. Le
  propriétaire dispose aussi du bouton **« J’ai un code d’essai »** (code reçu du
  concepteur) qui rouvre les menus jusqu’au terme accordé. Les employés voient le même
  écran sans les offres (« Seul le propriétaire peut régler l’abonnement »).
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
| `GET` | `/api/subscription/trial/status` | public | Console concepteur configurée ?, durée max (3650 j), validité d’un code (30 j) |
| `POST` | `/api/subscription/trial/session` | clé éditeur | `{ key }` → jeton de session concepteur (120 min) |
| `POST` | `/api/subscription/trial/code` | concepteur (jeton ou `X-Editor-Key`) | `{ days, label? }` → code d’essai signé `gse_…` |
| `POST` | `/api/subscription/trial/redeem` | propriétaire | `{ code }` → période d’essai accordée |

L’état abonnement est aussi exposé dans `GET /api/auth/me` (`subscription`) et les clés
`subscriptionEnabled` / `subscription*` dans `GET /api/settings`.

Audit (`server/audit.js`) : `subscription_checkout`, `subscription_paid`,
`subscription_reminder`, `subscription_grace`, `subscription_expired`,
`subscription_cancel`, `subscription_resume`, `subscription_revoked`,
`subscription_payment_expire`, `subscription_trial_session`,
`subscription_trial_code_issued`, `subscription_trial_redeemed`.

---

## 6. Écrans

- **Écran de paiement (péage) plein écran** : affiché avant toute coquille quand
  l’abonnement est requis/expiré/résilié (propriétaire et employés). Pour le propriétaire :
  offres mensuelle et annuelle, paiement, « Vérifier le paiement », **« J’ai un code
  d’essai »**, déconnexion.
- **Abonnement** (menu → Alertes & réglages → Abonnement, propriétaire) : état en cours,
  deux cartes d’offre, liste des paiements (lien à copier, vérifier, annuler, export CSV),
  carte **« Code d’essai »** (saisie d’un code reçu du concepteur, historique des périodes
  accordées) et réglages locaux (verrouillés et remplacés par un encart « Éditeur » quand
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
  navigateur ; la saisie d’un code d’essai y répond « Démonstration : les codes d’essai du
  concepteur s’utilisent sur une installation réelle ».
- **Console concepteur** (`/developpeur` → Espace concepteur) : saisie de la clé
  `GESTISTOCK_EDITOR_KEY` (jamais conservée), durée en jours, libellé facultatif, code
  signé à copier avec message prêt à envoyer.

---

## 7. Fichiers et tâches

- `server/billing.js` : configuration éditeur (`billingEnv`, `billingSettings`,
  `paywallEnabled`), offres, calcul d’état, commandes d’abonnement, activation,
  résiliation, contrôle d’accès (`subscriptionGate`), routes `/api/subscription*`.
- `server/payments.js` : gestion des objets de commande (`registerOrderPurpose`,
  `credentialsFor`) — une commande `subscription` utilise les **clés éditeur** pour la
  session, la vérification, les signatures de webhook et le remboursement, et déclenche
  l’activation au paiement / la suspension au remboursement, sans créer de vente.
- `server/store.js` : réglages `subscription*` dans `defaultSettings()` (sans essai),
  enregistrement `db.subscription` dans `defaultDb()`, migration qui supprime l’ancien
  `subscriptionTrialDays` (`subscriptionPaywall` 2 → 3).
- `server/trial-codes.js` : primitives du concepteur (clé éditeur, code signé `gse_…`,
  vérification, jeton de session, CLI `npm run trial:code`).
- `server/index.js` : contrôle d’accès dans `requireAuth` et sur `/api/events`, verrou des
  clés d’abonnement dans `PUT /api/settings` (éditeur ou abonnement dû ; `subscriptionTrialDays`
  ignoré), `subscription` dans `/api/auth/me`, montage des routes, page `/p/:token`, tâche planifiée
  `runSubscriptionCheck()` (rappels, grâce, expiration — idempotente, inactive avant
  l’installation) appelée par `startBriefingScheduler()` et `runCloudflareScheduledTasks()`.
- `server/seed.js` : la démo est abonnée (annuel `ABO-DEMO-0001`).
- `public/js/app.js` (écran de péage `subscriptionWall`), `public/js/api.js` (gestion du
  402 `SUBSCRIPTION_*`), `public/js/views/subscription.js`, `public/js/views/settings.js`,
  `public/styles.css`, `public/demo/demo.js`.
- Tests : `server/subscription-api.test.js` (parcours HTTP complet : blocage propriétaire,
  paiement, ouverture, remboursement ; mode éditeur `GESTISTOCK_BILLING=1` ; calcul
  d’états dans le temps, clés éditeur et codes d’essai du concepteur),
  `server/trial-codes.test.js` (signature, durée libre, expiration, jeton, CLI),
  `server/trial-dom.test.js` (console concepteur, carte « Code d’essai », aucun réglage
  d’essai propriétaire).
