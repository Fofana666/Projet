Icônes d'installation de l'application (PWA).

- icon-192.png           logo carré 192x192 (écran d'accueil Android/iPhone)
- icon-512.png           logo carré 512x512 (installations, magasins d'applis)
- icon-maskable-512.png  version « maskable » : logo à 80 % sur fond vert,
                         pour les téléphones qui découpent l'icône en cercle

Ces fichiers sont de vrais PNG (obligatoire pour l'installation sur téléphone).
Ils sont servis par le serveur sur /icons/..., qui retombe sur une icône SVG
générée si un fichier venait à manquer.
