# 📦 GestiStock — Gestion de stock & caisse avec notifications en direct

Logiciel de gestion pour petit commerce (boutique, alimentation, quincaillerie…) :
le **caissier encaisse**, le **stock se met à jour tout seul**, et le **propriétaire
reçoit une notification instantanée** sur son téléphone ou son ordinateur.

Fonctionne sur **téléphone, tablette et ordinateur**, sans abonnement et sans base de
données à installer : un petit serveur Node.js + un fichier de données local.

---

## ✨ Ce que fait l'application

### Pour le propriétaire
| Fonction | Détail |
|---|---|
| 🔔 **Notifications en direct** | Chaque vente, crédit, dépense, annulation ou rupture de stock arrive instantanément (technologie *Server-Sent Events*, pas besoin de recharger la page). |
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

Ouvrez ensuite **http://localhost:3000**.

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
  index.js     API REST + flux temps réel (SSE) + fichiers statiques
  store.js     persistance JSON atomique (écriture temporaire + renommage)
  auth.js      PIN haché (scrypt), jetons signés (HMAC), rôles & permissions
  logic.js     stock, alertes, statistiques, formatage monétaire
  events.js    bus temps réel + création des notifications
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
- Les données restent **chez vous** : rien n'est envoyé sur Internet.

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

Cette base est faite pour grandir : lecteur de code-barres USB, imprimante thermique
58 mm, envoi de notifications par WhatsApp/SMS, multi-boutiques, application mobile
native, ou passage à PostgreSQL pour plusieurs dizaines de caisses.

Version 1.0 — faite pour les commerçants qui veulent garder l'œil sur tout. 👁️
