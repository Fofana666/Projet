# 📦 GestiStock — Gestion de stock & caisse avec notifications en direct

Logiciel de gestion pour petit commerce (boutique, alimentation, quincaillerie…) :
le **caissier encaisse**, le **stock se met à jour tout seul**, et le **propriétaire
reçoit une notification instantanée** sur son téléphone — à l'écran, par **WhatsApp**
ou par **SMS** — sur le numéro qu'il a saisi à l'installation.
Gère **plusieurs boutiques/dépôts** et imprime des **tickets thermiques 58 / 80 mm**.

Fonctionne sur **téléphone, tablette et ordinateur**, sans abonnement et sans base de
données à installer : un petit serveur Node.js + un fichier de données local.

---

## ✨ Ce que fait l'application

### Pour le propriétaire
| Fonction | Détail |
|---|---|
| 🔔 **Notifications en direct** | Chaque vente, crédit, dépense, annulation ou rupture de stock arrive instantanément (technologie *Server-Sent Events*, pas besoin de recharger la page). |
| 💬 **Alertes WhatsApp** | Numéro saisi **à l'installation**. Deux modes : lien `wa.me` (gratuit) ou **API WhatsApp Business (Cloud API)** pour un envoi 100 % automatique — voir [WHATSAPP.md](WHATSAPP.md). |
| 🖼️ **Alertes détaillées** | Chaque alerte contient **date, heure, boutique, article, quantité, prix unitaire, stock restant ou RUPTURE**, le caissier et la **photo de l'article**. |
| 📷 **Photo par article** | Prise au téléphone (compressée automatiquement) ou URL ; affichée en caisse et envoyée sur WhatsApp. |
| 🏪 **Multi-boutiques** | Plusieurs boutiques ou dépôts avec stock, ventes et équipe séparés, bascule en un clic, consolidation sur le tableau de bord. |
| 🖨️ **Tickets thermiques** | Impression 58 mm ou 80 mm (Xprinter, Epson TM…), avec QR code optionnel et aperçu dans les paramètres. |
| 📊 **Tableau de bord** | Recettes du jour vs hier, encaissements réels, valeur du stock, crédits à recouvrer, graphique des 7 derniers jours, meilleures ventes. |
| 🧾 **Journal des ventes** | Toutes les ventes horodatées, avec le nom du caissier, le mode de paiement et le détail des articles. Export CSV. |
| 💡 **Conseils automatiques** | « Journée faible », « 3 produits en rupture », « produits invendus depuis 30 jours », « meilleur jour de la semaine »… |
| 📈 **Rapports** | Chiffre d'affaires, marge brute, dépenses, résultat estimé, performance par caissier, répartition des paiements. |
| 📝 **Crédits clients** | Ventes à crédit, règlements partiels, fiche client, relances. |
| 👥 **Équipe** | Création de comptes caissier / magasinier avec code PIN, restrictions par rôle. |
| 💾 **Sauvegardes** | Sauvegarde manuelle, restauration, export complet des données en JSON. |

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

### Multi-boutiques
- Boutiques et dépôts séparés : stock, ventes, clients, dépenses, notifications.
- Chaque membre voit uniquement les boutiques autorisées par le propriétaire.
- Tableau de bord consolidé : recettes du jour et valeur de stock par boutique.

### Impression thermique
- Ticket 58 mm (portable) ou 80 mm (comptoir), 1 à N copies, QR code de la vente.
- Impression automatique possible après chaque vente.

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

**Imprimante thermique**
- activation, 58 ou 80 mm, nombre de copies, QR code, impression automatique

**Mes boutiques**
- création, modification, ouverture/fermeture, responsable
- rattachement de chaque membre aux boutiques autorisées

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

**Équipe** : ajouter / modifier / désactiver / supprimer un membre, changer son PIN.

**Données** : sauvegardes, restauration, export JSON.

---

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
  seed.js      données de démonstration / remise à zéro
public/
  index.html
  styles.css   design system (clair / sombre, mobile-first)
  js/          modules ES natifs, sans étape de build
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
native, passage à PostgreSQL pour plusieurs dizaines de caisses, ou réponses
automatiques du propriétaire par WhatsApp (« stock », « jour »).

Version 1.0 — faite pour les commerçants qui veulent garder l'œil sur tout. 👁️
