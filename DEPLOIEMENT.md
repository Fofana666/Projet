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

### 2. Créer le service (2 minutes, sans rien taper)
1. Créez un compte sur <https://render.com> → **Get Started** → **GitHub**
   (autorisez Render à voir le dépôt `Fofana666/Projet`).
2. Tableau de bord → **New +** → **Blueprint**.
3. Choisissez le dépôt **`Fofana666/Projet`**.
4. Render lit `render.yaml` tout seul et propose le service **gestistock**
   (branche `arena/344027a7-projet`, disque de 1 Go déjà configuré).
5. Cliquez **Apply / Create** — le premier déploiement prend 2 à 4 minutes.
6. En haut du service, l'adresse apparaît :
   **`https://gestistock-xxxx.onrender.com`** → c'est votre site, ouvrez-le sur le téléphone.

> **Sans Blueprint ?** **New + → Web Service** → dépôt `Fofana666/Projet` →
> *Branch* `arena/344027a7-projet`, *Build* `npm install`, *Start* `npm start`,
> *Environment* `NODE_VERSION = 20`, `GESTISTOCK_DATA_DIR = /var/data`.

> **Autre possibilité** : le dépôt contient un `Dockerfile`. Sur Render, Railway,
> Fly.io ou un serveur personnel, il suffit de monter un volume sur `/data`.

### 3. Variables d'environnement utiles (Render → Environment)

| Variable | Rôle | Exemple |
|---|---|---|
| `GESTISTOCK_DATA_DIR` | Où sont stockées les données (chemin du disque persistant) | `/var/data` |
| `PUBLIC_URL` | Adresse publique, utile pour les **photos envoyées sur WhatsApp** | `https://gestistock.onrender.com` |
| `OPENAI_API_KEY` | *Optionnel* : active l'assistant IA génératif (le moteur local marche sans) | `sk-…` |

### 4. Disque persistant
Déjà prévu par `render.yaml` (disque `gestistock-data`, 1 Go, monté sur `/var/data`).
Si vous avez créé le service à la main : **Disks → Add Disk**, *Mount path* `/var/data`,
puis variable `GESTISTOCK_DATA_DIR = /var/data` et redéployez.
Sans disque, le fichier de données est effacé à chaque redéploiement.

### 5. Première ouverture
- Ouvrez l'URL fournie (`https://gestistock-xxxx.onrender.com`).
- Au **premier lancement**, l'écran **« Première installation »** s'affiche :
  nom du commerce, votre nom, **votre numéro WhatsApp**, **votre code PIN**.
  → c'est ce code qui protégera toutes les corrections du logiciel.
- Installez ensuite l'application sur le téléphone : **Sécurité → Installation**
  (ou, sur Android : menu du navigateur → « Installer l'application » ; sur iPhone :
  Partager → « Sur l'écran d'accueil »). L'icône GestiStock apparaît sur l'écran d'accueil.
- **Activez la sécurité** : voir [SECURITE.md](SECURITE.md) (mot de passe, 2FA, sauvegarde).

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
