// Culte Studio : montage de stories 100 % dans le navigateur (WebCodecs via Mediabunny).
import {
  Input, ALL_FORMATS, BlobSource, CanvasSink, AudioBufferSink,
  Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioBufferSource,
  QUALITY_HIGH, canEncodeVideo, canEncodeAudio,
} from 'mediabunny';
import { MOODS, musicLoop, previewMusic } from './music.js?v=9';
import { THEMES, STORY_STYLES, FILTERS, TRANSITIONS, TEXT_ANIMS } from './themes.js?v=9';
import { analyse, plan, planEach } from './montage.js?v=9';

const AI_URL = 'https://culte-studio-ia.culte-ai-worker.workers.dev/suggest';
const W = 1080, H = 1920, FPS = 30;
const END_CARD = 2.5;          // durée de la carte de fin (modèle Récap)
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const $ = (id) => document.getElementById(id);

const todayFr = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

const TEMPLATES = {
  recap:   { label: 'Récap culte', emoji: '🎬', title: 'Titre', sub: 'Sous-titre (date, thème…)', defTitle: 'Culte du dimanche', defSub: todayFr, endCard: true },
  verset:  { label: 'Verset', emoji: '📖', title: 'Référence', sub: 'Texte du verset', defTitle: 'Jean 3:16', defSub: 'Car Dieu a tant aimé le monde qu’il a donné son Fils unique, afin que quiconque croit en lui ne périsse point, mais qu’il ait la vie éternelle.', endCard: false },
  louange: { label: 'Louange', emoji: '🎵', title: 'Nom du chant', sub: 'Mention (artiste, « Louange »…)', defTitle: 'Titre du chant', defSub: 'Louange', endCard: false },
  simple:  { label: 'Simple', emoji: '✨', title: 'Texte en bas de l’écran (facultatif)', sub: null, defTitle: '', defSub: '', endCard: false },
};

// ---------- État ----------
const saved = JSON.parse(localStorage.getItem('cs-settings') || '{}');
const state = {
  clips: [],
  tpl: 'recap',
  texts: Object.fromEntries(Object.entries(TEMPLATES).map(([k, t]) => [k, { title: t.defTitle, sub: t.defSub }])),
  style: { filter: 'aucun', transition: 'fondu', motion: false, textAnim: 'monte' },
  church: saved.church || '',
  endText: saved.endText || 'Rejoignez-nous dimanche !',
  color: saved.color || '#f5b301',
  logoUrl: saved.logoUrl || null,
  logoImg: null,
  mood: null,        // musique générée (clé de MOODS) ou null
  music: null,       // fichier musique personnel
  volClip: 1,
  volMusic: 0.6,
  caption: '',
  easy: localStorage.getItem('cs-mode') !== 'pro',
  step: 1,
  target: 30,        // durée visée par le montage automatique
  parts: !!saved.parts,   // vrai : une story par passage, au lieu d'une seule vidéo
  each: 10,          // durée visée pour chaque story
  version: 0,        // numéro de la version proposée
  baseLook: null,    // effets du thème, avant « Autre version »
  busy: false,
  layers: [],        // textes, emojis et images ajoutés librement
  pos: {},           // déplacements des éléments du modèle et du logo
  noText: false,     // vrai : le texte du thème est masqué
  sel: null,         // élément sélectionné dans l'aperçu
  exporting: false,
  cancel: false,
  results: [],       // [{ file, url }]
};
let nextId = 1;

function saveSettings() {
  try {
    localStorage.setItem('cs-settings', JSON.stringify({
      church: state.church, endText: state.endText, color: state.color, logoUrl: state.logoUrl, parts: state.parts,
    }));
  } catch (e) { console.warn('Réglages non enregistrés', e); }
}

// ---------- Utilitaires ----------
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const fmt1 = (s) => (Math.round(s * 10) / 10).toFixed(1);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const easeOut = (x) => 1 - Math.pow(1 - x, 3);

function showMsg(text, ok = false, el = 'message') {
  const m = $(el);
  if (!text) { m.hidden = true; return; }
  m.textContent = text; m.className = ok ? 'msg ok' : 'msg'; m.hidden = false;
}

function loadImage(url) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
}

async function canvasToUrl(c) {
  if (c.toDataURL) return c.toDataURL('image/jpeg', 0.7);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
  return URL.createObjectURL(blob);
}

/** Segments de la timeline, calés sur des images entières pour garder son et image synchronisés. */
function timeline() {
  const segs = [];
  let frames = 0;
  for (const c of state.clips) {
    if (c.error || !c.ready || c.off) continue;
    const n = Math.max(1, Math.round((c.out - c.in) * FPS));
    segs.push({ clip: c, index: segs.length, startFrame: frames, frames: n, start: frames / FPS, dur: n / FPS });
    frames += n;
  }
  const endFrames = segs.length && TEMPLATES[state.tpl].endCard ? Math.round(END_CARD * FPS) : 0;
  const totalFrames = frames + endFrames;
  return { segs, clipFrames: frames, endFrames, totalFrames, total: totalFrames / FPS };
}

// ---------- Dessin de l'image (filtres, mouvement, transitions) ----------
const canFilter = (() => { try { return 'filter' in document.createElement('canvas').getContext('2d'); } catch { return false; } })();

function vignette(ctx, strength) {
  const g = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}

// ---------- Cadrage : vidéo large entière sur fond dégradé, ou portrait plein écran ----------
const isWide = (c) => c.w > c.h * 1.05;
const canReframe = (c) => c.ready && !c.error && Math.abs(c.w / c.h - W / H) > 0.03;

/** Taille des images à décoder : l'image entière, ou recadrée pour remplir l'écran. */
function sinkOpts(c, w, h) {
  if (!c.whole) return { width: w, height: h, fit: 'cover' };
  const r = Math.min(w / c.w, h / c.h);
  return { width: Math.max(2, Math.round(c.w * r)), height: Math.max(2, Math.round(c.h * r)), fit: 'fill' };
}

function setWhole(c, whole) {
  c.whole = whole;
  if (c.source) c.photo = whole ? c.source : coverCanvas(c.source, W, H);
  else c.previewSink = new CanvasSink(c.vtrack, sinkOpts(c, 540, 960));
}

/** Couleurs du haut et du bas de l'image, assombries, pour le fond dégradé. */
function edgeColors(img) {
  const c = document.createElement('canvas');
  c.width = c.height = 8;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, 8, 8);
  return [0, 4].map((row) => {
    const px = x.getImageData(0, row, 8, 4).data, sum = [0, 0, 0];
    for (let i = 0; i < px.length; i++) if (i % 4 < 3) sum[i % 4] += px[i];
    return `rgb(${sum.map((v) => Math.round(v / 32 * 0.7)).join(',')})`;
  });
}

/** Dessine l'image d'un clip (coordonnées 1080×1920). lt = temps dans le clip. */
function drawBase(ctx, img, seg, lt) {
  const st = state.style;
  let scale = 1, dx = 0;
  const whole = seg.clip.whole;
  if (!whole && (st.motion || seg.clip.photo)) {   // une photo bouge toujours un peu
    const p = clamp(lt / seg.dur);
    scale *= seg.index % 2 ? 1.1 - 0.1 * p : 1 + 0.1 * p;   // zoom avant / arrière en alternance
  }
  if (seg.index > 0 && !state.parts) {
    const ti = easeOut(clamp(lt / 0.4));
    if (st.transition === 'zoom') scale *= 1 + 0.3 * (1 - ti);
    if (st.transition === 'glisse') dx = W * (1 - ti);
  }
  ctx.save();
  if (canFilter) ctx.filter = FILTERS[st.filter]?.css || 'none';
  ctx.translate(W / 2 + dx, H / 2);
  let w = W, h = H;
  if (whole) {
    const g = ctx.createLinearGradient(0, -H / 2, 0, H / 2);
    g.addColorStop(0, seg.clip.bg[0]); g.addColorStop(1, seg.clip.bg[1]);
    ctx.fillStyle = g; ctx.fillRect(-W / 2, -H / 2, W, H);
    const r = Math.min(W / img.width, H / img.height);
    w = img.width * r; h = img.height * r;
  }
  ctx.scale(scale, scale);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
  if (st.filter === 'vintage') vignette(ctx, 0.55);
  else if (st.filter === 'nb' || st.filter === 'doux') vignette(ctx, 0.35);
}

// ---------- Dessin des textes ----------
function wrap(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) { out.push(line); line = w; }
      else line = test;
    }
    out.push(line);
  }
  return out;
}

/** Dessine du texte, renvoie la hauteur utilisée. `chars` limite le nombre de lettres (machine à écrire). */
function textBlock(ctx, text, { x, y, maxW, size, weight = 700, color = '#fff', align = 'center', lh = 1.2, maxLines = 8, chars = Infinity, font = FONT, outline = false }) {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  let lines = wrap(ctx, text, maxW);
  if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += '…'; }
  if (outline) {   // contour blanc d'autocollant, avec une ombre grise décalée
    ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.3;
    for (const [d, c] of [[size * 0.07, '#9a9a9a'], [0, '#fff']]) {
      ctx.strokeStyle = c;
      lines.forEach((l, i) => ctx.strokeText(l, x + d, y + i * size * lh + d));
    }
  }
  let left = chars;
  lines.forEach((l, i) => {
    if (left <= 0) return;
    ctx.fillText(l.slice(0, left), x, y + i * size * lh);
    left -= l.length + 1;
  });
  return lines.length * size * lh;
}

function fitSize(ctx, text, maxW, maxLines, start, min, weight = 700) {
  let size = start;
  while (size > min) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    if (wrap(ctx, text, maxW).length <= maxLines) break;
    size -= 4;
  }
  return size;
}

