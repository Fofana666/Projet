# Voir GestiStock en ligne (démonstration)

**Lien à ouvrir (après l'activation, 30 secondes, voir plus bas) :**
<https://fofana666.github.io/Projet/>

> Le site est statique (fichiers `public/…`, page d'accueil `index.html`).
> Sur GitHub Pages, l'adresse de la démo est `/public/demo/`.

## Activer le lien en 2 clics (une seule fois) — déjà fait

GitHub doit autoriser la publication du site :

1. Ouvrir <https://github.com/Fofana666/Projet/settings/pages>
2. *Source* → **Deploy from a branch** · *Branch* → **main** · *Folder* → **/ (root)**
3. **Save** — le lien `https://fofana666.github.io/Projet/` est actif au bout d'une minute.

Rien n'est à installer, l'ordinateur peut rester éteint, le lien ne change plus.

Cette adresse ouvre une **démonstration** de GestiStock : de vraies données de
boutique (Cocody / Yopougon), de vrais écrans, **sans serveur à installer**.

> ⚠️ C'est une **vitrine en lecture seule** : on peut tout parcourir (tableau de bord,
> caisse, ventes par caissier, caisse en direct, stock, comptabilité, sécurité…),
> les ventes passées dans la démo affichent un reçu mais **rien n'est enregistré**.
> Pour la vraie boutique (comptes réels, données conservées), on utilise l'application
> serveur : `npm install` puis `npm start` (voir `GUIDE.md`).

## Comptes de la démonstration

| Profil | Nom | Code PIN |
|---|---|---|
| Propriétaire (vous) | **Awa** | **1234** |
| Gérant | **Adama** | **5555** |
| Caissier | **Koffi** | **1111** |
| Magasinier | **Fatou** | **2222** |

Un clic sur une carte de profil entre directement ; le bouton
« Écran de connexion réel » montre le parcours avec le clavier PIN, exactement
comme en boutique.

## Ce qu'il faut regarder en premier

1. **Ventes par caissier** (menu, Vue d'ensemble) — qui a vendu, combien, sur 1 / 7 / 30 jours.
2. **Caisse en direct** — les ventes arrivent en temps réel (simulées dans la démo).
3. **Caisse** — passer une vente, voir le reçu et le bouton **Ticket 58 mm** (imprimante thermique).
4. **Changer de profil** (bandeau noir en bas) — le gérant ne voit que sa boutique et
   n'a pas accès aux marges, dépenses, comptabilité ni réglages.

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
