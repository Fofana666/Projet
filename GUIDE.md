# 📖 Guide rapide — GestiStock

## 1. Installer (une seule fois)
```bash
npm install
```
Puis à chaque utilisation :
```bash
npm start
```
Ouvrez **http://localhost:3000** sur l'appareil de la caisse et sur votre téléphone.

## 2. Se connecter
Choisissez votre nom sur l'écran d'accueil, puis tapez votre code PIN.
- Propriétaire de démo : **Awa / 1234**
- Caissier de démo : **Koffi / 1111**
- Magasinier de démo : **Fatou / 2222**

## 3. Créer sa vraie boutique
```bash
node server/seed.js --empty
```
Rechargez la page : l'assistant vous demande l'activité (**Commerçant**, **Boutique** ou **Pressing**), le nom de la boutique, votre nom, un
code PIN de propriétaire (4 à 8 chiffres) **et votre numéro de téléphone** —
c'est ce numéro qui recevra les alertes. Choisissez l'indicatif du pays, puis le
canal : WhatsApp (gratuit, recommandé), SMS, les deux, ou application seule.

## 3 bis. Alertes WhatsApp / SMS (le point important)
Voir aussi le guide détaillé de branchement de l'API : **WHATSAPP.md**.
Le numéro saisi à l'installation devient la cible des alertes. Trois modes :

| Mode | Coût | Ce qui se passe |
|---|---|---|
| **WhatsApp** (recommandé) | Gratuit | Le message est préparé ; vous l'envoyez d'un geste depuis votre téléphone. |
| **API WhatsApp Business (Cloud API)** | Quelques centaines de FCFA/mois | Part **automatiquement**, avec la **photo de l'article**, même application fermée. |
| **SMS via Twilio / webhook** | Payant | Part automatiquement vers votre numéro, même application fermée. |
| **Application seule** | Gratuit | Alerte visuelle sur l'écran tant que l'application est ouverte. |

Réglages utiles dans **Paramètres → Alertes WhatsApp / SMS** :
- tester l'envoi (« Envoyer un test ») ;
- **montant minimum** : n'alerter par message qu'au-delà de 10 000 FCFA par exemple ;
- **heures calmes** : plus de messages entre 22 h et 7 h ;
- **journal d'envoi** : renvoyer une alerte qui a échoué.

Sur une notification : bouton **💬 Partager sur WhatsApp** pour transmettre au destinataire.
Le détail d'une notification affiche le message complet prêt à envoyer (date, heure,
article, quantité, prix unitaire, stock restant).

### Ce que contient chaque alerte
- 🗓️ la **date** et 🕒 l'**heure** exactes ;
- 🏪 la boutique et 👤 le caissier ;
- 📋 pour **chaque article** : nom, **quantité**, **prix unitaire**, sous-total et
  **stock restant** — ou **❌ RUPTURE** quand il n'y en a plus ;
- 💰 le total, le montant payé, le reste dû et le client (pour un crédit) ;
- 🖼️ la **photo de l'article**, si vous l'avez renseignée.

### Ajouter une photo à un article
**Produits & stock → Nouveau produit** (ou ✏️ sur un article) → **📷 Prendre / choisir
une photo**. La photo est compressée automatiquement (900 px) : elle s'affiche en caisse
et part avec l'alerte WhatsApp.

### Brancher l'envoi automatique (API WhatsApp Business)
**Paramètres → Alertes WhatsApp / SMS → API WhatsApp Business** :
1. Mode d'envoi → **Cloud API (automatique)** ;
2. collez le **Phone number ID** et le **jeton permanent** fournis par Meta ;
3. *Enregistrer l'API* → **🔌 Tester la connexion** → **💬 Envoyer un message test** ;
4. copiez l'**URL du webhook** pour recevoir les accusés de livraison.

Tout est expliqué pas à pas dans **WHATSAPP.md** (création du compte Meta, jeton
permanent, fenêtre de 24 h, modèle approuvé, dépannage).