function shadow(ctx, on) {
  ctx.shadowColor = on ? 'rgba(0,0,0,.55)' : 'transparent';
  ctx.shadowBlur = on ? 18 : 0;
  ctx.shadowOffsetY = on ? 3 : 0;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

function drawLogo(ctx, cx, cy, size, alpha = 1) {
  const img = state.logoImg;
  if (!img) return;
  const r = Math.min(size / img.width, size / img.height);
  const w = img.width * r, h = img.height * r;
  ctx.save(); ctx.globalAlpha *= alpha; shadow(ctx, true);
  ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
  ctx.restore();
}

/** Fenêtre d'apparition : 0 → 1 → 0 avec fondus. */
function win(t, a, b, fin = 0.45, fout = 0.45) {
  if (t < a || t > b) return 0;
  return Math.min(clamp((t - a) / fin), clamp((b - t) / fout));
}

/** Paramètres de l'animation de texte choisie. */
function anim(t, start, a) {
  const kind = state.style.textAnim;
  return {
    alpha: kind === 'machine' ? (t - start < 0.5 ? 1 : a) : a,
    dy: kind === 'monte' ? (1 - easeOut(clamp((t - start) / 0.6))) * 90 : 0,
    chars: kind === 'machine' ? Math.floor(Math.max(0, t - start) * 32) : Infinity,
  };
}

// Instagram et Facebook recouvrent le haut (nom du compte) et le bas (réponse) de la story.
const SAFE_TOP = 250, SAFE_BOTTOM = H - 340;

let hits = [];   // éléments visibles dans l'aperçu, pour savoir ce que le doigt touche

/** Décalage enregistré d'un élément du modèle (le logo garde le même partout). */
function posOf(name) {
  const k = name === 'logo' ? name : `${state.tpl}:${name}`;
  return (state.pos[k] ??= { x: 0, y: 0, s: 1, r: 0 });
}

/** Dessine un élément déplaçable. box = [x, y, largeur, hauteur] avant déplacement. */
function element(ctx, key, p, [x, y, w, h], draw) {
  const cx = x + w / 2, cy = y + h / 2;
  ctx.save();
  ctx.translate(cx + p.x, cy + p.y);
  ctx.rotate(p.r);
  ctx.scale(p.s, p.s);
  ctx.translate(-cx, -cy);
  draw();
  ctx.restore();
  if (ctx === pctx) hits.push({ key, p, cx: cx + p.x, cy: cy + p.y, w: w * p.s, h: h * p.s });
}

// Polices déjà présentes sur les téléphones : rien à télécharger, mais le dessin varie un peu.
const SERIF = 'Georgia, "Noto Serif", serif';
const NARROW = '"HelveticaNeue-CondensedBlack", "Avenir Next Condensed", "Roboto Condensed", "Bahnschrift Condensed", "Arial Narrow", sans-serif-condensed, sans-serif';
const SCRIPT = '"Snell Roundhand", "Dancing Script", "Segoe Script", "Brush Script MT", cursive';
const TEXT_STYLES = {
  blanc:     { label: 'Blanc', fg: () => '#fff' },
  couleur:   { label: 'Couleur', fg: () => state.color },
  sombre:    { label: 'Fond sombre', fg: () => '#fff', bg: () => 'rgba(10,8,25,.72)' },
  plein:     { label: 'Fond couleur', fg: () => contrast(state.color), bg: () => state.color },
  bordeaux:  { label: 'Bordeaux', font: SERIF, fg: () => '#f6e3e3', bg: () => '#4a171b', r: 14 },
  rose:      { label: 'Rose pâle', font: SERIF, fg: () => '#3d1418', bg: () => '#f8e1e5', r: 14 },
  noir:      { label: 'Noir', font: SERIF, fg: () => '#f8dfe3', bg: () => '#1c1517', r: 8 },
  jaune:     { label: 'Jaune', font: SERIF, fg: () => '#ffc928' },
  etiquette: { label: 'Étiquette', font: NARROW, upper: true, fg: () => '#fff', bg: () => '#f08a1c', r: 4 },
  affiche:   { label: 'Affiche', font: NARROW, upper: true, fg: () => '#fff' },
  elegant:   { label: 'Élégant', font: SCRIPT, weight: 500, fg: () => '#fff' },
  sticker:   { label: 'Autocollant', font: NARROW, upper: true, weight: 900, fg: () => '#141414', outline: true },
};
function contrast(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255) > 140 ? '#1a1400' : '#fff';
}

/** Mise en forme d'un texte ou emoji : police, lignes et taille du cadre. */
function measureText(ctx, l) {
  const emoji = l.type === 'emoji';
  const st = emoji ? TEXT_STYLES.blanc : TEXT_STYLES[l.style];
  const size = emoji ? 190 : 84, lh = st.outline ? 1.05 : 1.2;
  const font = st.font || FONT, weight = st.weight || 800, maxW = l.maxW || 880;
  const text = st.upper ? l.text.toUpperCase() : l.text;
  ctx.font = `${weight} ${size}px ${font}`;
  const lines = wrap(ctx, text || ' ', maxW);
  const w = Math.max(60, ...lines.map((x) => ctx.measureText(x).width)) + (emoji ? 0 : 60);
  const h = lines.length * size * lh + (emoji ? 0 : 36);
  return { st, size, lh, font, weight, maxW, text, lines, w, h };
}

function drawLayer(ctx, l) {
  const key = 'L' + l.id;
  if (l.type === 'image') {
    const r = 420 / Math.max(l.img.width, l.img.height), w = l.img.width * r, h = l.img.height * r;
    element(ctx, key, l, [-w / 2, -h / 2, w, h], () => ctx.drawImage(l.img, -w / 2, -h / 2, w, h));
    return;
  }
  if (l.type === 'arrow') {
    element(ctx, key, l, [-120, -100, 240, 200], () => {
      ctx.strokeStyle = '#8bd450'; ctx.lineWidth = 13; ctx.lineCap = ctx.lineJoin = 'round';
      shadow(ctx, true);
      ctx.beginPath();
      ctx.moveTo(105, 80);
      ctx.bezierCurveTo(20, 95, -30, 40, 10, 5); ctx.bezierCurveTo(50, -20, 70, 45, 15, 55); ctx.bezierCurveTo(-50, 62, -85, 0, -90, -80);
      ctx.moveTo(-112, -35); ctx.lineTo(-90, -82); ctx.lineTo(-48, -48);
      ctx.stroke();
      shadow(ctx, false);
    });
    return;
  }
  const { st, size, lh, font, weight, maxW, text, lines, w, h } = measureText(ctx, l);
  element(ctx, key, l, [-w / 2, -h / 2, w, h], () => {
    if (st.bg) { ctx.fillStyle = st.bg(); roundRect(ctx, -w / 2, -h / 2, w, h, st.r ?? 26); ctx.fill(); }
    shadow(ctx, !st.bg && !st.outline);
    textBlock(ctx, text, { x: 0, y: -lines.length * size * lh / 2 + size * 0.1, maxW, size, weight, font, outline: st.outline, lh, maxLines: 99, color: st.fg() });
    shadow(ctx, false);
  });
}

/**
 * Dessine les habillages du modèle par-dessus l'image (coordonnées 1080×1920).
 * t = temps dans la vidéo finale, tl = timeline().
 */
