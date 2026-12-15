# 💼 Les fonctions professionnelles de GestiStock

Ce document présente les modules ajoutés pour faire de GestiStock un outil aussi complet
que les logiciels payants du marché (Kora, Plazza POS, Jookko, Loyverse, Square…), mais
**sans abonnement** et **en français simple**.

> Comparatif de référence : les logiciels de caisse d'Afrique francophone insistent tous sur
> quatre points — **encaissement rapide**, **hors ligne**, **suivi du crédit client** et
> **reçus envoyés par WhatsApp**. Les logiciels internationaux ajoutent la **fidélité**,
> **les sessions de caisse** et **les rapports de marge**. Les sept modules ci-dessous
> couvrent exactement ces attentes.

---

## 1 ter. 👤 Gérant et propriétaire : qui encaisse, qui regarde (nouveau)

| | Propriétaire | Gérant | Caissier |
|---|---|---|---|
| Encaisser | ✅ | ✅ | ✅ |
| Voir les ventes de **sa** boutique | ✅ | ✅ | jour même + les siennes |
| Voir les ventes de **toutes** les boutiques | ✅ | — | — |
| **Ventes par caissier** (qui a vendu quoi) | ✅ toutes boutiques | ✅ sa boutique | — |
| **Mes ventes aujourd'hui** (en caisse) | ✅ | ✅ | ✅ |
| Marges, dépenses, comptabilité, réglages | ✅ | — | — |

- Nouveau profil **Gérant** : à créer par le propriétaire (Paramètres → Équipe → rôle « Gérant »).
  Il est rattaché à **une seule boutique** et ne peut encaisser que dans celle-ci.
- Dans la caisse, un bandeau **« Mes ventes aujourd'hui »** affiche en direct le nombre de ventes
  et le montant encaissés par la personne connectée, avec le détail de ses tickets.
- Nouvel écran **Ventes par caissier** (Vue d'ensemble) : ventes, montant, encaissé, crédit et
  dernière vente **par personne**, sur 1, 7 ou 30 jours, avec le détail des tickets au clic.
  Le gérant n'y voit que sa boutique ; le propriétaire voit toutes les siennes.
- Le propriétaire, lui, garde **tous** les accès : caisse en direct, rapports, marges,
  comptabilité et paramètres.

## 1 bis. 📡 Caisse en direct — voir les ventes en voyage (nouveau)

**Menu → Vue d'ensemble → Caisse en direct** (ou le bandeau vert « Caisse en direct » en haut de l'écran)

Le propriétaire n'a **pas besoin d'appeler la boutique** : l'écran est mis à jour **tout seul**.

- **Nombre de ventes du jour** et **montant encaissé**, **boutique par boutique** et en total.
- **État de chaque caisse** : ouverte (avec le nom du caissier et l'heure d'ouverture) ou fermée,
  et les **espèces qui devraient être dans le tiroir**.
- **Chaque vente en direct** : numéro, heure, articles, caissier, moyen de paiement, crédit éventuel.
  Une vente encaissée apparaît **en moins d'une seconde**, avec une notification et un son visuel.
- **Récapitulatif par moyen de paiement** (espèces, Mobile Money, carte, crédit).
- **Ce qui se vend maintenant** (top 5 du jour) et **ce qu'il faut racheter** (articles sous le minimum).
- **Une autre journée** : on choisit une date et on voit son total.
- **Reçu d'une vente** : bouton pour l'ouvrir ou l'envoyer au client.

**Qui voit quoi** : réservé au **propriétaire** (permission « rapports »). Le caissier et le
magasinier sont **refusés**. L'écran ne transmet que les ventes des boutiques auxquelles le
compte a droit, et chaque connexion au flux temps réel exige une **session valide**.

**Si le réseau est faible** (voyage, avion, hôtel) : l'écran se met à jour **toutes les 20 secondes**
par un simple appel, même si le flux temps réel est coupé.

## 1. 🏦 Caisse du jour (ouverture / clôture / écart)

**Menu → Vente → Caisse du jour**

- **Ouverture** : vous saisissez le fond de caisse (la monnaie présente le matin).
- Pendant la journée : chaque vente, chaque **retrait d'espèces** (dépôt en banque,
  paiement fournisseur) et chaque **dépense en espèces** est suivi.
- **Clôture** : le logiciel calcule l'**espèce attendue** = fond + ventes espèces
  − retraits − dépenses. Vous comptez, vous saisissez, et l'**écart s'affiche**.
