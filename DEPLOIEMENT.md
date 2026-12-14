# Déployer GestiStock en ligne (accessible depuis téléphone et ordinateur)

Ce guide sert à mettre l'application **sur Internet**, pour l'ouvrir depuis n'importe où
(4G, autre Wi-Fi…) et l'installer sur le téléphone du propriétaire.

Deux chemins possibles :

- **A. Hébergement gratuit/rapide (Render)** — le plus simple, pas besoin de laisser un
  ordinateur allumé. Compter 10 à 15 minutes la première fois.
- **B. Votre propre ordinateur + tunnel** — aucune carte bancaire, mais l'ordinateur
  doit rester allumé pendant les heures d'ouverture.

> ⚠️ **Avant d'utiliser de vraies données** : les données sont dans `data/db.json`.
> Le `render.yaml` actuel utilise le plan gratuit et **ne déclare pas de disque persistant** ;
> le chemin par défaut peut donc être éphémère. Vérifiez l'onglet **Disks** du service Render
> et la compatibilité du plan. Avant d'ajouter un disque ou de changer `GESTISTOCK_DATA_DIR`,
> téléchargez une sauvegarde depuis **Paramètres → Sauvegardes** : le nouveau chemin est un
> dossier différent et ne récupérera pas automatiquement les données de l'ancien.
>
> 🛟 Pour le support client, le centre de tickets et le modèle isolé par entreprise, voir
> [SUPPORT.md](SUPPORT.md). Les blueprints payants sont opt-in; ne les appliquez qu'après
> avoir vérifié les frais Render et sauvegardé les données.

---

## A. Render (recommandé)

### 1. Préparer le dépôt
Le dépôt contient déjà `render.yaml`, il n'y a rien à modifier.

### 2. Créer le service (2 minutes, sans rien taper)
1. Créez un compte sur <https://render.com> → **Get Started** → **GitHub**
   (autorisez Render à voir le dépôt `Fofana666/Projet`).
2. Tableau de bord → **New +** → **Blueprint**.
3. Choisissez le dépôt **`Fofana666/Projet`**.
4. Render lit `render.yaml` et propose le service **gestistock** sur la branche **`main`**.
   Le fichier active le redéploiement automatique, mais ne configure pas de disque persistant.
5. Cliquez **Apply / Create** — le premier déploiement prend quelques minutes.
6. En haut du service, Render affiche son adresse publique `.onrender.com`.

> **Sans Blueprint ?** **New + → Web Service** → dépôt `Fofana666/Projet` →
> *Branch* `main`, *Build* `npm install`, *Start* `npm start`, *Health Check Path* `/api/health`,
> *Environment* `NODE_VERSION = 20`. Ajoutez `GESTISTOCK_DATA_DIR = /var/data` uniquement après
> avoir créé le disque correspondant.

### Publier une mise à jour de ce dépôt
Le Blueprint (`render.yaml`) suit **`main`** avec `autoDeploy: true`. Les changements d'une
branche de travail ne sont pas publiés directement par cette configuration : poussez la branche,
ouvrez une pull request vers `main`, puis faites-la fusionner. Render redéploiera alors `main`.

> **Autre possibilité** : le dépôt contient un `Dockerfile`. Sur Render, Railway,
> Fly.io ou un serveur personnel, il suffit de monter un volume sur `/data`.

### 3. Variables d'environnement utiles (Render → Environment)

| Variable | Rôle | Exemple |
|---|---|---|
| `GESTISTOCK_DATA_DIR` | Où sont stockées les données (chemin du disque persistant) | `/var/data` |
| `PUBLIC_URL` | Adresse publique, utile pour les **photos envoyées sur WhatsApp** | `https://gestistock.onrender.com` |
| `OPENAI_API_KEY` | *Optionnel* : active l'assistant IA génératif (le moteur local marche sans) | `sk-…` |

### 4. Rendre les données persistantes
Le Blueprint actuel **ne crée pas de disque**. Pour conserver les données entre redéploiements :
1. Dans le service Render, vérifiez que votre plan permet un disque persistant.
2. Créez une sauvegarde depuis l'application et téléchargez-la avant de modifier la configuration.
3. Dans **Disks → Add Disk**, montez un disque sur `/var/data`.
4. Dans **Environment**, définissez `GESTISTOCK_DATA_DIR = /var/data`, puis enregistrez.
5. Après redémarrage, restaurez la sauvegarde dans l'application avant de reprendre les ventes.

Vérifiez ensuite que les comptes, produits et ventes sont présents et créez une nouvelle
sauvegarde. Ne supposez pas que le changement du chemin a migré les anciennes données.

### 5. Première ouverture
- Ouvrez l'URL fournie (`https://gestistock-xxxx.onrender.com`).
- Au **premier lancement**, l'écran **« Première installation »** s'affiche :
  nom du commerce, votre nom, **votre numéro WhatsApp**, **votre code PIN**.
  → c'est ce code qui protégera toutes les corrections du logiciel.
- Installez ensuite l'application sur le téléphone : **Sécurité → Installation**
  (ou, sur Android : menu du navigateur → « Installer l'application » ; sur iPhone :
  Partager → « Sur l'écran d'accueil »). L'icône GestiStock apparaît sur l'écran d'accueil.
- **Activez la sécurité** : voir [SECURITE.md](SECURITE.md) (mot de passe, 2FA, sauvegarde).

> Sur l'offre gratuite, le service peut s'endormir après une période sans visite. Les limites,
> tarifs et options de disque de Render évoluent : vérifiez les conditions actuelles avant de
> choisir un plan pour une boutique en activité.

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
| **Stock → Transferts inter-boutiques** | brouillon sans changement de stock, puis sortie à l'expédition et entrée à réception |
| Réception partielle d'un transfert | le reliquat reste « En transit » ; dommages/manquants sont consignés |

## Sauvegardes (à ne pas négliger)

- **Paramètres → Sauvegardes → Créer une sauvegarde** : une copie datée est écrite dans
  `data/backups/`. Téléchargez-la aussi (export JSON) et gardez-la sur une clé ou un
  nuage personnel.
- Sur un hébergeur **sans disque persistant**, faites cet export **chaque semaine** :
  c'est votre seule protection contre la remise à zéro du service.