function drawOverlay(ctx, t, tl) {
  const tpl = state.noText ? '' : state.tpl;
  const { title, sub } = state.texts[state.tpl];
  const accent = state.color;
  const total = tl.total;
  const clipEnd = tl.clipFrames / FPS;
  const introEnd = state.parts && tl.segs.length ? tl.segs[0].dur : clipEnd;   // le titre reste sur la première story
  ctx.save();

  if (tpl === 'recap') {
    const s0 = 0.25;
    const a = win(t, s0, Math.min(4.2, introEnd - 0.2));
    if (a > 0) {
      const an = anim(t, s0, a);
      const g = ctx.createLinearGradient(0, H * 0.45, 0, H);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${0.75 * a})`);
      ctx.fillStyle = g; ctx.fillRect(0, H * 0.45, W, H * 0.55);
      ctx.globalAlpha = an.alpha;
      const size = fitSize(ctx, title || ' ', 900, 3, 104, 60, 800);
      ctx.font = `800 ${size}px ${FONT}`;
      const h1 = Math.min(3, wrap(ctx, title, 900).length) * size * 1.1;
      ctx.font = `500 52px ${FONT}`;
      const h2 = sub ? Math.min(3, wrap(ctx, sub, 900).length) * 52 * 1.2 + 20 : 0;
      const boxH = 40 + h1 + h2, y = SAFE_BOTTOM - 30 - boxH;
      element(ctx, 'texte', posOf('texte'), [90, y, 900, boxH], () => {
        ctx.fillStyle = accent; ctx.fillRect(90, y + an.dy, 130, 12);
        shadow(ctx, true);
        textBlock(ctx, title, { x: 90, y: y + 40 + an.dy, maxW: 900, size, weight: 800, align: 'left', lh: 1.1, maxLines: 3, chars: an.chars });
        const left = an.chars - title.length;
        if (sub && left > 0) textBlock(ctx, sub, { x: 90, y: y + 60 + an.dy + h1, maxW: 900, size: 52, weight: 500, align: 'left', color: 'rgba(255,255,255,.9)', maxLines: 3, chars: left });
      });
      ctx.globalAlpha = 1;
    }
  } else if (tpl === 'verset') {
    const s0 = 0.3;
    const a = win(t, s0, clipEnd - 0.1, 0.7, 0.5);
    if (a > 0) {
      const an = anim(t, s0 + 0.4, a);
      ctx.fillStyle = `rgba(0,0,0,${0.5 * a})`; ctx.fillRect(0, 0, W, H);
      let size = fitSize(ctx, sub || ' ', 900, 9, 70, 40, 600), lines;
      for (;; size -= 4) {
        ctx.font = `600 ${size}px ${FONT}`;
        lines = Math.min(9, wrap(ctx, sub || '', 900).length);
        if (lines * size * 1.3 <= 680 || size <= 40) break;
      }
      const blockH = lines * size * 1.3, y0 = 930 - blockH / 2;
      element(ctx, 'texte', posOf('texte'), [90, y0 - 200, 900, blockH + 200 + (title ? 120 : 0)], () => {
        ctx.globalAlpha = a; shadow(ctx, true);
        ctx.font = '800 220px Georgia, serif'; ctx.fillStyle = accent; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText('\u201C', W / 2, y0 - 220 + an.dy);
        ctx.globalAlpha = an.alpha;
        textBlock(ctx, sub, { x: W / 2, y: y0 + an.dy, maxW: 900, size, weight: 600, lh: 1.3, maxLines: 9, chars: an.chars });
        if (title && an.chars > (sub || '').length) {
          textBlock(ctx, title, { x: W / 2, y: y0 + blockH + 50 + an.dy, maxW: 900, size: 58, weight: 800, color: accent, chars: an.chars - sub.length });
        }
      });
    }
    if (state.church && t < clipEnd) {
      element(ctx, 'église', posOf('église'), [190, SAFE_BOTTOM - 90, 700, 60], () => {
        shadow(ctx, true);
        textBlock(ctx, state.church, { x: W / 2, y: SAFE_BOTTOM - 84, maxW: 900, size: 40, weight: 600, color: 'rgba(255,255,255,.85)', maxLines: 1 });
      });
    }
  } else if (tpl === 'louange') {
    const s0 = 0.6;
    const a = win(t, s0, Math.min(6.5, introEnd - 0.2), 0.5, 0.5);
    if (a > 0 && (title || sub)) {
      const an = anim(t, s0, a);
      const dx = state.style.textAnim === 'machine' ? 0 : (1 - easeOut(a)) * -120;
      ctx.globalAlpha = an.alpha;
      ctx.font = `800 72px ${FONT}`;
      const tw1 = ctx.measureText(title).width;
      ctx.font = `500 46px ${FONT}`;
      const tw = Math.min(860, Math.max(tw1, ctx.measureText(sub).width));
      const boxW = tw + 110, boxH = sub ? 200 : 130, y0 = SAFE_BOTTOM - 40 - boxH;
      element(ctx, 'texte', posOf('texte'), [60, y0, boxW, boxH], () => {
        const x = 60 + dx, y = y0 + an.dy;
        ctx.fillStyle = 'rgba(10,8,25,.62)'; roundRect(ctx, x, y, boxW, boxH, 24); ctx.fill();
        ctx.fillStyle = accent; roundRect(ctx, x + 26, y + 30, 12, boxH - 60, 6); ctx.fill();
        textBlock(ctx, title, { x: x + 64, y: y + 32, maxW: 860, size: 72, weight: 800, align: 'left', maxLines: 1, chars: an.chars });
        if (sub) textBlock(ctx, sub, { x: x + 64, y: y + 122, maxW: 860, size: 46, weight: 500, align: 'left', color: 'rgba(255,255,255,.85)', maxLines: 1, chars: an.chars - title.length });
      });
      ctx.globalAlpha = 1;
    }
  } else if (tpl === 'simple') {
    const s0 = 0.2;
    const a = win(t, s0, clipEnd - 0.1, 0.4, 0.3);
    if (title && a > 0) {
      const an = anim(t, s0, a);
      ctx.font = `700 56px ${FONT}`;
      const lines = wrap(ctx, title, 860).slice(0, 3);
      const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 80, bh = lines.length * 56 * 1.25 + 50;
      const y0 = SAFE_BOTTOM - 40 - bh;
      ctx.globalAlpha = an.alpha;
      element(ctx, 'texte', posOf('texte'), [(W - bw) / 2, y0, bw, bh], () => {
        const y = y0 + an.dy;
        ctx.fillStyle = 'rgba(0,0,0,.55)'; roundRect(ctx, (W - bw) / 2, y, bw, bh, 22); ctx.fill();
        textBlock(ctx, title, { x: W / 2, y: y + 25, maxW: 860, size: 56, weight: 700, lh: 1.25, maxLines: 3, chars: an.chars });
      });
      ctx.globalAlpha = 1;
    }
  }

  // Logo (en haut à droite, sous le nom du compte Instagram) pendant les vidéos.
  if (t < clipEnd && state.logoImg) {
    element(ctx, 'logo', posOf('logo'), [W - 225, SAFE_TOP + 20, 150, 150], () => drawLogo(ctx, W - 150, SAFE_TOP + 95, 150, 0.95));
  }

  // Éléments ajoutés librement, sur toute la vidéo ou sur un seul passage.
  if (t < clipEnd) {
    for (const l of state.layers) {
      const seg = l.clipId && tl.segs.find((x) => x.clip.id === l.clipId);
      if (l.clipId && !(seg && t >= seg.start && t < seg.start + seg.dur)) continue;
      const editing = ctx === pctx && !player.on && state.sel === 'L' + l.id;
      ctx.globalAlpha = seg && !editing ? win(t, seg.start, seg.start + seg.dur, 0.25, 0.25) : 1;
      drawLayer(ctx, l);
      ctx.globalAlpha = 1;
    }
  }

  // Transitions entre les clips : passage par le noir ou le blanc.
  const tr = state.parts ? 'coupe' : state.style.transition;
  if (tr === 'fondu' || tr === 'blanc') {
    const half = tr === 'blanc' ? 0.35 : 0.28;
    for (const s of tl.segs) {
      if (s.index === 0) continue;
      const d = Math.abs(t - s.start);
      if (d < half) {
        ctx.fillStyle = tr === 'blanc' ? `rgba(255,255,255,${1 - d / half})` : `rgba(0,0,0,${1 - d / half})`;
        ctx.fillRect(0, 0, W, H);
      }
    }
  }

  // Carte de fin (modèle Récap).
  if (tl.endFrames && t >= clipEnd - 0.4) {
    const a = clamp((t - (clipEnd - 0.4)) / 0.4);
    ctx.globalAlpha = a;
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#1d1940'); g.addColorStop(1, '#0b0a1a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const b = easeOut(clamp((t - clipEnd) / 0.6));
    let y = 760;
    if (state.logoImg) { drawLogo(ctx, W / 2, 640 - (1 - b) * 30, 380, b); y = 900; }
    ctx.globalAlpha = a * b;
    if (state.church) { y += textBlock(ctx, state.church, { x: W / 2, y, maxW: 920, size: 80, weight: 800, maxLines: 2 }) + 30; }
    ctx.fillStyle = accent; ctx.fillRect(W / 2 - 70, y, 140, 10); y += 50;
    if (state.endText) textBlock(ctx, state.endText, { x: W / 2, y, maxW: 900, size: 54, weight: 500, color: 'rgba(255,255,255,.9)', maxLines: 3 });
    ctx.globalAlpha = 1;
  }

  // Fondu au noir au début et à la fin.
  const fade = Math.max(1 - clamp(t / 0.35), clamp((t - (total - 0.45)) / 0.45));
  if (fade > 0) { ctx.fillStyle = `rgba(0,0,0,${fade})`; ctx.fillRect(0, 0, W, H); }
  ctx.restore();
}

// ---------- Import des vidéos et photos ----------
const isPhoto = (f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name || '');

function coverCanvas(img, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const r = Math.max(w / img.width, h / img.height);
  c.getContext('2d').drawImage(img, (w - img.width * r) / 2, (h - img.height * r) / 2, img.width * r, img.height * r);
  return c;
}

async function loadPhoto(clip) {
  const url = URL.createObjectURL(clip.file);
  try {
    const img = await loadImage(url).catch(() => {
      throw new Error('Photo illisible sur ce navigateur. Convertissez-la en JPEG.');
    });
    const r = Math.min(1, 1920 / Math.max(img.width, img.height));
    clip.source = document.createElement('canvas');
    clip.source.width = Math.max(1, Math.round(img.width * r)); clip.source.height = Math.max(1, Math.round(img.height * r));
    clip.source.getContext('2d').drawImage(img, 0, 0, clip.source.width, clip.source.height);
    clip.w = img.width; clip.h = img.height; clip.bg = edgeColors(clip.source);
    setWhole(clip, isWide(clip));
    clip.res = `${img.width}×${img.height}`;
  } finally { URL.revokeObjectURL(url); }
  clip.duration = 10; clip.in = 0; clip.out = 3;
  clip.thumb = await canvasToUrl(coverCanvas(clip.source, 128, 200));
}

async function loadVideo(clip) {
  const input = new Input({ source: new BlobSource(clip.file), formats: ALL_FORMATS });
  if (!(await input.canRead())) throw new Error('Ce fichier n\u2019est pas une vidéo lisible.');
  const vtrack = await input.getPrimaryVideoTrack();
  if (!vtrack) throw new Error('Pas de piste vidéo dans ce fichier.');
  if (!(await vtrack.canDecode())) {
    throw new Error(`Format « ${vtrack.codec || 'inconnu'} » illisible sur ce navigateur. Sur iPhone, réglez Appareil photo > Formats > « Le plus compatible ».`);
  }
  const atrack = await input.getPrimaryAudioTrack();
  const t0 = (await vtrack.getFirstTimestampOrNull()) ?? 0;
  const duration = Math.max(0.1, (await vtrack.computeDuration()) - t0);
  Object.assign(clip, {
    input, vtrack, t0, duration,
    atrack: atrack && (await atrack.canDecode()) ? atrack : null,
    in: 0, out: Math.min(duration, 8),
    res: `${vtrack.displayWidth}×${vtrack.displayHeight}`,
    codec: vtrack.codec,
    w: vtrack.displayWidth, h: vtrack.displayHeight, bg: ['#2a2540', '#14122b'],
  });
  setWhole(clip, isWide(clip));
  // Bande d'images pour couper au doigt.
  const N = 8, strip = document.createElement('canvas');
  strip.width = N * 54; strip.height = 96;
  const sctx = strip.getContext('2d');
  const sink = new CanvasSink(vtrack, { width: 128, height: 200, fit: 'cover' });
  let i = 0;
  for await (const wc of sink.canvasesAtTimestamps(Array.from({ length: N }, (_, k) => t0 + (k + 0.5) * duration / N))) {
    if (wc) {
      sctx.drawImage(wc.canvas, 0, 8, 128, 184, i * 54, 0, 54, 96);
      if (!clip.thumb || i === 2) { clip.thumb = await canvasToUrl(wc.canvas); clip.bg = edgeColors(wc.canvas); }
    }
    i++;
  }
  clip.strip = strip.toDataURL('image/jpeg', 0.6);
}

async function addFiles(files) {
  showMsg(''); showMsg('', false, 'autoMsg');
  const added = files.map((file) => ({ id: nextId++, file, name: file.name || 'vidéo', ready: false, error: null, in: 0, out: 0, duration: 0 }));
  state.clips.push(...added);
  renderClips();
  for (const clip of added) {
    try {
      await (isPhoto(clip.file) ? loadPhoto(clip) : loadVideo(clip));
      clip.ready = true;
    } catch (e) {
      console.error(e);
      clip.error = e.message || String(e);
    }
    renderClips();
    refreshPreview();
  }
  // Prend de l'avance pendant que la personne choisit son thème.
  for (const clip of added) if (clip.ready && state.clips.includes(clip)) await analyse(clip);
}

function renderClips() {
  renderThumbs();
  const ul = $('clipList');
  ul.innerHTML = '';
  state.clips.forEach((c, i) => {
    const li = document.createElement('li');
    li.className = 'clip' + (c.off ? ' off' : '');
    let body = '';
    if (c.error) body = '<div class="err"></div>';
    else if (!c.ready) body = '<div class="meta">Analyse…</div>';
    else {
      body = `<div class="meta"><span class="len"></span>${c.photo ? ' · photo' : ` sur ${fmt1(c.duration)} s${c.atrack ? '' : ' · sans son'}`}</div>
        <div class="trim pro">De <input type="number" inputmode="decimal" step="0.1" min="0" data-k="in" aria-label="Début" value="${fmt1(c.in)}">
        à <input type="number" inputmode="decimal" step="0.1" min="0" data-k="out" aria-label="Fin" value="${fmt1(c.out)}"> s</div>
        ${canReframe(c) ? `<div class="frame"><button type="button" class="chip${c.whole ? ' active' : ''}" data-op="whole">Image entière</button><button type="button" class="chip${c.whole ? '' : ' active'}" data-op="fill">Plein écran</button></div>` : ''}
        ${c.off ? '<button type="button" class="btn small" data-op="on">Remettre dans la vidéo</button>' : ''}`;
    }
    li.innerHTML = `<canvas class="cv" width="128" height="200"></canvas><div><div class="name"></div>${body}</div>
      <div class="ops">
        <button type="button" data-op="up" aria-label="Avancer" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" data-op="down" aria-label="Reculer" ${i === state.clips.length - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" data-op="del" aria-label="Supprimer">✕</button>
      </div>`;
    const cv = li.querySelector('.cv');
    if (c.thumb) loadImage(c.thumb).then((im) => cv.getContext('2d').drawImage(im, 0, 0, 128, 200)).catch(() => {});
    li.querySelector('.name').textContent = c.name;
    if (c.error) li.querySelector('.err').textContent = c.error;
    li.querySelectorAll('button[data-op]').forEach((b) => b.addEventListener('click', () => clipOp(c, b.dataset.op)));
    li.querySelectorAll('input[data-k]').forEach((inp) => inp.addEventListener('change', () => {
      let v = parseFloat(inp.value.replace(',', '.'));
      if (!Number.isFinite(v)) v = 0;
      if (inp.dataset.k === 'in') c.in = clamp(v, 0, Math.max(0, c.out - 0.3));
      else c.out = clamp(v, c.in + 0.3, c.duration);
      renderClips(); refreshPreview();
    }));
    if (c.ready && !c.off) li.appendChild(trimBar(c, li));
    ul.appendChild(li);
  });
  const tl = timeline();
  const ready = tl.segs.length > 0;
  const wide = state.clips.filter((c) => c.ready && !c.error && isWide(c));
  $('frameBox').hidden = !wide.length;
  if (wide.length) {
    const cur = wide.every((c) => c.whole) ? true : wide.some((c) => c.whole) ? null : false;
    chips('frameChips', [[true, '🖥️ Large : image entière'], [false, '📱 Portrait : plein écran']], cur, (v) => {
      stopPlay();
      wide.forEach((c) => setWhole(c, v));
      renderClips(); refreshPreview();
    });
  }
  $('btnExport').disabled = !ready || state.exporting;
  $('btnAuto').disabled = state.busy || !state.clips.some((c) => c.ready) || state.clips.some((c) => !c.ready && !c.error);
  $('previewEmpty').hidden = ready;
  $('btnPlay').hidden = !ready || player.on;
  const many = state.parts && tl.segs.length > 1;
  const longest = Math.max(0, ...parts(tl).map((p) => p.frames / FPS));
  $('totalInfo').textContent = ready
    ? `${many ? `${tl.segs.length} stories, ${fmt1(tl.total)} s en tout` : `Durée finale : ${fmt1(tl.total)} s`}${longest > 60 ? ' : attention, une story Instagram dure 60 s maximum.' : ''}`
    : '';
  $('btnNext').textContent = many ? `C'est bon, créer les ${tl.segs.length} stories →` : "C'est bon, créer la vidéo →";
  $('btnExport').textContent = many ? `Créer les ${tl.segs.length} stories` : 'Créer la vidéo';
}

function renderThumbs() {
  const box = $('thumbs');
  box.innerHTML = '';
  for (const c of state.clips) {
    const d = document.createElement('div');
    d.className = 'thumb' + (c.error ? ' bad' : '');
    if (c.thumb) d.style.backgroundImage = `url(${c.thumb})`;
    d.innerHTML = `<span>${c.error ? '⚠️' : !c.ready ? '…' : c.photo ? '📷' : fmt1(c.duration) + ' s'}</span><button type="button" aria-label="Retirer">✕</button>`;
    d.querySelector('button').addEventListener('click', () => clipOp(c, 'del'));
    box.appendChild(d);
  }
  const bad = state.clips.filter((c) => c.error);
  $('importErr').hidden = !bad.length;
  $('importErr').textContent = bad.map((c) => `${c.name} : ${c.error}`).join('\n');
}

/** Bande à deux poignées ; glisser le milieu déplace le passage entier. */
function trimBar(c, li) {
  const bar = document.createElement('div');
  bar.className = 'strip' + (c.photo ? ' photo' : '');
  if (c.strip) bar.style.backgroundImage = `url(${c.strip})`;
  bar.innerHTML = '<div class="sel"><i data-h="in"></i><i data-h="out"></i></div>';
  const sel = bar.firstChild;
  const paintSel = () => {
    sel.style.left = `${c.in / c.duration * 100}%`;
    sel.style.width = `${(c.out - c.in) / c.duration * 100}%`;
    li.querySelector('.len').textContent = `${fmt1(c.out - c.in)} s gardées`;
  };
  paintSel();
  // Montre l'image exacte de la coupe pendant le geste.
  let busy = false, want = null;
  const show = async (t) => {
    want = t;
    if (busy || c.photo) return;
    busy = true;
    try {
      while (want !== null) {
        const x = want; want = null;
        const wc = await c.previewSink.getCanvas(c.t0 + clamp(x, 0, c.duration - 0.05));
        if (wc) li.querySelector('.cv').getContext('2d').drawImage(coverCanvas(wc.canvas, 128, 200), 0, 0);
      }
    } catch (e) { console.warn(e); }
    busy = false;
  };
  sel.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stopPlay();
    const h = e.target.dataset.h || 'move';
    const x0 = e.clientX, a = c.in, b = c.out, w = bar.clientWidth;
    sel.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const d = (ev.clientX - x0) / w * c.duration;
      if (h === 'in') c.in = clamp(a + d, 0, b - 0.3);
      else if (h === 'out') c.out = clamp(b + d, a + 0.3, c.duration);
      else { c.in = clamp(a + d, 0, c.duration - (b - a)); c.out = c.in + (b - a); }
      paintSel();
      show(h === 'out' ? c.out : c.in);
    };
    const end = () => {
      sel.removeEventListener('pointermove', move);
      sel.removeEventListener('pointerup', end);
      sel.removeEventListener('pointercancel', end);
      renderClips(); refreshPreview();
    };
    sel.addEventListener('pointermove', move);
    sel.addEventListener('pointerup', end);
    sel.addEventListener('pointercancel', end);
  });
  return bar;
}

