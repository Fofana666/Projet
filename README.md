# 📦 GestiStock — Gestion de stock & caisse avec notifications en direct

**Logiciel de gestion de stock et de caisse pour boutique** — à installer chez le commerçant
(boutique, alimentation, quincaillerie, dépôt) :
le **caissier encaisse**, le **stock se met à jour tout seul**, et le **propriétaire
reçoit une notification instantanée** sur son téléphone — à l'écran, par **WhatsApp**
ou par **SMS** — sur le numéro qu'il a saisi à l'installation.
Gère **plusieurs boutiques/dépôts**, imprime des **tickets thermiques 58 / 80 mm**, et intègre
une **intelligence de gestion** (prévisions, réapprovisionnement, anomalies) qui tourne
**localement, gratuitement**. L'application **s'installe sur téléphone et ordinateur**, et
**seul le propriétaire** peut modifier le logiciel : chaque employé doit saisir son code,
et tout est journalisé.

**Version 1.0** — paiements en ligne réels (Stripe, Mollie, Paystack), PostgreSQL relationnel
en miroir optionnel, variantes et lots avec dates de péremption, retours/échanges, demandes de
réassort inter-boutiques, indicateurs de couverture/rotation/rupture, notifications push PWA
avec résumé quotidien et **abonnement mensuel ou annuel** obligatoire avant l’accès aux menus (échéance, blocage).

Fonctionne sur **téléphone, tablette et ordinateur**, sans base de données à installer :
un petit serveur Node.js + un fichier de données local. Par défaut, l’abonnement est **requis avant
l’accès aux menus** (péage, propriétaire compris) et encaissé au nom de l’éditeur via des variables
`GESTISTOCK_BILLING_*` ; en auto-hébergement, `GESTISTOCK_BILLING=off` rend l’application gratuite
(voir [ABONNEMENT.md](ABONNEMENT.md)).
Le stockage PostgreSQL **Supabase** est disponible en option (voir [SUPABASE.md](SUPABASE.md)).

> **Lien public de démonstration :** <https://fofana666.github.io/Projet/> — GitHub Pages
> publie la démo statique depuis `main` (dossier racine). Lien direct :
> <https://fofana666.github.io/Projet/public/demo/>. Aucune donnée réelle n’est enregistrée.
> Pour utiliser la vraie application avec des comptes et des données conservées, il faut un
> serveur Node.js : voir [DEPLOIEMENT.md](DEPLOIEMENT.md) (Render, `render.yaml` prêt).
> En local : `npm install` puis `npm start` → <http://localhost:3000>.

---


## ✨ Ce que fait l'application

