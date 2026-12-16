import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { camera, renderer, scene, sun } from './renderer';

/**
 * Graphics quality. "high" draws the scene into an off-screen picture first, then adds a soft glow around
 * bright things (fires, spells, the sun), a gentle colour grade and a darkened edge. "low" draws straight
 * to the screen at a lower resolution with smaller shadows, for slower computers. Saved in the browser.
 */
export type Quality = 'high' | 'low';
const KEY = 'emberwild-gfx';
export let quality: Quality = localStorage.getItem(KEY) === 'low' ? 'low' : 'high';

// Final look, applied after tone mapping (screen colours): a little extra contrast and warmth, richer
// colour, and a soft vignette.
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uVignette: { value: 0.32 }, uSat: { value: 1.1 }, uWarm: { value: 0.025 } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette, uSat, uWarm;
    varying vec2 vUv;
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      c = mix(vec3(l), c, uSat);                                   // saturation
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);                    // soft S-curve contrast
      c += vec3(uWarm, uWarm * 0.4, -uWarm) * l * (1.0 - l) * 4.0; // warm the mid-tones a touch
      vec2 d = vUv - 0.5;
      c *= 1.0 - uVignette * smoothstep(0.25, 0.85, dot(d, d) * 2.2);
      gl_FragColor = vec4(c, 1.0);
    }`,
};

let composer: EffectComposer | null = null;
let bloom: UnrealBloomPass | null = null;

let samples = 4;
function build(): void {
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples });
  composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  // half-resolution glow: only very bright things (above the threshold) spill light around them
  bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.45, 0.55, 1.05);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  composer.addPass(new ShaderPass(GradeShader));
}

function apply(): void {
  const high = quality === 'high';
  renderer.setPixelRatio(maxRatio());
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.type = high ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
  const ms = high ? 2048 : 1024;
  if (sun.shadow.mapSize.x !== ms) {
    sun.shadow.mapSize.set(ms, ms);
    sun.shadow.map?.dispose(); sun.shadow.map = null;
  }
  renderer.shadowMap.needsUpdate = true;
  blockedUntil = 0; goodFor = 0; slowFor = 0;
  if (high) {
    if (!composer) { samples = 4; build(); }
    composer!.setPixelRatio(renderer.getPixelRatio());
    composer!.setSize(innerWidth, innerHeight);
  } else if (composer) {
    composer.dispose(); composer = null; bloom = null;
  }
  // materials need their shaders rebuilt for a new shadow type
  scene.traverse(o => {
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    if (m) for (const x of Array.isArray(m) ? m : [m]) x.needsUpdate = true;
  });
}

export function setQuality(q: Quality): void {
  quality = q;
  localStorage.setItem(KEY, q);
  apply();
}

export function initPostFX(): void {
  apply();
  addEventListener('resize', () => {
    if (composer) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(innerWidth, innerHeight); }
  });
}

/** Draw a frame, through the effects when they are on. `glow` scales the bloom (stronger at night). */
export function renderFrame(glow = 1): void {
  if (composer && bloom) { bloom.strength = 0.45 * glow; composer.render(); }
  else renderer.render(scene, camera);
}

/** The sharpest the picture is drawn: up to twice the screen's pixels on High (sharp screens), the screen's own on Low. */
const maxRatio = () => Math.min(devicePixelRatio, quality === 'high' ? 2 : 1);

/** Frame rate and how sharp the picture is now (shown by the P key). */
export const perf = { fps: 0, ms: 0, sharp: 1, smooth: true };

function setRatio(r: number): void {
  renderer.setPixelRatio(r);
  renderer.setSize(innerWidth, innerHeight);
  if (composer) { composer.setPixelRatio(r); composer.setSize(innerWidth, innerHeight); }
}
function setSmoothing(on: boolean): void {
  samples = on ? 4 : 0;
  if (composer) { composer.dispose(); composer = null; bloom = null; build(); composer!.setPixelRatio(renderer.getPixelRatio()); composer!.setSize(innerWidth, innerHeight); }
}

let lastUp: 'smooth' | 'sharp' = 'sharp';
let lastT = 0, acc = 0, frames = 0, goodFor = 0, slowFor = 0, sinceUp = 999, blockedUntil = 0, judgeFrom = Infinity;
/** Start judging the frame rate 15 seconds from now (call when a game starts: the first moments are always slow). */
export function startAdapting(now: number): void { judgeFrom = now + 15000; goodFor = 0; slowFor = 0; }
/**
 * Keep High smooth on slower computers: every two seconds, look at the frame rate. Four slow seconds in a row (below
 * about 38 frames a second) draw the picture a step less sharp (down to the screen's own pixels), then without edge
 * smoothing. Ten steady seconds at 45 or more try a step back up (edge smoothing first); if that makes it slow
 * again straight away, it steps down and does not try again for two minutes. The glow, soft shadows and colours always stay.
 */
export function adaptResolution(now: number): void {
  const d = now - lastT; lastT = now;
  if (d <= 0 || d > 1000) return; // paused, or the tab was hidden
  acc += d; frames++;
  if (acc < 2000) return;
  const ms = acc / frames; acc = 0; frames = 0; sinceUp += 2;
  perf.fps = Math.round(1000 / ms); perf.ms = ms;
  if (quality === 'high' && now >= judgeFrom) {
    const r = renderer.getPixelRatio(), max = maxRatio();
    if (ms > 26) {
      goodFor = 0; slowFor += 2;
      if (slowFor >= 4) {
        slowFor = 0;
        if (sinceUp <= 12) blockedUntil = now + 120000;
        if (sinceUp <= 12 && samples > 0 && lastUp === 'smooth') setSmoothing(false);
        else if (r > 1.001) setRatio(Math.max(1, r - 0.25));
        else if (samples > 0) setSmoothing(false);
      }
    } else if (ms < 22.3 && now >= blockedUntil && (samples === 0 || r < max - 0.001)) {
      slowFor = 0; goodFor += 2;
      if (goodFor >= 10) {
        goodFor = 0; sinceUp = 0;
        if (samples === 0) { setSmoothing(true); lastUp = 'smooth'; } else { setRatio(Math.min(max, r + 0.25)); lastUp = 'sharp'; }
      }
    } else { goodFor = 0; slowFor = 0; }
  }
  perf.sharp = renderer.getPixelRatio() / maxRatio(); perf.smooth = quality === 'high' && samples > 0;
}