function clipOp(c, op) {
  const i = state.clips.indexOf(c);
  if (i < 0) return;
  if (op === 'on') c.off = false;
  if (op === 'whole' || op === 'fill') { stopPlay(); setWhole(c, op === 'whole'); }
  if (op === 'del') {
    state.clips.splice(i, 1);
    state.layers = state.layers.filter((l) => l.clipId !== c.id);
  }
  if (op === 'up' && i > 0) [state.clips[i - 1], state.clips[i]] = [state.clips[i], state.clips[i - 1]];
  if (op === 'down' && i < state.clips.length - 1) [state.clips[i + 1], state.clips[i]] = [state.clips[i], state.clips[i + 1]];
  renderClips(); refreshPreview();
}

// ---------- Aperçu ----------
const pctx = $('preview').getContext('2d');
let previewBusy = false, previewAgain = false;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Peint une image de la vidéo finale dans l'aperçu (540×960). */
let lastPaint = null;
function paint(img, seg, lt, t, tl) {
  lastPaint = [img, seg, lt, t, tl];
  hits = [];
  pctx.setTransform(1, 0, 0, 1, 0, 0);
  pctx.fillStyle = '#000'; pctx.fillRect(0, 0, 540, 960);
  pctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
  if (img) drawBase(pctx, img, seg, lt);
  drawOverlay(pctx, t, tl);
  if (!player.on) drawSelection();
}

function showTime(t, total) { $('scrubTime').textContent = `${fmt1(t)} s / ${fmt1(total)} s`; }

async function refreshPreview() {
  stopPlay();
  if (previewBusy) { previewAgain = true; return; }
  previewBusy = true;
  try {
    do {
      previewAgain = false;
      const tl = timeline();
      if (!tl.segs.length) { pctx.setTransform(1, 0, 0, 1, 0, 0); pctx.clearRect(0, 0, 540, 960); $('scrubTime').textContent = ''; break; }
      const t = ($('scrub').value / 1000) * tl.total;
      showTime(t, tl.total);
      const seg = tl.segs.find((s) => t >= s.start && t < s.start + s.dur);
      let img = null, lt = 0;
      if (seg) {
        const c = seg.clip;
        lt = t - seg.start;
        img = c.photo || (await c.previewSink.getCanvas(c.t0 + c.in + lt))?.canvas;
      }
      if (!player.on) paint(img, seg, lt, t, tl);
    } while (previewAgain);
  } catch (e) { console.error(e); }
  previewBusy = false;
}

// ---------- Déplacer les éléments dans l'aperçu ----------
/** Redessine sans redécoder la vidéo : assez rapide pour suivre le doigt. */
function repaint() { if (lastPaint && !player.on && lastPaint[4].segs.length) paint(...lastPaint); }

const layerOf = (key) => state.layers.find((l) => 'L' + l.id === key);
const selHit = () => hits.find((h) => h.key === state.sel);
let gesture = null;
const fingers = new Map();

// ---------- Annuler ----------
const undoStack = [];
let typing = null;     // texte en cours de saisie : une seule étape d'annulation par saisie

/** À appeler juste avant de modifier un élément. */
function remember() {
  undoStack.push({
    layers: state.layers.map((l) => ({ ...l })),
    pos: Object.fromEntries(Object.entries(state.pos).map(([k, p]) => [k, { ...p }])),
    noText: state.noText,
  });
  if (undoStack.length > 50) undoStack.shift();
  $('btnUndo').disabled = false;
}

function undo() {
  const u = undoStack.pop();
  if (!u) return;
  gesture = typing = null;
  // Les éléments d'un passage supprimé entre-temps ne reviennent pas.
  state.layers = u.layers.filter((l) => !l.clipId || state.clips.some((c) => c.id === l.clipId));
  state.pos = u.pos;
  setNoText(u.noText);
  if (state.sel && !layerOf(state.sel)) state.sel = null;
  $('btnUndo').disabled = !undoStack.length;
  showMsg('', false, 'playMsg');
  renderPanel();
  refreshPreview();
}

const canDelete = (key) => key === 'texte' || !!layerOf(key);

function removeSelected() {
  if (!canDelete(state.sel)) return;
  remember();
  if (state.sel === 'texte') setNoText(true);
  state.layers = state.layers.filter((l) => 'L' + l.id !== state.sel);
  select(null);
}

/** Enlève tous les éléments ajoutés et le texte du thème ; le logo et l'église restent. */
function clearAll() {
  if (!state.layers.length && state.noText) return;
  stopPlay();
  remember();
  state.layers = [];
  setNoText(true);
  state.sel = null;
  renderPanel();
  showMsg('Tout est enlevé. « Annuler » remet tout en place.', true, 'playMsg');
  refreshPreview();
}

/** Coin d'un élément (k = 1 : poignée en bas à droite, k = -1 : croix en haut à gauche), ramené dans l'écran. */
function handleAt(h, k = 1) {
  const x = k * (h.w / 2 + 20), y = k * (h.h / 2 + 20), c = Math.cos(h.p.r), s = Math.sin(h.p.r);
  return [clamp(h.cx + x * c - y * s, 45, W - 45), clamp(h.cy + x * s + y * c, 45, H - 45)];
}

