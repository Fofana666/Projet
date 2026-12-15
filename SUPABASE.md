# Supabase — stockage optionnel de GestiStock

## Projet et isolation

- Projet existant sélectionné : **`revision-infas-fofana`**, référence **`avrjcjdmvwgakfzlfqhq`**, région **`eu-west-1`**.
- URL de l’API : `https://avrjcjdmvwgakfzlfqhq.supabase.co`.
- Migration : `20261215105025_gestistock_storage.sql` (`gestistock_storage` sur le projet). Elle a été appliquée ; les tables `ri_*`, `sp_*` et les autres objets existants n’ont pas été modifiés.
- Tables privées, préfixées dans le schéma `public` : `gestistock_state` (état par instance) et `gestistock_backups` (sauvegardes par instance). La fonction `gestistock_save_state` vérifie les révisions pour éviter les écrasements concurrents.
- Les deux tables ont le **RLS activé** ; les rôles `anon` et `authenticated` n’ont aucun accès direct. La fonction est réservée à `service_role`. L’application ne donne aucune clé au navigateur et ne remplace pas les PIN, mots de passe ou sessions GestiStock par Supabase Auth.

## Activer sur Render

1. Ouvrez le service **gestistock** dans Render → **Environment**.
2. Ajoutez les variables suivantes (les clés sont des secrets côté serveur) :

   | Variable | Valeur |
   |---|---|
   | `GESTISTOCK_STORAGE` | `supabase` |
   | `SUPABASE_URL` | `https://avrjcjdmvwgakfzlfqhq.supabase.co` |
   | `SUPABASE_SERVICE_ROLE_KEY` | clé **service_role** du projet, saisie directement dans Render, jamais dans Git ni dans un chat |
   | `GESTISTOCK_INSTANCE_ID` | `primary` pour le service actuel ; identifiant différent pour un autre environnement indépendant |

   Une nouvelle clé **secret** (`sb_secret_…`) peut remplacer `SUPABASE_SERVICE_ROLE_KEY` sous le nom `SUPABASE_SECRET_KEY`. N’utilisez ni `anon`, ni `publishable`, ni une variable `VITE_*` / `PUBLIC_*`. Si `GESTISTOCK_STORAGE=file` est défini, le mode fichier prévaut, même si des clés sont présentes.
3. Déployez la version contenant l’intégration. Le Blueprint ne configure pas automatiquement de secret et reste en mode fichier si aucune variable Supabase n’est définie.
4. Vérifiez que `GET /api/health` renvoie `storage: "supabase"` et `ok: true`. Dans l’application, **Paramètres → Sauvegardes** doit afficher `Supabase (instance: primary)`. Vérifiez les comptes et produits attendus, puis créez une sauvegarde.
5. Conservez le disque Render et sa sauvegarde complète pendant la transition. Ne partagez pas `db.json` : il contient des secrets et hachages.

## Démarrage et migration des données existantes

- Si l’instance Supabase est vide, GestiStock importe automatiquement le fichier local **`db.json`** présent dans `GESTISTOCK_DATA_DIR` (sur Render : `/var/data/db.json`). L’import est refusé si le fichier est illisible. Le fichier local n’est pas modifié ni supprimé.
- Si l’instance Supabase contient déjà un état, celui-ci est utilisé ; le fichier local n’est pas réimporté ni écrasé. Les anciennes sauvegardes locales ne sont pas importées automatiquement : conservez-les séparément, et créez une nouvelle sauvegarde après activation.
- Pour démarrer volontairement avec une instance vide malgré un fichier local, définissez `GESTISTOCK_SUPABASE_IMPORT=0`. Ne l’utilisez pas si vous voulez conserver les données actuelles.
- Sans accès Supabase, GestiStock refuse de démarrer en mode `supabase` ; il ne bascule pas silencieusement vers une base vide. Une écriture dont la persistance n’est pas confirmée renvoie une erreur au lieu d’un succès.
- Une seule instance applicative doit écrire sur un même `GESTISTOCK_INSTANCE_ID`. Si plusieurs serveurs partagent le même identifiant, une écriture concurrente renvoie un conflit au lieu d’écraser les données. Utilisez des identifiants différents pour les environnements indépendants.

## Vérifier la connexion sans modifier les données

Après avoir défini les variables côté serveur :

