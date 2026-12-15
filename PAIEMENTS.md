# 💳 Paiements en ligne — GestiStock (priorité 2)

GestiStock peut encaisser une commande **en ligne**, distincte de la vente caisse :
le client reçoit un lien de paiement hébergé, paie chez le prestataire, et la vente
est créée automatiquement dès la confirmation (webhook signé). Sans compte
prestataire, le **mode démonstration** permet d’essayer tout le parcours sur le
serveur local.

## Cycle d’une commande

| État | Signification | Effet sur le stock |
|---|---|---|
| `pending` | Lien envoyé, en attente du client | Quantités **réservées** (`reservedQty`) si `paymentReserveStock` est actif |
| `paid` | Paiement confirmé par le prestataire (ou la page de démonstration) | Vente créée (`paymentMethod: 'en ligne'`, compte **521**), stock débité, comptabilité, fidélité, notifications |
| `failed` | Paiement refusé | Réservation libérée |
| `expired` | Délai de réservation dépassé (`paymentAutoExpireMinutes`, 30 min par défaut) | Réservation libérée ; vérifié à chaque tick du planificateur |
| `refunded` | Remboursé (total ou partiel selon le prestataire) | Vente annulée, stock réintégré, dépense de remboursement, appel `/refunds` (Stripe) ou `/refund` (Paystack) |

- Numérotation : `CMD-AAAA-NNNN` (commande), la vente porte son numéro habituel (`VT-…`) et conserve
  `onlineOrderId`, `onlineOrderNumber`, `onlineProvider`, `onlineProviderRef`.
- Le lien public est `/p/<jeton>` (page sans cache, `noindex`), ou l’URL de paiement du prestataire
  (`checkoutUrl`) quand elle existe. `GET /api/payment-orders/public/:token` donne l’état sans authentification.
- Les réservations sont contrôlées à la création (`409 STOCK_INSUFFICIENT` si le stock disponible moins
  les réservations en attente est insuffisant).

## Prestataires et choix automatique

| Pays / devise | Prestataire retenu | Méthodes |
|---|---|---|
| Zone Afrique de l’Ouest (CI, SN, NG, GH, KE… — FCFA, NGN, GHS, KES…) | **Paystack** | Cartes, Mobile Money |
| Zone euro (FR, ES, DE, NL… — EUR) | **Mollie** (ou Stripe si `paymentProvider = stripe`) | Cartes, wallets |
| EUR / USD / GBP / CAD… | **Stripe** | Cartes, wallets |
| Aucun prestataire configuré | **Démonstration** | Page locale `/p/:token` avec boutons « Payer » / « Échouer » |

- Réglage : `paymentProvider` = `auto` (défaut), `stripe`, `mollie`, `paystack` ou `demo`.
- `GET /api/payments/providers` indique le prestataire effectif, s’il est prêt, les variables manquantes
  et les pays/devises acceptés. `POST /api/payments/providers` (propriétaire) teste les clés.
- Les clés se saisissent dans **Paramètres → Paiements en ligne** (section « Clés et secrets »,
  stockées côté serveur dans les réglages, jamais envoyées au navigateur des employés) :
  `stripeSecretKey`, `stripeWebhookSecret`, `mollieApiKey`, `paystackSecretKey`.
  Elles ne doivent jamais être mises dans Git ni dans un message.
- `paymentPublicBaseUrl` (ou la variable d’environnement `PUBLIC_URL`) donne l’adresse publique
  utilisée pour construire les liens envoyés aux clients. `GESTISTOCK_PAYMENT_BASE_URL` n’est pas nécessaire.

## Webhooks

- Routes brutes (corps non parsé par `express.json`) :
  `POST /api/payments/webhook/stripe`, `/mollie`, `/paystack`.
- **Stripe** : en-tête `Stripe-Signature` (`t=…,v1=…`), HMAC-SHA256 sur `t.corps`, tolérance **300 s**.
- **Paystack** : en-tête `x-paystack-signature`, HMAC-SHA512 du corps.
- **Mollie** : le webhook ne porte qu’un identifiant ; GestiStock **revérifie** le paiement via
  `GET /v2/payments/:id` avant de conclure (`refresh`), puis met à jour l’état.
- **Idempotence** : chaque identifiant d’événement est enregistré dans `paymentEvents` ; un doublon
  renvoie `200 { ok: true, duplicate: true }` sans effet. Un paiement déjà confirmé renvoie
  `outcome: 'already_paid'`.
- Le montant et la devise sont **revalidés** contre la commande avant de la marquer payée.

## Rapprochement quotidien

- `GET /api/payments/reconciliation?date=AAAA-MM-JJ` : commandes, encaissements par prestataire,
  remboursements, net, et liste `inconsistent` (commande payée sans vente, vente en ligne sans
  commande payée, montants différents).
- `POST /api/payments/reconcile` : relance le rapprochement du jour et l’enregistre (`lastRunAt`).
- Le planificateur interne appelle aussi `runDailyReconcile()` une fois par jour (voir `server/index.js`).

## Écran « Paiements en ligne »

Menu **Caisse & ventes → Paiements en ligne** : liste filtrable, recherche, création d’une demande
(panier, client, téléphone, e-mail), copie du lien, **vérifier / annuler / rembourser**, rapprochement
et export CSV.

## Réglages (Paramètres → Paiements en ligne)

- `onlinePaymentsEnabled` : active l’écran et la création de liens.
- `paymentReserveStock` : réserve le stock pendant l’attente (recommandé).
- `paymentAutoExpireMinutes` : délai d’expiration (5 à 1440 min).
- `paymentCountry` : pays utilisé par le choix automatique (`auto`).
- `paymentPublicBaseUrl` (ou variable `PUBLIC_URL`) : adresse publique utilisée pour construire les liens envoyés aux clients.
- Clés des prestataires : stockées côté serveur uniquement (variables d’environnement prioritaires).
