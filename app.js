// Culte Studio : montage de stories 100 % dans le navigateur (WebCodecs via Mediabunny).
import {
  Input, ALL_FORMATS, BlobSource, CanvasSink, AudioBufferSink,
  Output, Mp4OutputFormat, BufferTarget, CanvasSource, AudioBufferSource,
  QUALITY_HIGH, canEncodeVideo, canEncodeAudio,
} from 'mediabunny';
import { MOODS, scheduleMusic, previewMusic } from './music.js';
import { THEMES, FILTERS, TRANSITIONS, TEXT_ANIMS } from './themes.js';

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
  exporting: false,
  cancel: false,
  resultUrl: null,
  resultFile: null,
};
let nextId = 1;

function saveSettings() {
  try {
    localStorage.setItem('cs-settings', JSON.stringify({
      church: state.church, endText: state.endText, color: state.color, logoUrl: state.logoUrl,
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
    if (c.error || !c.ready) continue;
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

/** Dessine l'image d'un clip (coordonnées 1080×1920). lt = temps dans le clip. */
function drawBase(ctx, img, seg, lt) {
  const st = state.style;
  let scale = 1, dx = 0;
  if (st.motion) {
    const p = clamp(lt / seg.dur);
    scale *= seg.index % 2 ? 1.1 - 0.1 * p : 1 + 0.1 * p;   // zoom avant / arrière en alternance
  }
  if (seg.index > 0) {
    const ti = easeOut(clamp(lt / 0.4));
    if (st.transition === 'zoom') scale *= 1 + 0.3 * (1 - ti);
    if (st.transition === 'glisse') dx = W * (1 - ti);
  }
  ctx.save();
  if (canFilter) ctx.filter = FILTERS[st.filter]?.css || 'none';
  ctx.translate(W / 2 + dx, H / 2);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -W / 2, -H / 2, W, H);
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
function textBlock(ctx, text, { x, y, maxW, size, weight = 700, color = '#fff', align = 'center', lh = 1.2, maxLines = 8, chars = Infinity }) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  let lines = wrap(ctx, text, maxW);
  if (lines.length > maxLines) { lines = lines.slice(0, maxLines); lines[maxLines - 1] += '…'; }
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

/**
 * Dessine les habillages du modèle par-dessus l'image (coordonnées 1080×1920).
 * t = temps dans la vidéo finale, tl = timeline().
 */
function drawOverlay(ctx, t, tl) {
  const tpl = state.tpl;
  const { title, sub } = state.texts[tpl];
  const accent = state.color;
  const total = tl.total;
  const clipEnd = tl.clipFrames / FPS;
  ctx.save();

  if (tpl === 'recap') {
    const s0 = 0.25;
    const a = win(t, s0, Math.min(4.2, clipEnd - 0.2));
    if (a > 0) {
      const an = anim(t, s0, a);
      const g = ctx.createLinearGradient(0, H * 0.45, 0, H);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${0.75 * a})`);
      ctx.fillStyle = g; ctx.fillRect(0, H * 0.45, W, H * 0.55);
      ctx.globalAlpha = an.alpha;
      ctx.fillStyle = accent; ctx.fillRect(90, 1290 + an.dy, 130, 12);
      shadow(ctx, true);
      const size = fitSize(ctx, title || ' ', 900, 3, 104, 60, 800);
      const h = textBlock(ctx, title, { x: 90, y: 1330 + an.dy, maxW: 900, size, weight: 800, align: 'left', lh: 1.1, maxLines: 3, chars: an.chars });
      const left = an.chars - title.length;
      if (sub && left > 0) textBlock(ctx, sub, { x: 90, y: 1350 + an.dy + h, maxW: 900, size: 52, weight: 500, align: 'left', color: 'rgba(255,255,255,.9)', maxLines: 3, chars: left });
      shadow(ctx, false); ctx.globalAlpha = 1;
    }
  } else if (tpl === 'verset') {
    const s0 = 0.3;
    const a = win(t, s0, clipEnd - 0.1, 0.7, 0.5);
    if (a > 0) {
      const an = anim(t, s0 + 0.4, a);
      ctx.fillStyle = `rgba(0,0,0,${0.5 * a})`; ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = a; shadow(ctx, true);
      ctx.font = '800 220px Georgia, serif'; ctx.fillStyle = accent; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText('“', W / 2, 560 + an.dy);
      ctx.globalAlpha = an.alpha;
      const size = fitSize(ctx, sub || ' ', 900, 9, 70, 40, 600);
      ctx.font = `600 ${size}px ${FONT}`;
      const lines = Math.min(9, wrap(ctx, sub || '', 900).length);
      const blockH = lines * size * 1.3;
      const y0 = Math.max(780, H * 0.5 - blockH / 2) + an.dy;
      textBlock(ctx, sub, { x: W / 2, y: y0, maxW: 900, size, weight: 600, lh: 1.3, maxLines: 9, chars: an.chars });
      if (title && an.chars > (sub || '').length) {
        textBlock(ctx, title, { x: W / 2, y: y0 + blockH + 50, maxW: 900, size: 58, weight: 800, color: accent, chars: an.chars - sub.length });
      }
      shadow(ctx, false); ctx.globalAlpha = 1;
    }
    if (state.church && t < clipEnd) {
      shadow(ctx, true);
      textBlock(ctx, state.church, { x: W / 2, y: H - 230, maxW: 900, size: 40, weight: 600, color: 'rgba(255,255,255,.85)' });
      shadow(ctx, false);
    }
  } else if (tpl === 'louange') {
    const s0 = 0.6;
    const a = win(t, s0, Math.min(6.5, clipEnd - 0.2), 0.5, 0.5);
    if (a > 0 && (title || sub)) {
      const an = anim(t, s0, a);
      const dx = state.style.textAnim === 'machine' ? 0 : (1 - easeOut(a)) * -120;
      ctx.globalAlpha = an.alpha;
      ctx.font = `800 72px ${FONT}`;
      const tw1 = ctx.measureText(title).width;
      ctx.font = `500 46px ${FONT}`;
      const tw = Math.min(860, Math.max(tw1, ctx.measureText(sub).width));
      const boxW = tw + 110, boxH = sub ? 200 : 130, x = 60 + dx, y = 1440 + an.dy;
      ctx.fillStyle = 'rgba(10,8,25,.62)'; roundRect(ctx, x, y, boxW, boxH, 24); ctx.fill();
      ctx.fillStyle = accent; roundRect(ctx, x + 26, y + 30, 12, boxH - 60, 6); ctx.fill();
      textBlock(ctx, title, { x: x + 64, y: y + 32, maxW: 860, size: 72, weight: 800, align: 'left', maxLines: 1, chars: an.chars });
      if (sub) textBlock(ctx, sub, { x: x + 64, y: y + 122, maxW: 860, size: 46, weight: 500, align: 'left', color: 'rgba(255,255,255,.85)', maxLines: 1, chars: an.chars - title.length });
      ctx.globalAlpha = 1;
    }
  } else if (tpl === 'simple') {
    if (title) {
      const s0 = 0.2;
      const a = win(t, s0, clipEnd - 0.1, 0.4, 0.3);
      const an = anim(t, s0, a);
      ctx.font = `700 56px ${FONT}`;
      const lines = wrap(ctx, title, 860).slice(0, 3);
      const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 80, bh = lines.length * 56 * 1.25 + 50;
      const y = H - 330 - bh + an.dy;
      ctx.globalAlpha = an.alpha;
      ctx.fillStyle = 'rgba(0,0,0,.55)'; roundRect(ctx, (W - bw) / 2, y, bw, bh, 22); ctx.fill();
      textBlock(ctx, title, { x: W / 2, y: y + 25, maxW: 860, size: 56, weight: 700, lh: 1.25, maxLines: 3, chars: an.chars });
      ctx.globalAlpha = 1;
    }
  }

  // Logo permanent (en haut à droite) pendant les vidéos.
  if (t < clipEnd) drawLogo(ctx, W - 150, 190, 150, 0.95);

  // Transitions entre les clips : passage par le noir ou le blanc.
  const tr = state.style.transition;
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

// ---------- Import des vidéos ----------
async function addFiles(files) {
  showMsg('');
  for (const file of files) {
    const clip = { id: nextId++, file, name: file.name || 'video', ready: false, error: null, in: 0, out: 0, duration: 0 };
    state.clips.push(clip);
    renderClips();
    try {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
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
        previewSink: new CanvasSink(vtrack, { width: 540, height: 960, fit: 'cover' }),
      });
      const thumbSink = new CanvasSink(vtrack, { width: 128, height: 200, fit: 'cover' });
      const wc = await thumbSink.getCanvas(t0 + Math.min(1, duration / 2));
      if (wc) clip.thumb = await canvasToUrl(wc.canvas);
      clip.ready = true;
    } catch (e) {
      console.error(e);
      clip.error = e.message || String(e);
    }
    renderClips();
    refreshPreview();
  }
}

function renderClips() {
  const ul = $('clipList');
  ul.innerHTML = '';
  state.clips.forEach((c, i) => {
    const li = document.createElement('li');
    li.className = 'clip';
    const thumb = c.thumb ? `<img src="${c.thumb}" alt="">` : '<div class="ph"></div>';
    let body;
    if (c.error) body = '<div class="name"></div><div class="err"></div>';
    else if (!c.ready) body = '<div class="name"></div><div class="meta">Analyse…</div>';
    else body = `<div class="name"></div>
      <div class="meta">${fmt1(c.duration)} s · ${c.res} · ${c.codec}${c.atrack ? '' : ' · sans son'}</div>
      <div class="trim">De <input type="number" inputmode="decimal" step="0.1" min="0" data-k="in" value="${fmt1(c.in)}">
        à <input type="number" inputmode="decimal" step="0.1" min="0" data-k="out" value="${fmt1(c.out)}"> s</div>`;
    li.innerHTML = `${thumb}<div>${body}</div>
      <div class="ops">
        <button type="button" data-op="up" aria-label="Monter" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" data-op="down" aria-label="Descendre" ${i === state.clips.length - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" data-op="del" aria-label="Supprimer">✕</button>
      </div>`;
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
    ul.appendChild(li);
  });
  const tl = timeline();
  const ready = tl.segs.length > 0;
  $('btnExport').disabled = !ready || state.exporting;
  $('previewEmpty').hidden = ready;
  $('totalInfo').textContent = ready
    ? `Durée finale : ${fmt1(tl.total)} s${tl.total > 60 ? ' : attention, une story Instagram dure 60 s maximum.' : ''}`
    : '';
}

function clipOp(c, op) {
  const i = state.clips.indexOf(c);
  if (op === 'del') state.clips.splice(i, 1);
  if (op === 'up' && i > 0) [state.clips[i - 1], state.clips[i]] = [state.clips[i], state.clips[i - 1]];
  if (op === 'down' && i < state.clips.length - 1) [state.clips[i + 1], state.clips[i]] = [state.clips[i], state.clips[i + 1]];
  renderClips(); refreshPreview();
}

// ---------- Aperçu ----------
const pctx = $('preview').getContext('2d');
let previewBusy = false, previewAgain = false;

async function refreshPreview() {
  if (previewBusy) { previewAgain = true; return; }
  previewBusy = true;
  try {
    do {
      previewAgain = false;
      const tl = timeline();
      if (!tl.segs.length) { pctx.setTransform(1, 0, 0, 1, 0, 0); pctx.clearRect(0, 0, 540, 960); $('scrubTime').textContent = ''; break; }
      const t = ($('scrub').value / 1000) * tl.total;
      $('scrubTime').textContent = `${fmt1(t)} s / ${fmt1(tl.total)} s`;
      const seg = tl.segs.find((s) => t >= s.start && t < s.start + s.dur);
      pctx.setTransform(1, 0, 0, 1, 0, 0);
      pctx.fillStyle = '#000'; pctx.fillRect(0, 0, 540, 960);
      pctx.setTransform(0.5, 0, 0, 0.5, 0, 0);
      if (seg) {
        const c = seg.clip;
        const lt = t - seg.start;
        const wc = await c.previewSink.getCanvas(c.t0 + c.in + lt);
        if (wc) drawBase(pctx, wc.canvas, seg, lt);
      }
      drawOverlay(pctx, t, tl);
    } while (previewAgain);
  } catch (e) { console.error(e); }
  previewBusy = false;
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
    if (state.mood) {
      scheduleMusic(oc, g, state.mood, 0, total);
    } else {
      const buf = await oc.decodeAudioData(await state.music.arrayBuffer());
      const src = oc.createBufferSource();
      src.buffer = buf; src.loop = true;
      src.connect(g); src.start(0); src.stop(total);
    }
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

async function exportVideo() {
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
    const mixed = await mixAudio(tl, (s) => setProgress(0, s));
    const audioCodec = mixed ? await pickAudioCodec() : null;

    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');

    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
    const vSrc = new CanvasSource(canvas, { codec: 'avc', bitrate: QUALITY_HIGH, keyFrameInterval: 2 });
    output.addVideoTrack(vSrc, { frameRate: FPS });
    let aSrc = null;
    if (mixed && audioCodec) {
      aSrc = new AudioBufferSource({ codec: audioCodec, bitrate: 160e3 });
      output.addAudioTrack(aSrc);
    }
    await output.start();

    let frame = 0;
    const tick = async () => {
      drawOverlay(ctx, frame / FPS, tl);
      await vSrc.add(frame / FPS, 1 / FPS);
      frame++;
      if (frame % 5 === 0) setProgress(frame / tl.totalFrames * 0.97, `Image ${frame} / ${tl.totalFrames}`);
    };

    for (const seg of tl.segs) {
      const c = seg.clip;
      const sink = new CanvasSink(c.vtrack, { width: W, height: H, fit: 'cover', poolSize: 3 });
      const start = c.t0 + c.in;
      const stamps = Array.from({ length: seg.frames }, (_, i) => start + i / FPS);
      let last = null, i = 0;
      for await (const wc of sink.canvasesAtTimestamps(stamps)) {
        if (state.cancel) throw new DOMException('Annulé', 'AbortError');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const img = wc?.canvas || last;
        if (seg.index === 0 || state.style.transition !== 'glisse') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); }
        if (img) drawBase(ctx, img, seg, i / FPS);
        if (wc) last = wc.canvas;
        i++;
        await tick();
      }
    }
    for (let i = 0; i < tl.endFrames; i++) {
      if (state.cancel) throw new DOMException('Annulé', 'AbortError');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      await tick();
    }

    if (aSrc) { setProgress(0.98, 'Encodage du son…'); await aSrc.add(mixed); }
    setProgress(0.99, 'Finalisation…');
    await output.finalize();

    const blob = new Blob([output.target.buffer], { type: 'video/mp4' });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const file = new File([blob], `culte-${state.tpl}-${stamp}.mp4`, { type: 'video/mp4' });
    if (state.resultUrl) URL.revokeObjectURL(state.resultUrl);
    state.resultUrl = URL.createObjectURL(blob);
    state.resultFile = file;

    $('resultVideo').src = state.resultUrl;
    $('btnDownload').href = state.resultUrl;
    $('btnDownload').download = file.name;
    const canShare = !!navigator.canShare?.({ files: [file] });
    $('btnShare').hidden = !canShare;
    const secs = ((performance.now() - t0) / 1000).toFixed(0);
    $('resultInfo').textContent = `${fmt1(tl.total)} s · ${(blob.size / 1e6).toFixed(1)} Mo · créée en ${secs} s`;
    $('result').hidden = false;
    setProgress(1, 'Terminé ✔');
    if (mixed && !audioCodec) showMsg('Vidéo créée sans son : ce navigateur ne sait pas encoder l’audio AAC.');
    else if (!canShare) showMsg('Le partage direct n’est pas disponible ici : enregistrez la vidéo, puis partagez-la depuis la galerie.', true);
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

async function share() {
  if (!state.resultFile) return;
  // Le texte de publication est copié pour pouvoir le coller dans Instagram / Facebook.
  if (state.caption) { try { await navigator.clipboard.writeText(state.caption); } catch { /* facultatif */ } }
  try {
    const data = { files: [state.resultFile] };
    if (state.caption && navigator.canShare?.({ ...data, text: state.caption })) data.text = state.caption;
    await navigator.share(data);
  } catch (e) {
    if (e.name !== 'AbortError') showMsg('Partage impossible : ' + e.message + '. Enregistrez la vidéo puis partagez-la depuis la galerie.');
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
  if (!canFilter) $('filterNote').hidden = false;
}

function renderTemplateUI() {
  const t = TEMPLATES[state.tpl];
  chips('templates', Object.entries(TEMPLATES).map(([k, v]) => [k, `${v.emoji} ${v.label}`]), state.tpl, (v) => { state.tpl = v; renderTemplateUI(); });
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
  state.tpl = TEMPLATES[p.tpl] ? p.tpl : 'recap';
  state.texts[state.tpl] = { title: p.title ?? '', sub: p.sub ?? '' };
  state.style = {
    filter: FILTERS[p.filter] ? p.filter : 'aucun',
    transition: TRANSITIONS[p.transition] ? p.transition : 'fondu',
    motion: !!p.motion,
    textAnim: TEXT_ANIMS[p.textAnim] ? p.textAnim : 'fondu',
  };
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
  $('btnExport').addEventListener('click', exportVideo);
  $('btnCancel').addEventListener('click', () => { state.cancel = true; });
  $('btnShare').addEventListener('click', share);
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
  renderStyleUI();
  renderTemplateUI();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker', e));
  }
}

init();

// Accès pour les tests depuis la console.
window.__cs = { state, addFiles, exportVideo, timeline, applyProposal, askAI };
