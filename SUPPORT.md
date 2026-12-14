# Support client et isolation multi-entreprise

## État et modèle de sécurité

GestiStock conserve actuellement une base et des réglages par instance. Les boutiques créées dans l’application sont des succursales d’une même entreprise; elles ne constituent pas des entreprises isolées. Le modèle sûr pour plusieurs entreprises est donc **un service Render et un disque persistant distincts par entreprise**, reliés à un centre de support séparé.

Le `render.yaml` par défaut reste volontairement gratuit et **n’a pas de disque persistant**. Ne l’utilisez pas pour stocker durablement des données réelles. Les deux blueprints payants sont opt-in :

- `render.support-hub.yaml` : centre d’assistance central;
- `render.client-template.yaml` : modèle à dupliquer et renommer pour chaque entreprise cliente.

Les blueprints demandent l’offre Render Starter et un disque persistant de 1 Go. Ils ne sont pas automatiquement appliqués par cette branche; choisir ou appliquer ces configurations peut entraîner des frais récurrents. Vérifiez les tarifs Render et approuvez-les avant de les activer.

## Centre d’assistance

1. Créez le service du centre depuis `render.support-hub.yaml`, ou configurez un service isolé équivalent avec un disque monté sur `/var/data`.
2. Dans Render → service du hub → **Environment**, définissez `GESTISTOCK_SUPPORT_SECRET` avec un secret aléatoire d’au moins 32 octets. Exemple local pour le générer :

   ```bash
   openssl rand -hex 32
   ```

   Ajoutez le résultat directement dans Render. Ne le mettez ni dans GitHub, ni dans un ticket, ni dans la conversation.
3. Ouvrez `https://<adresse-du-hub>/support-admin.html`, connectez-vous avec ce secret, puis ouvrez **Installations clientes**.
4. Créez une installation par entreprise. Le portail affiche une seule fois son identifiant et son jeton d’envoi; copiez-les dans les variables Render du service client. Le hub ne conserve que l’empreinte SHA-256 du jeton. Vous pouvez le renouveler ou désactiver l’installation.

Le portail de support ne peut lire que les tickets, réponses, notes internes et diagnostics autorisés. Il n’expose ni ventes, ni stock, ni comptes, ni mots de passe.

## Créer une instance cliente isolée

Pour chaque nouvelle entreprise :

1. Dupliquez `render.client-template.yaml` dans Render et remplacez `name` par un nom unique.
2. Ajoutez au service son `GESTISTOCK_TENANT_ID`, `GESTISTOCK_SUPPORT_HUB_URL` et `GESTISTOCK_SUPPORT_TENANT_TOKEN` copiés depuis le centre de support.
3. Gardez `GESTISTOCK_DATA_DIR=/var/data` et créez un disque persistant propre à ce service. **Ne partagez jamais un disque entre entreprises.**
4. Configurez le compte propriétaire de cette entreprise depuis l’écran de première installation.

Au démarrage, l’application associe le fichier de données à `GESTISTOCK_TENANT_ID`. En mode strict, une barrière serveur revalide cette association sur **chaque requête `/api`**; si un disque appartenant à une autre entreprise est monté par erreur, toutes les lectures et écritures API sont refusées (HTTP 503) avant d’atteindre les routes métier.

Cette isolation est volontairement **mono-entreprise par service/disque**. Le dépôt n’implémente pas un mode SaaS partagé avec `companyId` filtré dans chaque requête SQL/collection; ne regroupez pas plusieurs entreprises dans une même instance ou un même disque.

Les demandes de support sont transmises au hub par le serveur, avec un jeton propre à l’installation. Le client peut ensuite consulter ses propres tickets et réponses. Les diagnostics sont limités à la version, la page (sans paramètres d’URL), le navigateur, la langue, le fuseau horaire et l’état réseau/service worker. Les PIN, mots de passe, jetons et clés API sont exclus ou masqués côté serveur. Aucun fichier, journal complet, donnée de caisse ou adresse IP n’est joint.

## Instance Render existante

Avant de déplacer l’instance existante vers `/var/data`, sauvegardez et copiez ses données vers le disque persistant; changer uniquement `GESTISTOCK_DATA_DIR` ferait démarrer l’application sur une base vide. Le service actuel peut également devoir changer d’offre pour accepter un disque. Cette migration n’est pas effectuée automatiquement par le code.

## Fonctionnement des tickets

- Les clients connectés peuvent signaler un problème depuis **Aide & support** et suivre leurs demandes.
- Le portail d’administration est protégé par un secret d’environnement; sa session temporaire est stockée en `sessionStorage` et expire après 8 heures.
- Une réponse de l’équipe est visible au client; une note interne ne l’est pas.
- Les tickets locaux restent dans l’instance si aucun hub n’est configuré. Avec `GESTISTOCK_SUPPORT_HUB_URL` et `GESTISTOCK_SUPPORT_TENANT_TOKEN`, ils sont transmis au centre centralisé.
- Exporter les données de boutique ne copie pas les tickets ni les jetons d’installation.
