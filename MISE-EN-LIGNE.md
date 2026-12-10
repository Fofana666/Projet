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
   **gestistock** → **Apply**.
   *(Pas de Blueprint ? **New + → Web Service** → dépôt `Fofana666/Projet`,
   branche **`main`**, Build `npm install`, Start `npm start`.)*
3. **Adresse** : au bout de 2 à 4 minutes, Render affiche
   `https://gestistock-xxxx.onrender.com` → **c'est votre site réel**.
   Ouvrez-le sur le téléphone, puis *Partager → Ajouter à l'écran d'accueil*.
4. **Première ouverture** : écran « Première installation » → nom du commerce,
   votre nom, numéro WhatsApp, **votre code PIN** → c'est prêt.
5. **Conserver les données** (important) : Render → le service → **Disks** →
   *Add Disk* (1 Go), *Mount path* `/var/data` → puis **Environment** :
   `GESTISTOCK_DATA_DIR = /var/data` → **Save** (redéploiement automatique).
   Sans disque, un redéploiement repart de zéro.

Variables utiles (Render → *Environment*) :

| Variable | Rôle | Exemple |
|---|---|---|
| `GESTISTOCK_DATA_DIR` | dossier des données (disque) | `/var/data` |
| `PUBLIC_URL` | adresse publique (liens de reçus WhatsApp) | `https://gestistock-xxxx.onrender.com` |
| `OPENAI_API_KEY` | *option* : assistant IA génératif | `sk-…` |

---

## B. Coût et formule

- **Gratuit** : le service s'endort après 15 minutes sans visite ; la première
  ouverture du matin prend 30 à 60 secondes. Convient pour **essayer**.
- **Starter (~7 $/mois)** : jamais d'endormissement + disque persistant →
  **la formule à prendre pour une boutique qui ouvre tous les jours.**

---

## C. Variante gratuite : votre ordinateur + tunnel

Aucune carte bancaire, mais l'ordinateur doit rester allumé pendant les heures
d'ouverture (voir `DEPLOIEMENT.md`, section B). Un tunnel gratuit change
d'adresse à chaque redémarrage : à éviter pour une boutique.

---

## D. Après la mise en ligne — 4 réflexes

1. **Sauvegardes** : Paramètres → Données → *Sauvegardes* → exporter une fois
   par semaine (le fichier va dans vos e-mails / WhatsApp).
2. **Équipe** : Paramètres → *Équipe* → créer un compte **gérant** (il encaisse
   et suit les ventes de sa boutique) et un compte **caissier**.
3. **Alertes** : Paramètres → *Alertes* → numéro WhatsApp du propriétaire pour
   être prévenu des ventes et des ruptures.
4. **Stock d'alerte / stock minimum** : Produits → chaque article a son seuil ;
   l'écran Intelligence signale ce qu'il faut racheter.

---

## E. Mettre à jour l'application plus tard

Les envois sur la branche `main` redéploient automatiquement le service
(`autoDeploy: true`). Avant chaque mise à jour : **exporter une sauvegarde**
(Paramètres → Données). Après : ouvrir le site, vérifier une vente de test.

---

## F. Vérifier que tout fonctionne (5 minutes)

| Test | Résultat attendu |
|---|---|
| Connexion propriétaire | tableau de bord avec vos chiffres du jour |
| Caisse → vendre 1 article | reçu affiché, bouton **Ticket 58 mm** |
| Achats / Réception → enregistrer | « Réception enregistrée », stock augmenté |
| Achats → produit absent de la liste | produit créé et ajouté à la réception |
| Ventes par caissier | une ligne par personne |
| Caisse en direct (téléphone en 4G) | la vente apparaît en quelques secondes |
