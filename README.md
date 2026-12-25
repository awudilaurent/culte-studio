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

## Assistant IA

- 12 thèmes prêts à l'emploi (Culte, Baptême, Noël, Pâques, Sainte-Cène, Mariage, Jeunesse…) qui marchent hors ligne.
- Une IA (Cloudflare Workers AI, gratuite) propose 3 montages à partir d'une description. Code dans `worker/`.
- Seule la description écrite est envoyée à l'IA, jamais les vidéos.

## Musique

Les ambiances (Paisible, Louange, Joyeux, Solennel, Noël) sont composées par l'appli en direct (Web Audio) : aucune œuvre existante, donc libres de droits.

## Mode Facile et mode Personnaliser

- **Facile** (par défaut) : Choisir → Regarder → Partager. Le montage est fait automatiquement en 15, 30 ou 60 s, à partir des vidéos et des photos.
- **Personnaliser** : tous les réglages (modèle, effets, musique, volumes).
- Le montage automatique (`montage.js`) note la netteté, le mouvement et la lumière, directement sur le téléphone. Il ne comprend pas les paroles : à vérifier pour une prédication.

## Éléments déplaçables

Dans l'aperçu, on touche un texte, un emoji, une image ou le logo pour le déplacer, l'agrandir et le tourner (poignée ou deux doigts). Un élément ajouté peut rester toute la vidéo ou un seul passage. La croix rouge supprime l'élément, « Tout enlever » retire tous les textes et ajouts (sauf le logo et le nom de l'église), « Annuler » revient en arrière. Pendant le geste, les zones recouvertes par Instagram sont affichées en rouge.

## Styles de story et cadrage

- `STORY_STYLES` (dans `themes.js`) : 12 styles de textes, posés sur le passage affiché. Ajouter un style = ajouter une entrée. Les polices sont celles du téléphone, le dessin varie donc un peu d'un appareil à l'autre.
- Une vidéo ou photo filmée en largeur est montrée entière sur un fond dégradé, ou en plein écran (côtés coupés), pour toutes à la fois ou passage par passage. La vidéo créée reste au format story 1080x1920.

## Plusieurs stories courtes

Au choix : une seule vidéo, ou un fichier MP4 numéroté par passage. Dans ce second cas, il n'y a pas de transition entre les passages, le titre reste sur la première story, la carte de fin suit la dernière et la musique continue d'une story à l'autre.