function drawSelection() {
  const h = selHit();
  if (!h) return;
  pctx.save();
  if (gesture?.moved) {
    pctx.fillStyle = 'rgba(255,80,80,.28)';
    pctx.fillRect(0, 0, W, SAFE_TOP); pctx.fillRect(0, SAFE_BOTTOM, W, H - SAFE_BOTTOM);
    pctx.fillStyle = '#fff'; pctx.font = `600 38px ${FONT}`; pctx.textAlign = 'center'; pctx.textBaseline = 'middle';
    pctx.fillText('Caché par Instagram', W / 2, SAFE_TOP / 2);
    pctx.fillText('Caché par Instagram', W / 2, (SAFE_BOTTOM + H) / 2);
    if (Math.abs(h.cx - W / 2) < 1) { pctx.fillStyle = state.color; pctx.fillRect(W / 2 - 2, 0, 4, H); }
  }
  pctx.save();
  pctx.translate(h.cx, h.cy); pctx.rotate(h.p.r);
  pctx.lineWidth = 6; pctx.strokeStyle = '#fff'; pctx.setLineDash([22, 14]);
  pctx.strokeRect(-h.w / 2 - 20, -h.h / 2 - 20, h.w + 40, h.h + 40);
  pctx.restore();
  const [x, y] = handleAt(h);
  pctx.beginPath(); pctx.arc(x, y, 38, 0, 7);
  pctx.fillStyle = '#fff'; pctx.fill();
  pctx.fillStyle = '#14122b'; pctx.font = `700 48px ${FONT}`; pctx.textAlign = 'center'; pctx.textBaseline = 'middle';
  pctx.fillText('⤡', x, y + 2);
  if (canDelete(h.key)) {
    const [cx, cy] = handleAt(h, -1);
    pctx.beginPath(); pctx.arc(cx, cy, 38, 0, 7);
    pctx.fillStyle = '#e5484d'; pctx.fill();
    pctx.strokeStyle = '#fff'; pctx.lineWidth = 8; pctx.lineCap = 'round';
    pctx.beginPath();
    pctx.moveTo(cx - 14, cy - 14); pctx.lineTo(cx + 14, cy + 14); pctx.moveTo(cx + 14, cy - 14); pctx.lineTo(cx - 14, cy + 14);
    pctx.stroke();
  }
  pctx.restore();
}

function hitAt([x, y]) {
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i], c = Math.cos(-h.p.r), s = Math.sin(-h.p.r), dx = x - h.cx, dy = y - h.cy;
    // Au moins 60 unités de chaque côté : un petit emoji reste facile à toucher.
    if (Math.abs(dx * c - dy * s) <= Math.max(60, h.w / 2 + 15) && Math.abs(dx * s + dy * c) <= Math.max(60, h.h / 2 + 15)) return h;
  }
  return null;
}

function select(key) {
  const old = layerOf(state.sel);
  if (old && state.sel !== key && old.text?.trim() === '') state.layers = state.layers.filter((l) => l !== old);
  state.sel = key;
  typing = null;
  renderPanel();
  repaint();
}

function resize(p, s) { p.s = clamp(s, 0.25, 5); }

function initGestures(toggle) {
  const cv = $('preview');
  const at = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H]; };
  const pair = () => {
    const [a, b] = [...fingers.values()];
    return { d: Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1])), a: Math.atan2(b[1] - a[1], b[0] - a[0]) };
  };
  const turn = (p, r) => { r = Math.atan2(Math.sin(r), Math.cos(r)); p.r = Math.abs(r) < 0.09 ? 0 : r; };

  cv.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    const pt = at(e);
    fingers.set(e.pointerId, pt);
    cv.setPointerCapture(e.pointerId);
    if (player.on) { gesture = { mode: 'tap', x0: e.clientX, y0: e.clientY }; return; }
    let h = selHit();
    if (fingers.size === 2 && h) {
      const q = pair();
      if (!gesture?.moved) remember();
      gesture = { mode: 'pinch', p: h.p, s: h.p.s, r: h.p.r, ...q, moved: true };
      return;
    }
    if (fingers.size > 1) return;
    const corner = h && handleAt(h);
    const far = (c) => Math.hypot(pt[0] - c[0], pt[1] - c[1]);
    const cross = h && canDelete(h.key) && handleAt(h, -1);
    if (cross && far(cross) < 75 && far(cross) < far(corner)) {
      gesture = { mode: 'del', x0: e.clientX, y0: e.clientY };
      return;
    }
    if (corner && far(corner) < 85) {
      const dx = pt[0] - h.cx, dy = pt[1] - h.cy;
      gesture = { mode: 'corner', p: h.p, cx: h.cx, cy: h.cy, s: h.p.s, r: h.p.r, d: Math.max(20, Math.hypot(dx, dy)), a: Math.atan2(dy, dx), x0: e.clientX, y0: e.clientY };
      return;
    }
    h = hitAt(pt);
    if (h) {
      if (h.key !== state.sel) select(h.key);
      gesture = { mode: 'move', p: h.p, x: h.p.x, y: h.p.y, cx: h.cx, cy: h.cy, pt, x0: e.clientX, y0: e.clientY };
    } else gesture = { mode: 'tap', x0: e.clientX, y0: e.clientY };
  });
  // Touché sur un élément : on déplace l'élément. Touché à côté : la page défile normalement.
  cv.addEventListener('touchstart', (e) => { if (gesture && gesture.mode !== 'tap') e.preventDefault(); }, { passive: false });

  cv.addEventListener('pointermove', (e) => {
    if (!fingers.has(e.pointerId) || !gesture) return;
    const pt = at(e);
    fingers.set(e.pointerId, pt);
    const g = gesture;
    if (!g.moved && Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < 5) return;
    if (!g.moved && (g.mode === 'move' || g.mode === 'corner')) remember();
    g.moved = true;
    if (g.mode === 'move') {
      let cx = clamp(g.cx + pt[0] - g.pt[0], 0, W);
      const cy = clamp(g.cy + pt[1] - g.pt[1], 0, H);
      if (Math.abs(cx - W / 2) < 22) cx = W / 2;    // aimanté au centre
      g.p.x = g.x + cx - g.cx; g.p.y = g.y + cy - g.cy;
    } else if (g.mode === 'corner') {
      const dx = pt[0] - g.cx, dy = pt[1] - g.cy;
      resize(g.p, g.s * Math.hypot(dx, dy) / g.d);
      turn(g.p, g.r + Math.atan2(dy, dx) - g.a);
    } else if (g.mode === 'pinch' && fingers.size >= 2) {
      const q = pair();
      resize(g.p, g.s * q.d / g.d);
      turn(g.p, g.r + q.a - g.a);
    } else return;
    repaint();
  });
  const end = (e) => {
    if (!fingers.delete(e.pointerId) || !gesture) return;
    if (fingers.size) { gesture = { mode: 'wait', moved: true }; return; }
    const g = gesture;
    gesture = null;
    if (e.type === 'pointerup' && g.mode === 'del' && !g.moved) removeSelected();
    else if (e.type === 'pointerup' && g.mode === 'tap' && !g.moved) {
      if (state.sel && !player.on) select(null); else toggle();
    } else repaint();
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
}

/** Un élément n'apparaît pas sur la carte de fin : on revient sur les vidéos. */
function leaveEndCard(tl) {
  if ($('scrub').value / 1000 * tl.total >= tl.clipFrames / FPS - 0.5) $('scrub').value = 80;
}
function currentSeg() {
  const tl = timeline(), t = $('scrub').value / 1000 * tl.total;
  return tl.segs.find((x) => t >= x.start && t < x.start + x.dur) || tl.segs[0];
}

/** Prépare les éléments d'un style ; ceux qui se toucheraient sont décalés vers le bas. */
function styleLayers(st) {
  let bottom = 0;
  return st.layers.map((x) => {
    const l = { type: 'text', x: W / 2, y: 900, s: 1, r: 0, style: 'blanc', ...x };
    l.maxW = 960 / l.s - 60;
    const half = (l.type === 'arrow' ? 200 : measureText(pctx, l).h) * l.s / 2;
    l.y = Math.max(l.y, bottom + 18 + half);
    bottom = l.y + half;
    return l;
  });
}

/** Pose un style de story sur le passage affiché, à la place du style précédent de ce passage. */
async function applyStoryStyle(st) {
  const tl = timeline();
  if (!tl.segs.length) return;
  stopPlay();
  leaveEndCard(tl);
  remember();
  const clipId = currentSeg().clip.id;
  state.layers = state.layers.filter((l) => !(l.pack && l.clipId === clipId));
  const added = styleLayers(st).map((l) => ({ ...l, id: nextId++, pack: true, clipId }));
  state.layers.push(...added);
  setNoText(true);
  $('styleBox').hidden = true;
  state.sel = 'L' + added[0].id;
  renderPanel();
  showMsg('Style posé sur ce passage. Touchez chaque texte pour le changer.', true, 'playMsg');
  await refreshPreview();
}

function setNoText(v) { state.noText = v; $('tplOn').checked = !v; }

function renderStoryStyles() {
  const box = $('styleBox');
  box.innerHTML = '';
  for (const st of STORY_STYLES) {
    const b = document.createElement('button'), cv = document.createElement('canvas'), ctx = cv.getContext('2d');
    b.type = 'button';
    cv.width = 432; cv.height = 240;
    const g = ctx.createLinearGradient(0, 0, 432, 240);
    g.addColorStop(0, '#6d5a86'); g.addColorStop(1, '#2b3a55');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 432, 240);
    const layers = styleLayers(st), ys = layers.map((l) => l.y);
    ctx.scale(0.4, 0.4);
    ctx.translate(0, 300 - (Math.min(...ys) + Math.max(...ys)) / 2);
    for (const l of layers) drawLayer(ctx, l);
    b.append(cv, st.label);
    b.addEventListener('click', () => applyStoryStyle(st));
    box.appendChild(b);
  }
}

/** Ajoute un élément au milieu de l'écran et le sélectionne. */
async function addLayer(l) {
  const tl = timeline();
  if (!tl.segs.length) return;
  stopPlay();
  leaveEndCard(tl);
  remember();
  const n = state.layers.length % 5;
  const layer = { id: nextId++, x: W / 2, y: 620 + n * 90, s: 1, r: 0, style: 'sombre', clipId: null, ...l };
  state.layers.push(layer);
  $('emojiBox').hidden = $('styleBox').hidden = true;
  state.sel = 'L' + layer.id;
  renderPanel();
  if (layer.type === 'text') { $('elText').focus({ preventScroll: true }); $('elText').select(); }
  await refreshPreview();
}

function renderPanel() {
  const l = layerOf(state.sel), box = $('elPanel');
  box.hidden = !state.sel;
  $('dragHint').hidden = !!state.sel;
  if (!state.sel) return;
  $('elName').textContent = l ? { text: 'Texte', emoji: 'Emoji', image: 'Image', arrow: 'Flèche' }[l.type] : state.sel === 'logo' ? 'Logo' : state.sel === 'église' ? 'Nom de l\u2019église' : 'Texte du modèle';
  $('elText').hidden = !l || l.type !== 'text';
  if (l?.type === 'text' && $('elText').value !== l.text) $('elText').value = l.text;
  $('elStyle').hidden = !l || l.type !== 'text';
  $('elWhen').hidden = !l;
  $('elDel').hidden = !canDelete(state.sel);
  $('elReset').hidden = !!l;
  if (!l) return;
  if (l.type === 'text') chips('elStyle', Object.entries(TEXT_STYLES).map(([k, v]) => [k, v.label]), l.style, (v) => { remember(); l.style = v; renderPanel(); repaint(); });
  chips('elWhen', [[false, 'Toute la vidéo'], [true, 'Ce passage seulement']], !!l.clipId, (one) => {
    remember();
    l.clipId = one ? currentSeg()?.clip.id ?? null : null;
    renderPanel(); repaint();
  });
}

const EMOJIS = ['🙏', '🙌', '❤️', '🔥', '✨', '🎉', '✝️', '🕊️', '⛪', '📖', '🎶', '🎤', '👏', '😍', '😂', '🥹', '💧', '🎄', '⭐', '🌅', '💐', '💍', '📍', '⏰', '📅', '👉', '👇', '💯'];

