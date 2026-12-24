// Musiques d'ambiance composées par l'appli (Web Audio) : aucune œuvre existante, donc aucun droit d'auteur.
// Chaque ambiance = une suite d'accords + des « instruments » synthétiques.

export const MOODS = {
  paisible: { label: 'Paisible', emoji: '🕊️' },
  louange:  { label: 'Louange',  emoji: '🙌' },
  joyeux:   { label: 'Joyeux',   emoji: '☀️' },
  solennel: { label: 'Solennel', emoji: '🕯️' },
  noel:     { label: 'Noël',     emoji: '🎄' },
};

const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// Accords en notes MIDI (basse + 3 ou 4 voix).
const PROG = {
  // D : I – V – vi – IV
  paisible: { bpm: 70, chords: [[50, 62, 66, 69], [45, 61, 64, 69], [47, 62, 66, 71], [43, 62, 67, 71]] },
  // E : I – V/7 – vi – IV (sus)
  louange:  { bpm: 72, chords: [[40, 64, 68, 71, 75], [47, 63, 66, 71], [49, 64, 68, 73], [45, 64, 69, 71, 76]] },
  // G : I – V – vi – IV, plus rapide
  joyeux:   { bpm: 112, chords: [[43, 67, 71, 74], [50, 66, 69, 74], [52, 67, 71, 76], [48, 67, 72, 76]] },
  // Am : i – VI – III – VII
  solennel: { bpm: 60, chords: [[45, 60, 64, 69], [41, 60, 65, 69], [48, 60, 64, 67], [43, 62, 67, 71]] },
  // G : I – IV – I – V
  noel:     { bpm: 84, chords: [[43, 67, 71, 74], [48, 67, 72, 76], [43, 67, 71, 74], [50, 66, 69, 74]] },
};

function makeReverb(ctx, seconds = 3.2, decay = 2.5) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    // Bruit déterministe (pas de Math.random : même rendu à chaque export).
    let seed = 12345 + ch * 999;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      d[i] = ((seed / 0x7fffffff) * 2 - 1) * Math.pow(1 - i / len, decay);
    }
  }
  const c = ctx.createConvolver();
  c.buffer = buf;
  return c;
}

function noiseBuffer(ctx) {
  const len = ctx.sampleRate;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 777;
  for (let i = 0; i < len; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; d[i] = (seed / 0x7fffffff) * 2 - 1; }
  return buf;
}

function pad(ctx, out, notes, t, dur, { type = 'triangle', cutoff = 1200, vol = 0.05, attack = 1.2 }) {
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass'; f.frequency.value = cutoff; f.Q.value = 0.4;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + attack);
  g.gain.setValueAtTime(vol, t + dur - 0.2);
  g.gain.linearRampToValueAtTime(0, t + dur + 1.4);
  f.connect(g); g.connect(out);
  for (const n of notes.slice(1)) {
    for (const det of [-7, 7]) {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = hz(n); o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 1.5);
    }
  }
  // Basse douce
  const b = ctx.createOscillator(); b.type = 'sine'; b.frequency.value = hz(notes[0]);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(0, t); bg.gain.linearRampToValueAtTime(vol * 1.6, t + attack * 0.6);
  bg.gain.setValueAtTime(vol * 1.6, t + dur - 0.2); bg.gain.linearRampToValueAtTime(0, t + dur + 0.8);
  b.connect(bg); bg.connect(out); b.start(t); b.stop(t + dur + 1);
}

function pluck(ctx, out, freq, t, { vol = 0.08, decay = 0.9, type = 'triangle' } = {}) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(g); g.connect(out); o.start(t); o.stop(t + decay + 0.05);
}

function bell(ctx, out, freq, t, vol = 0.05) {
  for (const [ratio, v, d] of [[1, 1, 2.2], [2.76, 0.35, 1.2], [5.4, 0.15, 0.6]]) {
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = freq * ratio;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol * v, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + d + 0.05);
  }
}

function kick(ctx, out, t, vol = 0.25) {
  const o = ctx.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.14);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
  o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.35);
}

function shaker(ctx, out, noise, t, vol = 0.025) {
  const s = ctx.createBufferSource(); s.buffer = noise;
  const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 7000;
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
  s.connect(f); f.connect(g); g.connect(out); s.start(t, (t * 0.37) % 0.9, 0.08);
}

/**
 * Programme la musique dans un AudioContext (temps réel ou hors ligne).
 * @param dest nœud de sortie, start/duration en secondes.
 */
