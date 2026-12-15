# Déployer GestiStock en ligne (accessible depuis téléphone et ordinateur)

Ce guide sert à mettre l'application **sur Internet**, pour l'ouvrir depuis n'importe où
(4G, autre Wi-Fi…) et l'installer sur le téléphone du propriétaire.

Deux chemins possibles :

- **A. Hébergement Render avec disque persistant** — le plus simple, pas besoin de laisser un
  ordinateur allumé. Compter 10 à 15 minutes la première fois. Le Blueprint utilise le plan
  **Starter payant** et un disque de **1 Go** ; vérifiez les tarifs actuels dans Render avant d'appliquer.
- **B. Votre propre ordinateur + tunnel** — aucune carte bancaire, mais l'ordinateur
  doit rester allumé pendant les heures d'ouverture.

> ⚠️ **Si vous avez déjà utilisé l'application sur Render** : l'ancienne configuration stockait
> les données dans `/opt/render/project/src/data`. Le nouveau disque est monté sur `/var/data` ;
> il est vide au départ et ne récupère pas automatiquement les données de l'ancien emplacement.
> S'il y a des comptes, produits ou réglages à conserver, faites une **copie complète de `db.json`**
> avant de changer le stockage (voir section A.4). L'export JSON de l'interface n'est pas une
> sauvegarde complète restaurable : il retire les secrets et il n'existe pas d'import dans l'interface.

---

## A. Render (recommandé)

### 1. Préparer le dépôt
Le dépôt contient déjà `render.yaml`, il n'y a rien à modifier.

### 2. Créer le service (2 minutes, sans rien taper)
1. Créez un compte sur <https://render.com> → **Get Started** → **GitHub**
   (autorisez Render à voir le dépôt `Fofana666/Projet`).
2. Tableau de bord → **New +** → **Blueprint**.
3. Choisissez le dépôt **`Fofana666/Projet`**.
4. Render lit `render.yaml` et propose le service **gestistock** sur la branche **`main`** :
   plan **Starter**, disque **`gestistock-data` de 1 Go**, monté sur **`/var/data`**, et
   redéploiement automatique après une mise à jour de `main`.
5. Vérifiez le coût affiché, puis cliquez **Apply / Create** — le premier déploiement prend quelques minutes.
6. En haut du service, Render affiche son adresse publique `.onrender.com`.

> **Sans Blueprint ?** **New + → Web Service** → dépôt `Fofana666/Projet` →
> *Branch* `main`, *Build* `npm install`, *Start* `npm start`, *Health Check Path* `/api/health`,
> *Environment* `NODE_VERSION = 20`. Choisissez **Starter**, ajoutez un disque de 1 Go monté sur
> `/var/data`, puis définissez `GESTISTOCK_DATA_DIR = /var/data`. Ne changez pas ce chemin après
> avoir commencé à utiliser le disque.

### Publier une mise à jour de ce dépôt
Le Blueprint (`render.yaml`) suit **`main`** avec `autoDeploy: true`. Les changements d'une
branche de travail ne sont pas publiés directement par cette configuration : poussez la branche,
ouvrez une pull request vers `main`, puis faites-la fusionner. Vérifiez dans Render que le plan et
le disque sont bien appliqués ; si le service a été créé manuellement et n'est pas lié au Blueprint,
configurez-les directement dans le tableau de bord (voir section A.4).

Les applications déjà installées sur téléphone ou ordinateur se mettent à jour automatiquement
à la prochaine ouverture avec Internet, ou pendant l’utilisation. Une vérification est aussi
possible dans **Paramètres → Vérifier les mises à jour**. Aucun téléchargement ni réinstallation
n’est nécessaire ; les comptes, les ventes et les réglages restent sur le serveur. Une fois cette version active, une vente non
validée dans un panier ouvert n’est pas interrompue automatiquement. Si une ancienne version
reste affichée, fermez puis rouvrez l’application ou rechargez la page une fois. La version
publiée est visible dans les paramètres et sur `/api/health`.

> **Autre possibilité** : le dépôt contient un `Dockerfile`. Sur Render, Railway,
> Fly.io ou un serveur personnel, il suffit de monter un volume sur `/data`.

### 3. Variables d'environnement utiles (Render → Environment)

| Variable | Rôle | Exemple |
|---|---|---|
| `GESTISTOCK_DATA_DIR` | Où sont stockées les données (chemin du disque persistant) | `/var/data` |
| `GESTISTOCK_STORAGE` | Optionnel : `supabase` pour activer PostgreSQL ; défaut : fichier | `supabase` |
| `SUPABASE_URL` | URL publique du projet Supabase, côté serveur | `https://avrjcjdmvwgakfzlfqhq.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Clé secrète côté serveur uniquement ; ne pas commiter ni partager | À saisir dans Render |
| `GESTISTOCK_INSTANCE_ID` | Identifiant de l’instance GestiStock dans le projet partagé | `primary` |
| `PUBLIC_URL` | Adresse publique, utile pour les **photos envoyées sur WhatsApp** | `https://gestistock.onrender.com` |
| `GESTISTOCK_SOURCE_URL` | *Optionnel* : lien HTTPS vers le dépôt affiché uniquement dans l’espace développeur privé | `https://github.com/Fofana666/Projet` |
| `OPENAI_API_KEY` | *Optionnel* : active l'assistant IA génératif (le moteur local marche sans) | `sk-…` |
| `GESTISTOCK_BILLING_*` | *Optionnel* : abonnement GestiStock encaissé par l’éditeur (prix, clés Stripe/Mollie/Paystack, `GESTISTOCK_BILLING=1`) — détail dans [ABONNEMENT.md](ABONNEMENT.md) | `GESTISTOCK_BILLING=1` |
| `GESTISTOCK_EDITOR_KEY` | *Optionnel* : clé secrète du **concepteur** (16 caractères minimum) pour accorder des périodes d’essai depuis `/developpeur` ou `npm run trial:code -- --days 30`. Même clé sur toutes les instances qui doivent accepter les codes. Sans elle, la console concepteur est désactivée | secret aléatoire, jamais dans Git |