- Un écart **doit être justifié** : la justification est enregistrée dans le journal.

> Pourquoi c'est important : c'est la protection n°1 contre la « petite fuite » quotidienne.
> Une caisse qui tombe juste chaque soir, c'est déjà 5 à 10 % de recettes récupérées.

| Ce que vous voyez | Détail |
|---|---|
| Fond de caisse | montant du matin, qui l'a ouvert, à quelle heure |
| Ventes encaissées | total + détail par moyen de paiement |
| Sorties d'espèces | dépenses + retraits, avec motif |
| Espèces attendues | le montant à trouver dans le tiroir |
| Historique | toutes les sessions clôturées avec l'écart de chacune |

---

## 2. 📊 Finance & marges (l'écran du soir)

**Menu → Pilotage → Finance & marges**

- **Chiffre d'affaires**, **marge brute** (en FCFA et en %), **dépenses**, **résultat net**.
- Courbe **jour par jour** sur 7, 14, 30 ou 90 jours.
- **Répartition des encaissements** : espèces, Mobile Money, carte, crédit.
- **Heure de pointe** : à quelle heure vous vendez le plus (utile pour le réassort).
- **Meilleures ventes** avec la marge réelle de chaque produit.
- **Produits qui dorment** : le capital immobilisé dans les articles qui ne se vendent pas.
- **Crédit clients** et **points de fidélité** en circulation.
- **Export CSV** et impression du rapport.

---

## 3. ⭐ Fidélité client (points et paliers)

**Menu → Relations → Fidélité**

- Le client cumule **1 point par 1 000 FCFA** dépensés (modifiable).
- **1 point = 5 FCFA** de remise (modifiable), utilisable **directement en caisse**.
- Paliers automatiques : **Bronze → Argent → Or → Platine**.
- En caisse : bouton **⭐ Points** → le vendeur applique la remise en un geste.
- Le ticket indique les points gagnés et le nouveau solde.
- Réglages : activation, taux, valeur du point, minimum pour utiliser.

> Effet mesuré dans le commerce de détail : un client fidélisé revient 2 à 3 fois plus
> souvent. C'est le levier le moins coûteux pour augmenter le chiffre d'affaires.

---

## 4. 📦 Inventaire physique (comptage et écarts)

**Menu → Stock → Inventaire**

1. **Démarrer un inventaire** : la liste de vos produits s'affiche avec le stock théorique.
2. Vous saisissez la quantité **réellement comptée** (téléphone à la main dans les rayons).
3. Le logiciel calcule l'**écart** et sa **valeur au prix d'achat**.
4. **Clôturer** : le stock est corrigé, chaque mouvement est tracé dans le journal.

> À faire au moins une fois par mois. C'est ainsi qu'on détecte la casse, les vols et les
> erreurs de saisie — et qu'on sait enfin si le stock « théorique » est vrai.

*Le bouton « Ajuster le stock » de la page Produits reste disponible pour une correction
ponctuelle (avec le code du propriétaire).*

---

## 5. 🏷️ Promotions automatiques

**Menu → Vente → Promotions**

- Remise en **pourcentage** ou **prix fixe**, sur **un produit**, **une catégorie** ou
  **tout le magasin**.
- Date de début et de fin facultatives (ou permanente).
- **Aucune manipulation en caisse** : le prix promotionnel s'applique tout seul,
  et le ticket affiche l'économie réalisée.
- Le bouton « Produits qui dorment » de l'écran Finance vous dit **quoi déstocker**.

---

## 6. 🧾 Reçu client par WhatsApp (lien public)

**Menu → Vente → Ventes → ouvrir une vente → « Envoyer le reçu »**

- Génère un **lien public** `/r/<jeton>` : le client voit son ticket dans son navigateur,
  peut l'imprimer ou l'enregistrer en PDF.
- Bouton **WhatsApp** : le message est prêt (nom du client, numéro de ticket, total, lien).
- Bouton **Copier le lien** pour l'envoyer par SMS ou dans un groupe.
- Le lien ne contient **que les lignes de la vente** : aucune donnée de la boutique,
  aucun accès au logiciel. Il est **impossible à devinir** (jeton aléatoire).

> C'est LA fonction attendue en Afrique de l'Ouest : le client garde une preuve d'achat
> sans imprimante thermique.

---

## 7. 💸 Dépenses classées

**Menu → Pilotage → Dépenses**

- Postes prêts : loyer, transport, salaires, électricité/eau, internet, emballage,
  entretien, fournitures, taxes, divers.