function initElements() {
  $('addText').addEventListener('click', () => addLayer({ type: 'text', text: 'Votre texte' }));
  $('addEmoji').addEventListener('click', () => { $('emojiBox').hidden = !$('emojiBox').hidden; $('styleBox').hidden = true; });
  $('addStyle').addEventListener('click', () => {
    $('styleBox').hidden = !$('styleBox').hidden; $('emojiBox').hidden = true;
    if (!$('styleBox').hidden) renderStoryStyles();
  });
  $('addArrow').addEventListener('click', () => addLayer({ type: 'arrow' }));
  $('tplOn').addEventListener('change', (e) => { remember(); setNoText(!e.target.checked); if (state.sel && !layerOf(state.sel)) select(null); refreshPreview(); });
  for (const em of EMOJIS) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = em;
    b.addEventListener('click', () => addLayer({ type: 'emoji', text: em }));
    $('emojiBox').appendChild(b);
  }
  $('imgInput').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const url = URL.createObjectURL(f);
    try {
      const im = await loadImage(url);
      const r = Math.min(1, 1200 / Math.max(im.width, im.height)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.width * r)); c.height = Math.max(1, Math.round(im.height * r));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      await addLayer({ type: 'image', img: c });
    } catch { showMsg('Image illisible sur ce navigateur. Convertissez-la en JPEG ou PNG.', false, 'playMsg'); }
    URL.revokeObjectURL(url);
  });
  $('elText').addEventListener('input', (e) => { const l = layerOf(state.sel); if (l) { if (typing !== l.id) { remember(); typing = l.id; } l.text = e.target.value; repaint(); } });
  const zoom = (k) => { const h = selHit(); if (h) { remember(); resize(h.p, h.p.s * k); repaint(); } };
  $('elLess').addEventListener('click', () => zoom(1 / 1.15));
  $('elMore').addEventListener('click', () => zoom(1.15));
  $('elDel').addEventListener('click', removeSelected);
  $('btnUndo').addEventListener('click', undo);
  $('btnClear').addEventListener('click', clearAll);
  $('elReset').addEventListener('click', () => { remember(); Object.assign(posOf(state.sel), { x: 0, y: 0, s: 1, r: 0 }); repaint(); });
  $('elDone').addEventListener('click', () => select(null));
}

// ---------- Lecture de l'aperçu (image + son) ----------
const player = { on: false, token: 0, ctx: null, src: null };

function stopPlay() {
  player.token++;
  if (!player.on) return;
  player.on = false;
  try { player.src?.stop(); } catch { /* déjà arrêté */ }
  player.src = null;
  $('btnPlay').hidden = !timeline().segs.length;
  $('playWait').hidden = true;
}

async function play(from = 0) {
  stopPlay();
  const tl = timeline();
  if (!tl.segs.length || state.exporting) return;
  const tok = player.token;
  const alive = () => tok === player.token;
  player.on = true;
  $('btnPlay').hidden = true;
  $('playWait').hidden = false;
  // À faire tout de suite, pendant le geste : sinon l'iPhone bloque le son.
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* facultatif */ }
  const ac = (player.ctx ??= new AudioContext());
  const resumed = ac.resume().catch(() => {});
  try {
    state.cancel = false;
    const mix = await getMix(tl);
    await Promise.race([resumed, sleep(400)]);
    if (!alive()) return;

    const queue = [];
    let clock = null;      // fonction donnant le temps de lecture, une fois démarrée
    const produce = async () => {
      for (const seg of tl.segs) {
        let at = Math.max(0, from - seg.start);
        const c = seg.clip;
        if (at >= seg.dur) continue;
        if (c.photo) { queue.push({ seg, time: seg.start + at, img: c.photo }); continue; }
        const base = c.t0 + c.in;
        while (alive() && at < seg.dur) {
          let late = false;
          const sink = new CanvasSink(c.vtrack, { ...sinkOpts(c, 540, 960), poolSize: 8 });
          for await (const wc of sink.canvases(base + at, base + seg.dur)) {
            const time = seg.start + Math.max(at, wc.timestamp - base);
            // Téléphone trop lent : on saute en avant pour rester calé sur le son.
            if (clock && clock() - time > 0.8) { at = clock() + 0.3 - seg.start; late = true; break; }
            queue.push({ seg, time, img: wc.canvas });
            while (alive() && queue.length >= 4) await sleep(6);
            if (!alive()) return;
          }
          if (!late) break;
        }
        if (!alive()) return;
      }
    };
    produce().catch((e) => console.error('Lecture', e));
    for (let i = 0; i < 150 && !queue.length && alive() && from < tl.clipFrames / FPS; i++) await sleep(20);
    if (!alive()) return;

    const useAudio = ac.state === 'running';
    const now = () => (useAudio ? ac.currentTime : performance.now() / 1000);
    const t0 = now() + 0.03;
    if (mix && useAudio) {
      const src = ac.createBufferSource();
      src.buffer = mix; src.connect(ac.destination); src.start(t0, from);
      player.src = src;
    }
    clock = () => Math.max(from, from + now() - t0);
    $('playWait').hidden = true;
    let cur = null;
    const loop = () => {
      if (!alive()) return;
      const t = clock();
      if (t >= tl.total) { stopPlay(); $('scrub').value = 80; refreshPreview(); return; }
      while (queue.length && queue[0].time <= t) cur = queue.shift();
      const inClips = t < tl.clipFrames / FPS;
      paint(inClips && cur ? cur.img : null, cur?.seg, cur ? clamp(t - cur.seg.start, 0, cur.seg.dur) : 0, t, tl);
      $('scrub').value = t / tl.total * 1000;
      showTime(t, tl.total);
      requestAnimationFrame(loop);
    };
    loop();
  } catch (e) {
    if (!alive()) return;
    console.error(e);
    stopPlay();
    showMsg('Lecture impossible : ' + (e.message || e), false, 'playMsg');
  }
}

/** Le mixage est gardé en mémoire tant que le montage ne change pas. */
let mixCache = { key: null, buf: null };
async function getMix(tl, onStep) {
  const key = JSON.stringify([tl.total, tl.segs.map((s) => [s.clip.id, s.clip.in, s.start, s.dur]), state.mood, state.music && [state.music.name, state.music.size], state.volClip, state.volMusic]);
  if (mixCache.key !== key) mixCache = { key, buf: await mixAudio(tl, onStep) };
  return mixCache.buf;
}

// ---------- Son : mixage des vidéos + musique ----------
async function mixAudio(tl, onStep) {
  const total = tl.total;
  const sr = 48000;
  const clipAudio = state.volClip > 0 && tl.segs.some((s) => s.clip.atrack);
  const music = (state.mood || state.music) && state.volMusic > 0;
  if (!clipAudio && !music) return null;

  const oc = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
  if (clipAudio) {
    for (const seg of tl.segs) {
      const c = seg.clip;
      if (!c.atrack) continue;
      if (state.cancel) throw new DOMException('Annulé', 'AbortError');
      onStep?.(`Son de « ${c.name} »…`);
      const g = oc.createGain();
      const end = seg.start + seg.dur;
      g.gain.setValueAtTime(0, seg.start);
      g.gain.linearRampToValueAtTime(state.volClip, seg.start + 0.05);
      g.gain.setValueAtTime(state.volClip, Math.max(seg.start + 0.05, end - 0.05));
      g.gain.linearRampToValueAtTime(0, end);
      g.connect(oc.destination);
      const from = c.t0 + c.in, to = from + seg.dur;
      const sink = new AudioBufferSink(c.atrack);
      for await (const { buffer, timestamp } of sink.buffers(from, to)) {
        let when = seg.start + (timestamp - from), offset = 0;
        if (when < seg.start) { offset = seg.start - when; when = seg.start; }
        if (offset >= buffer.duration) continue;
        const src = oc.createBufferSource();
        src.buffer = buffer; src.connect(g);
        src.start(when, offset); src.stop(end);
      }
    }
  }
  if (music) {
    onStep?.('Musique…');
    const g = oc.createGain();
    const v = state.volMusic, fadeOut = Math.min(2, total / 3);
    g.gain.setValueAtTime(0, 0);
    g.gain.linearRampToValueAtTime(v, Math.min(0.6, total / 4));
    g.gain.setValueAtTime(v, total - fadeOut);
    g.gain.linearRampToValueAtTime(0, total);
    g.connect(oc.destination);
    const src = oc.createBufferSource();
    src.buffer = state.mood ? await musicLoop(state.mood) : await oc.decodeAudioData(await state.music.arrayBuffer());
    src.loop = true;
    src.connect(g); src.start(0); src.stop(total);
  }
  onStep?.('Mixage du son…');
  return oc.startRendering();
}

async function pickAudioCodec() {
  const opts = { numberOfChannels: 2, sampleRate: 48000 };
  if (await canEncodeAudio('aac', opts)) return 'aac';
  try {
    const m = await import('./lib/mediabunny-aac-encoder.min.mjs');
    m.registerAacEncoder();
    if (await canEncodeAudio('aac', opts)) return 'aac';
  } catch (e) { console.warn('Encodeur AAC de secours indisponible', e); }
  return null;
}

// ---------- Export ----------
function setProgress(p, text) {
  $('progressBar').style.width = `${Math.round(clamp(p) * 100)}%`;
  if (text) $('progressText').textContent = text;
}

/** Fichiers à créer : toute la vidéo, ou une story par passage (la carte de fin suit la dernière). */
function parts(tl) {
  if (!tl.segs.length) return [];
  if (!state.parts) return [{ segs: tl.segs, startFrame: 0, frames: tl.totalFrames, endFrames: tl.endFrames }];
  return tl.segs.map((s, i) => {
    const endFrames = i === tl.segs.length - 1 ? tl.endFrames : 0;
    return { segs: [s], startFrame: s.startFrame, frames: s.frames + endFrames, endFrames };
  });
}

/** Morceau du son complet : la musique continue d'une story à l'autre. */
function sliceAudio(buf, p) {
  const sr = buf.sampleRate, from = Math.round(p.startFrame / FPS * sr);
  const len = Math.min(Math.round(p.frames / FPS * sr), buf.length - from);
  const out = new AudioBuffer({ numberOfChannels: buf.numberOfChannels, length: len, sampleRate: sr });
  const ramp = Math.min(480, len >> 1);   // 10 ms, pour éviter un « clic » à la coupe
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch).slice(from, from + len);
    for (let i = 0; i < ramp; i++) { d[i] *= i / ramp; d[len - 1 - i] *= i / ramp; }
    out.copyToChannel(d, ch);
  }
  return out;
}

