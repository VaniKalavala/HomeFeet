// Built-in background music for the AD Video Maker. Each track is composed
// here (chords, melody, drums) and rendered in the browser with the Web Audio
// API, so there are no audio files and no copyright issues: HomeFeet owns them.

type Layer = 'pad' | 'piano' | 'pluck' | 'bass' | 'bell' | 'ep' | 'strings' | 'saw';
type Recipe = {
  id: string; title: string; mood: string; bpm: number; root: number; // root = MIDI note of the key
  chords: number[][];                     // semitones from root, one chord per bar
  layers: Layer[];
  arp?: number[];                         // 16th-note steps (index into chord, -1 = rest)
  bassPattern?: string;                   // 16 chars: x = root note, o = fifth, . = rest
  drums?: { kick?: string; snare?: string; hat?: string; clap?: string; tom?: string; tabla?: string; shaker?: string };
  melody?: number[];                      // per 8th note across 2 bars: semitone from root (99 = rest)
  swing?: number;
};

const P = (s: string) => s; // readability for 16-step patterns

export const AD_TRACKS: Recipe[] = [
  { id: 'calm-piano', title: 'Calm Piano', mood: 'Calm', bpm: 72, root: 60, chords: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]], layers: ['piano', 'pad'], arp: [0, -1, 1, -1, 2, -1, 1, -1, 0, -1, 1, -1, 2, -1, 1, -1] },
  { id: 'corporate-uplift', title: 'Corporate Uplift', mood: 'Corporate', bpm: 112, root: 62, chords: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]], layers: ['pluck', 'pad', 'bass'], arp: [0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1], bassPattern: P('x...x...x...x.o.'), drums: { kick: P('x...x...x...x...'), clap: P('....x.......x...'), hat: P('..x...x...x...x.') } },
  { id: 'festive', title: 'Festive Celebration', mood: 'Festive / Offers', bpm: 118, root: 67, chords: [[0, 4, 7], [5, 9, 12], [10, 14, 17], [0, 4, 7]], layers: ['bell', 'pad', 'bass'], bassPattern: P('x..x..x.x..x..x.'), drums: { tabla: P('x.xx..x.x.xx..x.'), kick: P('x.......x.......'), shaker: P('xxxxxxxxxxxxxxxx') }, melody: [12, 14, 16, 14, 12, 99, 9, 7, 9, 12, 14, 12, 9, 7, 4, 99] },
  { id: 'upbeat-pop', title: 'Upbeat Pop', mood: 'Energetic', bpm: 124, root: 57, chords: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]], layers: ['saw', 'bass', 'pad'], bassPattern: P('x.x.x.x.x.x.x.x.'), drums: { kick: P('x...x...x...x...'), snare: P('....x.......x...'), hat: P('x.x.x.x.x.x.x.x.') } },
  { id: 'luxury-ambient', title: 'Luxury Ambient', mood: 'Premium', bpm: 64, root: 63, chords: [[0, 4, 7, 11], [5, 9, 12, 16], [9, 12, 16, 19], [7, 11, 14, 17]], layers: ['pad', 'bell'], melody: [19, 99, 99, 99, 16, 99, 99, 99, 14, 99, 99, 99, 11, 99, 99, 99] },
  { id: 'morning-acoustic', title: 'Morning Acoustic', mood: 'Fresh', bpm: 96, root: 67, chords: [[0, 4, 7], [5, 9, 12], [9, 12, 16], [7, 11, 14]], layers: ['pluck', 'bass'], arp: [0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2], bassPattern: P('x.......o.......'), drums: { shaker: P('.x.x.x.x.x.x.x.x'), kick: P('x.......x.......') } },
  { id: 'cinematic-rise', title: 'Cinematic Rise', mood: 'Grand', bpm: 80, root: 62, chords: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]], layers: ['strings', 'bass', 'pad'], bassPattern: P('x...............'), drums: { tom: P('x.....x...x.....'), kick: P('x.......x.......') } },
  { id: 'lofi-chill', title: 'Lo-fi Chill', mood: 'Relaxed', bpm: 78, root: 65, chords: [[2, 5, 9, 12], [7, 11, 14, 17], [0, 4, 7, 11], [9, 12, 16, 19]], layers: ['ep', 'bass'], bassPattern: P('x.....x...x.....'), drums: { kick: P('x.....x...x.....'), snare: P('....x.......x...'), hat: P('x.x.x.x.x.x.x.x.') }, swing: 0.18 },
  { id: 'happy-family', title: 'Happy Family', mood: 'Warm', bpm: 110, root: 60, chords: [[0, 4, 7], [9, 12, 16], [5, 9, 12], [7, 11, 14]], layers: ['pluck', 'bass', 'bell'], arp: [0, -1, 2, 1, -1, 2, 0, -1, 0, -1, 2, 1, -1, 2, 0, -1], bassPattern: P('x...o...x...o...'), drums: { clap: P('....x.......x...'), kick: P('x.......x.......'), shaker: P('..x...x...x...x.') }, melody: [16, 16, 14, 12, 14, 99, 12, 99, 9, 9, 12, 14, 16, 99, 99, 99] },
  { id: 'inspiring-piano', title: 'Inspiring Piano', mood: 'Hopeful', bpm: 90, root: 64, chords: [[9, 12, 16], [5, 9, 12], [0, 4, 7], [7, 11, 14]], layers: ['piano', 'strings', 'bass'], arp: [0, 1, 2, 1, 2, 1, 0, 1, 0, 1, 2, 1, 2, 1, 0, 1], bassPattern: P('x.......x.......'), drums: { kick: P('x.......x.......') } },
  { id: 'modern-electronic', title: 'Modern Electronic', mood: 'Modern', bpm: 118, root: 57, chords: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]], layers: ['pluck', 'pad', 'bass'], arp: [0, 1, 2, 3, 2, 1, 0, 1, 0, 1, 2, 3, 2, 1, 0, 1], bassPattern: P('..x...x...x...x.'), drums: { kick: P('x...x...x...x...'), hat: P('..x...x...x...x.'), clap: P('....x.......x...') } },
  { id: 'energetic-promo', title: 'Energetic Promo', mood: 'Bold', bpm: 128, root: 64, chords: [[0, 3, 7], [10, 14, 17], [8, 12, 15], [10, 14, 17]], layers: ['saw', 'bass', 'strings'], bassPattern: P('x.x.x.x.x.x.x.x.'), drums: { kick: P('x...x...x...x...'), snare: P('....x.......x...'), hat: P('xxxxxxxxxxxxxxxx'), tom: P('............x.x.') } }
];

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