## 3 ter. Plusieurs boutiques
**Paramètres → Mes boutiques → Nouvelle boutique** : donnez-lui un nom, une adresse
et un responsable, puis choisissez son activité. Ensuite :
- changez de boutique avec le bouton en haut de l'écran (ou le menu « Plus » sur téléphone) ;
- chaque boutique a son stock, ses ventes, ses clients et ses alertes ;
- dans **Équipe**, cochez les boutiques autorisées pour chaque membre ;
- le tableau de bord du propriétaire compare les boutiques du jour.

## 3 quater. Imprimante thermique 58 / 80 mm
**Paramètres → Imprimante thermique** : activez, choisissez 58 mm (portable) ou 80 mm
(comptoir). Après chaque vente, le bouton **Ticket 58 mm** ouvre un ticket calibré ;
« Imprimer » l'envoie à l'imprimante (Xprinter, Epson TM…). Le QR code optionnel
permet de retrouver la vente.

## 4. Premiers pas recommandés
1. **Paramètres → Ma boutique** : activité, nom, adresse, téléphone, monnaie.
2. **Produits & stock → Nouveau produit** : nom, prix de vente, prix d'achat, stock
   initial, seuil d'alerte (le nombre en dessous duquel vous voulez être prévenu).
3. **Paramètres → Équipe & accès → Ajouter** : créez le compte du caissier.
4. **Paramètres → Alertes & notifications** : cochez ce que vous voulez recevoir.

**Enrichir une fiche avec les sources gratuites :** dans **Produits & stock**, ouvrez
« Nouveau produit » ou modifiez un article, saisissez son code-barres et appuyez sur **🌍**.
GestiStock consulte les catalogues ouverts et les prix observés ; vous pouvez compléter les
champs encore vides. Vérifiez toujours les relevés (date, lieu, monnaie) : ce ne sont pas des
devis fournisseurs et rien n'ajuste le tarif ni le stock sans votre validation. Détails :
[SOURCES-DONNEES.md](SOURCES-DONNEES.md).

## 5. Encaisser une vente (caissier)
1. Onglet **Caisse**.
2. Appuyez sur un produit (ou tapez son nom / scannez son code-barres).
3. Ajustez les quantités avec **+ / −** dans le panier.
4. Choisissez le mode de paiement (espèces, mobile money, carte, crédit).
5. Saisissez le montant reçu : le **rendu** s'affiche automatiquement.
6. **Encaisser** → le reçu s'ouvre (imprimer / télécharger).

👉 Le propriétaire reçoit **immédiatement** la notification. Le stock baisse seul.

## 6. Vendre à crédit
1. Dans la caisse, choisissez **Crédit** (ou saisissez un montant reçu partiel).
2. Sélectionnez le client (bouton **Client** ou liste déroulante ; « ➕ Nouveau client… »).
3. Encaissez. Une notification « crédit » part vers le propriétaire.

**Encaisser un règlement** : onglet **Clients & crédits** → bouton **Régler** →
montant reçu → le plus ancien crédit est soldé en premier.

## 7. Recevoir de la marchandise (magasinier)
**Achats / Réception → Nouvelle réception** : choisissez le fournisseur, ajoutez les
produits avec les quantités et les prix d'achat, puis enregistrez.
Le stock augmente et les prix d'achat sont mis à jour.

## 8. Inventaire
**Produits & stock → Inventaire** : saisissez les quantités réellement comptées.
Seuls les écarts sont enregistrés, avec votre nom et l'heure.

## 9. Être alerté d'une rupture
Chaque produit a un **seuil d'alerte** (ou utilise le seuil global des Paramètres).
Dès que le stock passe en dessous, une alerte `Stock bas` est créée ; à zéro, une alerte
`Rupture`. Les deux apparaissent dans **Notifications** et sur le tableau de bord.

## 10. Fin de journée
**Tableau de bord** : total du jour, comparaison avec hier, encaissements réels.
**Rapports** → période 1 / 7 / 30 / 90 jours → **Imprimer** ou **Export CSV**.
**Paramètres → Sauvegardes → Créer une sauvegarde** (à faire chaque semaine).

## 11. Intelligence : prévoir et réapprovisionner
Ouvrez l'écran **Intelligence** (menu de gauche, groupe Pilotage).