/** Crée un fichier MP4 pour un morceau de la timeline. */
async function renderPart(ctx, tl, p, audio, audioCodec, onFrame) {
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const vSrc = new CanvasSource(ctx.canvas, { codec: 'avc', bitrate: QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(vSrc, { frameRate: FPS });
  let aSrc = null;
  if (audio && audioCodec) {
    aSrc = new AudioBufferSource({ codec: audioCodec, bitrate: 160e3 });
    output.addAudioTrack(aSrc);
  }
  await output.start();

  let frame = 0;
  const check = () => { if (state.cancel) throw new DOMException('Annulé', 'AbortError'); };
  const tick = async () => {
    drawOverlay(ctx, (p.startFrame + frame) / FPS, tl);
    await vSrc.add(frame / FPS, 1 / FPS);
    frame++;
    onFrame();
  };
  try {
    for (const seg of p.segs) {
      const c = seg.clip;
      if (c.photo) {
        for (let i = 0; i < seg.frames; i++) {
          check();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          drawBase(ctx, c.photo, seg, i / FPS);
          await tick();
        }
        continue;
      }
      const sink = new CanvasSink(c.vtrack, { ...sinkOpts(c, W, H), poolSize: 3 });
      const start = c.t0 + c.in;
      const stamps = Array.from({ length: seg.frames }, (_, i) => start + i / FPS);
      let last = null, i = 0;
      for await (const wc of sink.canvasesAtTimestamps(stamps)) {
        check();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const img = wc?.canvas || last;
        if (seg.index === 0 || state.parts || state.style.transition !== 'glisse') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
        if (img) drawBase(ctx, img, seg, i / FPS);
        if (wc) last = wc.canvas;
        i++;
        await tick();
      }
    }
    for (let i = 0; i < p.endFrames; i++) {
      check();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      await tick();
    }
    if (aSrc) await aSrc.add(audio);
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  }
  return output.target.buffer;
}

async function exportVideo() {
  stopPlay();
  const tl = timeline();
  if (!tl.segs.length || state.exporting) return;
  state.exporting = true; state.cancel = false;
  showMsg('');
  $('btnExport').disabled = true;
  $('progressWrap').hidden = false;
  $('result').hidden = true;
  setProgress(0, 'Préparation…');
  let wakeLock = null;
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* facultatif */ }
  const t0 = performance.now();

  try {
    if (!(await canEncodeVideo('avc', { width: W, height: H }))) {
      throw new Error('Ce navigateur ne sait pas créer de MP4 (H.264). Utilisez Chrome (Android) ou Safari (iPhone) à jour.');
    }
    const mixed = await getMix(tl, (s) => setProgress(0, s));
    const audioCodec = mixed ? await pickAudioCodec() : null;
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');

    const list = parts(tl), many = list.length > 1;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const made = [];
    let done = 0;
    for (const [i, p] of list.entries()) {
      const audio = mixed && (many ? sliceAudio(mixed, p) : mixed);
      const buffer = await renderPart(ctx, tl, p, audio, audioCodec, () => {
        done++;
        if (done % 5 === 0) setProgress(done / tl.totalFrames * 0.99, many ? `Story ${i + 1} / ${list.length}` : `Image ${done} / ${tl.totalFrames}`);
      });
      const name = `culte-${state.tpl}-${stamp}${many ? `-${String(i + 1).padStart(2, '0')}` : ''}.mp4`;
      made.push({ file: new File([buffer], name, { type: 'video/mp4' }), dur: p.frames / FPS, poster: p.segs[0].clip.thumb });
    }
    showResults(made, tl.total, (performance.now() - t0) / 1000);
    setProgress(1, 'Terminé ✔');
    if (mixed && !audioCodec) showMsg('Vidéo créée sans son : ce navigateur ne sait pas encoder l’audio AAC.');
    else if (!canShareFiles([made[0].file])) showMsg('Le partage direct n’est pas disponible ici : enregistrez, puis partagez depuis la galerie.', true);
  } catch (e) {
    if (e.name === 'AbortError') showMsg('Création annulée.', true);
    else { console.error(e); showMsg('Erreur : ' + (e.message || e)); }
  } finally {
    state.exporting = false;
    $('progressWrap').hidden = true;
    try { await wakeLock?.release(); } catch { /* rien */ }
    renderClips();
  }
}

const canShareFiles = (files) => !!navigator.canShare?.({ files });

function showResults(made, total, secs) {
  state.results.forEach((r) => URL.revokeObjectURL(r.url));
  state.results = made.map((r) => ({ ...r, url: URL.createObjectURL(r.file) }));
  const many = made.length > 1, [first] = state.results;
  const size = made.reduce((s, r) => s + r.file.size, 0);
  $('resultInfo').textContent = `${many ? `${made.length} stories · ` : ''}${fmt1(total)} s · ${(size / 1e6).toFixed(1)} Mo · ${many ? 'créées' : 'créée'} en ${secs.toFixed(0)} s`;
  $('resultOne').hidden = many;
  $('resultMany').hidden = !many;
  $('resultList').innerHTML = '';
  if (!many) {
    $('resultVideo').src = first.url;
    $('btnDownload').href = first.url;
    $('btnDownload').download = first.file.name;
    $('btnShare').hidden = !canShareFiles([first.file]);
  } else {
    $('resultVideo').removeAttribute('src');
    const files = state.results.map((r) => r.file);
    $('btnShareAll').hidden = !canShareFiles(files);
    $('btnShareAll').textContent = `Partager les ${files.length} stories`;
    $('btnSaveAll').textContent = `Enregistrer les ${files.length} stories`;
    state.results.forEach((r, i) => {
      const li = document.createElement('li');
      li.innerHTML = '<video controls playsinline preload="metadata"></video><strong></strong><button type="button" class="btn small primary">Partager</button><a class="btn small">Enregistrer</a>';
      const v = li.querySelector('video');
      if (r.poster) v.poster = r.poster;
      v.src = r.url;
      li.querySelector('strong').textContent = `Story ${i + 1} · ${fmt1(r.dur)} s`;
      const b = li.querySelector('button'), link = li.querySelector('a');
      b.hidden = !canShareFiles([r.file]);
      b.addEventListener('click', () => share([r.file]));
      link.href = r.url; link.download = r.file.name;
      $('resultList').appendChild(li);
    });
  }
  $('result').hidden = false;
}

async function saveAll() {
  for (const a of $('resultList').querySelectorAll('a')) { a.click(); await sleep(500); }
}

async function share(files) {
  if (!files.length) return;
  // Le texte de publication est copié pour pouvoir le coller dans Instagram / Facebook.
  // Sans « await » : l'iPhone exige que le partage suive immédiatement le toucher.
  if (state.caption) navigator.clipboard?.writeText(state.caption).catch(() => {});
  try {
    const data = { files };
    if (state.caption && navigator.canShare?.({ ...data, text: state.caption })) data.text = state.caption;
    await navigator.share(data);
  } catch (e) {
    if (e.name !== 'AbortError') showMsg('Partage impossible : ' + e.message + '. Enregistrez puis partagez depuis la galerie.');
  }
}

// ---------- Choix rapides (puces) ----------
function chips(containerId, options, current, onPick) {
  const box = $(containerId);
  box.innerHTML = '';
  for (const [value, label] of options) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (value === current ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => onPick(value));
    box.appendChild(b);
  }
}

function renderStyleUI() {
  const st = state.style;
  chips('filterChips', Object.entries(FILTERS).map(([k, v]) => [k, v.label]), st.filter, (v) => { st.filter = v; renderStyleUI(); refreshPreview(); });
  chips('transitionChips', Object.entries(TRANSITIONS), st.transition, (v) => { st.transition = v; renderStyleUI(); refreshPreview(); });
  chips('textAnimChips', Object.entries(TEXT_ANIMS), st.textAnim, (v) => { st.textAnim = v; renderStyleUI(); refreshPreview(); });
  $('motion').checked = st.motion;
  const moodOpts = [[null, 'Aucune'], ...Object.entries(MOODS).map(([k, v]) => [k, `${v.emoji} ${v.label}`]), ['__file', '📁 Ma musique']];
  chips('moodChips', moodOpts, state.mood ?? (state.music ? '__file' : null), (v) => {
    if (v === '__file') { $('musicInput').click(); return; }
    state.mood = v; state.music = null; renderStyleUI();
  });
  $('musicName').textContent = state.music ? `📁 ${state.music.name}` : '';
  $('btnListen').hidden = !state.mood;
  if (state.mood) musicLoop(state.mood).catch((e) => console.warn('Musique', e));
  if (!canFilter) $('filterNote').hidden = false;
}

function renderTemplateUI() {
  const t = TEMPLATES[state.tpl];
  chips('templates', Object.entries(TEMPLATES).map(([k, v]) => [k, `${v.emoji} ${v.label}`]), state.tpl, (v) => { state.tpl = v; if (!layerOf(state.sel)) select(null); renderTemplateUI(); });
  $('lblTitle').textContent = t.title;
  $('txtTitle').value = state.texts[state.tpl].title;
  const subField = $('txtSub').closest('.field');
  subField.hidden = !t.sub;
  if (t.sub) { $('lblSub').textContent = t.sub; $('txtSub').value = state.texts[state.tpl].sub; }
  renderClips();
  refreshPreview();
}

function renderCaption() {
  $('caption').value = state.caption;
}

/** Applique une proposition (thème ou IA) : modèle, textes, effets, musique, texte de publication. */
function applyProposal(p) {
  if (state.sel && !layerOf(state.sel)) state.sel = null;
  state.tpl = TEMPLATES[p.tpl] ? p.tpl : 'recap';
  state.texts[state.tpl] = { title: p.title ?? '', sub: p.sub ?? '' };
  state.style = {
    filter: FILTERS[p.filter] ? p.filter : 'aucun',
    transition: TRANSITIONS[p.transition] ? p.transition : 'fondu',
    motion: !!p.motion,
    textAnim: TEXT_ANIMS[p.textAnim] ? p.textAnim : 'fondu',
  };
  state.baseLook = { ...state.style };
  setNoText(false);
  state.version = 0;
  if (!state.music) state.mood = MOODS[p.mood] ? p.mood : null;
  state.caption = p.caption || '';
  renderTemplateUI(); renderStyleUI(); renderCaption();
}

function renderThemes() {
  const box = $('themeGrid');
  box.innerHTML = '';
  for (const th of THEMES) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'theme';
    b.innerHTML = `<span class="em">${th.emoji}</span><span>${esc(th.label)}</span>`;
    b.addEventListener('click', () => {
      applyProposal(th);
      box.querySelectorAll('.theme').forEach((x) => x.classList.toggle('active', x === b));
      showMsg(`Thème « ${th.label} » appliqué : modèle, effets, musique et texte de publication. Modifiez ce que vous voulez.`, true, 'aiMsg');
    });
    box.appendChild(b);
  }
}

// ---------- Montage automatique et mode Facile ----------
const LOOKS = [
  { filter: 'lumineux', transition: 'blanc', motion: true, textAnim: 'fondu' },
  { filter: 'contraste', transition: 'zoom', motion: false, textAnim: 'monte' },
  { filter: 'doux', transition: 'fondu', motion: true, textAnim: 'machine' },
  { filter: 'chaud', transition: 'glisse', motion: true, textAnim: 'monte' },
];

