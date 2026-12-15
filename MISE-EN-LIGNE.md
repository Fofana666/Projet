# Mettre GestiStock en ligne pour de vrai (application réelle, données conservées)

Objectif : une adresse **fixe**, accessible depuis votre téléphone en 4G,
où vos vraies ventes, votre stock et vos réceptions sont **conservés**.

Cette version n'est **pas** la démonstration : c'est l'application complète
(comptes réels, code propriétaire, sauvegardes). La démo reste à part :
<https://fofana666.github.io/Projet/public/demo/>

---

## A. Render — recommandé (10 minutes, sans rien installer)

1. **Compte** : <https://render.com> → *Get Started* → **GitHub** →
   autoriser le dépôt **`Fofana666/Projet`**.
2. **Nouveau service** : tableau de bord → **New +** → **Blueprint** →
   choisir `Fofana666/Projet`. Render lit `render.yaml` et propose le service
   **gestistock**, plan **Starter payant**, avec un disque de **1 Go** monté sur `/var/data`.
   Vérifiez le coût affiché, puis cliquez **Apply**.
   *(Pas de Blueprint ? **New + → Web Service** → dépôt `Fofana666/Projet`,
   branche **`main`**, Build `npm install`, Start `npm start`; choisissez Starter et ajoutez
   le disque manuellement.)*
3. **Adresse** : au bout de 2 à 4 minutes, Render affiche
   `https://gestistock-xxxx.onrender.com` → **c'est votre site réel**.
   Ouvrez-le sur le téléphone, puis *Partager → Ajouter à l'écran d'accueil*.
4. **Première ouverture** : écran « Première installation » → nom du commerce,
   votre nom, numéro WhatsApp, **votre code PIN** → c'est prêt.
5. **Vérifier le disque** : dans Render, **Disks** doit afficher le disque monté sur `/var/data`,
   et **Environment** doit contenir `GESTISTOCK_DATA_DIR=/var/data`. Dans l'application,
   **Paramètres → Sauvegardes → Voir les sauvegardes** doit aussi afficher `/var/data`.
   Sans disque, un redéploiement peut effacer les données.

> **Service déjà créé avec l'ancienne configuration :** le chemin était
> `/opt/render/project/src/data`. Le nouveau disque est vide : il ne migre pas automatiquement
> l'ancienne base. Si des comptes, produits ou réglages existent, faites une copie privée et
> complète de `db.json` avant de changer le stockage, puis restaurez-la sur `/var/data/db.json`
> si le nouveau disque est vide, sans écriture concurrente de l'application. L'export JSON de
> l'interface retire les secrets et n'est pas une sauvegarde restaurable. Détails :
> [DEPLOIEMENT.md](DEPLOIEMENT.md), section A.4.

Variables utiles (Render → *Environment*) :

| Variable | Rôle | Exemple |
|---|---|---|
| `GESTISTOCK_DATA_DIR` | dossier des données (disque) | `/var/data` |
| `GESTISTOCK_STORAGE` | optionnel : stockage PostgreSQL Supabase (voir [SUPABASE.md](SUPABASE.md)) | `supabase` |
| `PUBLIC_URL` | adresse publique (liens de reçus WhatsApp) | `https://gestistock-xxxx.onrender.com` |
| `GESTISTOCK_SOURCE_URL` | *option* : dépôt HTTPS affiché uniquement dans l’espace développeur privé | `https://github.com/Fofana666/Projet` |
| `OPENAI_API_KEY` | *option* : assistant IA génératif | `sk-…` |
| `GESTISTOCK_BILLING_*` | *option* : abonnement GestiStock encaissé par l’éditeur (voir [ABONNEMENT.md](ABONNEMENT.md)) | `GESTISTOCK_BILLING=1` |
| `GESTISTOCK_EDITOR_KEY` | *option* : clé secrète du concepteur (16 caractères minimum) pour accorder des périodes d’essai (`/developpeur` → Espace concepteur, `npm run trial:code -- --days 30`) ; même clé sur les instances qui doivent accepter les codes | secret aléatoire, jamais dans Git |

---

## B. Coût et formule

- **Gratuit** : possible pour un essai sans données importantes, mais ce n'est pas le plan
  du Blueprint et il n'inclut pas de disque persistant pour cette configuration.
- **Starter (payant)** : plan sélectionné par le Blueprint, avec un disque de 1 Go pour
  conserver les données entre déploiements. Vérifiez dans Render le tarif actuel du service
  et du disque avant d'appliquer.

---

## C. Variante gratuite : votre ordinateur + tunnel

Aucune carte bancaire, mais l'ordinateur doit rester allumé pendant les heures
d'ouverture (voir `DEPLOIEMENT.md`, section B). Un tunnel gratuit change
d'adresse à chaque redémarrage : à éviter pour une boutique.

---

## D. Après la mise en ligne — 4 réflexes

1. **Sauvegardes** : Paramètres → *Sauvegardes* → créer une copie ; dans Sécurité → Règles,
   réglez la sauvegarde automatique sur 24 h. Les copies restent sur le même disque : conservez
   aussi une copie complète hors de Render dans un stockage privé. L'export JSON sans secrets
   n'est pas une sauvegarde restaurable.
2. **Équipe** : Paramètres → *Équipe* → créer un compte **gérant** (il encaisse
   et suit les ventes de sa boutique) et un compte **caissier**.
3. **Alertes** : Paramètres → *Alertes* → numéro WhatsApp du propriétaire pour
   être prévenu des ventes et des ruptures.
4. **Stock d'alerte / stock minimum** : Produits → chaque article a son seuil ;
   l'écran Intelligence signale ce qu'il faut racheter.

---

## E. Mettre à jour l'application plus tard

Les envois sur la branche `main` redéploient automatiquement le service
(`autoDeploy: true`). Avant chaque mise à jour : **créer une sauvegarde**
(Paramètres → Sauvegardes) et conserver une copie complète hors du service si nécessaire.
Après : vérifier que les comptes et produits sont toujours présents, puis faire une vente de test.
Les appareils déjà installés se mettent à jour automatiquement à la prochaine ouverture avec
Internet ; aucun téléchargement ni réinstallation n’est nécessaire. Pour une vérification
manuelle : **Paramètres → Vérifier les mises à jour**. Si nécessaire, fermez puis rouvrez
l’application une fois. La version publiée est visible dans les paramètres et sur `/api/health`.

---

## F. Vérifier que tout fonctionne (5 minutes)

| Test | Résultat attendu |
|---|---|
| Connexion propriétaire | tableau de bord avec vos chiffres du jour |
| Paramètres → Sauvegardes → Voir les sauvegardes | dossier des données : `/var/data` |
| Caisse → vendre 1 article | reçu affiché, bouton **Ticket 58 mm** |
| Achats / Réception → enregistrer | « Réception enregistrée », stock augmenté |
| Achats → produit absent de la liste | produit créé et ajouté à la réception |
| Ventes par caissier | une ligne par personne |
| Caisse en direct (téléphone en 4G) | la vente apparaît en quelques secondes |
