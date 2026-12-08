# Déployer GestiStock en ligne (accessible depuis téléphone et ordinateur)

Ce guide sert à mettre l'application **sur Internet**, pour l'ouvrir depuis n'importe où
(4G, autre Wi-Fi…) et l'installer sur le téléphone du propriétaire.

Deux chemins possibles :

- **A. Hébergement gratuit/rapide (Render)** — le plus simple, pas besoin de laisser un
  ordinateur allumé. Compter 10 à 15 minutes la première fois.
- **B. Votre propre ordinateur + tunnel** — aucune carte bancaire, mais l'ordinateur
  doit rester allumé pendant les heures d'ouverture.

> ⚠️ **À savoir avant de commencer** : les données sont dans un **fichier** (`data/db.json`).
> Sur les hébergeurs gratuits, ce fichier est **effacé à chaque redéploiement**. Pour une vraie
> boutique, ajoutez un **disque persistant** (Render : *Disks*, ~1 $/mois) ou sauvegardez
> régulièrement depuis **Paramètres → Sauvegardes**.

---

## A. Render (recommandé)

### 1. Préparer le dépôt
Le dépôt contient déjà `render.yaml`, il n'y a rien à modifier.

### 2. Créer le service
1. Créez un compte sur <https://render.com> (connexion GitHub).
2. **New → Blueprint** → choisissez le dépôt `Fofana666/Projet`, branche `main`.
3. Render lit `render.yaml` et propose le service **gestistock**.
   Sinon : **New → Web Service**, puis
   - *Build Command* : `npm install`
   - *Start Command* : `npm start`
   - *Environment* : `NODE_VERSION = 20`
4. **Create** — le premier déploiement prend 2 à 4 minutes.

### 3. Variables d'environnement utiles (Render → Environment)

| Variable | Rôle | Exemple |
|---|---|---|
| `GESTISTOCK_DATA_DIR` | Où sont stockées les données (mettez le chemin du disque si vous en ajoutez un) | `/var/data` |
| `PUBLIC_URL` | Adresse publique, utile pour les **photos envoyées sur WhatsApp** | `https://gestistock.onrender.com` |
| `OPENAI_API_KEY` | *Optionnel* : active l'assistant IA génératif (le moteur local marche sans) | `sk-…` |

### 4. (Recommandé) Disque persistant
1. Render → votre service → **Disks → Add Disk**.
2. *Mount path* : `/var/data` — *Size* : 1 Go.
3. Ajoutez la variable `GESTISTOCK_DATA_DIR = /var/data`, puis redéployez.

### 5. Première ouverture
- Ouvrez l'URL fournie (`https://gestistock-xxxx.onrender.com`).
- Au **premier lancement**, l'écran **« Première installation »** s'affiche :
  nom du commerce, votre nom, **votre numéro WhatsApp**, **votre code PIN**.
  → c'est ce code qui protégera toutes les corrections du logiciel.
- Installez ensuite l'application sur le téléphone : **Sécurité → Installation**.

> Sur l'offre gratuite, le service **s'endort** après 15 minutes sans visite : la première
> ouverture du matin peut prendre 30 à 50 secondes. L'offre payante (7 $/mois) évite cela.

---

## B. Votre ordinateur + tunnel (Cloudflare, gratuit)

1. Sur l'ordinateur serveur :
   ```bash
   npm install
   npm start
   ```
2. Dans un second terminal, installez et lancez un tunnel :
   ```bash
   npx cloudflared tunnel --url http://localhost:3000
   ```
3. Cloudflare affiche une adresse du type `https://xxx-yyy-zzz.trycloudflare.com`.
   C'est votre adresse publique — ouvrez-la sur le téléphone, puis installez l'application.
4. L'adresse change à chaque redémarrage du tunnel : pour une adresse fixe, créez un
   compte Cloudflare (gratuit) et un *Named Tunnel*.

> L'ordinateur doit rester **allumé et connecté** pendant les heures de vente.

---

## Points de contrôle après le déploiement

| Test | Résultat attendu |
|---|---|
| Ouvrir l'URL | écran de connexion (ou d'installation) |
| Connexion propriétaire | tableau de bord avec les chiffres du jour |
| **Paramètres → Envoyer un message test** | message reçu sur votre WhatsApp |
| **Sécurité → Installation** | bouton d'installation + procédure |
| Modifier un prix en tant que caissier | demande du **code propriétaire** |
| **Sécurité → Journal** | la correction apparaît avec votre nom |

## Sauvegardes (à ne pas négliger)

- **Paramètres → Sauvegardes → Créer une sauvegarde** : une copie datée est écrite dans
  `data/backups/`. Téléchargez-la aussi (export JSON) et gardez-la sur une clé ou un
  nuage personnel.
- Sur un hébergeur **sans disque persistant**, faites cet export **chaque semaine** :
  c'est votre seule protection contre la remise à zéro du service.
