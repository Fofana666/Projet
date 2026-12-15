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

## Limites et sauvegardes

- Le stockage conserve le modèle JSON actuel de GestiStock (comptes, boutiques, stock, ventes, sessions, réglages, etc.) dans un document PostgreSQL ; ce n’est pas encore une migration relationnelle ni une synchronisation entre plusieurs serveurs.
- Limite configurée : **8 MiB** par état ou sauvegarde. Les 40 sauvegardes les plus récentes sont affichées ; les anciennes ne sont pas supprimées automatiquement.
- Les sauvegardes Supabase sont distinctes des sauvegardes locales et des exports JSON sans secrets. Le disque reste utile comme copie indépendante pendant la transition ; conservez aussi une sauvegarde privée hors de l’hébergeur.
- Le mode fichier reste le défaut si aucune configuration Supabase n’est présente. Cloudflare conserve son propre stockage D1 local, indépendant de cette intégration.
