# 🫆 Sécurité — le mode « protection maximale »

GestiStock est conçu pour un commerce où **le propriétaire seul décide** : les employés
vendent, consultent, reçoivent — ils ne corrigent rien. Ce document décrit chaque
protection, comment l'activer, et ce qu'elle empêche concrètement.

L'écran **Sécurité** du logiciel affiche une **note sur 100** et la liste de ce qu'il reste
à faire. L'objectif : **100 / 100**.

---

## 1. Les trois serrures de la connexion

| Serrure | Ce que c'est | Ce qu'elle empêche |
|---|---|---|
| 🔢 **Code PIN** | 4 à 8 chiffres, stocké **haché** (scrypt + sel), jamais en clair | l'accès occasionnel |
| 🔑 **Mot de passe** (propriétaire) | demandé **après** le code PIN | un code PIN deviné ou épié au-dessus de l'épaule |
| 🫆 **Double authentification (2FA)** | code à 6 chiffres qui change toutes les 30 s (Google Authenticator, Authy…) | un mot de passe volé, un téléphone prêté |

La connexion se fait donc en 2 ou 3 étapes selon ce qui est activé. Un code refusé ne
révèle jamais **lequel** des trois facteurs était faux.

### Activer la 2FA (2 minutes)
1. Installer **Google Authenticator** (gratuit) sur le téléphone du propriétaire.
2. **Sécurité → Mon compte → Double authentification → Activer**.
3. Scanner le QR code affiché (ou saisir la clé).
4. Taper le code à 6 chiffres → **la 2FA est active**.
5. **Noter les 8 codes de secours** sur papier : ils remplacent le téléphone s'il est perdu.

---

## 2. Le verrou propriétaire (le cœur de votre demande)

Un employé peut **toujours** : encaisser, consulter le stock, recevoir la marchandise…
Mais il ne peut **jamais** modifier le logiciel sans votre code :

| Action d'un employé | Sans votre code | Avec votre code |
|---|---|---|
| Créer / modifier un produit | ⛔ refusé | ✅ accepté + **tracé à votre nom** |
| Corriger une quantité en stock | ⛔ refusé | ✅ accepté + tracé |
| Réceptionner de la marchandise | ⛔ refusé | ✅ accepté + tracé |
| Annuler une vente | ⛔ refusé | ✅ accepté + tracé |
| Dépense au-dessus du plafond | ⛔ refusé | ✅ accepté + tracé |
| Voir marges, capital, dettes clients | ⛔ masqué | — |
| Consulter le journal, exporter, restaurer | ⛔ refusé | — |
| Vendre au-delà du stock connu | ⛔ bloqué | — |

**Déverrouillage temporaire** : au lieu de redonner le code à chaque ligne d'inventaire,
cochez « Rester déverrouillé quelques minutes » (10 par défaut, réglable). L'employé corrige
pendant ce délai, puis tout se **reverrouille automatiquement**. Chaque action reste tracée.

**Réglages** : *Sécurité → Règles* — activer/désactiver chaque protection, plafond de dépense,
durée de session, tentatives autorisées, durée du blocage, validité du déverrouillage,
longueur minimale du code.

---

## 3. Contre les tentatives d'intrusion

| Protection | Comportement |
|---|---|
| **Verrouillage de compte** | après 6 codes faux (réglable), le compte est bloqué 15 minutes |
| **Pare-feu** | 30 tentatives ratées depuis une adresse en 10 minutes → adresse bloquée 5 minutes |
| **Comptes séparés** | un compte bloqué ne bloque **pas** les autres : la caisse continue de fonctionner |
| **Sessions révocables** | chaque appareil a sa session ; vous pouvez **déconnecter à distance** un téléphone perdu |
| **Jeton lié au compte** | changer son code ou son mot de passe **ferme immédiatement** toutes les autres sessions |
| **Pas de mise en cache** | les réponses de l'API ne sont jamais stockées par le navigateur |

---

## 4. Journal inviolable

Chaque opération sensible est enregistrée : **qui, quand, quoi, avant → après, motif**.
Chaque ligne contient l'**empreinte SHA-256** de la précédente : modifier, effacer ou
réordonner une ligne **casse la chaîne**.

