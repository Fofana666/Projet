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
Rechargez la page : l'assistant vous demande le nom de la boutique, votre nom, un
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
et un responsable. Ensuite :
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
1. **Paramètres → Ma boutique** : nom, adresse, téléphone, monnaie.
2. **Produits & stock → Nouveau produit** : nom, prix de vente, prix d'achat, stock
   initial, seuil d'alerte (le nombre en dessous duquel vous voulez être prévenu).
3. **Paramètres → Équipe & accès → Ajouter** : créez le compte du caissier.
4. **Paramètres → Alertes & notifications** : cochez ce que vous voulez recevoir.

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

## Rôles et droits
| Action | Propriétaire | Caissier | Magasinier |
|---|---|---|---|
| Encaisser | ✅ | ✅ | — |
| Voir toutes les ventes | ✅ | jour même + les siennes | — |
| Annuler une vente | ✅ | ✅ (PIN propriétaire si activé) | — |
| Gérer produits & stock | ✅ | voir seulement | ✅ |
| Réception / inventaire | ✅ | — | ✅ |
| Rapports & marges | ✅ | ventes du jour | stock |
| Clients & crédits | ✅ | ✅ | — |
| Paramètres & équipe | ✅ | — | — |
| Alertes WhatsApp / SMS | ✅ | voir | voir |
| Créer / gérer les boutiques | ✅ | — | — |

## Bonnes pratiques
- Enregistrez **votre vrai numéro** comme numéro du propriétaire (pas celui de la caisse).
- Testez une alerte après l'installation : « Paramètres → Envoyer un test ».
- Un compte par boutique n'est pas nécessaire : utilisez le multi-boutiques et les
  autorisations de l'équipe.
- Le propriétaire garde l'application ouverte sur son téléphone (indicateur **Direct** vert).
- Un **PIN par personne** : ainsi chaque vente est attribuée à son caissier.
- Activez « code propriétaire pour annuler » pour éviter les effacements de ventes.
- Vérifiez la **valeur du stock** une fois par semaine : c'est de l'argent immobilisé.
