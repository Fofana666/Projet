# 📖 Guide rapide — GestiStock

## 1. Installer (une seule fois)
```bash
npm install
```
Puis à chaque utilisation :
```bash
npm start
```
Ouvrez **http://localhost:3000** sur l'appareil de la caisse et sur votre téléphone.

## 2. Se connecter
Choisissez votre nom sur l'écran d'accueil, puis tapez votre code PIN.
- Propriétaire de démo : **Awa / 1234**
- Caissier de démo : **Koffi / 1111**
- Magasinier de démo : **Fatou / 2222**

## 3. Créer sa vraie boutique
```bash
node server/seed.js --empty
```
Rechargez la page : l'assistant vous demande le nom de la boutique, votre nom et un
code PIN de propriétaire (4 à 8 chiffres).

## 4. Premiers pas recommandés
1. **Paramètres → Ma boutique** : nom, adresse, téléphone, monnaie.
2. **Produits & stock → Nouveau produit** : nom, prix de vente, prix d'achat, stock
   initial, seuil d'alerte (le nombre en dessous duquel vous voulez être prévenu).
3. **Paramètres → Équipe & accès → Ajouter** : créez le compte du caissier.
4. **Paramètres → Alertes & notifications** : cochez ce que vous voulez recevoir.

## 5. Encaisser une vente (caissier)
1. Onglet **Caisse**.
2. Appuyez sur un produit (ou tapez son nom / scannez son code-barres).
3. Ajustez les quantités avec **+ / −** dans le panier.
4. Choisissez le mode de paiement (espèces, mobile money, carte, crédit).
5. Saisissez le montant reçu : le **rendu** s'affiche automatiquement.
6. **Encaisser** → le reçu s'ouvre (imprimer / télécharger).

👉 Le propriétaire reçoit **immédiatement** la notification. Le stock baisse seul.

## 6. Vendre à crédit
1. Dans la caisse, choisissez **Crédit** (ou saisissez un montant reçu partiel).
2. Sélectionnez le client (bouton **Client** ou liste déroulante ; « ➕ Nouveau client… »).
3. Encaissez. Une notification « crédit » part vers le propriétaire.

**Encaisser un règlement** : onglet **Clients & crédits** → bouton **Régler** →
montant reçu → le plus ancien crédit est soldé en premier.

## 7. Recevoir de la marchandise (magasinier)
**Achats / Réception → Nouvelle réception** : choisissez le fournisseur, ajoutez les
produits avec les quantités et les prix d'achat, puis enregistrez.
Le stock augmente et les prix d'achat sont mis à jour.

## 8. Inventaire
**Produits & stock → Inventaire** : saisissez les quantités réellement comptées.
Seuls les écarts sont enregistrés, avec votre nom et l'heure.

## 9. Être alerté d'une rupture
Chaque produit a un **seuil d'alerte** (ou utilise le seuil global des Paramètres).
Dès que le stock passe en dessous, une alerte `Stock bas` est créée ; à zéro, une alerte
`Rupture`. Les deux apparaissent dans **Notifications** et sur le tableau de bord.

## 10. Fin de journée
**Tableau de bord** : total du jour, comparaison avec hier, encaissements réels.
**Rapports** → période 1 / 7 / 30 / 90 jours → **Imprimer** ou **Export CSV**.
**Paramètres → Sauvegardes → Créer une sauvegarde** (à faire chaque semaine).

## Rôles et droits
| Action | Propriétaire | Caissier | Magasinier |
|---|---|---|---|
| Encaisser | ✅ | ✅ | — |
| Voir toutes les ventes | ✅ | jour même + les siennes | — |
| Annuler une vente | ✅ | ✅ (PIN propriétaire si activé) | — |
| Gérer produits & stock | ✅ | voir seulement | ✅ |
| Réception / inventaire | ✅ | — | ✅ |
| Rapports & marges | ✅ | ventes du jour | stock |
| Clients & crédits | ✅ | ✅ | — |
| Paramètres & équipe | ✅ | — | — |

## Bonnes pratiques
- Le propriétaire garde l'application ouverte sur son téléphone (indicateur **Direct** vert).
- Un **PIN par personne** : ainsi chaque vente est attribuée à son caissier.
- Activez « code propriétaire pour annuler » pour éviter les effacements de ventes.
- Vérifiez la **valeur du stock** une fois par semaine : c'est de l'argent immobilisé.