- Bouton **Vérifier l'intégrité** (Sécurité → Journal) : contrôle les 3 000 dernières entrées.
- Si la chaîne est cassée : alerte rouge + entrée `audit_tamper` enregistrée.
- **Export CSV** avec les empreintes : utilisable comme preuve.
- Aucun secret n'est jamais écrit dans le journal (ni code, ni mot de passe, ni clé API).

---

## 5. Données et sauvegardes

- **Export complet** (Sécurité → Règles → Exporter) : sans aucun secret (ni hachage, ni jeton,
  ni clé), mais il peut contenir des données commerciales ou personnelles à protéger. Cet export
  n'est pas une sauvegarde restaurable et l'interface ne propose pas d'import.
- **Sauvegarde automatique** : réglez le nombre d'heures (24 = une copie par jour).
  Les copies restent sur le même disque ; conservez aussi une copie complète hors de l'hébergeur.
- **Rappel** après 7 jours sans sauvegarde (notification dans l'application).
- **Restauration** : code du propriétaire obligatoire, action tracée ; le fichier doit se trouver
  dans le dossier de sauvegardes du service.
- Les codes PIN sont hachés en **scrypt** ; les sessions signées en **HMAC-SHA256**.

---

## 5 bis. Accès développeur temporaire (support)

L’espace n’est affiché nulle part dans l’application normale : ni sur la connexion, ni dans les menus, ni dans les Paramètres. Il possède deux adresses séparées : **`/developpeur/autorisation`** pour le propriétaire et **`/developpeur`** pour le développeur. Les adresses seules ne donnent aucun droit ; les API du support exigent une authentification. Le dépôt source et le diagnostic technique **en lecture seule** (version, stockage, sauvegardes, intégrité du journal et compteurs d’erreurs) ne sont pas exposés publiquement par l’application. Le diagnostic seul ne donne accès ni aux ventes, ni aux clients, ni aux paramètres sensibles, ni à la modification du commerce.

1. Le propriétaire ouvre **`/developpeur/autorisation`** sur l’instance et se connecte avec son compte. Il choisit **Créer un code d’accès** et confirme avec son PIN.
2. Choisissez **Diagnostic technique uniquement** (par défaut) ou **Instance : consulter les données du commerce** si le problème le nécessite. Cette seconde option autorise uniquement la lecture des produits, ventes et clients ; aucune modification ni aucun secret n’est accessible. Le code est affiché une seule fois : il est valable **24 h**, utilisable **une fois**, puis ouvre une session de **15, 30, 60 ou 120 minutes à partir de son utilisation**. Transmettez-le en privé au développeur, séparément du lien.
3. Le développeur ouvre **`/developpeur`** sur la même instance et saisit le code. Il n’a pas besoin du PIN du client. L’ancien lien `/?support=1` reste compatible, mais n’est pas annoncé dans l’application.
4. Le propriétaire peut révoquer le code ou fermer la session immédiatement depuis son portail séparé. La création, l’utilisation, la révocation et les consultations du diagnostic ou des données autorisées sont tracées dans le journal. Il n’existe aucun compte développeur permanent ni code maître intégré.

Le lien source par défaut est le dépôt du projet. Un hébergeur peut le remplacer avec
`GESTISTOCK_SOURCE_URL` (URL HTTPS sans identifiants). Si le dépôt est privé, le développeur doit
également disposer d’un accès GitHub autorisé ; le code support ne donne pas cet accès.

---

## 5 ter. Périodes d’essai accordées par le concepteur

Seul le **concepteur** de GestiStock peut accorder une période d’essai, à qui il veut et
pour la durée qu’il choisit (1 à 3650 jours). Ni le propriétaire du commerce ni un
employé ne peuvent en accorder, et il n’existe **aucun réglage d’essai** dans
l’application du commerçant (l’ancien `subscriptionTrialDays` est supprimé et ignoré s’il
est renvoyé).

1. Le concepteur définit `GESTISTOCK_EDITOR_KEY` sur le serveur : secret d’au moins
   **16 caractères**, aléatoire, jamais dans Git. La **même clé** doit être présente sur
   l’instance qui émet le code et sur celle qui doit l’accepter (la signature est un
   HMAC-SHA256 partagé). Sans cette variable, la console concepteur est désactivée et
   l’émission comme la saisie de code sont refusées (403).
2. La console est réservée à l’adresse privée **`/developpeur`** (jamais liée depuis
   l’application). Le concepteur y saisit la clé une fois ; elle est **échangée contre un
   jeton de session de 120 minutes** (signé par la même clé) et n’est **jamais conservée**
   dans le navigateur (`sessionStorage` ne contient que le jeton court). La clé n’est pas
   demandée au propriétaire ni aux employés. L’émission est aussi possible en ligne de
   commande sur le serveur : `GESTISTOCK_EDITOR_KEY=… npm run trial:code -- --days 30`.
3. Chaque octroi produit un **code signé** `gse_…` contenant la durée choisie et une date
   de péremption (30 jours par défaut, `--ttl-days` / `codeTtlDays`). Toute altération de
   la charge est détectée par la signature (refus 400).
4. Le code est **à usage unique par installation** : une fois validé par le propriétaire,
   son identifiant est enregistré dans `db.subscription.trialGrants` et toute nouvelle
   tentative est refusée (409). Un usage ne consomme pas le code ; l’historique des
   octrois (50 derniers) reste consultable par le propriétaire.
5. Le code ne peut pas être saisi par un employé ni par le biais d’une invitation
   `developer` : `POST /api/subscription/trial/redeem` exige une session de propriétaire.
6. Limitations de débit : 5 échecs de clé par IP / 10 min, 8 échecs d’émission ou de
   saisie de code par IP / 10 min (blocage temporaire 429). Toute ouverture de session
   concepteur, émission et utilisation d’un code est inscrite au journal d’audit
   (`subscription_trial_session`, `subscription_trial_code_issued`,
   `subscription_trial_redeemed`), sans jamais y écrire la clé.
7. La période accordée ne crée aucun paiement : elle ouvre les menus jusqu’à
   `trialEndsAt`, puis l’application redevient bloquée (« Abonnement requis ») si aucun
   abonnement n’est payé. Un paiement ou un remboursement solde l’essai en cours.

---

## 6. Réseau et hébergement

- **HTTPS** est détecté automatiquement (en-tête `Strict-Transport-Security` ajouté).
  En local (`http://localhost` ou réseau Wi-Fi), il n'y a pas de chiffrement : ne saisissez
  pas votre mot de passe sur un Wi-Fi public.
- En-têtes envoyés : `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy`, `Cache-Control: no-store` sur l'API.
- Le jour où vous mettez l'application en ligne ([DEPLOIEMENT.md](DEPLOIEMENT.md)), l'hébergeur
  fournit HTTPS : la note passe automatiquement au maximum sur ce point.

---

## 7. Objectif 100 / 100 : la liste

| Point | Comment l'obtenir |
|---|---|
| Code du propriétaire solide | 6 chiffres sans suite logique (ex. `849271`), jamais `1234` |
| Mot de passe propriétaire | *Mon compte → Créer un mot de passe* (8 caractères + lettres + chiffres) |
| Double authentification | *Mon compte → Activer la 2FA* + codes de secours notés |
| Verrouillage employé | activé par défaut — ne le désactivez pas |
| Sessions courtes | 12 h maximum (8 h conseillé) |
| Anti-force brute | 6 tentatives |
| Sauvegarde < 7 jours | *Règles → Sauvegarder maintenant*, puis sauvegarde automatique 24 h |
| Codes de l'équipe solides | *Mon compte → Codes de l'équipe → Changer son code* |
| HTTPS | hébergement avec certificat (Render, Cloudflare, VPS) |

> ⚠️ **Les données de démonstration utilisent volontairement des codes faibles**
> (`1234`, `1111`, `2222`) : la note est donc basse au départ, et c'est normal.
> Changer les trois codes suffit à gagner les 15 points correspondants.

---

## 8. Ce qui reste hors de portée (honnêteté)

Aucun logiciel ne peut promettre une sécurité absolue. Ici :

- **Un serveur compromis** (accès physique au fichier `db.json`, compte administrateur volé)
  échappe à toute protection applicative : d'où les sauvegardes et le disque persistant.
- **Un code propriétaire dicté devant l'employé** reste connu de lui jusqu'au changement.
- **Le téléphone du propriétaire volé et déverrouillé** : la 2FA protège l'accès au logiciel,
  pas les notifications WhatsApp déjà reçues.
- **Phishing** : personne dans l'équipe ne doit saisir le code propriétaire sur un autre site.

Les protections ci-dessus couvrent les risques réels d'un petit commerce : code deviné,
employé qui « corrige » une caisse, téléphone prêté, vente effacée, données perdues.
