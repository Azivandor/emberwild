/** Sound effects synthesised with Web Audio, so there are no audio files to load. */
let actx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;

/** Must be called from a user gesture (click or key) before sounds will play. */
export function initAudio(): void {
  if (actx) return;
  try { actx = new AudioContext(); } catch { /* audio unavailable */ }
}

function tone(f: number, dur: number, type: OscillatorType = 'sine', vol = 0.15, f2 = f, delay = 0) {
  if (!actx) return;
  const t = actx.currentTime + delay, o = actx.createOscillator(), g = actx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
}
function noise(dur: number, vol = 0.2, freq = 1200, q = 1, delay = 0) {
  if (!actx) return;
  const t = actx.currentTime + delay;
  if (!noiseBuf) {
    noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const s = actx.createBufferSource(); s.buffer = noiseBuf;
  const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = actx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(actx.destination); s.start(t); s.stop(t + dur);
}

export const SFX = {
  swing: () => noise(0.18, 0.25, 2500, 0.8),
  hit: () => { tone(160, 0.12, 'square', 0.12, 60); noise(0.08, 0.2, 800); },
  crit: () => { tone(240, 0.15, 'square', 0.14, 70); noise(0.12, 0.3, 1500); },
  fire: () => { noise(0.4, 0.25, 600, 0.6); tone(200, 0.35, 'sawtooth', 0.05, 500); },
  boom: () => { noise(0.5, 0.4, 300, 0.5); tone(90, 0.4, 'sine', 0.3, 30); },
  hurt: () => tone(220, 0.2, 'sawtooth', 0.08, 110),
  potion: () => { tone(500, 0.12, 'sine', 0.12, 800); tone(700, 0.18, 'sine', 0.1, 1100, 0.08); },
  pickup: () => { tone(880, 0.08, 'square', 0.06); tone(1320, 0.12, 'square', 0.06, 1320, 0.07); },
  level: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.3, 'triangle', 0.14, f, i * 0.11)),
  quest: () => [392, 523, 659].forEach((f, i) => tone(f, 0.35, 'triangle', 0.12, f, i * 0.14)),
  slam: () => { noise(0.7, 0.5, 120, 0.4); tone(60, 0.6, 'sine', 0.4, 25); },
  die: () => [330, 262, 196].forEach((f, i) => tone(f, 0.5, 'triangle', 0.12, f * 0.95, i * 0.22)),
  build: () => { noise(0.14, 0.3, 320, 0.7); tone(98, 0.12, 'square', 0.07); },
  nope: () => tone(140, 0.12, 'square', 0.06),
  chest: () => { noise(0.25, 0.18, 400, 0.5); [523, 784, 1046, 1568].forEach((f, i) => tone(f, 0.25, 'triangle', 0.1, f, 0.15 + i * 0.07)); },
  page: () => { noise(0.3, 0.12, 3000, 0.4); tone(660, 0.4, 'sine', 0.08, 990, 0.1); },
  cast: () => { noise(0.35, 0.12, 1800, 0.6); noise(0.2, 0.14, 500, 0.8, 0.45); },
  bite: () => { noise(0.18, 0.25, 700, 1.2); tone(520, 0.12, 'sine', 0.1, 260); },
  splash: () => { noise(0.45, 0.25, 900, 0.5); noise(0.3, 0.15, 2500, 0.6, 0.08); },
  /** A two-note whistle to call your horse. */
  whistle: () => { tone(1400, 0.16, 'sine', 0.08, 1900); tone(1500, 0.28, 'sine', 0.08, 1150, 0.2); },
  /** A horse's whinny: a wobbling falling neigh. */
  neigh: () => { for (let i = 0; i < 5; i++) tone(820 - i * 70, 0.11, 'sawtooth', 0.04, 760 - i * 80, i * 0.09); noise(0.4, 0.05, 1200, 0.8); },
  /** A soft snort. */
  snort: () => noise(0.25, 0.18, 500, 0.6),
  hoof: () => noise(0.06, 0.1, 260, 1.5),
  /** Race countdown beeps: low for 3-2-1, high for go. */
  beep: () => tone(520, 0.14, 'square', 0.07),
  go: () => tone(1040, 0.35, 'square', 0.08),
  catchFish: () => [659, 880, 1175].forEach((f, i) => tone(f, 0.2, 'triangle', 0.1, f, i * 0.08)),
};
