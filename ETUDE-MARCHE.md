# Étude de marché — gestion de stock et paiements

**Recherche effectuée le 11 décembre 2026.** Cette note synthétise des fonctionnalités documentées par les éditeurs, puis les traduit en recommandations pour GestiStock. Les tarifs, méthodes de paiement et pays acceptés changent : vérifier les pages officielles au moment de signer.

> **Important :** on s’inspire de parcours et de bonnes pratiques publiques — on ne reprend ni le code, ni la marque, ni les textes ou l’interface propriétaires d’un concurrent. Le but est de faire une application originale, adaptée aux petits commerces et au suivi à distance.

## Synthèse

GestiStock couvre déjà plusieurs besoins décisifs du propriétaire : ventes et alertes en direct, stock par boutique, seuils de réapprovisionnement, code-barres, achats, inventaires, rôles d’équipe, historique et fonctionnement de caisse hors connexion.

Le benchmark a révélé un manque particulièrement important pour une activité multi-boutiques : **le transfert de marchandises entre deux magasins n’était pas encore un parcours traçable**. Il est maintenant implémenté dans **Stock → Transferts inter-boutiques** : brouillon, expédition, transit, réception partielle ou complète, écarts et journal d’audit.

Le deuxième chantier à mener est le paiement réellement en ligne. L’application enregistre déjà des moyens de paiement en caisse, mais cela ne constitue pas encore une intégration avec Stripe, PayPal, Mollie ou un opérateur de Mobile Money. Le choix dépend du **pays où l’entreprise est enregistrée, de la devise de règlement et des moyens utilisés par les clients**. Il ne faut donc pas brancher un prestataire au hasard.

## 1. Ce qui ressort des plateformes de stock

| Plateforme | Points forts à retenir | Traduction pour GestiStock |
|---|---|---|
| **Square for Retail** | Synchronisation de stock entre boutiques et canaux, inventaires par scan, alertes de seuil, fournisseurs et bons de commande, historique et transferts suivis. Son API de transferts décrit les états brouillon, démarré, partiellement reçu, terminé et annulé. | Garder un journal de mouvements compréhensible, rendre le transit visible et confirmer chaque réception. Ces trois idées sont intégrées au nouveau module de transferts. |
| **Shopify** | Le transfert est d’abord un brouillon sans impact de stock. Après expédition, il apparaît comme entrant à la destination. Le destinataire peut réceptionner les quantités réellement arrivées, y compris partiellement. | Ne pas augmenter le stock de destination au simple clic « Envoyer » ; séparer clairement « prévu », « expédié », « reçu » et « restant ». |
| **Lightspeed Retail** | Transferts entre points de vente, demandes de stock, ajout par recherche ou code-barres, et réception des livraisons ; ses achats fournisseurs peuvent également être reçus en plusieurs fois. | Pour une prochaine évolution : permettre à un gérant de **demander** un réassort, puis au propriétaire d’approuver l’envoi. Ajouter des références de transport et une date d’arrivée prévue. |

### Fonctionnement du nouveau module GestiStock

- **Brouillon :** aucune quantité n’est retirée. Le propriétaire choisit la boutique source, la destination, les articles et les quantités.
- **Expédition :** toutes les lignes sont revalidées avant de changer le stock. Si une seule quantité n’est plus disponible, l’expédition est refusée sans envoyer le reste par erreur. Le stock source baisse alors et le transfert passe « En transit ».
- **Réception :** on indique, ligne par ligne, ce qui est reçu en bon état, endommagé ou manquant. Seul le bon état augmente le stock destination. Les réceptions partielles laissent le reliquat en transit.
- **Traçabilité :** référence `TR-AAAA-####`, boutiques, quantités, opérateur, date, historique des réceptions, notifications et journal d’audit. Un produit qui n’existe pas encore dans le magasin destinataire est créé à sa première réception conforme, en essayant d’abord le code-barres, puis le SKU et le nom.
- **Sécurité :** création, expédition et réception réservées au propriétaire, car ces actions touchent deux stocks à la fois. Un transfert déjà expédié ne peut pas être annulé comme s’il n’avait jamais eu lieu ; le destinataire doit réceptionner ou déclarer l’écart.
- **Export :** l’historique peut être téléchargé en CSV pour contrôle et rapprochement.