async function autoEdit(version) {
  if (state.busy) return;
  stopPlay();
  const clips = state.clips.filter((c) => c.ready);
  if (!clips.length) return;
  if (state.sel) select(null);
  // Débloque le son pendant le geste, la lecture démarre après l'analyse.
  (player.ctx ??= new AudioContext()).resume().catch(() => {});
  state.busy = true;
  $('btnAuto').disabled = $('btnOther').disabled = true;
  try {
    for (let i = 0; i < clips.length; i++) {
      $('btnAuto').textContent = `Je regarde vos images… ${i + 1}/${clips.length}`;
      await analyse(clips[i]);
    }
    state.version = version;
    // Un moment recueilli (Sainte-Cène…) ne reçoit pas d'effet énergique.
    const looks = LOOKS.filter((l) => state.mood !== 'solennel' || l.transition !== 'zoom');
    const v = version % (looks.length + 1);
    state.style = { ...(v === 0 ? state.baseLook : looks[v - 1]) };
    const end = TEMPLATES[state.tpl].endCard ? END_CARD : 0;
    const present = clips.filter((c) => state.clips.includes(c));
    const dropped = state.parts ? planEach(present, state.each, version) : plan(present, state.target - end, version);
    renderStyleUI(); renderClips();
    showMsg(dropped ? `${dropped} élément${dropped > 1 ? 's' : ''} laissé${dropped > 1 ? 's' : ''} de côté pour tenir en ${state.target} s. Choisissez une durée plus longue pour tout garder.` : '', true, 'playMsg');
  } catch (e) {
    console.error(e);
    showMsg('Montage impossible : ' + (e.message || e), false, 'autoMsg');
    return;
  } finally {
    state.busy = false;
    $('btnAuto').textContent = '⚡ Créer mon montage';
    $('btnOther').disabled = false;
    renderClips();
  }
  if (state.easy && state.step !== 2) setStep(2);
  $('previewCard').scrollIntoView({ block: 'start' });
  play(0);
}

function setStep(n, push = true) {
  if (n !== 3 && state.exporting) state.cancel = true;
  if (n !== 2) { stopPlay(); if (state.sel) select(null); }
  else if (n !== state.step) refreshPreview();
  if (push && n !== state.step) history.pushState({ step: n }, '');
  state.step = n;
  document.body.dataset.step = n;
  document.querySelectorAll('#steps li').forEach((li, i) => {
    li.classList.toggle('active', i + 1 === n);
    li.classList.toggle('done', i + 1 < n);
  });
  if (state.easy) window.scrollTo(0, 0);
}

function setMode(easy) {
  state.easy = easy;
  try { localStorage.setItem('cs-mode', easy ? 'easy' : 'pro'); } catch { /* facultatif */ }
  document.body.classList.toggle('easy', easy);
  $('btnMode').textContent = easy ? '⚙️ Personnaliser' : '✨ Mode facile';
}

// ---------- Assistant IA ----------
async function askAI() {
  const description = $('aiPrompt').value.trim();
  if (description.length < 3) { showMsg('Décrivez votre vidéo en quelques mots (ex. « baptême de 3 jeunes, ambiance joyeuse »).', false, 'aiMsg'); return; }
  if (!navigator.onLine) { showMsg('Pas de connexion Internet : utilisez les thèmes ci-dessus, ils marchent hors ligne.', false, 'aiMsg'); return; }
  const btn = $('btnAI');
  btn.disabled = true; btn.textContent = 'L’IA réfléchit…';
  showMsg('', false, 'aiMsg');
  $('aiResults').innerHTML = '';
  try {
    const tl = timeline();
    const res = await fetch(AI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ description, clips: tl.segs.length, duration: tl.total, church: state.church }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
    renderProposals(data.proposals || []);
  } catch (e) {
    console.error(e);
    showMsg('L’IA est indisponible pour le moment (' + e.message + '). Les thèmes ci-dessus restent utilisables.', false, 'aiMsg');
  } finally {
    btn.disabled = false; btn.textContent = '✨ Proposer avec l’IA';
  }
}

function renderProposals(list) {
  const box = $('aiResults');
  box.innerHTML = '';
  list.forEach((p) => {
    const div = document.createElement('div');
    div.className = 'proposal';
    const tags = [
      `${TEMPLATES[p.tpl]?.emoji || ''} ${TEMPLATES[p.tpl]?.label || p.tpl}`,
      FILTERS[p.filter]?.label,
      TRANSITIONS[p.transition],
      p.motion ? 'Zoom lent' : null,
      MOODS[p.mood] ? `${MOODS[p.mood].emoji} ${MOODS[p.mood].label}` : 'Son des vidéos',
    ].filter(Boolean);
    div.innerHTML = `<strong></strong><p class="why"></p>
      <p class="ptitle"></p>
      <div class="tags">${tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
      <button type="button" class="btn small primary">Appliquer</button>`;
    div.querySelector('strong').textContent = p.name;
    div.querySelector('.why').textContent = p.why;
    div.querySelector('.ptitle').textContent = [p.title, p.sub].filter(Boolean).join(' · ');
    div.querySelector('button').addEventListener('click', () => {
      applyProposal(p);
      box.querySelectorAll('.proposal').forEach((x) => x.classList.toggle('active', x === div));
      document.querySelectorAll('.theme.active').forEach((x) => x.classList.remove('active'));
      showMsg(p.tpl === 'verset'
        ? 'Proposition appliquée. Vérifiez le texte du verset dans votre Bible : l’IA peut se tromper.'
        : 'Proposition appliquée. Modifiez ce que vous voulez.', true, 'aiMsg');
    });
    box.appendChild(div);
  });
}

// ---------- Interface ----------
async function setLogo(url) {
  state.logoUrl = url;
  state.logoImg = url ? await loadImage(url).catch(() => null) : null;
  $('logoPreview').src = url || '';
  $('logoPreview').hidden = !url;
  $('logoClear').hidden = !url;
  refreshPreview();
}

function init() {
  $('txtChurch').value = state.church;
  $('txtEnd').value = state.endText;
  $('color').value = state.color;
  if (state.logoUrl) setLogo(state.logoUrl);

  $('fileInput').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
  $('txtTitle').addEventListener('input', (e) => { state.texts[state.tpl].title = e.target.value; refreshPreview(); });
  $('txtSub').addEventListener('input', (e) => { state.texts[state.tpl].sub = e.target.value; refreshPreview(); });
  $('txtChurch').addEventListener('input', (e) => { state.church = e.target.value; saveSettings(); refreshPreview(); });
  $('txtEnd').addEventListener('input', (e) => { state.endText = e.target.value; saveSettings(); refreshPreview(); });
  $('color').addEventListener('input', (e) => { state.color = e.target.value; saveSettings(); refreshPreview(); });
  $('logoInput').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    // Réduit le logo (max 512 px) pour pouvoir l'enregistrer sur le téléphone.
    const img = await loadImage(URL.createObjectURL(f));
    const r = Math.min(1, 512 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    await setLogo(c.toDataURL('image/png'));
    saveSettings();
  });
  $('logoClear').addEventListener('click', async () => { await setLogo(null); saveSettings(); });
  $('musicInput').addEventListener('change', (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    state.music = f; state.mood = null; renderStyleUI();
  });
  $('btnListen').addEventListener('click', () => {
    const playing = previewMusic(state.mood);
    $('btnListen').textContent = playing ? '⏹ Arrêter' : '▶ Écouter 10 s';
    if (playing) setTimeout(() => { $('btnListen').textContent = '▶ Écouter 10 s'; }, 10500);
  });
  $('motion').addEventListener('change', (e) => { state.style.motion = e.target.checked; refreshPreview(); });
  $('volClip').addEventListener('input', (e) => { state.volClip = e.target.value / 100; $('volClipOut').textContent = `${e.target.value} %`; });
  $('volMusic').addEventListener('input', (e) => { state.volMusic = e.target.value / 100; $('volMusicOut').textContent = `${e.target.value} %`; });
  $('scrub').addEventListener('input', refreshPreview);
  const toggle = () => {
    if (player.on) { stopPlay(); refreshPreview(); return; }
    if (state.sel) select(null);
    const v = Number($('scrub').value);
    play(v <= 80 ? 0 : v / 1000 * timeline().total);
  };
  $('btnPlay').addEventListener('click', toggle);
  initGestures(toggle);
  initElements();
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlay(); });
  $('btnAuto').addEventListener('click', () => autoEdit(0));
  $('btnOther').addEventListener('click', () => autoEdit(state.version + 1));
  $('btnMode').addEventListener('click', () => {
    setMode(!state.easy);
    if (state.easy) setStep(timeline().segs.length ? 2 : 1);
  });
  $('btnBack1').addEventListener('click', () => setStep(1));
  $('btnBack2').addEventListener('click', () => setStep(2));
  $('btnNext').addEventListener('click', () => { setStep(3); exportVideo(); });
  window.addEventListener('popstate', (e) => setStep(e.state?.step || 1, false));
  const format = () => {
    for (const id of ['formatChips', 'formatChips2']) {
      chips(id, [[false, '🎞️ Une seule vidéo'], [true, '📱 Plusieurs stories courtes']], state.parts, (v) => {
        state.parts = v; saveSettings(); format(); renderClips(); refreshPreview();
      });
    }
    $('durationLabel').textContent = state.parts ? 'Durée de chaque story (au maximum)' : 'Durée totale';
    const [key, list] = state.parts ? ['each', [5, 10, 15, 30]] : ['target', [15, 30, 60]];
    chips('durationChips', list.map((s) => [s, `${s} s`]), state[key], (v) => { state[key] = v; format(); });
    $('formatHint').hidden = !state.parts;
  };
  format();
  $('btnExport').addEventListener('click', exportVideo);
  $('btnCancel').addEventListener('click', () => { state.cancel = true; });
  $('btnShare').addEventListener('click', () => share(state.results.map((r) => r.file)));
  $('btnShareAll').addEventListener('click', () => share(state.results.map((r) => r.file)));
  $('btnSaveAll').addEventListener('click', saveAll);
  $('btnAI').addEventListener('click', askAI);
  $('caption').addEventListener('input', (e) => { state.caption = e.target.value; });
  $('btnCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(state.caption); $('btnCopy').textContent = 'Copié ✔'; }
    catch { $('caption').select(); document.execCommand('copy'); $('btnCopy').textContent = 'Copié ✔'; }
    setTimeout(() => { $('btnCopy').textContent = 'Copier'; }, 1500);
  });

  if (!('VideoEncoder' in window)) {
    showMsg('Ce navigateur est trop ancien pour créer des vidéos. Mettez à jour Chrome (Android) ou iOS (Safari).');
  }
  renderThemes();
  applyProposal(THEMES[0]);
  $('themeGrid').firstChild.classList.add('active');
  setMode(state.easy);
  history.replaceState({ step: 1 }, '');
  setStep(1, false);

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker', e));
  }
}

init();

// Accès pour les tests depuis la console.
window.__cs = { state, addFiles, exportVideo, timeline, applyProposal, askAI, autoEdit, play, stopPlay, player, setStep, setMode, addLayer, select, applyStoryStyle, STORY_STYLES };
Object.defineProperty(window.__cs, 'hits', { get: () => hits });