const tone = (ctx: BaseAudioContext, out: AudioNode, t: number, freq: number, dur: number, o: { type?: OscillatorType; gain?: number; attack?: number; release?: number; cutoff?: number; detune?: number }) => {
  const osc = ctx.createOscillator();
  osc.type = o.type || 'sine';
  osc.frequency.value = freq;
  if (o.detune) osc.detune.value = o.detune;
  const g = ctx.createGain();
  const peak = o.gain ?? 0.2;
  const a = o.attack ?? 0.01; const r = o.release ?? 0.3;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.setValueAtTime(peak, t + Math.max(a, dur - r));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node: AudioNode = osc;
  if (o.cutoff) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.cutoff; osc.connect(f); node = f; }
  node.connect(g); g.connect(out);
  osc.start(t); osc.stop(t + dur + 0.05);
};

let noiseBuf: AudioBuffer | null = null;
const noise = (ctx: BaseAudioContext) => {
  if (noiseBuf && noiseBuf.sampleRate === ctx.sampleRate) return noiseBuf;
  const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  noiseBuf = b;
  return b;
};

const hit = (ctx: BaseAudioContext, out: AudioNode, t: number, kind: string) => {
  if (kind === 'kick' || kind === 'tom' || kind === 'tabla') {
    const osc = ctx.createOscillator(); const g = ctx.createGain();
    const [f0, f1, len, vol] = kind === 'kick' ? [140, 45, 0.35, 0.9] : kind === 'tom' ? [180, 70, 0.45, 0.6] : [420, 220, 0.18, 0.35];
    osc.frequency.setValueAtTime(f0, t); osc.frequency.exponentialRampToValueAtTime(f1, t + len * 0.8);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    osc.connect(g); g.connect(out); osc.start(t); osc.stop(t + len + 0.02);
    return;
  }
  const src = ctx.createBufferSource(); src.buffer = noise(ctx);
  const f = ctx.createBiquadFilter(); const g = ctx.createGain();
  const cfg: Record<string, [BiquadFilterType, number, number, number]> = { snare: ['bandpass', 1800, 0.18, 0.45], clap: ['bandpass', 1200, 0.12, 0.4], hat: ['highpass', 7000, 0.05, 0.16], shaker: ['highpass', 5000, 0.06, 0.09] };
  const [type, freq, len, vol] = cfg[kind] || cfg.hat;
  f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.connect(f); f.connect(g); g.connect(out); src.start(t); src.stop(t + len + 0.02);
};