### 4. Rendre les données persistantes (service existant ou nouveau)

- **Nouveau service via le Blueprint :** le disque est déclaré dans `render.yaml`. Vérifiez dans
  Render que le service est sur **Starter**, que **Disks** affiche un disque de **1 Go** monté sur
  `/var/data` et que **Environment** contient `GESTISTOCK_DATA_DIR=/var/data`.
- **Service existant créé manuellement :** vérifiez d'abord si un disque existe déjà. Si aucun
  disque n'est monté sur `/var/data`, passez sur **Starter** et ajoutez-le dans **Disks** ; puis
  définissez `GESTISTOCK_DATA_DIR=/var/data` dans **Environment**. Si le service est lié au
  Blueprint, vérifiez que ses modifications d'infrastructure ont bien été appliquées.
- **Migration depuis l'ancien chemin :** si vous avez créé des comptes, produits ou réglages à
  garder, faites une copie privée et complète de `/opt/render/project/src/data/db.json` avant
  de changer le stockage. Utilisez un accès administrateur au service (par exemple le Shell Render)
  et un stockage privé hors de l'instance. Le fichier contient des secrets : ne le publiez pas et
  ne le partagez pas dans un chat. Après le changement, si le nouveau disque est vide, arrêtez
  l'application avant de copier la sauvegarde complète vers `/var/data/db.json` ; si vous utilisez
  le Shell du service, évitez toute écriture et redémarrez immédiatement après la copie. Ne remplacez
  pas un disque déjà utilisé par une copie ancienne. Si aucune donnée n'existe à conserver, la
  première ouverture affichera simplement l'installation.
- **Vérification :** dans l'application, **Paramètres → Sauvegardes → Voir les sauvegardes** doit
  afficher `/var/data`. Vérifiez les comptes et produits attendus, puis créez une sauvegarde sur le
  nouveau disque. Un redéploiement doit conserver les données du disque ; il ne conserve pas le
  stockage éphémère d'une ancienne instance.

### 4 bis. Option : stockage Supabase

Le projet existant `revision-infas-fofana` contient les tables privées GestiStock isolées.
Le mode fichier reste actif par défaut ; pour activer Supabase, renseignez les variables ci-dessus
et consultez [SUPABASE.md](SUPABASE.md) (migration, import initial, vérification et sécurité).
La clé ne doit jamais être ajoutée au dépôt ou au navigateur.

### 5. Première ouverture
- Ouvrez l'URL fournie (`https://gestistock-xxxx.onrender.com`).
- Au **premier lancement**, l'écran **« Première installation »** s'affiche :
  nom du commerce, votre nom, **votre numéro WhatsApp**, **votre code PIN**.
  → c'est ce code qui protégera toutes les corrections du logiciel.
- Installez ensuite l'application sur le téléphone : **Sécurité → Installation**
  (ou, sur Android : menu du navigateur → « Installer l'application » ; sur iPhone :
  Partager → « Sur l'écran d'accueil »). L'icône GestiStock apparaît sur l'écran d'accueil.
- **Activez la sécurité** : voir [SECURITE.md](SECURITE.md) (mot de passe, 2FA, sauvegarde).

> Le Blueprint sélectionne Starter, un plan payant ; le disque peut aussi être facturé.
> L'offre gratuite peut convenir à un essai sans données importantes, mais elle ne remplace pas
> le disque persistant de cette configuration. Vérifiez les tarifs actuels dans Render.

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
| **Paramètres → Sauvegardes → Voir les sauvegardes** | dossier des données : `/var/data` |
| **Paramètres → Envoyer un message test** | message reçu sur votre WhatsApp |
| **Sécurité → Installation** | bouton d'installation + procédure |
| Modifier un prix en tant que caissier | demande du **code propriétaire** |
| **Sécurité → Journal** | la correction apparaît avec votre nom |
| **Stock → Transferts inter-boutiques** | brouillon sans changement de stock, puis sortie à l'expédition et entrée à réception |
| Réception partielle d'un transfert | le reliquat reste « En transit » ; dommages/manquants sont consignés |

## Sauvegardes (à ne pas négliger)

- **Paramètres → Sauvegardes → Créer une sauvegarde** : sur Render, une copie datée est écrite
  dans `/var/data/backups/`, sur le même disque. Elle reste disponible après un redéploiement,
  mais ne protège pas contre la suppression ou la panne de ce disque.
- **Sécurité → Règles → Sauvegarde automatique (heures)** : `24` crée une copie chaque jour ;
  `0` désactive cette option. Gardez aussi une copie complète hors de Render dans un stockage privé.
- **Exporter toutes les données** produit un export sans secrets (utile à conserver hors ligne),
  mais il ne remplace pas une copie complète de `db.json` et ne peut pas être réimporté depuis
  l'interface actuelle.
