// Relais IA de Culte Studio (Cloudflare Workers AI).
// Reçoit une description de la vidéo, renvoie 3 propositions de montage (réglages uniquement).

const MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';

const ENUMS = {
  tpl: ['recap', 'verset', 'louange', 'simple'],
  filter: ['aucun', 'chaud', 'lumineux', 'doux', 'nb', 'contraste', 'vintage'],
  transition: ['coupe', 'fondu', 'blanc', 'zoom', 'glisse'],
  textAnim: ['fondu', 'monte', 'machine'],
  mood: ['aucune', 'paisible', 'louange', 'joyeux', 'solennel', 'noel'],
};

const SCHEMA = {
  type: 'object',
  properties: {
    proposals: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          why: { type: 'string' },
          tpl: { type: 'string', enum: ENUMS.tpl },
          title: { type: 'string' },
          sub: { type: 'string' },
          filter: { type: 'string', enum: ENUMS.filter },
          transition: { type: 'string', enum: ENUMS.transition },
          motion: { type: 'boolean' },
          textAnim: { type: 'string', enum: ENUMS.textAnim },
          mood: { type: 'string', enum: ENUMS.mood },
          caption: { type: 'string' },
        },
        required: ['name', 'why', 'tpl', 'title', 'sub', 'filter', 'transition', 'motion', 'textAnim', 'mood', 'caption'],
      },
    },
  },
  required: ['proposals'],
};

const SYSTEM = `Tu es le directeur artistique d'une église évangélique francophone. Tu proposes des montages de stories Instagram/Facebook (vidéo verticale, 15 à 60 s) pour la vie de l'église : cultes, baptêmes, Noël, Pâques, Sainte-Cène, mariages, jeunesse, conférences, témoignages, prière, évangélisation.

Réponds UNIQUEMENT avec le JSON demandé, en français, avec 3 propositions vraiment différentes (ambiance, rythme, modèle).

Champs :
- name : nom court et parlant de la proposition (ex. « Joie du baptême »).
- why : une phrase qui explique le choix.
- tpl : "recap" (titre + sous-titre au début, carte de fin avec logo), "verset" (texte biblique en grand sur la vidéo), "louange" (nom du chant en bas), "simple" (un court texte en bas).
- title : pour recap = titre accrocheur (max 40 caractères) ; pour verset = la référence biblique (ex. « Romains 6:4 ») ; pour louange = nom du moment ou du chant ; pour simple = texte court.
- sub : pour recap = sous-titre (date, thème) ; pour verset = le texte EXACT du verset dans la version Louis Segond 1910, verset connu et court (max 200 caractères) ; pour louange = courte mention ; pour simple = "".
- filter : "aucun", "chaud" (tons dorés), "lumineux", "doux" (rêveur), "nb" (noir et blanc, solennel), "contraste" (dynamique), "vintage".
- transition : "coupe" (rapide), "fondu" (au noir, calme), "blanc" (fondu au blanc, lumineux, baptême/résurrection), "zoom" (énergique), "glisse" (moderne).
- motion : true pour un léger zoom lent sur les images (effet cinéma), false sinon.
- textAnim : "fondu", "monte" (le texte monte), "machine" (machine à écrire, idéal pour un verset).
- mood : musique d'ambiance générée, libre de droits : "paisible", "louange", "joyeux", "solennel", "noel", ou "aucune" si le son des vidéos suffit (prédication, témoignage parlé).
- caption : texte de publication prêt à copier (2 à 4 lignes, chaleureux, 1 à 3 emojis, 3 à 5 hashtags en français pertinents).

Reste respectueux, biblique, sans promesse exagérée ni sujet polémique.`;

function cors(origin, allowed) {
  const ok = allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(data, status, headers) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
}

const pick = (v, list, def) => (list.includes(v) ? v : def);
const str = (v, max) => String(v ?? '').slice(0, max);

function clean(p) {
  return {
    name: str(p.name, 60),
    why: str(p.why, 200),
    tpl: pick(p.tpl, ENUMS.tpl, 'recap'),
    title: str(p.title, 80),
    sub: str(p.sub, 300),
    filter: pick(p.filter, ENUMS.filter, 'aucun'),
    transition: pick(p.transition, ENUMS.transition, 'fondu'),
    motion: !!p.motion,
    textAnim: pick(p.textAnim, ENUMS.textAnim, 'fondu'),
    mood: pick(p.mood, ENUMS.mood, 'aucune'),
    caption: str(p.caption, 600),
  };
}

export default {
  async fetch(request, env) {
    const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const origin = request.headers.get('Origin') || '';
    const h = cors(origin, allowed);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const url = new URL(request.url);
    if (url.pathname === '/' && request.method === 'GET') return json({ ok: true, service: 'culte-studio-ia' }, 200, h);
    if (url.pathname !== '/suggest' || request.method !== 'POST') return json({ error: 'Not found' }, 404, h);
    if (!allowed.includes(origin)) return json({ error: 'Origine non autorisée' }, 403, h);

    let body;
    try { body = await request.json(); } catch { return json({ error: 'JSON invalide' }, 400, h); }
    const description = str(body.description, 600).trim();
    if (description.length < 3) return json({ error: 'Décrivez votre vidéo en quelques mots.' }, 400, h);
    const clips = Math.max(0, Math.min(50, Number(body.clips) || 0));
    const duration = Math.max(0, Math.min(600, Number(body.duration) || 0));
    const church = str(body.church, 60);

    const user = `Vidéo à monter : ${description}
Nombre de clips : ${clips || 'inconnu'}. Durée totale : ${duration ? Math.round(duration) + ' s' : 'inconnue'}.${church ? ` Église : ${church}.` : ''}
Donne exactement 3 propositions différentes.
Date du jour : ${new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`;

    try {
      const res = await env.AI.run(MODEL, {
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
        response_format: { type: 'json_schema', json_schema: SCHEMA },
        max_tokens: 1800,
        temperature: 0.8,
      });
      let data = res?.response ?? res;
      if (typeof data === 'string') {
        const m = data.match(/\{[\s\S]*\}/);
        data = JSON.parse(m ? m[0] : data);
      }
      const proposals = (data?.proposals || []).slice(0, 3).map(clean);
      if (!proposals.length) throw new Error('Réponse vide');
      return json({ proposals }, 200, h);
    } catch (e) {
      console.error(e);
      return json({ error: 'L’IA n’a pas pu répondre, réessayez dans un instant.' }, 502, h);
    }
  },
};