```sh
npm run supabase:check
```

La commande lit uniquement l’état et les sauvegardes de l’instance. Elle ne crée pas de données, n’affiche pas la clé et renvoie un code d’erreur si les droits de lecture ou les tables sont manquants. Sur un poste local, vous pouvez exporter les variables dans le terminal ou utiliser `.env.example` comme référence ; ne commitez jamais le fichier `.env` réel.

## Miroir relationnel PostgreSQL (schéma `gestistock`)

En plus du document JSON, GestiStock recopie chaque enregistrement dans des **tables PostgreSQL
typées et indexées** du schéma privé `gestistock`, avec clés étrangères et vues de lecture.
C’est le volet « PostgreSQL relationnel » de la feuille de route (priorité 3).

- Migration : `supabase/migrations/20261215161500_gestistock_relational.sql` (à appliquer dans
  Supabase → SQL Editor, ou `supabase db push`). Elle crée le schéma `gestistock` avec 21 tables (dont `tenants` et `settings`) :
  `tenants`, `settings`, `stores`, `users`, `categories`, `suppliers`, `clients`, `products`,
  `variants`, `lots`, `sales`, `sale_items`, `payment_orders`, `returns`, `replenishments`,
  `transfers`, `expenses`, `movements`, `notifications`, `push_subscriptions` et `audit_log`,
  leurs index, les vues `v_sales_by_day`, `v_product_coverage`, `v_lots_expiring`, et active
  la **RLS** : aucun accès `anon`/`authenticated`, seul `service_role` (le serveur) lit et écrit.
- Alimentation : `server/supabase-relational.js` remplace le miroir de l’instance après chaque
  écriture confirmée du document (groupé, ~2 s, non bloquant) : 20 tables de données (plus
  `gestistock.tenants`, créée à la demande) reçoivent `instance_id` comme clé d’entreprise ;
  les lignes sont supprimées puis réinsérées dans l’ordre des clés étrangères.
  Désactivable avec `GESTISTOCK_RELATIONAL=0`.
- Aucun secret n’est recopié : ni hachages de PIN/mot de passe, ni jetons de session, ni clés
  prestataires. Les items de retours/réassort/transferts restent en JSONB dans leur table.
- Vérification : `GET /api/storage/relational` (propriétaire) donne l’état ; `POST /api/storage/relational/sync`
  force une synchronisation ; `GET /api/health` expose `relational.syncedAt` et l’éventuelle erreur.
  `relationalReport()` (module `server/supabase-relational.js`) compte les lignes côté PostgreSQL.
- Exemples de lecture SQL (avec la clé `service_role`, jamais dans le navigateur) :

```sql
select store_id, day, sales_count, revenue from gestistock.v_sales_by_day
 where instance_id = 'primary' order by day desc limit 30;

select name, stock, sold_30d, coverage_days from gestistock.v_product_coverage
 where instance_id = 'primary' and coverage_days is not null order by coverage_days limit 20;

select number, expires_at, days_left from gestistock.v_lots_expiring
 where instance_id = 'primary' and days_left <= 7 order by days_left;
```

- Le document JSON reste la **source de vérité** tant qu’un seul serveur écrit ; le miroir est là
  pour les rapports SQL, les sauvegardes relationnelles et la préparation d’un passage à
  plusieurs serveurs (transactions atomiques par table). Les sauvegardes GestiStock existantes
  (`gestistock_backups`) restent inchangées.

## Limites et sauvegardes

- Le stockage conserve le modèle JSON actuel de GestiStock (comptes, boutiques, stock, ventes, sessions, réglages, etc.) dans un document PostgreSQL ; le schéma relationnel `gestistock` en est le miroir, pas encore une source d’écriture concurrente ni une synchronisation entre plusieurs serveurs.
- Limite configurée : **8 MiB** par état ou sauvegarde. Les 40 sauvegardes les plus récentes sont affichées ; les anciennes ne sont pas supprimées automatiquement.
- Les sauvegardes Supabase sont distinctes des sauvegardes locales et des exports JSON sans secrets. Le disque reste utile comme copie indépendante pendant la transition ; conservez aussi une sauvegarde privée hors de l’hébergeur.
- Le mode fichier reste le défaut si aucune configuration Supabase n’est présente. Cloudflare conserve son propre stockage D1 local, indépendant de cette intégration.