| Onglet | À quoi ça sert |
|---|---|
| **📋 Briefing** | Le résumé du jour : ventes d'hier vs aujourd'hui, produits à commander, points à vérifier. Bouton **« Recevoir sur WhatsApp »** pour l'envoyer sur votre téléphone. |
| **🛒 Réappro** | La liste d'achat : produit, stock actuel, ventes des 30 derniers jours, **rupture dans X jours**, **quantité à commander**, **coût** et **revenus attendus**. Bouton **Exporter** pour donner la liste au fournisseur. |
| **📊 Analyse** | Anomalies (annulations répétées, remises, stock négatif, écarts d'inventaire, vieux crédits…) et fiche client (fidèle, à recouvrer). |
| **💬 Assistant** | Posez une question en français : « combien de riz en stock ? », « quels produits commander ? », « combien de crédits clients ? ». |

Réglez la **couverture** (nombre de jours de vente à garder d'avance, 14 par défaut) et la
**marge de sécurité** (3 jours) dans **Paramètres → Intelligence**. Tout est calculé sur votre
serveur : **pas d'abonnement, pas besoin d'Internet**.

## 10 bis. La journée type du propriétaire

**Le matin (2 minutes)**
1. **Vente → Caisse du jour → Ouvrir la caisse** : saisissez le fond de caisse (la monnaie).
2. **Pilotage → Finance** : coup d'œil au chiffre d'affaires de la veille et à l'heure de pointe.

**Pendant la journée**
- Les vendeurs encaissent ; pour un client habitué, ils choisissent **👤 Client** avant de
  payer : les points de fidélité se cumulent tout seuls.
- Une grosse dépense ? **Pilotage → Dépenses** (loyer, transport, carburant…).

**Le soir (5 minutes)**
1. **Vente → Caisse du jour → Clôturer** : comptez l'argent, saisissez le total.
   L'écart s'affiche ; justifiez-le s'il y en a un.
2. **Pilotage → Finance** : CA du jour, marge, dépenses, résultat.
3. **Stock → Inventaire** une fois par mois pour vérifier la marchandise.

## 10 ter. Faire revenir ses clients (⭐ fidélité)

1. **Relations → Fidélité → Réglages** : activez le programme.
2. En caisse, choisissez le client avant d'encaisser : il gagne 1 point par 1 000 FCFA.
3. Quand il a 20 points (100 FCFA), le vendeur appuie sur **⭐ Points** et applique la remise.
4. Les meilleurs clients montent **Bronze → Argent → Or → Platine** (motivation à revenir).

## 10 quater. Déstocker et faire du cash (🏷️ promotions)

1. **Pilotage → Finance → Produits qui dorment** : la liste du capital immobilisé.
2. **Vente → Promotions → Nouvelle promotion** : par exemple −25 % sur ce produit pendant 7 jours.
3. En caisse, le prix barré s'applique **automatiquement** ; le ticket montre l'économie.

## 10 quinquies. Envoyer un reçu au client (🧾)

**Vente → Ventes → ouvrir la vente → « Envoyer le reçu »** :
- **WhatsApp** ouvre le message prêt (nom, ticket, total, lien) ;
- le client voit son ticket dans son navigateur et peut l'enregistrer en PDF ;
- aucune imprimante nécessaire, et aucune donnée de la boutique n'est exposée.

## 10 sexies bis. Suivre la caisse depuis l'étranger (📡)

1. Connectez-vous avec **votre compte propriétaire** (pas celui du caissier).
2. Touchez le bandeau vert **« Caisse en direct »** en haut, ou **Vue d'ensemble → Caisse en direct**.
3. Vous voyez immédiatement : **ventes du jour**, **argent encaissé**, **caisses ouvertes**.
4. Laissez l'écran ouvert : chaque vente du caissier **s'affiche toute seule**, avec les articles
   et le moyen de paiement. Vous pouvez ouvrir le **reçu** d'une vente.
5. Pour changer de boutique, utilisez le menu déroulant ; pour voir une autre date, choisissez
   le jour en bas de l'écran.
6. Réseau faible à l'hôtel ? L'écran se rafraîchit quand même toutes les 20 secondes.

## 10 sexies. Vendre sans réseau (📴)

1. Si la connexion tombe, **continuez à vendre** : un bandeau orange apparaît,
   la vente s'enregistre sur l'appareil et le reçu s'affiche.
2. **Ne fermez pas l'application** : les ventes repartiront toutes seules au retour du réseau.
3. Vous pouvez forcer l'envoi avec le bouton **« Réessayer »** du bandeau.
4. Au retour du réseau, un message confirme **« X vente(s) envoyée(s) »**.

## 10 octies. Facturer un client professionnel (📒)

1. **Pilotage → Comptabilité & factures → Mentions légales** : saisissez votre **IFU**,
   votre **RCCM** et activez la TVA si vous y êtes assujetti.
2. Onglet **Factures → Nouvelle facture** : choisissez une vente existante ou saisissez
   une prestation.
3. La facture s'ouvre : **imprimer** ou **enregistrer en PDF**, puis l'envoyer au client.
4. Chaque fin de mois : onglet **Balance → Exporter** donne un fichier CSV à votre comptable.

## 11 bis. Sécuriser le compte en 5 minutes (🫆)
Ouvrez **Sécurité** (menu de gauche, groupe Système). Vous verrez une **note sur 100** et la
liste de ce qu'il reste à faire.

1. **Mon compte → Code du propriétaire** : choisissez 6 chiffres sans suite logique
   (`849271`). Évitez `1234`, `1111`, votre année de naissance.
2. **Mon compte → Mot de passe** : 8 caractères au moins, avec lettres et chiffres.
   Il sera demandé après le code PIN.
3. **Mon compte → Double authentification** : scannez le QR code avec Google
   Authenticator (gratuit) et tapez le code affiché. **Notez les 8 codes de secours** sur
   papier.
4. **Règles** : durée de session 8 h, 6 tentatives, sauvegarde automatique 24 h,
   puis **Sauvegarder maintenant**.
5. **Appareils** : vérifiez la liste ; déconnectez tout appareil inconnu.

La note doit atteindre **100 / 100** (le point HTTPS dépend de l'hébergement).
Détail complet : [SECURITE.md](SECURITE.md).

## 11 ter. Autoriser le développeur en cas de problème

L’application normale ne contient aucun lien vers cet espace (connexion, menu et Paramètres compris).

1. Le propriétaire ouvre séparément **`/developpeur/autorisation`** (à la suite de l’adresse de votre boutique), se connecte avec son compte, puis choisit **Créer un code d’accès** et confirme avec son PIN propriétaire.
2. Choisissez la durée et le périmètre : par défaut, seul le diagnostic technique est accessible, jamais les ventes ou les clients. Si nécessaire, choisissez explicitement **Instance : consulter les données du commerce** pour autoriser la consultation en lecture seule des produits, ventes et clients ; aucune modification n’est permise.
3. Transmettez en privé le code et le lien **`/developpeur`** au développeur (boutons séparés dans l’interface). Le code est valable 24 h et à usage unique ; il n’est jamais dans le lien.
4. Le développeur ouvre ce lien séparé et saisit le code, sans le PIN du commerce. Chaque consultation est tracée et le propriétaire peut fermer l’accès à tout moment depuis `/developpeur/autorisation`. Le code source et le diagnostic ne sont accessibles qu’après authentification.

> **Concepteur de GestiStock** : la page `/developpeur` affiche aussi le bouton **« Espace concepteur »** (clé `GESTISTOCK_EDITOR_KEY`) pour accorder une période d’essai — voir § 11 ter bis. Il fonctionne **même avant l’installation** de l’application (le code d’accès de diagnostic, lui, attend que le commerce soit configuré). Un code d’essai (`gse_…`) ne sert pas à ouvrir le diagnostic : il se saisit dans l’application du commerçant.

## 11 ter bis. Abonnement et période d’essai accordée par le concepteur

1. Tant que l’abonnement n’est pas réglé, l’application affiche l’écran **« Abonnement requis »** (propriétaire compris). Choisissez l’offre **mensuelle** ou **annuelle**, puis **Payer**.
2. Si le **concepteur de GestiStock** vous a accordé une période d’essai, il vous a transmis un **code d’essai** (`gse_…`). Sur l’écran « Abonnement requis », touchez **« J’ai un code d’essai »**, collez le code, puis **Activer l’essai** — ou, une fois connecté, **Abonnement → Code d’essai**.
3. L’application s’ouvre immédiatement pour **tous les comptes de l’installation** jusqu’au terme accordé (la durée est choisie par le concepteur à chaque fois ; elle peut être prolongée par un autre code). Un code ne sert qu’**une seule fois** sur votre installation, et seulement si aucun abonnement payé n’est en cours.
4. À la fin de l’essai, sans paiement, l’écran « Abonnement requis » revient. Vous seul (propriétaire) pouvez saisir un code ou payer : les employés voient l’écran bloquant sans pouvoir agir.

## 11 quater. Si un téléphone est perdu
**Sécurité → Appareils** → « Déconnecter » sur l'appareil concerné : sa session est fermée
immédiatement. Changez ensuite votre code PIN et votre mot de passe (*Mon compte*) :
toutes les autres sessions seront fermées automatiquement.

## 12. Le code propriétaire (protection anti-erreur)
Quand un employé touche à quelque chose de sensible, une fenêtre s'ouvre :
« *Correction de stock est réservé au propriétaire. Demandez-lui son code.* »

1. L'employé vous appelle, vous lui dictez votre code (ou vous le tapez vous-même).
2. L'opération se fait.
3. Elle apparaît dans **Sécurité → Journal** : qui, quand, ancienne valeur → nouvelle valeur.

**Plusieurs corrections d'affilée ?** Cochez « Rester déverrouillé quelques minutes » :
l'employé corrige pendant 10 minutes (réglable), puis tout se reverrouille. Chaque ligne
reste enregistrée.

**Réglages utiles** (écran **Sécurité** → onglet *Règles*) :
- **Verrouillage employé** : laissez-le activé.
- Ce qui exige votre code : produit, stock, annulation, réimpression, dépense au-dessus du plafond.
- **Plafond de dépense employé** (5 000 FCFA par défaut).
- **Durée de session employé** (8 h par défaut) : au-delà, le code est redemandé.

⚠️ Ne donnez pas votre code « pour aller plus vite » : toutes ses actions porteraient votre nom
et vous ne pourriez plus distinguer vos corrections des siennes.

## 13. Installer sur le téléphone et sur l'ordinateur
Aucun magasin d'applications, aucun fichier à télécharger : c'est une **application web installable**.

**Android (Chrome)**
1. Ouvrez l'adresse du serveur (ex. `http://192.168.1.10:3000` sur le même Wi-Fi).
2. Menu **⋮** → *Ajouter à l'écran d'accueil* → **Installer**.

**iPhone (Safari)**
1. Ouvrez l'adresse dans **Safari** (pas Chrome).
2. Bouton **Partager** ⤴ → *Sur l'écran d'accueil* → **Ajouter**.

**Ordinateur (Chrome / Edge)**
1. Ouvrez l'adresse du serveur.
2. Cliquez sur l'icône **Installer** à droite de la barre d'adresse.

L'écran **Sécurité → Installation** affiche la procédure et propose un bouton d'installation
directe. Une fois installée, l'application s'ouvre en plein écran, avec son icône, et propose
les raccourcis **Caisse**, **Alertes** et **IA**.

> 🌍 Pour utiliser l'application **hors de chez vous** (4G, autre lieu), il faut la mettre
> en ligne : voir [DEPLOIEMENT.md](DEPLOIEMENT.md).

> Le téléphone et l'ordinateur doivent pouvoir joindre **le serveur** (même Wi-Fi, ou adresse
> publique). Les données ne sont pas stockées dans le téléphone : elles restent sur votre serveur.

## 14. En cas d'erreur d'un employé
1. **Sécurité → Journal** : retrouvez la ligne (date, nom, ancienne → nouvelle valeur).
2. **Produits & stock** → sélectionnez l'article → **Ajuster le stock** ou **Modifier** :
   en tant que propriétaire, la correction est immédiate et tracée à votre nom.
3. Si une vente a été enregistrée à tort : **Ventes** → la vente → **Annuler** (le stock revient).
4. Exportez le journal (**Exporter le journal**) si vous devez garder une preuve.

## Rôles et droits

> **Règle d'or : un employé ne modifie jamais le logiciel.** S'il doit corriger une erreur
> (prix, quantité, vente), le logiciel lui demande **votre code** et enregistre l'opération
> dans le journal. Sans votre code, rien ne change.

| Action | Propriétaire | Gérant | Caissier | Magasinier |
|---|---|---|---|---|
| Encaisser | ✅ | ✅ | ✅ | — |
| Voir toutes les ventes de **toutes** ses boutiques | ✅ | — | — | — |
| Voir les ventes de **sa** boutique | ✅ | ✅ | jour même + les siennes | — |
| **Mes ventes du jour** (compteur dans la caisse) | ✅ | ✅ | ✅ | — |
| Caisse en direct (à distance) | ✅ | — | — | — |
| Ventes par caissier (qui a vendu quoi) | ✅ toutes | ✅ sa boutique | — | — |
| Consulter le stock | ✅ | ✅ | ✅ | ✅ |
| **Corriger un produit / un stock** | ✅ direct | 🔑 **code propriétaire** | 🔑 **code propriétaire** | 🔑 **code propriétaire** |
| Réception de marchandise | ✅ direct | 🔑 **code propriétaire** | 🔑 **code propriétaire** | 🔑 **code propriétaire** |
| Annuler une vente | ✅ | 🔑 **code propriétaire** | 🔑 **code propriétaire** | — |
| Dépense au-dessus du plafond | ✅ | 🔑 **code propriétaire** | 🔑 **code propriétaire** | — |
| Petite dépense (sous le plafond) | ✅ | — | ✅ | — |
| Rapports & marges | ✅ | ventes de sa boutique | ventes du jour | stock |
| Écran Intelligence | ✅ complet | ruptures / réappro | ruptures / réappro | ruptures / réappro |
| Clients & crédits | ✅ | ✅ | ✅ | — |
| Comptabilité, factures, dépenses | ✅ | — | — | — |
| Paramètres, équipe, journal d'audit | ✅ | — | — | — |
| Alertes WhatsApp / SMS | ✅ | voir | voir | voir |

**Le gérant** est le profil à créer quand on laisse quelqu'un tenir la boutique :
il encaisse (comme le caissier) **et** il suit les ventes de sa boutique
(**Ventes par caissier**, **Mes ventes**), mais il ne voit **ni les marges, ni les
dépenses, ni la comptabilité, ni les réglages**. Il est rattaché à **une seule**
boutique, choisie par le propriétaire à la création du compte.
| Créer / gérer les boutiques | ✅ | — | — |
| Voir le journal, exporter, restaurer | ✅ | — | — |
| Modifier les réglages de sécurité | ✅ | — | — |

🔑 = le code du propriétaire est demandé, l'action est tracée à son nom dans le journal.

## Bonnes pratiques
- Enregistrez **votre vrai numéro** comme numéro du propriétaire (pas celui de la caisse).
- Testez une alerte après l'installation : « Paramètres → Envoyer un test ».
- Un compte par boutique n'est pas nécessaire : utilisez le multi-boutiques et les
  autorisations de l'équipe.
- Le propriétaire garde l'application ouverte sur son téléphone (indicateur **Direct** vert).
- Un **PIN par personne** : ainsi chaque vente est attribuée à son caissier.
- Changez votre **code propriétaire** dès l'installation (Paramètres → Équipe) et ne le
  communiquez à personne : c'est lui qui protège vos corrections.
- Vérifiez le **journal de sécurité** une fois par semaine : les tentatives refusées sont
  souvent le signe d'une mauvaise manipulation (ou d'un problème à régler).
- Regardez l'écran **Intelligence** chaque matin : le briefing coûte 10 secondes et évite
  les ruptures.
- Activez « code propriétaire pour annuler » pour éviter les effacements de ventes.
- Vérifiez la **valeur du stock** une fois par semaine : c'est de l'argent immobilisé.
