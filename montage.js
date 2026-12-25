// Montage automatique : note les images de chaque clip (netteté, mouvement, lumière)
// puis choisit le meilleur passage de chacun pour tenir dans la durée voulue.
import { CanvasSink } from 'mediabunny';

const AW = 72, AH = 128;
const MIN_LEN = 1.2;      // en dessous, un plan est illisible
const PHOTO_MAX = 4;      // durée maximale d'une photo dans un montage automatique

const probe = document.createElement('canvas');
probe.width = AW; probe.height = AH;
const probeCtx = probe.getContext('2d', { willReadFrequently: true });

function measure(img, prev) {
  probeCtx.drawImage(img, 0, 0, AW, AH);
  const px = probeCtx.getImageData(0, 0, AW, AH).data;
  const g = new Float32Array(AW * AH);
  let light = 0;
  for (let i = 0; i < g.length; i++) {
    g[i] = 0.3 * px[i * 4] + 0.59 * px[i * 4 + 1] + 0.11 * px[i * 4 + 2];
    light += g[i];
  }
  light /= g.length;
  let sharp = 0, motion = 0;
  for (let y = 1; y < AH - 1; y++) {
    for (let x = 1; x < AW - 1; x++) {
      const i = y * AW + x;
      sharp += Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - AW] - g[i + AW]);
    }
  }
  if (prev) for (let i = 0; i < g.length; i++) motion += Math.abs(g[i] - prev[i]);
  const exposure = light < 30 || light > 235 ? 0.4 : 1;
  return { g, sharp: sharp / g.length, motion: motion / g.length, exposure };
}

/** Analyse un clip une seule fois ; le résultat est gardé dans clip.analysis. */
export function analyse(c) {
  return (c.analysing ??= doAnalyse(c));
}

async function doAnalyse(c) {
  if (c.photo) {
    const m = measure(c.photo, null);
    c.analysis = { samples: [], step: 1, quality: m.sharp * m.exposure };
    return;
  }
  const step = Math.max(0.5, c.duration / 40);
  const stamps = [];
  for (let t = 0; t < c.duration; t += step) stamps.push(t);
  const raw = [];
  try {
    const sink = new CanvasSink(c.vtrack, { width: AW, height: AH, fit: 'cover', poolSize: 2 });
    let prev = null, i = 0;
    for await (const wc of sink.canvasesAtTimestamps(stamps.map((t) => c.t0 + t))) {
      const t = stamps[i++];
      if (!wc) continue;
      const m = measure(wc.canvas, prev);
      prev = m.g;
      raw.push({ t, sharp: m.sharp, motion: m.motion, exposure: m.exposure });
    }
  } catch (e) { console.warn('Analyse impossible', c.name, e); }
  const maxS = Math.max(0.001, ...raw.map((r) => r.sharp));
  const maxM = Math.max(0.001, ...raw.map((r) => r.motion));
  c.analysis = {
    step,
    samples: raw.map((r) => ({ t: r.t, score: (0.7 * r.sharp / maxS + 0.3 * r.motion / maxM) * r.exposure })),
    quality: raw.length ? raw.reduce((s, r) => s + r.sharp * r.exposure, 0) / raw.length : 0,
  };
}

/** Meilleur passage de `len` secondes ; rank 1, 2… = passages suivants, sans chevauchement. */
export function bestWindow(c, len, rank = 0) {
  if (c.photo || len >= c.duration - 0.05) return 0;
  const { samples, step } = c.analysis;
  const cands = [];
  for (let s = 0; s <= c.duration - len + 1e-6; s += Math.min(step, 0.5)) {
    const inside = samples.filter((x) => x.t >= s - step / 2 && x.t <= s + len);
    let score = inside.length ? inside.reduce((a, x) => a + x.score, 0) / inside.length : 0;
    if (s < 0.3 || s + len > c.duration - 0.3) score *= 0.95;   // le téléphone bouge au début et à la fin
    cands.push({ s, score });
  }
  cands.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const k of cands) {
    if (picked.every((p) => Math.abs(p.s - k.s) >= len)) picked.push(k);
    if (picked.length > rank) break;
  }
  return picked.length ? picked[rank % picked.length].s : 0;
}

/** Répartit `avail` secondes entre les clips. Renvoie le nombre de clips laissés de côté. */
export function plan(clips, avail, rank = 0) {
  const room = Math.max(1, Math.floor(avail / MIN_LEN));
  const kept = new Set([...clips].sort((a, b) => b.analysis.quality - a.analysis.quality).slice(0, room));
  // Les clips courts sont pris en entier, le temps restant est partagé entre les autres.
  const max = (c) => (c.photo ? PHOTO_MAX : c.duration);
  let left = avail, n = kept.size;
  for (const c of [...kept].sort((a, b) => max(a) - max(b))) {
    const len = Math.floor(Math.min(max(c), left / n) * 30 + 1e-6) / 30;   // images entières : ne dépasse jamais `avail`
    left -= len; n--;
    c.in = bestWindow(c, len, rank);
    c.out = c.in + len;
  }
  for (const c of clips) c.off = !kept.has(c);
  return clips.length - kept.size;
}

/** Une story par clip : le meilleur passage de chacun, `len` secondes au plus. */
export function planEach(clips, len, rank = 0) {
  for (const c of clips) {
    const n = Math.floor(Math.min(c.photo ? 5 : c.duration, len) * 30 + 1e-6) / 30;
    c.in = bestWindow(c, n, rank);
    c.out = c.in + n;
    c.off = false;
  }
  return 0;
}
