# Relais IA (Cloudflare Workers AI)

Reçoit la description d'une vidéo et renvoie 3 propositions de montage (réglages uniquement, aucune vidéo n'est envoyée).

- Modèle : Llama 3.3 70B (Workers AI, offre gratuite)
- Seuls les sites listés dans `ALLOWED_ORIGINS` (wrangler.toml) peuvent l'appeler.

Déployer :

```
npm install --save-dev wrangler
npx wrangler login
npx wrangler deploy
```
