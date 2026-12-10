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

## Ce qui existait déjà (rappel)

Caisse tactile, code-barres et photos produit, ventes et annulations contrôlées, achats et
réception, fournisseurs, clients et crédits avec relance WhatsApp, multi-boutiques,
transferts de stock, rapports, alertes WhatsApp/SMS, assistant IA (prévisions, réappro,
anomalies), application installable (PWA), sécurité 2FA et journal inviolable.

## Ce que nous avons choisi de ne pas faire (et pourquoi)

| Fonction du marché | Notre choix |
|---|---|
| Comptabilité SYSCOHADA complète | hors périmètre : les **exports CSV** permettent de la confier à un comptable |
| Paiement Mobile Money intégré (API Wave / Orange) | nécessite un **contrat marchand** avec l'opérateur ; le suivi des encaissements Mobile Money est déjà là |
| Boutique en ligne publique | le **catalogue + WhatsApp** couvre 90 % du besoin ; à étudier si vous le souhaitez |
| Multi-devises (USD/CDF) | votre activité est en **FCFA** ; le champ devise reste paramétrable |
| Hors ligne complet | l'application **s'installe** et se recharge hors ligne, mais une vente doit atteindre le serveur (protection anti-double vente) — dites-moi si votre réseau est souvent coupé |

Chaque point ci-dessus peut être ajouté sur demande.
