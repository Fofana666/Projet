# 💬 Brancher l'API WhatsApp Business (Cloud API)

GestiStock peut envoyer **automatiquement** les alertes sur le WhatsApp du propriétaire,
avec la photo de l'article, sans aucun geste manuel.

> Sans API, l'application utilise le mode **lien wa.me** (gratuit) : le message est
> préparé et envoyé d'un appui. Les deux modes coexistent.

---

## 1. Créer l'application Meta (10 minutes)

1. Allez sur **https://developers.facebook.com/apps** → *Créer une application*.
2. Type : **Entreprise (Business)** → donnez un nom (ex. « GestiStock Awa »).
3. Dans le tableau de bord : **Ajouter des produits** → **WhatsApp** → *Configurer*.
4. Meta vous donne immédiatement un **numéro de test** avec 5 destinataires autorisés
   (ajoutez-y votre numéro personnel pour tester sans frais).

## 2. Récupérer les deux valeurs

Dans **WhatsApp → API Setup** (ou *Configuration de l'API*) :

| Élément | Où le trouver | Où le coller dans GestiStock |
|---|---|---|
| **Phone number ID** | ligne du numéro, colonne *ID* | Paramètres → API WhatsApp → *Phone number ID* |
| **Jeton d'accès** | bouton *Generate token* | Paramètres → API WhatsApp → *Jeton d'accès permanent* |

⚠️ Le jeton affiché par défaut expire en 24 h. Pour un usage durable :
**Paramètres de l'application → Utilisateurs système → Ajouter** (rôle *Admin*) →
*Générer un jeton* → sélectionnez `whatsapp_business_messaging` et
`whatsapp_business_management` → copiez le jeton **permanent**.

## 3. Activer dans GestiStock

**Paramètres → Alertes WhatsApp / SMS → API WhatsApp Business** :

1. *Mode d'envoi WhatsApp* → **Cloud API (automatique)**.
2. Collez le **Phone number ID** et le **jeton**.
3. Choisissez un **jeton de vérification** (ex. `gestistock-2026`) — il servira au webhook.
4. Cliquez **Enregistrer l'API**, puis **🔌 Tester la connexion** :
   vous devez voir le numéro et le nom vérifié du compte.
5. Cliquez **💬 Envoyer un message test** : le message arrive sur le WhatsApp du propriétaire.

## 4. Webhook (accusés de livraison et réponses)

Dans **Meta → WhatsApp → Configuration → Webhook** :

- **URL de rappel** : `https://votre-domaine.com/api/whatsapp/webhook`
  (l'URL exacte est affichée dans GestiStock, avec un bouton *Copier*).
- **Jeton de vérification** : le même que celui saisi dans GestiStock.
- Abonnez-vous au champ **messages** (accusés `sent / delivered / read / failed`
  et messages entrants du propriétaire).
- *App Secret* (optionnel mais conseillé) : copiez-le depuis
  **Paramètres de l'application → Général** pour que GestiStock vérifie la signature
  `X-Hub-Signature-256` de chaque appel.

> Le webhook doit être **accessible publiquement en HTTPS**. En local, utilisez un tunnel
> (Cloudflare Tunnel, ngrok…) puis renseignez `PUBLIC_URL` :

```bash
PUBLIC_URL=https://mon-tunnel.exemple.com npm start
```

`PUBLIC_URL` sert aussi à construire l'URL des photos envoyées à WhatsApp.

## 5. La fenêtre de 24 heures (important)

WhatsApp n'autorise l'envoi libre qu'**après un message du destinataire dans les 24 h**.
Deux solutions :

| Situation | Solution dans GestiStock |
|---|---|
| Le propriétaire a écrit au numéro (ou a répondu « bonjour ») dans les 24 h | *Utiliser le modèle approuvé* = **désactivé** → texte + photo |
| Aucune conversation récente | *Utiliser le modèle approuvé* = **activé** + nom du modèle |

Créer un modèle : **Meta → WhatsApp → Modèles de message → Créer**.
Exemple conseillé (catégorie *Utilitaire*, langue *Français*) :

```
Alerte {{1}}
Boutique : {{1}}
Date : {{2}}
{{3}}
```

Puis dans GestiStock : nom du modèle (`alerte_vente`) + langue (`fr`).
Les variables envoyées sont : boutique, date/heure complète, résumé de l'événement.

## 6. Ce que contient chaque alerte

Exemple réel reçu sur WhatsApp (vente de 2 sacs de riz) :

```
🧾 NOUVELLE VENTE — Vente VT-0040 — 30 000 FCFA
🏪 Boutique Awa (Boutique Awa — Cocody)
🗓️ mardi 08 décembre 2026
🕒 14:32
👤 Caissier : Koffi

📋 DÉTAIL :
• Sac de riz 25 kg
   Quantité : 2 sac
   Prix unitaire : 15 000 FCFA
   Sous-total : 30 000 FCFA
   Stock restant : 8 sac

💰 TOTAL : 30 000 FCFA
💵 Payé : 30 000 FCFA
💳 Paiement : espèces
🧾 Reçu : VT-0040
```

Pour une **rupture de stock** :

```
🚫 RUPTURE DE STOCK — Thon Petit Navire
🗓️ mardi 08 décembre 2026   🕒 14:35
📋 DÉTAIL :
• Thon Petit Navire
   Quantité : 0 boîte
   Prix unitaire : 1 100 FCFA
   Stock : ❌ RUPTURE (0 disponible)
```

La **photo de l'article** part avec la légende si elle est renseignée
(fichier → *Photo de l'article*, ou URL https). Elle est compressée automatiquement
(900 px, JPEG) puis servie par `/api/public/product-image/<id>.png`.

## 7. Dépannage

| Message d'erreur | Cause | Solution |
|---|---|---|
| `API WhatsApp non configurée` | Phone number ID ou jeton manquant | Remplir les deux champs, puis *Enregistrer* |
| `WhatsApp : (#131030) Recipient phone number not in allowed list` | numéro de test Meta | Ajouter le destinataire dans *API Setup → To* |
| `(#190) Invalid OAuth access token` | jeton expiré (24 h) | Générer un **jeton permanent** |
| `(#132000) Number of parameters does not match` | modèle mal configuré | Le modèle doit avoir 3 variables `{{1}} {{2}} {{3}}` |
| `(#130472) message outside 24h window` | hors fenêtre | Activer le **modèle approuvé** |
| Webhook `403` | jeton de vérification différent | Mettre le même des deux côtés |
| Webhook `401` | App Secret incorrect | Vider le champ ou recopier le secret |

Les échecs restent visibles dans **Paramètres → Journal d'envoi** (statut *échec* +
message d'erreur), avec un bouton **Renvoyer** ou **📤 Tout envoyer**.

## 8. Coût

Meta facture par **conversation** (≈ 0,03 à 0,08 USD selon le pays), et non par message.
Avec un modèle *Utilitaire* et un seul destinataire, un commerce dépense en général
quelques centaines de francs CFA par mois. Le mode lien `wa.me` reste **gratuit**.
