# Expérimentation Cloudflare Workers + D1 (local uniquement)

Cette intégration est un prototype de portage, autorisé pour le code et les tests locaux. **Aucun compte, Worker ou D1 distant n’a été créé et aucun déploiement n’a été effectué.** Ne lancez pas `wrangler d1 create`, `wrangler login`, une migration `--remote` ou `wrangler deploy` sans une autorisation distincte.

## Essayer en local

```sh
npm install
npm run cf:d1:migrate:local
npm run cf:dev -- --ip 0.0.0.0 --port 8787
```

Wrangler utilise sa base D1 locale, conservée dans `.wrangler/` (ignoré par Git). L’application de test est accessible sur `http://localhost:8787`. `data/db.json` n’est ni importé ni modifié par cette expérience.

Commandes de vérification :

```sh
npm test
npm run cf:deploy:dry-run
```

`cf:deploy:dry-run` ne fait que construire/valider le bundle et s’arrête avant toute mise en ligne. Il ne crée aucune ressource distante.

## Adaptation technique

- Les ressources statiques proviennent du binding `ASSETS`.
- Les routes `/api/*` et `/r/*` passent par Express, intégré au runtime Worker via un Durable Object singleton et l’adaptateur HTTP Node de Cloudflare.
- Le dépôt conserve l’interface synchronisée sur un objet JavaScript pour limiter la portée de la migration. D1 contient un instantané JSON UTF-8, découpé en lignes de 256 KiB; la taille maximale configurée est de 8 MiB.
- Les sauvegardes manuelles/automatiques sont stockées séparément dans D1 et limitées aux 10 plus récentes. La restauration remplace l’état principal après validation des morceaux.
- Les tâches périodiques passent par l’alarme du Durable Object (intervalle de 30 minutes), pas par `setInterval` côté Worker.
- `wrangler.jsonc` contient volontairement un `database_id` nul de remplacement. Il faut une vraie ressource et son identifiant avant toute configuration distante; ils n’existent pas dans ce dépôt.

## Limites et réserves

- Ce n’est **pas une validation de production**. Les tests ont été exécutés uniquement avec Wrangler local; le comportement, la charge, les quotas, les frais éventuels et les conditions applicables à une activité commerciale n’ont pas été validés sur Cloudflare.
- Workers Free a une limite CPU de 10 ms par invocation. GestiStock vérifie certains PIN/mots de passe avec `scryptSync`; le prototype conserve ces chemins synchrones. La durée mesurée localement n’est pas représentative du CPU Workers et une authentification pourrait dépasser la limite gratuite.
- Les flux SSE ont seulement été essayés localement jusqu’à l’événement initial; la stabilité de connexions réelles et leurs limites n’est pas démontrée.
- Le modèle conserve un état JSON complet en mémoire et réécrit cet état après les requêtes; ce n’est pas une stratégie de stockage relationnelle/scalable. Aucun mécanisme ne migre automatiquement le JSON existant vers D1.
- La configuration `workers.dev` n’a pas été évaluée pour une caisse en activité; ne pas considérer cette URL comme un choix de production approuvé.