- **Mode de paiement** : espèces (déduit de la caisse), Mobile Money, carte, banque.
- Répartition visuelle par poste, total du jour / 7 jours / mois / année.
- Chaque dépense est tracée avec son auteur.
- Un employé reste limité par le **plafond** réglé par le propriétaire.

---

## 8. 📋 Import de catalogue depuis Excel

**Menu → Stock → Produits → Importer**

- Collez vos lignes depuis Excel (ou un cahier) :
  `nom ; prix de vente ; prix d'achat ; stock ; catégorie ; unité`
- Les catégories manquantes sont créées automatiquement.
- Les doublons sont signalés, **rien n'est écrasé**.
- Bouton **« Modèle à remplir »** : télécharge un fichier CSV prêt à compléter.
- Réservé au propriétaire et au magasinier ; l'import est tracé dans le journal.

> Utile dès l'ouverture : 300 produits saisis en 10 minutes au lieu de 3 heures.

---

## 9. 📴 Ventes hors connexion (nouveau)

**Caisse → vendre sans réseau**

- Réseau coupé ? La vente est **enregistrée sur l'appareil** et le reçu s'affiche
  avec la mention « hors connexion ».
- Un **bandeau orange** rappelle combien de ventes attendent.
- Dès le retour du réseau, elles **partent automatiquement** (toutes les 45 s et à
  la reconnexion). Un bandeau vert confirme l'envoi.
- **Aucun doublon possible** : chaque vente porte une clé unique ; même renvoyée trois
  fois, elle n'est comptée qu'une fois (vérifié par test).
- Le catalogue et les clients sont **mémorisés sur l'appareil** : on peut vendre même
  après un redémarrage du téléphone.

> Le stock, lui, ne peut être vérifié qu'en ligne : une vente hors ligne est donc
> **signalée** dans le journal pour un contrôle au retour du réseau.

## 11. 📒 Comptabilité SYSCOHADA & factures (nouveau)

**Menu → Pilotage → Comptabilité & factures**

- Chaque **vente, achat et dépense** génère une **écriture équilibrée** (débit = crédit)
  sur un plan de comptes simplifié (701 ventes, 601 achats, 571 caisse, 521 banque,
  531 Mobile Money, 411 clients, 443 TVA…).
- **Balance générale** et **résultat** de l'exercice, export CSV pour le comptable.
- **Factures pro** : numérotation **continue sans trou** (FA-2026-0001, même après
  annulation), mentions **IFU / RCCM / n° TVA**, TVA à 18 % (ou autre) **exclue ou incluse**.
- Facture **imprimable / PDF** par lien, et annulation tracée réservée au propriétaire.

## 12. 💱 Multi-devises (nouveau)

**Comptabilité → Devises**

- Devise principale (FCFA) + **devise secondaire** (EUR, USD…) au taux que vous fixez.
- Les montants restent **stockés en devise principale** (comptabilité fiable) ; l'équivalent
  s'affiche dans les réglages et sur les reçus.
- Utile si une partie de votre clientèle paie en euros ou en dollars.

## 13. 💳 Paiements en ligne (nouveau — priorité 2)

**Menu → Caisse & ventes → Paiements en ligne**

- Commande **distincte de la vente caisse** : `pending → paid / failed / expired / refunded`.
- Lien hébergé **Stripe**, **Mollie** ou **Paystack** selon le pays et la devise, ou page locale de
  **démonstration** `/p/<jeton>` pour essayer sans compte.
- **Webhook signé et idempotent**, **réservation du stock** avec expiration automatique,
  vente + comptabilité créées au paiement, **remboursement** et **rapprochement quotidien**.
- Détail complet : [PAIEMENTS.md](PAIEMENTS.md).

## 13 bis. 📅 Abonnement mensuel et annuel (paiement avant l’accès)

**Écran de paiement plein écran → puis Menu → Alertes & réglages → Abonnement**

- **L’abonnement est un prérequis d’accès** : le propriétaire (pressing, boutique, commerce)
  paie d’abord, puis accède aux menus. Tant que l’abonnement n’est pas réglé, l’application
  n’affiche qu’un écran de paiement — **pour tous les rôles, propriétaire compris** — et
  l’API répond **402** sur les routes métier.