## 2. Paiements en ligne : comparaison pratique

| Prestataire | À quoi il excelle | Bon usage envisagé |
|---|---|---|
| **Stripe** | Checkout hébergé, liens de paiement, API et notifications serveur. Les méthodes locales sont activables selon l’éligibilité du compte et le pays du marchand. En Espagne, Bizum est répertorié par Stripe. | Premier candidat pour un commerce enregistré en Espagne/UE qui souhaite une intégration sur mesure et un suivi propre des paiements dans GestiStock. Commencer par **Checkout hébergé**, pas par la saisie directe de cartes dans l’application. |
| **PayPal** | Page de paiement hébergée et liens/QR partageables par WhatsApp, SMS ou e-mail ; API de liens destinée aux plateformes. | Option complémentaire simple à partager pour les ventes à distance et les clients qui préfèrent PayPal. Ne remplace pas le registre de stock et de ventes de GestiStock. |
| **Mollie** | Paiements européens avec tarification à la transaction et méthodes locales selon le pays, dont cartes et méthodes bancaires ; les méthodes disponibles et frais varient par méthode. | Alternative à comparer à Stripe pour un marchand européen qui veut proposer plusieurs méthodes locales avec une intégration de paiement hébergée. |
| **Square** | Paiements en personne et en ligne dans un même écosystème POS + stock, particulièrement intéressant quand l’activité utilise déjà son matériel et ses services. | À retenir pour un magasin utilisant déjà Square, après vérification de l’éligibilité de son pays et de la disponibilité des produits recherchés. |

### Choix recommandé selon le marché

- **Entreprise enregistrée en Espagne ou dans l’UE, prix en EUR :** faire un prototype avec Stripe Checkout ou Mollie, puis proposer les méthodes qui conviennent au commerce (par exemple carte, portefeuille numérique et Bizum lorsqu’il est disponible pour le compte). PayPal peut rester un choix supplémentaire.
- **Commerce en Côte d’Ivoire ou en Afrique de l’Ouest, devise FCFA :** ne pas supposer qu’un compte Stripe classique est disponible. La page officielle Stripe classe la Côte d’Ivoire dans son « extended network » et renvoie vers Paystack ; vérifier les conditions d’ouverture, la devise de règlement et les méthodes locales. Étudier aussi les opérateurs de Mobile Money réellement utilisés par les clients et disponibles pour l’entreprise.
- **Pays ou devise encore indéterminés :** conserver une architecture à adaptateurs (`Stripe`, `Mollie`, `PayPal`, opérateur local) au lieu de rendre les écrans dépendants d’un prestataire unique.

**Les frais affichés ne sont pas directement comparables** : pays du marchand, type de carte, devise, change, remboursements, litiges, versements et offre contractuelle influencent le coût final. Les frais sur les pages espagnoles de Stripe ou sur la page de prix Mollie sont des indications du moment de la recherche, pas une promesse de tarif.

## 3. Paiements : règles à respecter avant de coder

Une intégration de paiement fiable ne se limite pas à afficher un bouton « Payer » :

1. Le serveur crée une commande et une session de paiement à partir des prix recalculés côté serveur.
2. La commande passe d’abord à `pending`. Le navigateur ne peut jamais déclarer lui-même qu’elle est payée.
3. Le prestataire confirme l’état **par webhook**. Le serveur vérifie la signature ou récupère l’objet de paiement auprès du prestataire, vérifie le montant et la devise, puis traite l’événement une seule fois (idempotence).
4. Le stock est réservé avec une expiration définie, puis définitivement déduit après confirmation. En cas d’expiration ou d’échec, la réservation est libérée. Les ventes en boutique continuent d’utiliser le parcours caisse existant.
5. L’historique conserve les identifiants externes, les remboursements et les litiges. Aucun numéro de carte ni code de sécurité ne doit être stocké par GestiStock.

**Ne pas prendre la redirection vers une page de succès comme preuve de paiement.** Stripe recommande la vérification de la signature du webhook et la déduplication des événements ; Mollie recommande aussi de vérifier l’état auprès de son API avant d’exécuter la commande. Les webhooks peuvent être renvoyés : leur traitement doit être idempotent.

## 4. Feuille de route produit

