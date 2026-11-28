# ResoStretch

Change ou étire la résolution de ton écran sous Windows, avec un **aperçu du rendu** avant d'appliquer et un **raccourci global pour revenir à la base**.

## Lancer
- Exe portable : `dist\ResoStretch.exe` (aucune installation).
- Depuis le code : `ResoStretch.bat` (ou `npm start`).

## Ce que ça fait
- **Résolutions** proposées par ta carte graphique, rangées par format (4:3, 5:4, 16:10, 16:9…), plus une saisie « Personnalisée ».
- **Mise à l'échelle** : Étirée (plein écran), Bandes noires (proportions gardées) ou Centrée (pixel pour pixel).
- **Rendu** : scène de test ou capture de ton écran, avec un curseur avant / après et les chiffres utiles (format, étirement, pixels à calculer, part de l'écran remplie).
- **Sécurité** : chaque nouvelle résolution doit être confirmée en 15 s (Entrée = garder, Échap = revenir), sinon l'ancienne revient toute seule.
- **Raccourcis globaux** (modifiables dans Réglages), même en jeu :
  - `Ctrl` + `Maj` + `F12` : revenir à la base sur tous les écrans.
  - `Ctrl` + `Maj` + `F11` : basculer entre la base et la dernière résolution gardée.
- Reste dans la zone de notification quand on ferme la fenêtre.

## La base
La base d'un écran = la résolution qu'il affichait la première fois que ResoStretch l'a vu. Bouton « Utiliser l'actuelle » pour la changer. En quittant (option activée par défaut), seuls les écrans que l'appli a changés pendant la session reviennent à leur base.

## Une résolution manque ?
Crée-la une fois dans le logiciel de ta carte graphique (NVIDIA : Modifier la résolution, Personnaliser), puis « Actualiser » en haut à droite.

## Développement
- `npm test` : lit les écrans et fait valider par Windows des changements **sans rien appliquer**.
- `npm run shots -- --out=<dossier>` : captures de l'interface à plusieurs tailles (réglages jetables, aucune résolution appliquée).
- `npm run icon` puis `npm run dist` : reconstruit l'icône et l'exe portable.

Réglages enregistrés automatiquement dans `%APPDATA%\ResoStretch\settings.json`.
