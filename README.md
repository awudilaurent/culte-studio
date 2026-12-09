# Culte Studio

Petite appli web (PWA) pour monter les stories du culte **directement sur le téléphone**, puis les partager sur WhatsApp, Instagram ou Facebook.

- Accepte les vidéos **MOV et MP4**, iPhone et Android, verticales ou horizontales.
- Tout est remis au même format : **MP4 H.264, vertical 1080×1920, 30 i/s, son AAC**.
- 4 modèles : **Récap culte**, **Verset**, **Louange**, **Simple** (titre, logo, couleur, carte de fin).
- Musique facultative avec réglage du volume.
- **Aucune vidéo n'est envoyée sur Internet** : le montage se fait dans le navigateur (WebCodecs).

## Installer sur le téléphone

- **iPhone (Safari)** : ouvrir le lien, puis Partager > « Sur l'écran d'accueil ».
- **Android (Chrome)** : ouvrir le lien, puis menu ⋮ > « Installer l'application ».

## Conseils

- iPhone : Réglages > Appareil photo > Formats > **« Le plus compatible »**, et désactiver la **vidéo HDR**.
- Une story Instagram dure 60 s maximum.

## Technique

Site statique (GitHub Pages), sans serveur. Basé sur [Mediabunny](https://mediabunny.dev) (licence MPL-2.0) et `@mediabunny/aac-encoder` (FFmpeg, LGPL), dont les licences sont dans `lib/`.
