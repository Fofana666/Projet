# Sources de données gratuites intégrées à GestiStock

GestiStock ne prétend pas aspirer « tous les sites gratuits » : il n'existe pas de catalogue universel, stable et complet. Nous avons intégré les deux sources ouvertes les plus adaptées à la fiche d'un produit de commerce : **catalogues par code-barres** et **prix observés**. La consultation est facultative, sans abonnement ni clé API ; le stock, les prévisions et la caisse continuent de fonctionner hors connexion.

## Dans l'application

Dans **Produits & stock** :

- cliquez sur le bouton **🌍** d'un produit qui a un code-barres pour consulter les données publiques ;
- ou ouvrez / créez une fiche produit puis cliquez sur **🌍** près du code-barres ;
- choisissez éventuellement un pays ISO à deux lettres (`CI`, `ES`, `FR`…), ou effacez-le pour élargir la recherche ;
- **« Compléter les champs vides »** ne reprend que le nom, la marque et le conditionnement ; il n'écrase rien et ne renseigne jamais prix de vente, coût d'achat ni stock.

### 1. Open Food Facts et ses bases sœurs — fiche produit

Une seule recherche universelle interroge le catalogue qui correspond au code :

| Base | Type de produits |
|---|---|
| [Open Food Facts](https://world.openfoodfacts.org/) | Aliments et boissons |
| [Open Beauty Facts](https://world.openbeautyfacts.org/) | Cosmétiques et hygiène |
| [Open Pet Food Facts](https://world.openpetfoodfacts.org/) | Aliments pour animaux |
| [Open Products Facts](https://world.openproductsfacts.org/) | Autres produits |

**Données possibles :** nom, marque, format/quantité, catégories, photo d'aperçu et, quand la fiche le contient, Nutri-Score, Éco-Score et ingrédients. Les champs disponibles varient selon le produit. Les fiches sont contributives : il faut vérifier les informations avant de les recopier.

- API de lecture gratuite, sans clé : [documentation officielle](https://openfoodfacts.github.io/openfoodfacts-server/api/) et [guide du code-barres universel](https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/tutorials/scanning-barcodes/).
- Données sous **ODbL / Database Contents License** ; les images sont sous **CC BY-SA**. L'image distante est montrée comme aperçu avec un lien vers la fiche source, mais n'est **pas copiée** dans le catalogue GestiStock.
- La documentation impose de respecter ses conditions, de s'identifier avec un User-Agent et de ménager ses quotas. Open Food Facts publie une limite de 15 consultations produit/minute/IP ; GestiStock plafonne ses appels réseau non mis en cache à 10/minute par source et met les réponses en cache.

### 2. Open Prices — prix constatés

[Open Prices](https://prices.openfoodfacts.org/) est une base participative de prix relevés sur des tickets et étiquettes. L'application recherche les derniers relevés du **même code-barres**, avec un filtre de pays facultatif, et affiche prix, devise, unité, date et lieu lorsqu'ils sont disponibles.

- Lecture via l'[API publique](https://prices.openfoodfacts.org/api/docs), sans clé pour la consultation ; l'ajout de relevés demande un compte et une preuve de prix. GestiStock n'envoie aucune donnée à Open Prices.
- Licence **ODbL** : attribution de la source et partage des bases dérivées selon les conditions de licence.
- Les observations peuvent être rares, anciennes, promotionnelles ou absentes pour un pays/produit. Elles ne sont ni un tarif de grossiste, ni un prix recommandé, ni une garantie que le commerce voisin vend actuellement à ce prix. GestiStock ne convertit pas les monnaies et ne modifie aucun tarif automatiquement.

## Autres sources gratuites utiles, mais non fusionnées aux fiches SKU

Pour le riz vendu au poids, le maïs, le manioc et d'autres produits **sans code-barres**, les données de marché par produit générique sont plus pertinentes que le prix d'un article emballé :

- [WFP — prix alimentaires globaux sur HDX](https://data.humdata.org/dataset/wfp-food-prices) : archive publique couvrant 76 pays et environ 1 500 marchés, **non mise à jour depuis le 22 août 2021**. Utile pour une analyse historique, pas comme tarif actuel. Licence annoncée : CC BY-IGO.
- [WFP — prix alimentaires en Côte d'Ivoire sur HDX](https://data.humdata.org/dataset/wfp-food-prices-for-cote-d-ivoire) : série de marchés en FCFA allant jusqu'à mars 2024 ; la fiche HDX a été modifiée en avril 2024 et annonce une mise à jour mensuelle attendue, mais irrégulière. Ce n'est pas un prix actuel garanti à Abidjan.
- [FAO — Food Price Monitoring and Analysis (FPMA)](https://www.fao.org/giews/food-prices/home/en/) : outil et séries de suivi des prix intérieurs et internationaux de denrées de base, surtout utiles pour analyser des tendances de marché.

Ces jeux de données sont téléchargeables gratuitement, mais ce ne sont pas des API de prix immédiat par EAN : fréquence, unités, lieux et produits ne correspondent pas nécessairement à l'article de la boutique. GestiStock ne les mélange donc pas aux relevés Open Prices et ne les présente pas comme des cotations d'achat. Pour intégrer ce volet proprement, il faut préciser le pays, la ville, les produits bruts suivis et les unités souhaitées.

## Confidentialité, limites et disponibilité

- La requête API contient le code-barres et, si demandé, le code pays choisi. L'hôte reçoit aussi l'adresse IP du serveur GestiStock, comme pour toute requête Internet. Aucun nom de client, chiffre d'affaires, stock, nom de boutique, numéro de téléphone ni identifiant de session n'est envoyé.
- Si une fiche contient une image, son aperçu est chargé directement depuis le domaine d'images Open Facts : ce serveur d'images voit alors l'adresse IP et les en-têtes usuels du navigateur. L'image n'est pas enregistrée dans votre catalogue.
- Le serveur GestiStock sert de relais pour l'API vers des hôtes fixes ; il n'accepte pas d'URL fournie par l'utilisateur. Les réponses API sont mises en cache temporairement.
- Un accès Internet est nécessaire pour consulter ces données. En cas de panne externe, de réseau absent ou de produit non référencé, les autres écrans de l'application continuent à fonctionner.
- Les sources ouvertes ne garantissent ni exactitude ni couverture locale. Les tarifs restent à vérifier auprès de votre fournisseur et sur le marché de votre boutique.