### Pour le propriétaire
| Fonction | Détail |
|---|---|
| 📡 **Caisse en direct (à distance)** | Le propriétaire en voyage ouvre **« Caisse en direct »** et voit, **sans appeler personne** : le **nombre de ventes du jour** et l'argent encaissé **boutique par boutique**, l'état de chaque caisse (ouverte/fermée, caissier), et **chaque vente qui s'affiche à la seconde** où le caissier l'encaisse (articles, moyen de paiement, reçu). Détail et sécurité : [FONCTIONS.md](FONCTIONS.md) section 1 bis. |
| 🔔 **Notifications en direct** | Chaque vente, crédit, dépense, annulation ou rupture de stock arrive instantanément (technologie *Server-Sent Events*, pas besoin de recharger la page). |
| 💬 **Alertes WhatsApp** | Numéro saisi **à l'installation**. Deux modes : lien `wa.me` (gratuit) ou **API WhatsApp Business (Cloud API)** pour un envoi 100 % automatique — voir [WHATSAPP.md](WHATSAPP.md). |
| 🖼️ **Alertes détaillées** | Chaque alerte contient **date, heure, boutique, article, quantité, prix unitaire, stock restant ou RUPTURE**, le caissier et la **photo de l'article**. |
| 📷 **Photo par article** | Prise au téléphone (compressée automatiquement) ou URL ; affichée en caisse et envoyée sur WhatsApp. |
| 🌍 **Données publiques gratuites** | Recherche par code-barres dans Open Food Facts (et bases sœur beauté, animaux, autres produits) + prix observés Open Prices, filtrables par pays. Nom, marque et format peuvent compléter les champs vides ; aucun tarif ni stock n'est modifié automatiquement. Couverture variable, connexion Internet requise. Détails et licences : [SOURCES-DONNEES.md](SOURCES-DONNEES.md). |
| 🏪 **Multi-boutiques** | Plusieurs boutiques ou dépôts avec stock, ventes et équipe séparés, bascule en un clic, consolidation sur le tableau de bord. |
| 🚚 **Transferts inter-boutiques** | Brouillon → expédition → transit → réception. Le stock sort à l’expédition et entre seulement à la réception ; réception partielle, dommages et manquants restent suivis et audités. Réservé au propriétaire. |
| 🔄 **Réassort inter-boutiques** | Une boutique **demande** les articles en rupture à une autre ; le propriétaire (ou la boutique fournisseuse) **approuve** avec les quantités choisies → un transfert brouillon est créé, puis expédié et réceptionné. Des suggestions s’appuient sur le stock disponible des autres boutiques. |
| 💳 **Paiements en ligne (P2)** | Commande distincte de la vente caisse : `pending → paid / failed / expired / refunded`. Lien de paiement hébergé **Stripe**, **Mollie** ou **Paystack** selon le pays et la devise (mode démonstration local `/p/:token` pour tester sans compte), webhook **signé et idempotent**, **réservation du stock** avec expiration automatique, vente et comptabilité créées au paiement, **remboursement** en un clic, **rapprochement quotidien** commandes ↔ ventes. |
| 🏷️ **Variantes & lots (P3)** | Variantes par produit (taille, couleur, contenance…) avec prix, code-barres et stock propres, choisies en caisse. **Lots** à la réception : numéro, date de péremption, alertes avant expiration, retrait tracé des lots périmés. |
| ↩️ **Retours & échanges** | Retour partiel ou total d’une vente : quantités restantes calculées, réintégration du stock, remboursement plafonné au montant vendu (avec code propriétaire), numéro `RT-AAAA-NNNN` et journal d’audit. |
| 📊 **Couverture, rotation, rupture** | Écran dédié : **jours de couverture** par produit, **rotation** (période et annualisée), **taux de rupture**, stock dormant, date de rupture prévue, produits à commander — export CSV. |
| 🔔 **Push PWA & résumé quotidien** | Notifications **push** sur téléphone/ordinateur (VAPID, abonnement par appareil dès que l’application est installée), **résumé quotidien** envoyé à l’heure choisie, alertes de péremption. |
| 🖨️ **Tickets thermiques** | Impression 58 mm ou 80 mm (Xprinter, Epson TM…), avec QR code optionnel et aperçu dans les paramètres. |
| 🤖 **Intelligence** | Écran dédié : briefing du jour, **prévision de la demande** produit par produit, **plan de réapprovisionnement** (rupture dans X jours, quantité à commander, budget, revenus attendus), **détection d'anomalies**, rythme (meilleur jour, heure de pointe), fidélité clients, assistant en langage naturel. **100 % local et gratuit**, hors ligne. |
| 🫆 **Sécurité — protection maximale** | **Code PIN + mot de passe + double authentification (2FA)** pour le propriétaire, sessions révocables appareil par appareil, verrouillage anti-force brute, pare-feu, **journal inviolable** (chaîne d'empreintes), export sans secrets, sauvegardes automatiques. Une **note sur 100** indique ce qu'il reste à renforcer — voir [SECURITE.md](SECURITE.md). |
| 🛠️ **Espace développeur** | Aucun lien ni menu dans l’application normale. Le propriétaire autorise le diagnostic temporaire depuis `/developpeur/autorisation` ; le développeur se connecte sur `/developpeur` avec un code à usage unique. Les ventes et clients nécessitent une autorisation distincte, en lecture seule. L’accès est révocable et tracé — voir [SECURITE.md](SECURITE.md), section 5 bis. |
| 💼 **Fonctions pro** | **Caisse du jour** avec écart justifié, **finance & marges**, **fidélité** (points et paliers), **inventaire** avec écarts, **promotions automatiques**, **reçu client par WhatsApp**, **dépenses classées**, **import Excel**, **ventes hors connexion**, **comptabilité SYSCOHADA avec factures pro**, **multi-devises**. Détail : [FONCTIONS.md](FONCTIONS.md). |
| 🛡️ **Sécurité « propriétaire seul »** | Les employés ne peuvent **rien modifier** (produit, stock, annulation, grosse dépense) sans le **code du propriétaire**, avec possibilité de **déverrouillage temporaire** tracé. |
| 📲 **Installation mobile + ordinateur** | Application installable (PWA) sur Android, iPhone et PC/Mac, avec icône, démarrage plein écran et raccourcis Caisse / Alertes / IA. |
| 📊 **Tableau de bord** | Recettes du jour vs hier, encaissements réels, valeur du stock, crédits à recouvrer, graphique des 7 derniers jours, meilleures ventes. |
| 🧾 **Journal des ventes** | Toutes les ventes horodatées, avec le nom du caissier, le mode de paiement et le détail des articles. Export CSV. |
| 💡 **Conseils automatiques** | « Journée faible », « 3 produits en rupture », « produits invendus depuis 30 jours », « meilleur jour de la semaine »… |
| 📈 **Rapports** | Chiffre d'affaires, marge brute, dépenses, résultat estimé, performance par caissier, répartition des paiements. |
| 📝 **Crédits clients** | Ventes à crédit, règlements partiels, fiche client, relances. |
| 👥 **Équipe** | Comptes **caissier**, **gérant** (encaisse + suit les ventes de sa boutique) et **magasinier**, avec code PIN et restrictions par rôle. Le propriétaire voit **toutes les ventes de toutes ses boutiques**, y compris celles de ses gérants. |
| 💾 **Sauvegardes** | Sauvegarde manuelle, restauration, export complet des données en JSON. |

> **Étude comparative et feuille de route :** [bonnes pratiques de Square, Shopify, Lightspeed, Stripe, Mollie et PayPal](ETUDE-MARCHE.md) (recherche réalisée le 11 décembre 2026).

### Pour le caissier
- Caisse rapide : recherche produit, code-barres, panier, remise, espèces / mobile money / carte / crédit.
- Calcul automatique du **rendu de monnaie**.
- Reçu imprimable et téléchargeable.
- Blocage si le stock est insuffisant (paramétrable).

### Alertes hors application
- **WhatsApp (Cloud API)** : envoi automatique du message **et de la photo de l'article**,
  avec accusés de livraison via webhook. Configuration guidée dans les paramètres
  — guide complet : [WHATSAPP.md](WHATSAPP.md).
- **WhatsApp (lien `wa.me`)** : message préparé, envoyé en un geste — gratuit.
- **SMS automatique** : Twilio (SID + token + expéditeur) ou votre passerelle locale via webhook.

Chaque message contient : date et heure, boutique, caissier, **article**, **quantité**,
**prix unitaire**, **stock restant ou rupture**, total et mode de paiement.
- **Filtres utiles** : montant minimum, heures calmes (ex. 22 h → 7 h), types d'événements.
- **Journal d'envoi** : chaque alerte est archivée (envoyée / prête / échec) et peut être renvoyée.

### Profils d’activité

- **Commerçant** : interface générale avec les outils de gestion habituels.
- **Boutique** : le gérant voit trois actions principales, **Vendre**, **Mes produits** et **Ventes**, avec de grands boutons et des libellés simples. Les paiements courants sont **Espèces** et **Mobile Money** ; les options avancées restent repliées.
- **Pressing** : commandes de linge, suivi **À laver → En lavage → Prêt → Remis**, services et tarifs, clients et paiement en caisse. Les services n’ont pas de stock.

Le propriétaire choisit l’activité à l’installation, puis peut la modifier via le bouton d’activité en haut ou via le bouton d’activité en haut ou dans **Paramètres → Ma boutique**. Chaque boutique peut avoir sa propre activité ; les droits et les données restent isolés par boutique. Les comptes existants sans activité utilisent **Boutique** par défaut.

Les applications déjà installées reçoivent automatiquement les mises à jour à la prochaine
ouverture avec Internet, sans réinstallation ni suppression des données. Une vérification
manuelle est disponible dans **Paramètres → Vérifier les mises à jour**.

### Multi-boutiques
- Boutiques et dépôts séparés : stock, ventes, clients, dépenses, notifications.
- Chaque membre voit uniquement les boutiques autorisées par le propriétaire.
- Tableau de bord consolidé : recettes du jour et valeur de stock par boutique.
- **Transferts inter-boutiques** réservés au propriétaire : création d’un brouillon, expédition avec sortie du stock source, réception partielle ou complète côté destination, suivi des quantités endommagées/manquantes, notifications et journal d’audit. Les produits absents de la destination sont créés à la première réception conforme.

### Impression thermique
- Ticket 58 mm (portable) ou 80 mm (comptoir), 1 à N copies, QR code de la vente.
- Impression automatique possible après chaque vente.

### 🤖 Intelligence intégrée (stock + ventes)

Tout est calculé **sur votre serveur**, sans abonnement ni connexion obligatoire :

| Module | Ce qu'il fait |
|---|---|
| 📋 **Briefing** | Message du jour : ventes d'hier vs aujourd'hui, produits à commander, points à vérifier, crédits à recouvrer. Envoi possible sur WhatsApp en un clic. |
| 🔮 **Prévision** | Demande quotidienne par produit (moyenne pondérée des 30 derniers jours corrigée par la tendance), quantités attendues pour la semaine. |
| 🛒 **Réapprovisionnement** | Pour chaque produit : stock actuel, ventes 30 j, **rupture dans X jours**, **quantité à commander**, **coût** et **revenus attendus**. Couverture et marge de sécurité réglables. Liste exportable en CSV. |
| 💤 **Capital dormant** | Produits sans vente depuis 30 jours et argent immobilisé. |
| 🔍 **Anomalies** | Annulations répétées par caissier, remises inhabituelles, stock négatif, écarts d'inventaire, vieux crédits, ventes ou dépenses hors norme. |
| 📅 **Rythme** | Meilleur / pire jour, heure de pointe, régularité de l'activité. |
| 👥 **Fidélité clients** | Segmentation (fidèle, régulier, occasionnel, à recouvrer), panier moyen, dernière visite. |
| 💬 **Assistant** | Questions en français : « combien de riz en stock ? », « quels produits commander ? », « combien de crédits ? », « que vais-je vendre la semaine prochaine ? ». Réponses calculées localement ; une clé API (optionnelle) permet de reformuler. |

Un employé voit l'écran IA en version réduite (ruptures, quantités à ranger) : **ni marges, ni capital, ni dettes clients**.

### 🛡️ Le propriétaire seul modifie le logiciel

- Un caissier ou un magasinier peut **vendre, consulter, recevoir**, mais **pas corriger** :
  toute modification (produit, prix, stock, annulation de vente, réception, dépense au-delà
  du plafond) déclenche une demande de **code propriétaire**.
- Code refusé → opération bloquée **et** tentative enregistrée. Code accepté → l'opération
  est appliquée **et** tracée (qui, quand, ancienne valeur → nouvelle valeur).
- Le **journal d'audit** (écran Sécurité) conserve les 3 000 dernières opérations, exportable en CSV.
- La caisse **ne permet jamais** de vendre plus que le stock connu : l'employé ne peut pas
  « contourner » une quantité ; un signalement est envoyé au propriétaire.

> 💼 **Fonctions professionnelles** (caisse du jour, finance, fidélité, inventaire,
> promotions, reçus WhatsApp) → [FONCTIONS.md](FONCTIONS.md).

> 🫆 **Sécurité** : guide complet des protections (2FA, verrou propriétaire, journal
> inviolable, note sur 100) → [SECURITE.md](SECURITE.md).

> 🐳 **Docker** : `docker build -t gestistock . && docker run -p 3000:3000 -v gestistock-data:/data gestistock`
> (le `Dockerfile` est inclus ; le volume `/data` conserve la base et les sauvegardes).

> 🌍 **Mettre l'application en ligne** (accessible en 4G, depuis n'importe où) :
> suivez [DEPLOIEMENT.md](DEPLOIEMENT.md) — Render en une quinzaine de minutes, ou un tunnel
> Cloudflare depuis votre ordinateur. Le Blueprint `render.yaml` prévoit le plan payant Starter
> et un disque persistant de 1 Go monté sur `/var/data` ; vérifiez les tarifs avant de l'appliquer.