> **État au 15 décembre 2026 (version 1.0 / 1.14.0)** : les priorités 1, 2 et 3 ci-dessous
> sont **en place**. Paiements en ligne : [PAIEMENTS.md](PAIEMENTS.md) ; miroir PostgreSQL
> relationnel : [SUPABASE.md](SUPABASE.md). Reste pour la suite : multi-serveurs sur
> PostgreSQL (transactions atomiques par table), inventaire cyclique assisté par code-barres
> et gestion des unités/cartons, constats `disputed`/`partially_refunded` des prestataires
> selon leur API.

### Priorité 1 — en place dans cette version
- Transferts de stock inter-boutiques avec départ et réception distincts.
- État « en transit », réception partielle et rapprochement des écarts.
- Contrôles de stock côté serveur, accès propriétaire, historique et export.

### Priorité 2 — paiement en ligne réel
- Confirmer avec le propriétaire le **pays d’enregistrement de l’entreprise**, la devise et les méthodes à accepter.
- Créer une abstraction de commande distincte de la vente caisse : `pending`, `paid`, `failed`, `expired`, `refunded`, `partially_refunded` et, selon le prestataire, `disputed`.
- Première intégration à privilégier pour l’Espagne : Checkout hébergé (Stripe ou Mollie), avec webhook de confirmation. Ajouter ensuite PayPal ou un opérateur local si la demande le justifie.
- Traiter les événements dans une file durable, avec clé d’idempotence, validation du montant/devise et journal d’audit.
- Ajouter un rapprochement quotidien entre ventes GestiStock, transactions du prestataire, frais, remboursements et versements bancaires.

### Priorité 3 — fiabilité et croissance
- Remplacer le fichier JSON par PostgreSQL managé avant de faire fonctionner plusieurs instances cloud : transactions atomiques pour les ventes/transferts, sauvegardes, permissions par entreprise et par boutique.
- Ajouter une demande de réapprovisionnement inter-boutiques, approbation, date prévue et référence transport.
- Ajouter, selon le métier : tailles/couleurs et variantes, lots et dates de péremption, retours/échanges, inventaire cyclique assisté par code-barres et gestion des unités/cartons.
- Ajouter des indicateurs actionnables : couverture en jours, rotation, taux de rupture, stock dormant, démarque/pertes, marge par boutique et fiabilité des fournisseurs.
- Pour le propriétaire en déplacement, compléter les alertes dans l’application avec des notifications push PWA configurables, un résumé quotidien et des alertes de connexion ou de caisse anormales.

## 5. Références officielles consultées

### Stock et POS
- [Square — capacités de Square for Retail](https://squareup.com/us/en/retail/capabilities)
- [Square Developer — Transfer Orders API](https://developer.squareup.com/docs/transfer-orders-api)
- [Square Developer — cycle de vie et guide de transfert](https://developer.squareup.com/docs/transfer-orders-api/transfer-orders-guide)
- [Shopify Help Center — créer et gérer des transferts de stock](https://help.shopify.com/en/manual/products/inventory/inventory-transfers/creating-and-managing-transfers)
- [Lightspeed Retail — transferts de stock entre points de vente](https://x-series-support.lightspeedhq.com/hc/en-us/articles/25534254620955-Transferring-stock-in-Retail-POS-X-Series)

### Paiements et disponibilité
- [Stripe Docs — créer une Checkout Session côté serveur](https://docs.stripe.com/api/checkout/sessions/create)
- [Stripe Docs — Payment Links hébergés et méthodes disponibles](https://docs.stripe.com/payment-links)
- [Stripe — méthodes de paiement et tarif affiché pour l’Espagne](https://stripe.com/en-es/pricing/local-payment-methods)
- [Stripe — pays et régions disponibles](https://stripe.com/global)
- [Stripe Docs — gérer les webhooks et les erreurs de signature](https://docs.stripe.com/events/manage-webhook-endpoints)
- [PayPal — Payment Links et QR codes](https://www.paypal.com/us/business/accept-payments/payment-links)
- [Mollie — méthodes de paiement et tarifs officiels](https://www.mollie.com/pricing)
- [Mollie Docs — webhooks des paiements](https://docs.mollie.com/reference/webhooks)
- [Mollie Docs — vérifier le statut courant d’un paiement](https://docs.mollie.com/docs/handling-payment-status)
