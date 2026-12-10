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

## 10. 🏪 Boutique en ligne (nouveau)

**Menu → Relations → Boutique en ligne**

- Une **adresse publique** : `/boutique/<votre-nom>` à partager sur WhatsApp,
  Facebook, ou en QR code.
- Le client voit les produits **en stock uniquement**, ajoute au panier, laisse
  **son nom et son numéro**, choisit retrait ou livraison et son moyen de paiement.
- Vous recevez une **notification**, un **message WhatsApp prêt**, et la commande
  apparaît dans l'écran avec les boutons **Confirmer / Livrée / Annuler**.
- Aucune inscription pour le client ; **il ne voit ni vos marges, ni votre stock réel,
  ni vos autres clients**.
- Pour la visibilité (référencement, affiche QR, campagnes, parrainage) : voir la section **10 bis**.

## 10 bis. 📣 Être vu et trouver des clients (nouveau)

**Menu → Relations → Boutique en ligne → « Faire connaître ma boutique »**

Le but n'est pas seulement d'avoir une page : c'est que **chaque produit publié soit vu**.
Tout est dans un bloc unique, avec une note de visibilité sur 100 et la liste de ce qui bloque.

**1. Trouvé sur Google (référencement automatique)**
- Chaque boutique a **son titre, sa description et sa photo d'aperçu** ; chaque produit a
  **sa propre page** (`/boutique/<boutique>/produit/<article>`) avec son prix, sa
  disponibilité et ses données structurées (Google affiche prix et stock directement).
- `sitemap.xml` et `robots.txt` sont générés automatiquement : Google trouve tous les
  articles sans intervention.
- L'**adresse publique** (ex. `https://gestistock-ob02.onrender.com`) peut être renseignée
  en un clic pour que les liens partagés soient toujours corrects.

**2. Aperçu riche au partage**
- Un lien collé dans **WhatsApp / Facebook** affiche une **grande image avec le nom,
  le prix et le bouton « Commander »** (balises Open Graph + carte 1200 × 630 générée).

**3. Prêt à publier (textes et affiche)**
- Quatre **textes prêts à copier** : statut WhatsApp, publication Facebook, SMS groupé,
  message produit — un clic copie, un clic ouvre WhatsApp.
- **Affiche QR A4 à imprimer** (vitrine, comptoir, sac) : QR code généré **sans service
  externe**, avec les articles phares et le numéro WhatsApp.
- **Un lien par produit**, copiable en un clic, pour l'envoyer avec la photo.
- Guide **catalogue WhatsApp Business** en 4 étapes.
- Lien d'**avis Google** proposé au client après sa commande (collecte d'avis = plus de
  visibilité locale).

**4. Campagnes clients (WhatsApp)**
- Message groupé aux clients qui ont un numéro, par segment : **tous**, **fidèles (20 pts +)**,
  **meilleurs clients (Or)**, **absents depuis 30 jours**.
- Trois modèles prêts, estimation du nombre de destinataires, puis **un bouton WhatsApp par
  client avec le message prérempli** — l'envoi reste un geste manuel, donc **aucun risque de
  blocage WhatsApp** et aucun coût.

**5. Parrainage**
- Chaque client reçoit un **code personnel** ; quand un filleul commande avec ce code,
  le parrain gagne des points de fidélité (montant réglable) — **une seule fois par filleul**.
- Tableau des codes, lien de parrainage prêt à envoyer, historique des réussites.

**6. Mesures**
- Compteur de **vues de la boutique** et **vues par produit**, nombre de commandes en ligne
  sur 30 jours et montant généré : on voit ce qui marche.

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
  s'affiche sur la **boutique en ligne** et dans les réglages.
- Utile si une partie de votre clientèle paie en euros ou en dollars.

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
| Paiement Mobile Money intégré (Wave / Orange / MTN) | **non branché** : cela exige un **contrat marchand** avec l'opérateur (clé API, KYC, compte pro). Dès que vous l'obtenez, l'écran d'encaissement est prêt à recevoir le bouton « Payer par Wave ». En attendant, le suivi des encaissements Mobile Money est complet |

Tout le reste est désormais **inclus** : hors ligne, boutique en ligne, comptabilité
SYSCOHADA avec factures pro, multi-devises.