// Renders about `seconds` of the track (whole bars, so it loops cleanly).
export const renderAdTrack = async (id: string, seconds = 32): Promise<AudioBuffer> => {
  const r = AD_TRACKS.find((x) => x.id === id) || AD_TRACKS[0];
  const beat = 60 / r.bpm; const bar = beat * 4; const step = beat / 4;
  const bars = Math.max(r.chords.length, Math.round(seconds / bar / r.chords.length) * r.chords.length);
  const rate = 44100;
  const ctx = new OfflineAudioContext(2, Math.ceil(bars * bar * rate), rate);
  const master = ctx.createGain(); master.gain.value = 0.7;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp); comp.connect(ctx.destination);
  // a little room: short feedback delay
  const delay = ctx.createDelay(); delay.delayTime.value = beat * 0.75;
  const fb = ctx.createGain(); fb.gain.value = 0.22; const wet = ctx.createGain(); wet.gain.value = 0.25;
  delay.connect(fb); fb.connect(delay); delay.connect(wet); wet.connect(master);
  const music = ctx.createGain(); music.connect(master); music.connect(delay);

  for (let b = 0; b < bars; b++) {
    const t0 = b * bar;
    const chord = r.chords[b % r.chords.length].map((s) => r.root + s);
    const has = (l: Layer) => r.layers.includes(l);
    if (has('pad')) chord.forEach((m) => tone(ctx, music, t0, mtof(m), bar + 0.05, { type: 'triangle', gain: 0.05, attack: 0.4, release: 0.5, cutoff: 1800 }));
    if (has('strings')) chord.forEach((m) => [-6, 6].forEach((d) => tone(ctx, music, t0, mtof(m), bar + 0.05, { type: 'sawtooth', gain: 0.022, attack: 0.6, release: 0.6, cutoff: 1400, detune: d })));
    if (has('ep')) chord.forEach((m, k) => tone(ctx, music, t0 + k * 0.02, mtof(m), beat * 2.5, { type: 'sine', gain: 0.07, attack: 0.01, release: 1 }));
    if (has('ep')) chord.forEach((m) => tone(ctx, music, t0 + beat * 2.5, mtof(m), beat * 1.4, { type: 'sine', gain: 0.05, release: 0.6 }));
    if (has('saw')) [0, 1.5, 2.5, 3].forEach((q) => chord.forEach((m) => tone(ctx, music, t0 + q * beat, mtof(m), beat * 0.45, { type: 'sawtooth', gain: 0.03, cutoff: 2600, release: 0.15 })));
    for (let s = 0; s < 16; s++) {
      const swing = r.swing && s % 2 ? r.swing * step : 0;
      const t = t0 + s * step + swing;
      if (r.arp && r.arp[s] >= 0 && (has('piano') || has('pluck'))) {
        const m = chord[r.arp[s] % chord.length] + 12;
        if (has('piano')) tone(ctx, music, t, mtof(m), beat * 1.6, { type: 'triangle', gain: 0.09, attack: 0.005, release: 1.2 });
        if (has('pluck')) tone(ctx, music, t, mtof(m), step * 1.8, { type: 'square', gain: 0.035, attack: 0.003, release: 0.2, cutoff: 2200 });
      }
      if (r.bassPattern && has('bass')) {
        const c = r.bassPattern[s];
        if (c === 'x' || c === 'o') tone(ctx, music, t, mtof(chord[0] - 24 + (c === 'o' ? 7 : 0)), step * 1.9, { type: 'triangle', gain: 0.16, attack: 0.005, release: 0.12, cutoff: 600 });
      }
      for (const [kind, pat] of Object.entries(r.drums || {})) if (pat && pat[s] === 'x') hit(ctx, master, t, kind);
    }
    if (r.melody && has('bell')) {
      for (let e = 0; e < 8; e++) {
        const n = r.melody[(b % 2) * 8 + e];
        if (n !== undefined && n !== 99) tone(ctx, music, t0 + e * beat / 2, mtof(r.root + n + 12), beat * 1.2, { type: 'sine', gain: 0.07, attack: 0.003, release: 0.9 });
      }
    }
  }
  const out = await ctx.startRendering();
  // Same loudness for every track: scale the loudest point to 0.9.
  let peak = 0;
  for (let c = 0; c < out.numberOfChannels; c++) { const d = out.getChannelData(c); for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; } }
  if (peak > 0.01) { const k = 0.9 / peak; for (let c = 0; c < out.numberOfChannels; c++) { const d = out.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; } }
  return out;
};