export function scheduleMusic(ctx, dest, mood, start, duration) {
  const p = PROG[mood] || PROG.paisible;
  const beat = 60 / p.bpm;
  const bar = beat * 4;

  const master = ctx.createGain(); master.gain.value = 2.4;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18; comp.ratio.value = 3;
  const dry = ctx.createGain(); dry.gain.value = 0.75;
  const wet = ctx.createGain(); wet.gain.value = mood === 'joyeux' ? 0.25 : 0.55;
  const rev = makeReverb(ctx);
  const bus = ctx.createGain();
  bus.connect(dry); bus.connect(rev); rev.connect(wet);
  dry.connect(comp); wet.connect(comp); comp.connect(master); master.connect(dest);
  const noise = noiseBuffer(ctx);

  const end = start + duration;
  let i = 0;
  for (let t = start; t < end; t += bar, i++) {
    const ch = p.chords[i % p.chords.length];
    const d = Math.min(bar, end - t + 0.5);
    switch (mood) {
      case 'louange':
        pad(ctx, bus, ch, t, d, { type: 'sawtooth', cutoff: 700 + 250 * Math.sin(i), vol: 0.022, attack: 1.6 });
        // Notes de piano qui « respirent »
        [0, 1.5, 2.5].forEach((b, k) => pluck(ctx, bus, hz(ch[1 + (k % (ch.length - 1))] + 12), t + b * beat, { vol: 0.05, decay: 2.2, type: 'sine' }));
        break;
      case 'joyeux':
        pad(ctx, bus, ch, t, d, { type: 'triangle', cutoff: 1800, vol: 0.03, attack: 0.3 });
        for (let k = 0; k < 8; k++) {
          const tt = t + k * beat / 2;
          if (tt >= end) break;
          pluck(ctx, bus, hz(ch[1 + (k % (ch.length - 1))] + 12), tt, { vol: 0.055, decay: 0.45 });
          if (k % 2) shaker(ctx, bus, noise, tt);
        }
        kick(ctx, bus, t, 0.22); kick(ctx, bus, t + 2 * beat, 0.18);
        break;
      case 'solennel':
        pad(ctx, bus, ch, t, d, { type: 'sawtooth', cutoff: 520, vol: 0.026, attack: 2.2 });
        pluck(ctx, bus, hz(ch[0] + 12), t, { vol: 0.07, decay: 3, type: 'sine' });
        break;
      case 'noel':
        pad(ctx, bus, ch, t, d, { type: 'triangle', cutoff: 1100, vol: 0.03, attack: 0.9 });
        [0, 1, 2, 3].forEach((b) => {
          const n = ch[1 + ((b + i) % (ch.length - 1))] + 24;
          if (t + b * beat < end) bell(ctx, bus, hz(n), t + b * beat, b === 0 ? 0.06 : 0.04);
        });
        break;
      default: // paisible
        pad(ctx, bus, ch, t, d, { type: 'triangle', cutoff: 1000, vol: 0.04, attack: 1.4 });
        [0, 2].forEach((b, k) => pluck(ctx, bus, hz(ch[2 + k] + 12), t + b * beat + 0.02, { vol: 0.04, decay: 2.5, type: 'sine' }));
    }
  }
  return master;
}

const loops = new Map();

/**
 * Compose une boucle de 4 mesures, une seule fois par ambiance (gardée en mémoire).
 * La résonance de la fin est reportée sur le début : le raccord ne s'entend pas.
 */
export function musicLoop(mood) {
  if (!loops.has(mood)) {
    const job = (async () => {
      const rate = 24000, tail = 4;
      const len = Math.round((PROG[mood] || PROG.paisible).chords.length * 4 * 60 / PROG[mood].bpm * rate);
      const oc = new OfflineAudioContext(2, len + tail * rate, rate);
      scheduleMusic(oc, oc.destination, mood, 0, len / rate - 0.001);
      const full = await oc.startRendering();
      const loop = new AudioBuffer({ numberOfChannels: 2, length: len, sampleRate: rate });
      for (let ch = 0; ch < 2; ch++) {
        const src = full.getChannelData(ch), dst = loop.getChannelData(ch);
        dst.set(src.subarray(0, len));
        for (let i = len; i < src.length; i++) dst[i - len] += src[i];
      }
      return loop;
    })();
    job.catch(() => loops.delete(mood));
    loops.set(mood, job);
  }
  return loops.get(mood);
}

let liveCtx = null, liveStop = null;

/** Écoute d'un extrait de 10 s. Renvoie false si on a arrêté une écoute en cours. */
export function previewMusic(mood) {
  if (liveStop) { liveStop(); liveStop = null; return false; }
  liveCtx ??= new AudioContext();
  liveCtx.resume();
  const out = liveCtx.createGain();
  out.connect(liveCtx.destination);
  const t = liveCtx.currentTime + 0.05;
  out.gain.setValueAtTime(1, t + 8.5); out.gain.linearRampToValueAtTime(0, t + 10);
  scheduleMusic(liveCtx, out, mood, t, 10);
  const timer = setTimeout(() => { liveStop = null; }, 10500);
  liveStop = () => { clearTimeout(timer); out.gain.cancelScheduledValues(0); out.gain.value = 0; out.disconnect(); };
  return true;
}
