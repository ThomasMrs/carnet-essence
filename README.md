# Carnet d’essence

Application web mobile pour suivre les dépenses de carburant, les kilomètres, le prix au litre et la consommation. Les exemples de départ sont fictifs. Sans connexion, la première saisie remplace les exemples et les pleins restent dans ce navigateur. Avec un compte, les pleins sont stockés dans Supabase et accessibles sur les appareils connectés au même compte.

## Développement

Démarrer un serveur statique depuis la racine du dépôt.

    python3 -m http.server 8080

Ouvrir http://localhost:8080. Le mode local fonctionne sans configuration. GitHub Pages peut publier la racine de la branche principale. Le fichier .nojekyll indique que les fichiers statiques sont déjà prêts.

## Comptes Supabase

1. Créer un projet Supabase et exécuter la migration de supabase/migrations. La politique de sécurité filtre les enregistrements par compte directement dans la base. Aucun bucket de fichiers n’est requis.
2. Dans **Authentication → URL Configuration**, définir la Site URL sur l’adresse du site GitHub Pages. Autoriser aussi l’URL complète du site, avec son sous-chemin et sa barre oblique finale. Ajouter l’adresse locale exacte pour les essais locaux.
3. Pour **Continuer avec GitHub**, créer une OAuth App GitHub. Utiliser l’adresse du site en Homepage URL et l’URL de rappel affichée par Supabase pour Authorization callback URL. Renseigner les identifiants OAuth uniquement dans **Authentication → Sign In / Providers → GitHub** côté Supabase, puis activer le fournisseur.
4. Si l’inscription par e-mail est souhaitée, configurer un fournisseur SMTP pour l’envoi à des adresses extérieures à l’équipe et activer la confirmation d’adresse. Les liens de récupération et de confirmation en PKCE sont à ouvrir dans le navigateur qui les a demandés.
5. Dans config.js, renseigner l’URL et la clé publiable du projet, puis activer uniquement les méthodes d’authentification configurées. La clé secrète Supabase, la clé service_role et le secret OAuth restent dans l’administration du projet.
6. Sur l’adresse publique, vérifier l’inscription, l’accès depuis un deuxième appareil et l’isolation avec deux comptes distincts.

## Méthodes de calcul

- Le prix au litre ou le volume peuvent être déduits des deux valeurs connues du ticket.
- La consommation compteur est reprise telle qu’elle est saisie. Pour une estimation automatique, l’application utilise les litres ajoutés au deuxième de deux pleins complets consécutifs du même type de motorisation et les kilomètres parcourus depuis le précédent. Le carnet correspond à un véhicule.
- Le prix moyen est calculé par carburant selon le rapport du montant sur le volume cumulé. La consommation moyenne est pondérée par les kilomètres renseignés lorsque cette information est disponible. Le coût aux 100 km est estimé avec le prix au litre du plein.
- Le mois correspond à la date du plein, y compris pour les trajets commencés à la fin du mois précédent.

Documentation officielle [Connexion GitHub](https://supabase.com/docs/guides/auth/social-sign-in/auth-github), [URL de retour](https://supabase.com/docs/guides/auth/redirect-urls), [SMTP](https://supabase.com/docs/guides/auth/auth-smtp) et [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