### 📲 Installer sur téléphone et ordinateur

L'application est une **PWA** : aucun magasin d'applications, aucun fichier à télécharger.

- **Android / Chrome** : menu ⋮ → *Ajouter à l'écran d'accueil*.
- **iPhone / Safari** : Partager ⤴ → *Sur l'écran d'accueil*.
- **Ordinateur** : icône *Installer* dans la barre d'adresse (Chrome/Edge).

L'écran **Sécurité → Installation** rappelle la procédure avec un bouton d'installation directe.
Les données restent sur votre serveur ; l'application installée est une fenêtre sur ce serveur.

### Pour le magasinier
- Création / modification de produits, seuils d'alerte.
- **Inventaire** en un écran (seuls les écarts sont enregistrés).
- Réception de marchandises fournisseurs (augmente le stock et met à jour le prix d'achat).
- Historique complet des mouvements de stock (entrées, sorties, ajustements).

---

## 🚀 Démarrage

```bash
npm install      # une seule fois
npm start        # démarre sur http://localhost:3000
```

Ouvrez ensuite **http://localhost:3000**. L'assistant vous demande le nom de la boutique,
votre nom, un code PIN **et votre numéro de téléphone** : c'est le numéro qui recevra
les alertes WhatsApp/SMS (vous choisissez le pays avec l'indicatif).

### Comptes de démonstration

| Nom | Rôle | Code PIN |
|---|---|---|
| **Awa** | Propriétaire | `1234` |
| **Adama** | Gérante | `5555` |
| **Koffi** | Caissier | `1111` |
| **Fatou** | Magasinier | `2222` |

> Pour repartir de zéro avec votre vrai commerce :
> ```bash
> node server/seed.js --empty
> ```
> puis ouvrez l'application : l'assistant de création de boutique s'affiche.
>
> Pour recharger la démonstration : `node server/seed.js --reset`

---

## 📊 Ce que le propriétaire voit sur son stock

Chaque article affiche **trois chiffres** et **un état**, sans calcul :

| Affichage | Signification |
|---|---|
| **Disponible** | Quantité réellement en rayon, mise à jour à chaque vente. |
| **Minimum** | Le seuil que vous avez fixé pour cet article (ou le seuil par défaut). |
| **État** | ✓ **Disponible** · ⚠️ **Sous le minimum** · 🚫 **Rupture** |
| **Valeur du stock** | Ce que représente le stock, au prix d'achat. |
| **À réapprovisionner** | Nombre d'articles sous le minimum, dont les ruptures. |

Quand un article passe sous son minimum, l'application **alerte sur le téléphone**
(notification, WhatsApp ou SMS) avec le stock restant, et l'article remonte dans la liste
« À réapprovisionner ». L'écran **Intelligence** ajoute le nombre de jours de vente restants
et la quantité à commander.

## 🧾 Reçus sur imprimante thermique

- **58 mm et 80 mm** (Xprinter, Epson TM, imprimantes Bluetooth de téléphone).
- Impression depuis la caisse, à chaque vente : reçu avec le nom de la boutique, l'IFU/RCCM
  si renseignés, le détail des articles, le total, le moyen de paiement et le **rendu de monnaie**.
- **Reçu envoyé au client par WhatsApp** (lien `/r/<jeton>`) ou **partagé** en un geste.
- Aperçu imprimable avant impression, et **réimpression** d'un ancien reçu depuis l'écran Ventes.

## 📱 Utilisation au quotidien

1. **Le propriétaire** ouvre l'application sur son téléphone et reste connecté (écran
   *Notifications* ou *Tableau de bord*).
2. **Le caissier** ouvre l'application sur l'appareil de la caisse et encaisse.
3. À chaque vente, le propriétaire voit apparaître une alerte (toast + badge + liste),
   même s'il est sur un autre écran. Le stock diminue automatiquement.
4. En fin de journée, le propriétaire consulte le **tableau de bord** ou **Rapports** →
   *Imprimer* / *Export CSV* pour garder une trace.

Astuce téléphone : ouvrez le site dans le navigateur puis **« Ajouter à l'écran
d'accueil »** pour l'utiliser comme une application.

---

## ⚙️ Paramètres disponibles (écran Paramètres)

**Boutique** : nom, propriétaire, adresse, téléphone, monnaie, TVA, bas de reçu, préfixe des reçus.

**Alertes WhatsApp / SMS**
- numéro du propriétaire (saisi à l'installation, modifiable)
- canal : application seule, WhatsApp, SMS, ou les deux
- **API WhatsApp Business** : Phone number ID, jeton permanent, jeton de vérification,
  App Secret, version d'API, modèle approuvé et sa langue, envoi de la photo
- URL de webhook prête à copier, test de connexion et message de test réel
- envoi automatique : préparation du message (gratuit) / Cloud API / Twilio / webhook
- montant minimum d'alerte, heures calmes, journal d'envoi, renvoi et « tout envoyer »

**Photos des articles**
- téléversement depuis le téléphone (compression canvas 900 px) ou URL https
- servies publiquement pour WhatsApp (`/api/public/product-image/<id>.png`)

**Intelligence**
- couverture du stock (jours) et marge de sécurité
- heure du briefing et **envoi automatique chaque matin** sur WhatsApp
- moteur : local (gratuit, hors ligne) ou IA générative avec clé API
  (`OPENAI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` en variables d'environnement, ou clé saisie à l'écran)
- test de connexion

**Sécurité (propriétaire seul)**
- verrouillage employé (activé par défaut)
- code exigé pour : modifier un produit, corriger le stock, annuler une vente,
  réimprimer un reçu, dépense au-dessus du plafond
- plafond de dépense employé, durée de session employé
- journal d'audit exportable, test du code propriétaire

**Imprimante thermique**
- activation, 58 ou 80 mm, nombre de copies, QR code, impression automatique

**Mes boutiques**
- création, modification, ouverture/fermeture, responsable
- rattachement de chaque membre aux boutiques autorisées

**Abonnement (propriétaire seul)**
- payer l’abonnement avant d’accéder aux menus (écran de péage plein écran, propriétaire compris)
- activer / désactiver l’abonnement en mode local (désactivé = application gratuite, sans échéance) ; verrouillé par l’éditeur si `GESTISTOCK_BILLING=1`
- prix de l’offre **mensuelle** (30 jours) et de l’offre **annuelle** (365 jours)
- **périodes d’essai accordées par le concepteur uniquement** (clé `GESTISTOCK_EDITOR_KEY`, console privée `/developpeur` ou `npm run trial:code -- --days 30`) : code signé `gse_…` de durée libre (1–3650 jours), à usage unique par installation, saisi par le propriétaire depuis l’écran « Abonnement requis » ou Abonnement → Code d’essai — voir [ABONNEMENT.md](ABONNEMENT.md)
- délai de grâce après l’échéance, premier rappel avant échéance
- encaissement au nom de l’**éditeur** via `GESTISTOCK_BILLING_*` (Stripe, Mollie, Paystack
  ou page de démonstration), historique des paiements et export CSV — voir [ABONNEMENT.md](ABONNEMENT.md)

**Alertes & notifications**
- alerte à chaque vente
- alerte ventes à crédit
- alerte dépenses
- alerte stock bas / rupture
- ouverture de caisse (connexion d'un caissier)
- seuil « grosse vente » (alerte au-delà d'un montant)
- seuil d'alerte de stock par défaut
- numéro WhatsApp du propriétaire

**Règles de caisse**
- autoriser ou non les stocks négatifs
- code propriétaire obligatoire pour annuler une vente
- code propriétaire obligatoire pour une forte remise (+ pourcentage max.)
- impression automatique du reçu

**Équipe** : ajouter / modifier / désactiver / supprimer un membre, changer son PIN, choisir son rôle (caissier / **gérant** / magasinier) et la boutique du gérant.

**Ventes du personnel** : chaque vente porte le nom de la personne qui l'a encaissée. Le bandeau « Mes ventes aujourd'hui » (dans la caisse) et l'écran **Ventes par caissier** donnent le nombre de ventes, le montant encaissé et le crédit par personne.

**Données** : sauvegardes, restauration, export JSON.

---

## 🌍 Voir l'application

| | Lien | À quoi ça sert |
|---|---|---|
| **Démo publique** (lecture seule) | <https://fofana666.github.io/Projet/public/demo/> | montrer l'application, sans installation |
| **Application réelle** | `npm install` puis `npm start` → <http://localhost:3000> | votre boutique : ventes, stock, reçus |
| **Application réelle en ligne** | voir `MISE-EN-LIGNE.md` | adresse fixe, données conservées |

## 🧱 Architecture

```
server/
  index.js     API REST + flux temps réel (SSE) + tickets thermiques + statiques
  store.js     persistance JSON atomique + migration mono → multi-boutiques
  auth.js      PIN haché (scrypt), jetons signés (HMAC), rôles & permissions
  logic.js     stock, alertes, statistiques, formatage monétaire
  events.js    bus temps réel + création des notifications
  alerts.js    alertes détaillées, numéros, file d'attente, Twilio / webhook
  whatsapp.js  WhatsApp Cloud API : texte, image, modèle, webhook, signatures
  ai.js        moteur d'intelligence : prévisions, réappro, anomalies, assistant
  security.js  codes hachés, 2FA (TOTP), sessions, déverrouillage, note de sécurité
  firewall.js  journal chaîné (SHA-256) + pare-feu applicatif
  commerce.js  fidélité, caisse du jour, inventaire, promotions, import, stats
  live.js      caisse en direct : ventes du jour par boutique, diffusion SSE
  accounting.js comptabilité SYSCOHADA, factures, TVA, multi-devises
  audit.js     journal horodaté des corrections (qui, quand, avant → après)
  payments.js  paiements en ligne : commandes, liens hébergés, webhooks, rapprochement
  replenish.js demandes de réassort inter-boutiques et suggestions
  catalog.js   variantes, lots & péremption, retours, indicateurs de stock
  push.js      notifications push PWA (VAPID, chiffrement aes128gcm)
  supabase-relational.js  miroir PostgreSQL relationnel (schéma gestistock)
  seed.js      données de démonstration / remise à zéro
public/
  index.html   + manifeste PWA (installation téléphone / ordinateur)
  sw.js        service worker (coquille hors ligne, jamais les données)
  styles.css   design system (clair / sombre, mobile-first)
  js/          modules ES natifs, sans étape de build
    views/ai.js        écran Intelligence
    views/security.js  journal d'audit + règles + installation
data/
  db.json      toutes vos données (sauvegardé automatiquement)
  backups/     copies de sécurité
```

- **Aucune dépendance lourde** : Express uniquement.
- Les mots de passe ne sont **jamais stockés en clair** (hachage scrypt + sel).
- Les jetons de session sont **signés (HMAC-SHA256)** et expirent au bout de 30 jours.
- Les écritures disque sont groupées (debounce) pour rester fluides sur mobile.

---

## 🔒 Sécurité & bonnes pratiques

- Changez le PIN du propriétaire dès l'installation.
- Ne donnez le rôle *propriétaire* qu'aux personnes de confiance.
- Activez « code propriétaire pour annuler » : un caissier ne peut pas effacer une vente.
- Laissez le **verrouillage employé** actif : produit, stock, réception, annulation et grosse
  dépense exigent votre code. L'employé peut toujours **vendre** et **consulter**.
- Consultez le **journal de sécurité** : chaque tentative refusée y apparaît en rouge.
- Le code propriétaire n'est jamais stocké sur l'appareil de l'employé, seulement vérifié
  à chaque action puis oublié.
- **Activez la 2FA et le mot de passe** du propriétaire : c'est 35 points de la note de
  sécurité, et la protection contre un code deviné.
- Les codes de démonstration (`1234`, `1111`, `2222`) sont **faibles volontairement** :
  changez-les dès la mise en service.
- Faites une **sauvegarde par semaine** depuis Paramètres → Sauvegardes.
- Les données restent **chez vous** : rien n'est envoyé sur Internet, sauf si vous
  activez explicitement l'envoi SMS automatique (Twilio / webhook) — et dans ce cas
  seuls le texte de l'alerte et votre numéro sortent.
- En mode lien `wa.me`, l'application prépare seulement un message : rien ne part sans
  votre geste. En mode Cloud API, seuls le texte de l'alerte, le numéro du propriétaire
  et l'éventuelle photo de l'article transitent par Meta — tout le reste reste chez vous.

---

## 🛠️ Dépannage

| Problème | Solution |
|---|---|
| « Serveur injoignable » | Vérifiez que `npm start` tourne, puis rechargez la page. |
| Pas de notification | Gardez l'onglet ouvert ; l'indicateur **Direct** en haut doit être vert. |
| PIN oublié | Arrêtez le serveur, éditez `data/db.json` ou relancez `node server/seed.js --reset`. |
| Repartir de zéro | `node server/seed.js --empty` (une sauvegarde est créée automatiquement). |

---

## ☕ Avancement possible

Cette base est faite pour grandir : lecteur de code-barres USB, application mobile
native, synchronisation multi-serveurs sur le miroir PostgreSQL relationnel, ou
réponses automatiques du propriétaire par WhatsApp (« stock », « jour »).

**Feuille de route** ([ETUDE-MARCHE.md](ETUDE-MARCHE.md)) :

- **Priorité 1 — transferts inter-boutiques** : en place.
- **Priorité 2 — paiement en ligne réel** : en place (Stripe, Mollie, Paystack, mode
  démonstration ; webhooks signés et idempotents ; réservation de stock ; rapprochement
  quotidien). Voir [PAIEMENTS.md](PAIEMENTS.md).
- **Priorité 3 — fiabilité et croissance** : en place — miroir PostgreSQL relationnel
  Supabase ([SUPABASE.md](SUPABASE.md)), réassort inter-boutiques, variantes, lots et
  péremption, retours/échanges, couverture/rotation/rupture, push PWA et résumé quotidien.

Version 1.0 (1.14.0) — faite pour les commerçants qui veulent garder l'œil sur tout. 👁️