- Deux offres : **mensuelle** (30 jours) et **annuelle** (365 jours, remise affichée),
  prix en devise locale ; les deux donnent accès à **toutes** les fonctions de l’application,
  pour toutes les boutiques et tous les comptes. **Pas d’essai gratuit par défaut** :
  seul le **concepteur** peut accorder une période d’essai (code signé `gse_…`, durée
  libre à chaque octroi, usage unique par installation) sur l’écran « Abonnement requis »
  ou dans Abonnement → Code d’essai. **Délai de grâce** (3 jours) après l’échéance.
- Encaissement **au nom de l’éditeur** : variables `GESTISTOCK_BILLING_*` (prix, clés
  Stripe/Mollie/Paystack de l’éditeur, mode imposé `GESTISTOCK_BILLING=1`) ; les clés du
  commerçant ne servent **jamais** à encaisser l’abonnement. Sans clé éditeur, page de
  paiement de démonstration `/p/<jeton>`.
- **Écran de péage** : cartes Mensuel / Annuel, bouton « Payer » (lien du prestataire ou
  page `/p/<jeton>`), « Vérifier le paiement », « Se déconnecter » ; réouverture automatique
  dès que le paiement est confirmé. Les employés voient un message sans les offres.
- **Rappels automatiques** avant l’échéance (J-7, J-3, J-1), pendant la grâce et à
  l’expiration ; paiements **cumulables** et **remboursement = suspension** immédiate.
- En mode local (sans `GESTISTOCK_BILLING=1`), le propriétaire peut désactiver
  l’abonnement (`GESTISTOCK_BILLING=off` pour une instance gratuite), mais **jamais tant
  que l’abonnement est dû**.
- **Console concepteur** (`/developpeur` → Espace concepteur, clé `GESTISTOCK_EDITOR_KEY`
  échangée contre une session de 120 min, ou `npm run trial:code -- --days N`) : génère un
  code d’essai signé de la durée choisie (1–3650 jours, libellé facultatif), à transmettre
  au commerçant ; le code est valable 30 jours pour être saisi, puis pour la durée de
  l’essai accordé. Voir [ABONNEMENT.md](ABONNEMENT.md) § 2 bis.
- Détail complet : [ABONNEMENT.md](ABONNEMENT.md).

## 14. 🏷️ Variantes, lots, retours, couverture et réassort (nouveau — priorité 3)

- **Variantes** (Produits → 🏷️) : taille, couleur, contenance… avec prix, code-barres et stock
  propres ; choix de la variante en caisse.
- **Lots & péremption** (Stock → Lots & péremption) : numéro, date limite, alertes avant
  expiration, retrait tracé des lots périmés (réception d’achat : champs lot/DLUO).
- **Retours & échanges** (Ventes → fiche vente → Retour) : quantités restantes, remise en stock,
  remboursement plafonné, code propriétaire, numéro `RT-AAAA-NNNN`.
- **Couverture & rotation** (Stock → Couverture) : jours de couverture, rotation, taux de
  rupture, stock dormant, date de rupture prévue — export CSV.
- **Réassort inter-boutiques** (Stock → Réassort) : demande d’une boutique à une autre,
  approbation → transfert brouillon, suggestions selon le stock des autres boutiques.
- **Push PWA & résumé quotidien** (Paramètres) : abonnement par appareil, résumé à l’heure
  choisie, alertes de péremption.
- **Miroir PostgreSQL relationnel** : voir [SUPABASE.md](SUPABASE.md).

## Ce qui existait déjà (rappel)

Caisse tactile, code-barres et photos produit, ventes et annulations contrôlées, achats et
réception, fournisseurs, clients et crédits avec relance WhatsApp, multi-boutiques,
transferts de stock, rapports, alertes WhatsApp/SMS, assistant IA (prévisions, réappro,
anomalies), application installable (PWA), sécurité 2FA et journal inviolable.

## Ce que nous avons choisi de ne pas faire (et pourquoi)

| Fonction du marché | Notre choix |
|---|---|
| Comptabilité SYSCOHADA complète | hors périmètre : les **exports CSV** permettent de la confier à un comptable |
| Paiement Mobile Money intégré (Wave / Orange / MTN) | **non branché** : cela exige un **contrat marchand** avec l'opérateur (clé API, KYC, compte pro). Dès que vous l'obtenez, l'écran d'encaissement est prêt à recevoir le bouton « Payer par Wave ». En attendant, le suivi des encaissements Mobile Money est complet |

Tout le reste est désormais **inclus** : gestion du stock, caisse, reçus thermiques,
hors ligne, comptabilité SYSCOHADA avec factures pro, multi-devises.
