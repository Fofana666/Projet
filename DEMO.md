# Voir GestiStock en ligne (démonstration)

**Lien public :** <https://fofana666.github.io/Projet/>

**Lien direct de la démonstration :** <https://fofana666.github.io/Projet/public/demo/>

> Le site est statique (fichiers `public/…`, page d'accueil `index.html`). GitHub Pages est
> configuré sur `main`, dossier `/ (root)`, avec HTTPS. La page d’accueil redirige vers la démo.

## Configuration GitHub Pages — déjà active

Pour vérifier ou rétablir la publication :

1. Ouvrir <https://github.com/Fofana666/Projet/settings/pages>
2. *Source* → **Deploy from a branch** · *Branch* → **main** · *Folder* → **/ (root)**
3. **Save** si une modification est nécessaire — GitHub publie le lien
   `https://fofana666.github.io/Projet/` et le renouvelle à chaque mise à jour de `main`.

Rien n'est à installer, l'ordinateur peut rester éteint, le lien ne change plus.

Cette adresse ouvre une **démonstration** de GestiStock : de vraies données de
boutique (Cocody / Yopougon), de vrais écrans, **sans serveur à installer**.

> ⚠️ C'est une **vitrine en lecture seule** : on peut tout parcourir (tableau de bord,
> caisse, ventes par caissier, caisse en direct, stock, comptabilité, sécurité…),
> les ventes passées dans la démo affichent un reçu ; les essais restent uniquement dans la page et **ne sont pas conservés après rechargement**.
> Pour la vraie boutique (comptes réels, données conservées), on utilise l'application
> serveur : `npm install` puis `npm start` (voir `GUIDE.md`).

## Comptes de la démonstration

| Profil | Nom | Code PIN |
|---|---|---|
| Propriétaire (vous) | **Awa** | **1234** |
| Gérant | **Adama** | **5555** |
| Caissier | **Koffi** | **1111** |
| Magasinier | **Fatou** | **2222** |

Choisissez d’abord **Commerçant**, **Boutique** ou **Pressing**, puis cliquez sur un profil. Le bouton « Changer de profil » permet aussi de changer d’activité pendant la démonstration. Le bouton
« Écran de connexion réel » montre le parcours avec le clavier PIN, exactement
comme en boutique.

## Ce qu'il faut regarder en premier

1. **Ventes par caissier** (menu, Vue d'ensemble) — qui a vendu, combien, sur 1 / 7 / 30 jours.
2. **Caisse en direct** — les ventes arrivent en temps réel (simulées dans la démo).
3. **Caisse** — passer une vente, voir le reçu et le bouton **Ticket 58 mm** (imprimante thermique).
4. **Gérant + Boutique** — accueil simple avec **Vendre**, **Mes produits** et **Ventes** ; les options avancées sont repliées et les marges, dépenses et comptabilité restent réservées au propriétaire.
5. **Propriétaire + Pressing** — commandes de linge, statuts, services et tarifs, puis paiement en caisse.

## Mettre la démo à jour

La démo est une photographie de l'API, générée depuis une instance réelle :

```bash
# 1. une instance de travail sur un port libre (données de démonstration)
PORT=3100 npm start

# 2. on enregistre les réponses de chaque profil dans public/demo/api.json
node tools/demo-snapshot.mjs

# 3. on publie
git add public/demo/api.json && git commit -m "demo: mise à jour des données" && git push
```

La page est republiée automatiquement par GitHub Pages à chaque envoi sur la branche
`main` (dossier `public/demo/`). Comptes utilisés par la capture :
`Awa/1234` (propriétaire), `Adama/5555` (gérant), `Koffi/1111` (caissier),
`Fatou/2222` (magasinier).
