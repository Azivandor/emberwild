import * as THREE from './lib/three.module.js';

// =====================================================================
// Utilities
// =====================================================================
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angleLerp = (a, b, t) => { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * t; };
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const wrand = mulberry32(1337);              // deterministic world generation
const rr = (a, b) => a + wrand() * (b - a);
const rnd = (a, b) => a + Math.random() * (b - a);
const rint = (a, b) => Math.floor(rnd(a, b + 1));

function hash2(x, y) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return lerp(lerp(hash2(xi, yi), hash2(xi + 1, yi), u), lerp(hash2(xi, yi + 1), hash2(xi + 1, yi + 1), u), v) * 2 - 1;
}
function fbm(x, y) { let s = 0, a = 1, f = 1, n = 0; for (let i = 0; i < 5; i++) { s += vnoise(x * f + i * 17.3, y * f - i * 9.1) * a; n += a; a *= 0.5; f *= 2; } return s / n; }

// =====================================================================
// World layout
// =====================================================================
const WORLD = 420, HALF = WORLD / 2, WATER = -1.2, BOUND = HALF - 30;
const PLACES = {
  village: { x: 0, z: 0 },
  campA:   { x: 64, z: 70 },
  campB:   { x: -86, z: 82 },
  den:     { x: -92, z: -72 },
  ruins:   { x: 112, z: -112 },
};
const FLATS = [
  { x: 0, z: 0, r: 26, R: 48, h: 2 },
  { x: PLACES.campA.x, z: PLACES.campA.z, r: 13, R: 28, h: 3 },
  { x: PLACES.campB.x, z: PLACES.campB.z, r: 13, R: 28, h: 3 },
  { x: PLACES.den.x, z: PLACES.den.z, r: 14, R: 30, h: 2.5 },
  { x: PLACES.ruins.x, z: PLACES.ruins.z, r: 20, R: 38, h: 4 },
];
function rawHeight(x, z) {
  let h = fbm(x * 0.012, z * 0.012) * 16 + fbm(x * 0.045, z * 0.045) * 2.5 + 3;
  const e = Math.max(Math.abs(x), Math.abs(z));
  h += Math.pow(Math.max(0, e - HALF * 0.78), 1.6) * 0.15;
  return h;
}
function heightAt(x, z) {
  let h = rawHeight(x, z);
  for (const f of FLATS) { const d = Math.hypot(x - f.x, z - f.z); if (d < f.R) h = lerp(h, f.h, 1 - smooth(f.r, f.R, d)); }
  return h;
}

// =====================================================================
// Renderer / scene
// =====================================================================
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
const FOG_COL = new THREE.Color(0xc4d8e6);
scene.fog = new THREE.Fog(FOG_COL, 70, 250);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 900);

const sky = new THREE.Mesh(new THREE.SphereGeometry(700, 24, 12), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color(0x3f7fcf) }, bot: { value: FOG_COL.clone() } },
  vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: 'uniform vec3 top; uniform vec3 bot; varying vec3 vP; void main(){ float t = clamp(vP.y*1.8+0.02,0.0,1.0); gl_FragColor = vec4(mix(bot,top,t),1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}',
}));
sky.renderOrder = -1;
scene.add(sky);

scene.add(new THREE.HemisphereLight(0xd6ecff, 0x56622f, 1.3));
const sun = new THREE.DirectionalLight(0xfff0d0, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 200 });
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);
const SUN_OFFSET = new THREE.Vector3(50, 80, 30);

// Materials helpers ----------------------------------------------------
const matCache = new Map();
function M(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, ...opts }));
  return matCache.get(key);
}
function mesh(geo, color, opts) { const m = new THREE.Mesh(geo, M(color, opts)); m.castShadow = true; m.receiveShadow = true; return m; }
const box = (w, h, d, color, opts) => mesh(new THREE.BoxGeometry(w, h, d), color, opts);

// =====================================================================
// Terrain, water
// =====================================================================
const colliders = []; // {x, z, r}
{
  const SEG = 220;
  const g = new THREE.PlaneGeometry(WORLD, WORLD, SEG, SEG);
  g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  g.computeVertexNormals();
  const nor = g.attributes.normal;
  const cols = new Float32Array(pos.count * 3);
  const c = new THREE.Color(), tmp = new THREE.Color();
  const sand = new THREE.Color().setRGB(0.80, 0.73, 0.52, THREE.SRGBColorSpace);
  const rock = new THREE.Color().setRGB(0.47, 0.45, 0.42, THREE.SRGBColorSpace);
  const snow = new THREE.Color().setRGB(0.93, 0.95, 0.97, THREE.SRGBColorSpace);
  const dirt = new THREE.Color().setRGB(0.55, 0.42, 0.28, THREE.SRGBColorSpace);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), ny = nor.getY(i);
    const n = fbm(x * 0.05 + 100, z * 0.05);
    c.setRGB(0.36 + n * 0.06, 0.56 + n * 0.1, 0.24 + n * 0.03, THREE.SRGBColorSpace);
    for (const f of FLATS) {
      const d = Math.hypot(x - f.x, z - f.z);
      if (d < f.r) c.lerp(dirt, (1 - smooth(f.r * 0.35, f.r * 0.85, d)) * 0.8);
    }
    if (y < WATER + 0.7) c.lerp(sand, smooth(WATER + 0.7, WATER + 0.1, y));
    c.lerp(rock, smooth(0.86, 0.72, ny));
    if (y > 26) c.lerp(snow, smooth(26, 34, y) * smooth(0.6, 0.8, ny));
    tmp.copy(c); cols[i * 3] = tmp.r; cols[i * 3 + 1] = tmp.g; cols[i * 3 + 2] = tmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const terrain = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  terrain.receiveShadow = true;
  scene.add(terrain);

  const water = new THREE.Mesh(new THREE.PlaneGeometry(WORLD * 3, WORLD * 3), new THREE.MeshStandardMaterial({ color: 0x3b7fb4, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.82 }));
  water.rotation.x = -Math.PI / 2; water.position.y = WATER; water.receiveShadow = true;
  scene.add(water);
}
const nearPlace = (x, z, pad = 1) => FLATS.some(f => Math.hypot(x - f.x, z - f.z) < f.r * pad);

// Trees & rocks (instanced) ------------------------------------------
{
  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 2.2, 6); trunkGeo.translate(0, 1.1, 0);
  const leafA = new THREE.ConeGeometry(1.7, 3.4, 7); leafA.translate(0, 3.4, 0);
  const leafB = new THREE.ConeGeometry(1.2, 2.6, 7); leafB.translate(0, 5.0, 0);
  const roundG = new THREE.IcosahedronGeometry(1.7, 0); roundG.translate(0, 3.6, 0);
  const pines = [], oaks = [];
  for (let k = 0; k < 9000 && pines.length + oaks.length < 1100; k++) {
    const x = rr(-BOUND - 15, BOUND + 15), z = rr(-BOUND - 15, BOUND + 15);
    const h = heightAt(x, z);
    if (h < WATER + 0.9 || h > 30) continue;
    if (nearPlace(x, z, 1.15)) continue;
    const dens = fbm(x * 0.018 + 40, z * 0.018 - 20);
    if (dens < 0.0 && wrand() > 0.08) continue;
    const s = rr(0.8, 1.5);
    (h > 12 || wrand() < 0.6 ? pines : oaks).push({ x, z, y: h - 0.1, s, r: rr(0, Math.PI * 2) });
    colliders.push({ x, z, r: 0.5 * s });
  }
  // a ring of trees near the village for atmosphere
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2 + rr(-0.1, 0.1), d = rr(30, 40), x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (Math.abs(Math.atan2(z, x) - Math.PI / 4) < 0.25 || Math.abs(Math.atan2(z, x) + Math.PI / 4) < 0.25 || Math.abs(Math.atan2(z, x) - 2.4) < 0.25 || Math.abs(Math.atan2(z, x) + 2.4) < 0.25) continue; // leave paths
    oaks.push({ x, z, y: heightAt(x, z) - 0.1, s: rr(0.9, 1.3), r: rr(0, 6) });
    colliders.push({ x, z, r: 0.55 });
  }
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
  const mk = (geo, color, list, colorJitter) => {
    const im = new THREE.InstancedMesh(geo, M(color), list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(up, t.r); sc.setScalar(t.s); p.set(t.x, t.y, t.z);
      im.setMatrixAt(i, mtx.compose(p, q, sc));
      if (colorJitter) { col.set(color); col.offsetHSL(rr(-0.03, 0.03), rr(-0.08, 0.08), rr(-0.06, 0.05)); im.setColorAt(i, col); }
    });
    im.castShadow = true; im.receiveShadow = true; scene.add(im);
  };
  mk(trunkGeo, 0x6b4a2e, pines.concat(oaks));
  mk(leafA, 0x2f6b3a, pines, true);
  mk(leafB, 0x3a7a42, pines, true);
  mk(roundG, 0x5a8f3a, oaks, true);

  const rockG = new THREE.IcosahedronGeometry(1, 0);
  const rocks = [];
  for (let k = 0; k < 2000 && rocks.length < 260; k++) {
    const x = rr(-BOUND, BOUND), z = rr(-BOUND, BOUND), h = heightAt(x, z);
    if (h < WATER - 0.5 || nearPlace(x, z, 0.9)) continue;
    const s = rr(0.4, 1.8);
    rocks.push({ x, z, y: h - s * 0.3, s, r: rr(0, 6) });
    if (s > 1) colliders.push({ x, z, r: s * 0.8 });
  }
  mk(rockG, 0x8a8780, rocks, true);
}

// =====================================================================
// Structures
// =====================================================================
const flickerLights = [];
function campfire(x, z, big) {
  const g = new THREE.Group(); const y = heightAt(x, z); g.position.set(x, y, z);
  for (let i = 0; i < 6; i++) {
    const s = box(0.35, 0.25, 0.3, 0x77736c); const a = (i / 6) * Math.PI * 2;
    s.position.set(Math.cos(a) * 0.8, 0.1, Math.sin(a) * 0.8); s.rotation.y = a; g.add(s);
  }
  for (let i = 0; i < 3; i++) { const l = box(0.18, 0.18, 1.3, 0x4a3220); l.position.y = 0.15; l.rotation.y = i * 1.05; g.add(l); }
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.2, 6), new THREE.MeshBasicMaterial({ color: 0xffa23a }));
  flame.position.y = 0.75; g.add(flame);
  const inner = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.8, 6), new THREE.MeshBasicMaterial({ color: 0xfff0a0 }));
  inner.position.y = 0.6; g.add(inner);
  if (big) {
    const light = new THREE.PointLight(0xff9a40, 30, 18, 1.6); light.position.y = 1.5; g.add(light);
    flickerLights.push({ light, flame, base: 30 });
  } else flickerLights.push({ flame });
  colliders.push({ x, z, r: 1.1 });
  scene.add(g);
}
function house(x, z, rot, wall = 0xd9c7a3, roof = 0x8c3b2a) {
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z) - 0.2, z); g.rotation.y = rot;
  const w = box(6, 3.6, 5, wall); w.position.y = 1.8; g.add(w);
  const base = box(6.3, 0.5, 5.3, 0x6f6a62); base.position.y = 0.25; g.add(base);
  const r = mesh(new THREE.ConeGeometry(5.0, 2.8, 4), roof); r.position.y = 5.0; r.rotation.y = Math.PI / 4; r.scale.set(1, 1, 0.85); g.add(r);
  const door = box(1.2, 2.1, 0.12, 0x5a3b22); door.position.set(0, 1.25, 2.53); g.add(door);
  for (const sx of [-1.9, 1.9]) { const wd = box(0.9, 0.9, 0.12, 0xffd58a, { emissive: 0x553300 }); wd.position.set(sx, 2.2, 2.53); g.add(wd); }
  const beam = box(6.1, 0.2, 0.2, 0x5a3b22); beam.position.set(0, 3.55, 2.55); g.add(beam);
  const chim = box(0.7, 2, 0.7, 0x77736c); chim.position.set(1.8, 5, -1); g.add(chim);
  scene.add(g);
  colliders.push({ x, z, r: 3.6 });
}
function tent(x, z, rot) {
  const g = new THREE.Group(); g.position.set(x, heightAt(x, z), z); g.rotation.y = rot;
  const t = mesh(new THREE.ConeGeometry(2.4, 3.2, 4), 0x7a5b3a); t.position.y = 1.6; g.add(t);
  const flap = box(1, 1.6, 0.1, 0x2d2117); flap.position.set(0, 0.8, 1.68); flap.rotation.y = Math.PI / 4; g.add(flap);
  const pole = box(0.12, 1.2, 0.12, 0x4a3220); pole.position.y = 3.6; g.add(pole);
  const banner = box(0.05, 0.6, 0.8, 0x9b2a20); banner.position.set(0, 3.8, 0.4); g.add(banner);
  scene.add(g); colliders.push({ x, z, r: 2.0 });
}
function pillar(x, z, h, broken) {
  const y = heightAt(x, z);
  const p = mesh(new THREE.CylinderGeometry(0.75, 0.85, h, 8), 0xb9b2a2); p.position.set(x, y + h / 2, z); scene.add(p);
  const cap = box(2, 0.5, 2, 0xa59e8e); cap.position.set(x, y + h + 0.25, z); if (!broken) scene.add(cap);
  const base = box(2, 0.6, 2, 0xa59e8e); base.position.set(x, y + 0.3, z); scene.add(base);
  colliders.push({ x, z, r: 1.1, cam: true });
}

// Village
const V = PLACES.village;
house(-14, -10, 0.5); house(14, -11, -0.6); house(-15, 12, Math.PI - 0.4); house(15, 13, Math.PI + 0.5); house(0, -19, 0, 0xcbb894, 0x4b5f8a);
campfire(V.x, V.z, true);
{ // well
  const y = heightAt(7, -2);
  const w = mesh(new THREE.CylinderGeometry(1.1, 1.2, 1, 10), 0x8a8780); w.position.set(7, y + 0.5, -2); scene.add(w);
  const wat = new THREE.Mesh(new THREE.CircleGeometry(0.9, 10), M(0x2d5f8a)); wat.rotation.x = -Math.PI / 2; wat.position.set(7, y + 0.9, -2); scene.add(wat);
  for (const s of [-1, 1]) { const p = box(0.15, 2, 0.15, 0x5a3b22); p.position.set(7 + s, y + 1.5, -2); scene.add(p); }
  const rf = mesh(new THREE.ConeGeometry(1.6, 0.8, 4), 0x8c3b2a); rf.position.set(7, y + 2.8, -2); rf.rotation.y = Math.PI / 4; scene.add(rf);
  colliders.push({ x: 7, z: -2, r: 1.3 });
}
// Goblin camps
for (const c of [PLACES.campA, PLACES.campB]) {
  campfire(c.x, c.z, false);
  for (let i = 0; i < 3; i++) { const a = i * 2.1 + 0.4; tent(c.x + Math.cos(a) * 7, c.z + Math.sin(a) * 7, -a + Math.PI / 2); }
  for (let i = 0; i < 10; i++) { // spiked palisade
    const a = (i / 10) * Math.PI * 2, x = c.x + Math.cos(a) * 12, z = c.z + Math.sin(a) * 12;
    if (i % 5 === 0) continue;
    const s = mesh(new THREE.ConeGeometry(0.25, 2.2, 5), 0x6b4a2e); s.position.set(x, heightAt(x, z) + 1, z); s.rotation.z = 0.2; scene.add(s);
  }
}
// Wolf den: bones & boulders
{
  const d = PLACES.den;
  for (let i = 0; i < 7; i++) { const a = i * 0.9, x = d.x + Math.cos(a) * rr(6, 11), z = d.z + Math.sin(a) * rr(6, 11); const r = mesh(new THREE.IcosahedronGeometry(rr(1.2, 2.2), 0), 0x7d7a73); r.position.set(x, heightAt(x, z), z); scene.add(r); colliders.push({ x, z, r: 1.6 }); }
  for (let i = 0; i < 8; i++) { const b = box(0.12, 0.12, 0.9, 0xece5d4); b.position.set(d.x + rr(-4, 4), heightAt(d.x, d.z) + 0.06, d.z + rr(-4, 4)); b.rotation.y = rr(0, 3); scene.add(b); }
}
// Ruins
{
  const r = PLACES.ruins;
  const floor = mesh(new THREE.CylinderGeometry(15, 15.5, 0.6, 16), 0x9d9686); floor.position.set(r.x, heightAt(r.x, r.z) + 0.05, r.z); scene.add(floor);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; pillar(r.x + Math.cos(a) * 13, r.z + Math.sin(a) * 13, i % 3 === 0 ? 2.5 : 7, i % 3 === 0); }
  const throne = box(3, 4, 2, 0x6f6a62); throne.position.set(r.x, heightAt(r.x, r.z) + 2, r.z - 8); scene.add(throne);
  colliders.push({ x: r.x, z: r.z - 8, r: 1.8 });
  for (let i = 0; i < 6; i++) { const b = box(rr(1, 2), rr(0.5, 1), rr(1, 2), 0xa59e8e); const a = rr(0, 6); b.position.set(r.x + Math.cos(a) * rr(16, 20), heightAt(r.x, r.z) + 0.3, r.z + Math.sin(a) * rr(16, 20)); b.rotation.set(rr(0, .4), rr(0, 3), rr(0, .4)); scene.add(b); }
}

// =====================================================================
// Character models
// =====================================================================
function weaponSword() {
  const s = new THREE.Group();
  const blade = box(0.09, 1.1, 0.03, 0xdfe6ee, { metalness: 0.8, roughness: 0.25 }); blade.position.y = 0.66;
  const guard = box(0.38, 0.07, 0.09, 0xc9a227, { metalness: 0.7, roughness: 0.3 }); guard.position.y = 0.1;
  const grip = box(0.06, 0.24, 0.06, 0x5a3a1e); grip.position.y = -0.05;
  s.add(blade, guard, grip); s.rotation.x = Math.PI / 2; return s;
}
function weaponClub(size = 1, color = 0x6b4a2e) {
  const s = new THREE.Group();
  const h = mesh(new THREE.CylinderGeometry(0.16 * size, 0.06 * size, 1.1 * size, 6), color); h.position.y = 0.45 * size;
  s.add(h); s.rotation.x = Math.PI / 2; return s;
}
function weaponStaff() {
  const s = new THREE.Group();
  const p = box(0.08, 2.2, 0.08, 0x5a3b22); p.position.y = 0.4;
  const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), new THREE.MeshStandardMaterial({ color: 0x8fd3ff, emissive: 0x3aa0ff, emissiveIntensity: 1.5 }));
  orb.position.y = 1.55; s.add(p, orb); return s;
}
function humanoid(o) {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const torso = box(0.72, 0.85, 0.42, o.tunic); torso.position.y = 1.32; body.add(torso);
  const belt = box(0.76, 0.12, 0.46, o.belt ?? 0x4a3020); belt.position.y = 0.96; body.add(belt);
  const head = box(0.46, 0.46, 0.46, o.skin); head.position.y = 1.98; body.add(head);
  const eyeMat = o.eyeGlow ? { emissive: o.eye, emissiveIntensity: 1 } : undefined;
  for (const s of [-1, 1]) { const e = box(0.08, 0.08, 0.02, o.eye ?? 0x1a1a1a, eyeMat); e.position.set(s * 0.11, 2.02, 0.235); body.add(e); }
  if (o.hat === 'helm') {
    const h = box(0.52, 0.24, 0.52, 0xb8bcc4, { metalness: 0.6, roughness: 0.4 }); h.position.y = 2.2; body.add(h);
    const crest = box(0.07, 0.2, 0.42, 0xc0392b); crest.position.y = 2.4; body.add(crest);
  }
  if (o.hat === 'wizard') {
    const brim = mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.06, 10), o.hatColor); brim.position.y = 2.22; body.add(brim);
    const cone = mesh(new THREE.ConeGeometry(0.32, 0.9, 8), o.hatColor); cone.position.y = 2.68; cone.rotation.z = 0.15; body.add(cone);
  }
  if (o.crown) {
    for (let i = 0; i < 5; i++) { const sp = box(0.08, 0.18, 0.08, 0xe0b232, { metalness: 0.8, roughness: 0.3 }); const a = (i / 5) * Math.PI * 2; sp.position.set(Math.cos(a) * 0.2, 2.28, Math.sin(a) * 0.2); body.add(sp); }
    const band = box(0.5, 0.08, 0.5, 0xe0b232, { metalness: 0.8, roughness: 0.3 }); band.position.y = 2.2; body.add(band);
  }
  if (o.ears) for (const s of [-1, 1]) { const e = mesh(new THREE.ConeGeometry(0.08, 0.35, 4), o.skin); e.position.set(s * 0.32, 2.02, 0); e.rotation.z = -s * Math.PI / 2; body.add(e); }
  if (o.beard) { const b = box(0.38, 0.4, 0.12, 0xeeeeee); b.position.set(0, 1.72, 0.24); body.add(b); }
  if (o.tusks) for (const s of [-1, 1]) { const t = box(0.05, 0.12, 0.05, 0xf0ead8); t.position.set(s * 0.12, 1.86, 0.24); body.add(t); }
  if (o.cape) { const c = box(0.66, 1.1, 0.06, o.cape); c.position.set(0, 1.25, -0.25); c.rotation.x = 0.08; body.add(c); }
  if (o.robe) { const r = mesh(new THREE.CylinderGeometry(0.36, 0.5, 0.9, 8), o.tunic); r.position.y = 0.55; body.add(r); }
  const limb = (x, y, w, h, d, color) => { const p = new THREE.Group(); p.position.set(x, y, 0); const m = box(w, h, d, color); m.position.y = -h / 2; p.add(m); body.add(p); return p; };
  const legL = limb(-0.19, 0.92, 0.26, 0.9, 0.3, o.pants), legR = limb(0.19, 0.92, 0.26, 0.9, 0.3, o.pants);
  const armL = limb(-0.5, 1.7, 0.2, 0.78, 0.22, o.sleeve ?? o.tunic), armR = limb(0.5, 1.7, 0.2, 0.78, 0.22, o.sleeve ?? o.tunic);
  for (const a of [armL, armR]) { const hnd = box(0.18, 0.16, 0.18, o.skin); hnd.position.y = -0.82; a.add(hnd); }
  if (o.weapon) { o.weapon.position.set(0, -0.8, 0.05); armR.add(o.weapon); }
  if (o.shield) { const s = box(0.08, 0.65, 0.55, 0x2f5a9a); s.position.set(-0.14, -0.5, 0.05); const boss = box(0.1, 0.18, 0.18, 0xc9a227, { metalness: 0.7 }); boss.position.set(-0.19, -0.5, 0.05); armL.add(s, boss); }
  if (o.staff) { o.staff.position.set(0, -0.8, 0.05); armL.add(o.staff); }
  g.scale.setScalar(o.scale ?? 1);
  return { group: g, body, legL, legR, armL, armR, head, kind: 'biped' };
}
function wolfModel() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const fur = 0x6f6b66, dark = 0x45423e;
  const torso = box(0.6, 0.55, 1.35, fur); torso.position.y = 0.85; body.add(torso);
  const mane = box(0.7, 0.65, 0.5, dark); mane.position.set(0, 0.92, 0.45); body.add(mane);
  const head = new THREE.Group(); head.position.set(0, 1.05, 0.8); body.add(head);
  const skull = box(0.42, 0.4, 0.45, fur); head.add(skull);
  const snout = box(0.24, 0.2, 0.34, dark); snout.position.set(0, -0.07, 0.36); head.add(snout);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.ConeGeometry(0.08, 0.22, 4), dark); ear.position.set(s * 0.13, 0.28, -0.06); head.add(ear);
    const eye = box(0.06, 0.05, 0.02, 0xffb020, { emissive: 0xff8000, emissiveIntensity: 1.2 }); eye.position.set(s * 0.12, 0.06, 0.23); head.add(eye);
  }
  const legs = [];
  for (const [x, z] of [[-0.2, 0.5], [0.2, 0.5], [-0.2, -0.5], [0.2, -0.5]]) {
    const p = new THREE.Group(); p.position.set(x, 0.65, z); const l = box(0.15, 0.66, 0.16, fur); l.position.y = -0.33; p.add(l); body.add(p); legs.push(p);
  }
  const tail = new THREE.Group(); tail.position.set(0, 1.0, -0.65); const tm = box(0.14, 0.14, 0.6, dark); tm.position.z = -0.3; tail.add(tm); tail.rotation.x = 0.5; body.add(tail);
  return { group: g, body, legs, head, tail, kind: 'quad' };
}
function animateBiped(m, phase, amt, air) {
  const s = Math.sin(phase) * 0.75 * amt;
  m.legL.rotation.x = air ? -0.5 : s; m.legR.rotation.x = air ? 0.3 : -s;
  m.armL.rotation.x = -s * 0.8; m.armR.rotation.x = s * 0.8;
  m.body.position.y = Math.abs(Math.cos(phase)) * 0.06 * amt;
}

// =====================================================================
// Audio (tiny synth)
// =====================================================================
let actx = null;
function initAudio() { if (!actx) try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* no audio */ } }
function tone(f, dur, type = 'sine', vol = 0.15, f2 = f, delay = 0) {
  if (!actx) return; const t = actx.currentTime + delay;
  const o = actx.createOscillator(), g = actx.createGain(); o.type = type;
  o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f2), t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur + 0.02);
}
let noiseBuf = null;
function noise(dur, vol = 0.2, freq = 1200, q = 1, delay = 0) {
  if (!actx) return; const t = actx.currentTime + delay;
  if (!noiseBuf) { noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
  const s = actx.createBufferSource(); s.buffer = noiseBuf;
  const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
  const g = actx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f).connect(g).connect(actx.destination); s.start(t); s.stop(t + dur);
}
const SFX = {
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
  nope: () => tone(140, 0.12, 'square', 0.06),
};

// =====================================================================
// UI helpers
// =====================================================================
const $ = id => document.getElementById(id);
const labelsEl = $('labels');
const tmpV = new THREE.Vector3();
function toScreen(v) { tmpV.copy(v).project(camera); return { x: (tmpV.x * 0.5 + 0.5) * innerWidth, y: (-tmpV.y * 0.5 + 0.5) * innerHeight, on: tmpV.z < 1 && Math.abs(tmpV.x) < 1.2 && Math.abs(tmpV.y) < 1.2 }; }
function floatText(pos, text, cls = '') {
  const s = toScreen(pos); if (!s.on) return;
  const d = document.createElement('div'); d.className = 'dmg ' + cls; d.textContent = text;
  d.style.left = (s.x + rnd(-14, 14)) + 'px'; d.style.top = (s.y + rnd(-6, 6)) + 'px';
  labelsEl.appendChild(d); setTimeout(() => d.remove(), 1000);
}
let toastTimer = 0;
function toast(html, dur = 2.6) { const t = $('toast'); t.innerHTML = html; t.classList.add('show'); toastTimer = dur; }
function flashHit() { const v = $('vignette'); v.classList.add('hit'); setTimeout(() => v.classList.remove('hit'), 90); }

// =====================================================================
// Game state
// =====================================================================
const SAVE_KEY = 'emberwild-save-v1';
const state = {
  started: false, level: 1, xp: 0, gold: 0, potions: 2, hp: 100, mp: 50,
  stage: 0, progress: 0, ready: false, dialog: null, shake: 0,
};
const maxHp = () => 100 + (state.level - 1) * 18;
const maxMp = () => 50 + (state.level - 1) * 8;
const xpNeed = () => Math.round(60 * Math.pow(state.level, 1.45));
function save() { if (!state.started) return; localStorage.setItem(SAVE_KEY, JSON.stringify({ level: state.level, xp: state.xp, gold: state.gold, potions: state.potions, stage: state.stage, progress: state.progress, ready: state.ready })); }
function loadSave() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch { return null; } }

// Player ---------------------------------------------------------------
const player = {
  pos: new THREE.Vector3(2, heightAt(2, 9), 9), vy: 0, onGround: true, facing: Math.PI,
  phase: 0, attackT: -1, attackHit: false, castT: -1, fireCd: 0, lastHurt: -99, dead: false, deadT: 0,
  model: humanoid({ skin: 0xe8b98f, tunic: 0x2f5a9a, pants: 0x3b3328, sleeve: 0x7c8794, hat: 'helm', cape: 0x8e2a22, weapon: weaponSword(), shield: true }),
};
scene.add(player.model.group);

// Elder ----------------------------------------------------------------
const elder = { pos: new THREE.Vector3(4.5, heightAt(4.5, 4), 4), model: humanoid({ skin: 0xe2b48c, tunic: 0x5b3a7a, pants: 0x3a2850, robe: true, beard: true, hat: 'wizard', hatColor: 0x47306a, staff: weaponStaff() }) };
elder.model.group.position.copy(elder.pos); elder.model.group.rotation.y = -2.4; elder.model.armL.rotation.x = -0.3;
scene.add(elder.model.group); colliders.push({ x: elder.pos.x, z: elder.pos.z, r: 0.7 });
const elderLabel = document.createElement('div'); elderLabel.className = 'npcname'; labelsEl.appendChild(elderLabel);

// Enemies --------------------------------------------------------------
const TYPES = {
  goblin: { name: 'Goblin', hp: 38, dmg: [5, 8], speed: 4.6, xp: 22, gold: [2, 7], range: 1.7, aggro: 15, leash: 40, windup: 0.4, cd: 1.1, radius: 0.5, drop: 0.25 },
  wolf:   { name: 'Wolf', hp: 30, dmg: [4, 7], speed: 7.2, xp: 18, gold: [0, 2], range: 1.8, aggro: 18, leash: 45, windup: 0.3, cd: 0.9, radius: 0.6, drop: 0.15 },
  troll:  { name: 'Troll King', hp: 520, dmg: [16, 22], speed: 3.8, xp: 400, gold: [80, 120], range: 3.4, aggro: 20, leash: 34, windup: 0.65, cd: 1.6, radius: 1.3, drop: 1, boss: true },
};
const enemies = [];
class Enemy {
  constructor(type, x, z) {
    this.type = type; this.def = TYPES[type];
    this.home = new THREE.Vector3(x, heightAt(x, z), z); this.pos = this.home.clone();
    this.model = type === 'wolf' ? wolfModel()
      : type === 'troll' ? humanoid({ skin: 0x7f9180, tunic: 0x4b3b2a, pants: 0x2f2a22, belt: 0x6b4a2e, crown: true, tusks: true, eye: 0xff4020, eyeGlow: true, weapon: weaponClub(2.2, 0x4a3324), scale: 2.2 })
      : humanoid({ skin: 0x6fa04a, tunic: 0x6b4a2b, pants: 0x3d2b1a, ears: true, eye: 0xffd200, eyeGlow: true, weapon: weaponClub(1), scale: 0.8 });
    scene.add(this.model.group);
    this.bar = document.createElement('div'); this.bar.className = 'hpbar'; this.bar.innerHTML = '<div></div>'; labelsEl.appendChild(this.bar);
    this.height = type === 'troll' ? 4.8 : type === 'wolf' ? 1.5 : 1.9;
    this.reset();
    enemies.push(this);
  }
  reset() {
    this.hp = this.def.hp; this.dead = false; this.deadT = 0; this.state = 'idle';
    this.pos.copy(this.home); this.facing = rnd(0, 6.28); this.phase = rnd(0, 6);
    this.wanderT = rnd(0, 4); this.wander = null; this.atkT = -1; this.cd = 0; this.pop = 0;
    this.slamCd = 5; this.slamT = -1;
    const m = this.model; m.group.visible = true; m.body.rotation.set(0, 0, 0); m.body.position.set(0, 0, 0);
  }
  chest() { return tmpV.set(this.pos.x, this.pos.y + this.height * 0.6, this.pos.z); }
  aggro() { if (this.dead || this.state === 'return') return; this.state = 'chase'; }
  takeDamage(n, crit) {
    if (this.dead) return;
    this.hp -= n; this.pop = 0.15;
    floatText(this.chest().clone().add(new THREE.Vector3(0, this.height * 0.5, 0)), (crit ? n + '!' : n), crit ? 'crit' : '');
    if (this.state !== 'return') this.state = 'chase';
    for (const e of enemies) if (e !== this && e.type === this.type && !e.dead && e.pos.distanceTo(this.pos) < 14) e.aggro();
    if (this.hp <= 0) this.die();
  }
  die() {
    this.dead = true; this.deadT = 0; this.hp = 0; this.atkT = -1; this.slamT = -1; slamRing.visible = false;
    const d = this.def, top = this.chest().clone(); top.y += 1;
    gainXp(d.xp, top);
    const g = rint(d.gold[0], d.gold[1]); if (g > 0) { state.gold += g; setTimeout(() => floatText(top, '+' + g + ' gold', 'gold'), 250); }
    if (Math.random() < d.drop) spawnPotion(this.pos.x + rnd(-0.6, 0.6), this.pos.z + rnd(-0.6, 0.6));
    onKill(this.type);
  }
  update(dt) {
    const d = this.def, m = this.model;
    if (this.dead) {
      this.deadT += dt;
      const k = Math.min(1, this.deadT / 0.5);
      if (m.kind === 'biped') m.body.rotation.x = -k * Math.PI / 2; else { m.body.rotation.z = k * Math.PI / 2; m.body.position.y = -0.45 * k; }
      if (this.deadT > 3) m.group.position.y -= dt * 0.8;
      if (this.deadT > 5) m.group.visible = false;
      if (!d.boss && this.deadT > 45 && player.pos.distanceTo(this.home) > 35) this.reset();
      return;
    }
    const dx = player.pos.x - this.pos.x, dz = player.pos.z - this.pos.z, dist = Math.hypot(dx, dz);
    const pHome = Math.hypot(player.pos.x - this.home.x, player.pos.z - this.home.z);
    if (this.state === 'idle' && !player.dead && dist < d.aggro && pHome < d.leash) this.state = 'chase';
    if (this.state === 'chase' && (player.dead || pHome > d.leash + 8)) { this.state = 'return'; this.atkT = -1; this.slamT = -1; if (d.boss) slamRing.visible = false; }

    let mx = 0, mz = 0, speed = 0;
    this.cd -= dt;
    if (this.state === 'chase') {
      this.facing = angleLerp(this.facing, Math.atan2(dx, dz), Math.min(1, dt * 8));
      if (d.boss) this.updateSlam(dt, dist);
      if (this.atkT < 0 && this.slamT < 0) {
        if (dist > d.range) { mx = dx / dist; mz = dz / dist; speed = d.speed; }
        else if (this.cd <= 0) { this.atkT = 0; this.atkHit = false; }
      }
    } else if (this.state === 'return') {
      const hx = this.home.x - this.pos.x, hz = this.home.z - this.pos.z, hd = Math.hypot(hx, hz);
      this.hp = Math.min(d.hp, this.hp + d.hp * 0.25 * dt);
      if (hd < 1.5) { this.state = 'idle'; this.hp = d.hp; }
      else { mx = hx / hd; mz = hz / hd; speed = d.speed * 1.2; this.facing = angleLerp(this.facing, Math.atan2(hx, hz), Math.min(1, dt * 6)); }
    } else {
      this.wanderT -= dt;
      if (this.wanderT <= 0) { this.wanderT = rnd(3, 7); const a = rnd(0, 6.28), r = rnd(0, 9); this.wander = { x: this.home.x + Math.cos(a) * r, z: this.home.z + Math.sin(a) * r }; }
      if (this.wander) {
        const wx = this.wander.x - this.pos.x, wz = this.wander.z - this.pos.z, wd = Math.hypot(wx, wz);
        if (wd > 0.6) { mx = wx / wd; mz = wz / wd; speed = d.speed * 0.3; this.facing = angleLerp(this.facing, Math.atan2(wx, wz), Math.min(1, dt * 4)); }
        else this.wander = null;
      }
    }
    // attack
    if (this.atkT >= 0) {
      this.atkT += dt;
      if (!this.atkHit && this.atkT >= d.windup) {
        this.atkHit = true;
        if (dist < d.range + 0.9 && !player.dead) hurtPlayer(rint(d.dmg[0], d.dmg[1]));
      }
      if (this.atkT >= d.windup + 0.35) { this.atkT = -1; this.cd = d.cd * rnd(0.8, 1.2); }
    }
    // movement & collisions
    if (speed > 0) {
      const nx = this.pos.x + mx * speed * dt, nz = this.pos.z + mz * speed * dt;
      if (heightAt(nx, nz) > WATER - 0.4) { this.pos.x = nx; this.pos.z = nz; }
      this.phase += dt * speed * (m.kind === 'quad' ? 2.2 : 1.8) / (d.boss ? 2 : 1);
    }
    for (const e of enemies) {
      if (e === this || e.dead) continue;
      const ex = this.pos.x - e.pos.x, ez = this.pos.z - e.pos.z, ed = Math.hypot(ex, ez), min = d.radius + e.def.radius;
      if (ed < min && ed > 0.001) { this.pos.x += ex / ed * (min - ed) * 0.5; this.pos.z += ez / ed * (min - ed) * 0.5; }
    }
    if (!player.dead && dist < d.radius + 0.5 && dist > 0.001) { this.pos.x -= dx / dist * (d.radius + 0.5 - dist); this.pos.z -= dz / dist * (d.radius + 0.5 - dist); }
    resolveColliders(this.pos, d.radius);
    this.pos.y = heightAt(this.pos.x, this.pos.z);

    // animation
    m.group.position.copy(this.pos); m.group.rotation.y = this.facing;
    const moving = speed > 0 ? 1 : 0;
    if (m.kind === 'biped') {
      animateBiped(m, this.phase, moving, false);
      if (this.atkT >= 0) { const t = this.atkT / d.windup; m.armR.rotation.x = t < 1 ? lerp(0, -2.6, t) : lerp(-2.6, 0.3, Math.min(1, (this.atkT - d.windup) / 0.15)); }
      if (this.slamT >= 0) { const t = Math.min(1, this.slamT / 1.1); m.armR.rotation.x = m.armL.rotation.x = -3 * t; if (this.slamT > 1.1) m.armR.rotation.x = m.armL.rotation.x = 0.2; }
    } else {
      const s = Math.sin(this.phase) * 0.7 * moving;
      m.legs[0].rotation.x = s; m.legs[3].rotation.x = s; m.legs[1].rotation.x = -s; m.legs[2].rotation.x = -s;
      m.tail.rotation.y = Math.sin(performance.now() * 0.008) * 0.4;
      m.body.rotation.x = this.atkT >= 0 ? (this.atkT < d.windup ? 0.15 : -0.25) : 0;
      m.body.position.z = this.atkT >= d.windup ? 0.4 : 0;
    }
    this.pop = Math.max(0, this.pop - dt);
    const sc = 1 + this.pop * 1.2; m.body.scale.set(sc, 1 / sc, sc);
  }
  updateSlam(dt, dist) {
    this.slamCd -= dt;
    if (this.slamT < 0 && this.atkT < 0 && this.slamCd <= 0 && dist < 9) {
      this.slamT = 0; slamRing.visible = true; slamRing.position.set(this.pos.x, this.pos.y + 0.15, this.pos.z);
      toast('<small>The Troll King raises his club — jump!</small>', 1.2);
    }
    if (this.slamT >= 0) {
      this.slamT += dt;
      slamRing.position.set(this.pos.x, heightAt(this.pos.x, this.pos.z) + 0.15, this.pos.z);
      slamRing.material.opacity = 0.25 + 0.35 * Math.abs(Math.sin(this.slamT * 12));
      const k = Math.min(1, this.slamT / 1.1); slamRing.scale.setScalar(0.2 + k * 0.8);
      if (this.slamT >= 1.1 && !this.slamHit) {
        this.slamHit = true; SFX.slam(); state.shake = 0.6; spawnBurst(this.pos.clone().setY(this.pos.y + 0.3), 0xc9b48a, SLAM_R, 0.5);
        const pd = Math.hypot(player.pos.x - this.pos.x, player.pos.z - this.pos.z);
        if (pd < SLAM_R && player.pos.y - heightAt(player.pos.x, player.pos.z) < 0.6) hurtPlayer(rint(26, 34));
      }
      if (this.slamT >= 1.6) { this.slamT = -1; this.slamHit = false; this.slamCd = rnd(6, 8); slamRing.visible = false; }
    }
  }
}
const SLAM_R = 7;
const slamRing = new THREE.Mesh(new THREE.RingGeometry(SLAM_R - 0.6, SLAM_R, 40), new THREE.MeshBasicMaterial({ color: 0xff3a1a, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
slamRing.rotation.x = -Math.PI / 2; slamRing.visible = false; scene.add(slamRing);

function spawnGroup(type, c, n, rad) { for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + 0.3; new Enemy(type, c.x + Math.cos(a) * rad, c.z + Math.sin(a) * rad); } }
spawnGroup('goblin', PLACES.campA, 4, 4.5);
spawnGroup('goblin', PLACES.campB, 4, 4.5);
spawnGroup('wolf', PLACES.den, 5, 5);
new Enemy('wolf', -40, -95); new Enemy('wolf', -130, -30);
new Enemy('goblin', 30, 40); new Enemy('goblin', -45, 50);
spawnGroup('goblin', { x: PLACES.ruins.x - 22, z: PLACES.ruins.z + 18 }, 2, 2);
const troll = new Enemy('troll', PLACES.ruins.x, PLACES.ruins.z - 3);

// Pickups ---------------------------------------------------------------
const pickups = [];
function spawnPotion(x, z) {
  const g = new THREE.Group();
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshStandardMaterial({ color: 0xe2283c, emissive: 0x801020, emissiveIntensity: 0.8, roughness: 0.2 }));
  const n = box(0.08, 0.16, 0.08, 0xb7c4cc); n.position.y = 0.24; g.add(b, n);
  g.position.set(x, heightAt(x, z) + 0.5, z); scene.add(g); pickups.push({ g, x, z, t: rnd(0, 6) });
}

// Projectiles & effects ---------------------------------------------------
const fireballs = [], effects = [];
const fbGeo = new THREE.IcosahedronGeometry(0.3, 1), fbGlowGeo = new THREE.IcosahedronGeometry(0.55, 1);
function spawnBurst(pos, color, radius, dur) {
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false }));
  m.position.copy(pos); scene.add(m); effects.push({ m, t: 0, dur, radius });
}

// =====================================================================
// Combat & progression
// =====================================================================
function hurtPlayer(n) {
  if (player.dead) return;
  state.hp -= n; player.lastHurt = now; SFX.hurt(); flashHit(); state.shake = Math.max(state.shake, 0.2);
  floatText(player.pos.clone().setY(player.pos.y + 2.4), '-' + n, 'hurt');
  if (state.hp <= 0) killPlayer();
}
function killPlayer() {
  state.hp = 0; player.dead = true; player.deadT = 0; SFX.die();
  $('death').classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
}
function respawn() {
  player.dead = false; $('death').classList.add('hidden');
  const lost = Math.floor(state.gold * 0.1); state.gold -= lost;
  state.hp = maxHp(); state.mp = maxMp();
  player.pos.set(2, heightAt(2, 9), 9); player.vy = 0; player.model.body.rotation.set(0, 0, 0);
  if (lost) toast('<small>You lost ' + lost + ' gold.</small>', 2);
  save();
}
function gainXp(n, pos) {
  state.xp += n; if (pos) floatText(pos, '+' + n + ' XP', 'xp');
  let leveled = false;
  while (state.xp >= xpNeed()) { state.xp -= xpNeed(); state.level++; leveled = true; }
  if (leveled) {
    state.hp = maxHp(); state.mp = maxMp(); SFX.level();
    toast('Level ' + state.level + '!<small>Health and mana increased.</small>');
    spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0xffe08a, 3, 0.6);
  }
  save();
}
function nearestEnemy(maxDist, dirX, dirZ, minDot) {
  let best = null, bd = maxDist;
  for (const e of enemies) {
    if (e.dead) continue;
    const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z, d = Math.hypot(dx, dz);
    if (d > bd) continue;
    if (dirX !== undefined && (dx * dirX + dz * dirZ) / (d || 1) < minDot) continue;
    best = e; bd = d;
  }
  return best;
}
function startAttack() {
  if (player.dead || state.dialog || player.attackT >= 0 || player.castT >= 0) return;
  player.attackT = 0; player.attackHit = false; SFX.swing();
  const t = nearestEnemy(4.5); if (t) player.facing = Math.atan2(t.pos.x - player.pos.x, t.pos.z - player.pos.z);
}
function resolveAttack() {
  const fx = Math.sin(player.facing), fz = Math.cos(player.facing);
  let hitAny = false;
  for (const e of enemies) {
    if (e.dead) continue;
    const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z, d = Math.hypot(dx, dz);
    if (d > 2.4 + e.def.radius) continue;
    if (d > 0.5 && (dx * fx + dz * fz) / d < 0.2) continue;
    const crit = Math.random() < 0.15;
    let dmg = Math.round((11 + state.level * 3) * rnd(0.85, 1.15)); if (crit) dmg *= 2;
    e.takeDamage(dmg, crit); hitAny = true;
    if (crit) SFX.crit(); else SFX.hit();
  }
  if (hitAny) state.shake = Math.max(state.shake, 0.08);
}
function castFireball() {
  if (player.dead || state.dialog || player.attackT >= 0) return;
  if (player.fireCd > 0) return;
  if (state.mp < 15) { SFX.nope(); toast('<small>Not enough mana.</small>', 1); return; }
  state.mp -= 15; player.fireCd = 0.8; player.castT = 0; SFX.fire();
  let dir = new THREE.Vector3(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  const start = player.pos.clone().add(new THREE.Vector3(0, 1.6, 0));
  const tgt = nearestEnemy(30, dir.x, dir.z, 0.8);
  if (tgt) dir = tgt.chest().clone().sub(start).normalize();
  player.facing = Math.atan2(dir.x, dir.z);
  start.addScaledVector(dir, 0.9);
  const m = new THREE.Mesh(fbGeo, new THREE.MeshBasicMaterial({ color: 0xfff0a0 }));
  const glow = new THREE.Mesh(fbGlowGeo, new THREE.MeshBasicMaterial({ color: 0xff7a20, transparent: true, opacity: 0.55, depthWrite: false }));
  m.add(glow); m.position.copy(start); scene.add(m);
  fireballs.push({ m, vel: dir.multiplyScalar(30), life: 1.6 });
}
function explode(fb) {
  scene.remove(fb.m); fb.m.children[0].material.dispose(); fb.m.material.dispose();
  SFX.boom(); spawnBurst(fb.m.position, 0xff8a2a, 3.5, 0.35);
  for (const e of enemies) {
    if (e.dead) continue;
    const d = e.chest().distanceTo(fb.m.position);
    if (d < 3.5 + e.def.radius) { const crit = Math.random() < 0.1; let dmg = Math.round((20 + state.level * 5) * rnd(0.9, 1.1)); if (crit) dmg *= 2; e.takeDamage(dmg, crit); }
  }
}
function drinkPotion() {
  if (player.dead || state.dialog) return;
  if (state.potions <= 0) { SFX.nope(); toast('<small>No potions left.</small>', 1); return; }
  if (state.hp >= maxHp()) { toast('<small>Already at full health.</small>', 1); return; }
  state.potions--; const heal = Math.min(maxHp() - state.hp, 60); state.hp += heal; SFX.potion();
  floatText(player.pos.clone().setY(player.pos.y + 2.4), '+' + heal, 'heal');
  spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0x7dff8c, 1.6, 0.4);
  save();
}

// Collision helper ---------------------------------------------------------
function resolveColliders(p, r) {
  for (const c of colliders) {
    const dx = p.x - c.x, dz = p.z - c.z, min = c.r + r;
    if (Math.abs(dx) > min || Math.abs(dz) > min) continue;
    const d = Math.hypot(dx, dz);
    if (d < min && d > 0.0001) { p.x = c.x + dx / d * min; p.z = c.z + dz / d * min; }
  }
  p.x = clamp(p.x, -BOUND, BOUND); p.z = clamp(p.z, -BOUND, BOUND);
}

// =====================================================================
// Quests
// =====================================================================
const QUESTS = [
  { title: 'A Call for Aid', text: () => 'Speak with Elder Maren by the fire in Ashvale.', target: () => elder.pos },
  { title: 'Goblin Trouble', kill: 'goblin', need: 6, text: () => `Slay goblins at the camps marked on your map. (${state.progress}/6)`, target: () => nearestCamp() },
  { title: 'The Hungry Wood', kill: 'wolf', need: 5, text: () => `Hunt wolves around the den. (${state.progress}/5)`, target: () => PLACES.den },
  { title: 'The Troll King', kill: 'troll', need: 1, text: () => 'Defeat Grukk, the Troll King, in the old ruins.', target: () => PLACES.ruins },
  { title: 'Hero of Ashvale', text: () => 'Ashvale is safe. The wilds are yours to roam.', target: () => null },
];
function nearestCamp() {
  const alive = c => enemies.some(e => !e.dead && e.type === 'goblin' && Math.hypot(e.home.x - c.x, e.home.z - c.z) < 10);
  const camps = [PLACES.campA, PLACES.campB].filter(alive);
  const list = camps.length ? camps : [PLACES.campA, PLACES.campB];
  return list.reduce((a, b) => Math.hypot(a.x - player.pos.x, a.z - player.pos.z) < Math.hypot(b.x - player.pos.x, b.z - player.pos.z) ? a : b);
}
function onKill(type) {
  const q = QUESTS[state.stage];
  if (!q.kill || state.ready || q.kill !== type) return;
  state.progress++;
  if (state.progress >= q.need) { state.ready = true; SFX.quest(); toast('Objective complete<small>Return to Elder Maren.</small>'); }
  save();
}
function questTarget() { const q = QUESTS[state.stage]; return state.ready ? elder.pos : q.target(); }
function reward(xp, gold, potions) {
  state.gold += gold; state.potions += potions; SFX.quest();
  toast('Quest complete!<small>+' + xp + ' XP · +' + gold + ' gold' + (potions ? ' · +' + potions + ' potions' : '') + '</small>', 3.2);
  gainXp(xp);
}
function talkToElder() {
  const s = state.stage, r = state.ready;
  const say = (lines, end) => openDialog('Elder Maren', lines, end);
  if (s === 0) say([
    'Ah, a traveler! The embers be thanked. I am Maren, elder of Ashvale.',
    'Goblins have been raiding our stores from two camps in the hills. They grow bolder every night.',
    'Drive them back. Slay six of the wretches and Ashvale will owe you a great debt. Their camps are marked on your map.',
  ], () => { state.stage = 1; state.progress = 0; state.ready = false; toast('New quest<small>Goblin Trouble</small>'); SFX.quest(); save(); });
  else if (s === 1 && !r) say(['Six goblins, friend. Their camps are marked on your map. Mind their clubs, and drink a potion if you must.']);
  else if (s === 1 && r) say([
    'You did it! The raids will slow now. Take this, you have earned it.',
    'But there is more. Wolves have grown hungry in the southwestern wood and taken our sheep. Hunt five of them.',
  ], () => { reward(120, 40, 2); state.stage = 2; state.progress = 0; state.ready = false; save(); });
  else if (s === 2 && !r) say(['The wolves den among the boulders in the southwest. They hunt in packs. Do not let them surround you.']);
  else if (s === 2 && r) say([
    'The flock is safe again. Well done.',
    'Now hear the truth of our trouble. Grukk, a Troll King, has claimed the old ruins to the southeast. The goblins serve him.',
    'When he raises his club, leap! His slam shakes the earth itself. Strike him down and Ashvale is free.',
  ], () => { reward(200, 60, 3); state.stage = 3; state.progress = 0; state.ready = false; save(); });
  else if (s === 3 && !r) say(['Grukk waits in the ruins to the southeast. Jump when the ground glows red beneath him. Your fire magic will serve you well.']);
  else if (s === 3 && r) say([
    'Grukk is slain?! Then the songs will be sung for a hundred winters.',
    'Ashvale is in your debt forever, hero. Stay as long as you like. The wilds are yours.',
  ], () => { reward(300, 150, 3); state.stage = 4; state.ready = false; toast('Ashvale is saved!<small>Thank you for playing Emberwild.</small>', 5); save(); });
  else say(['Rest by the fire, hero. Goblins and wolves still roam the hills if you want more sport.']);
}
function openDialog(speaker, lines, onEnd) {
  state.dialog = { speaker, lines, i: 0, onEnd };
  $('dialog').classList.remove('hidden'); $('dSpeaker').textContent = speaker; $('dText').textContent = lines[0];
}
function advanceDialog() {
  const d = state.dialog; if (!d) return;
  d.i++;
  if (d.i >= d.lines.length) { $('dialog').classList.add('hidden'); state.dialog = null; d.onEnd && d.onEnd(); return; }
  $('dText').textContent = d.lines[d.i];
}

// =====================================================================
// Input
// =====================================================================
const keys = {};
const cam = { yaw: 0.6, pitch: 0.35, dist: 9, drag: false };
addEventListener('keydown', e => {
  if (!state.started) return;
  if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  if (state.dialog) { if (['KeyE', 'Space', 'Enter'].includes(e.code)) advanceDialog(); return; }
  if (e.code === 'KeyJ') startAttack();
  if (e.code === 'KeyQ') castFireball();
  if (e.code === 'KeyR') drinkPotion();
  if (e.code === 'KeyE' && !player.dead && player.pos.distanceTo(elder.pos) < 4) talkToElder();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; cam.drag = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('mousedown', e => {
  if (!state.started) return;
  initAudio();
  if (state.dialog) { advanceDialog(); return; }
  const locked = document.pointerLockElement === canvas;
  if (e.button === 0) {
    if (!locked && canvas.requestPointerLock) { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* iframe may block */ } }
    startAttack();
  } else if (e.button === 2) {
    if (locked) castFireball(); else cam.drag = true;
  }
});
addEventListener('mouseup', e => { if (e.button === 2) cam.drag = false; });
addEventListener('mousemove', e => {
  if (document.pointerLockElement === canvas || cam.drag) {
    cam.yaw -= e.movementX * 0.0035; cam.pitch = clamp(cam.pitch + e.movementY * 0.003, -0.25, 1.25);
  }
});
canvas.addEventListener('wheel', e => { cam.dist = clamp(cam.dist + Math.sign(e.deltaY) * 0.8, 4, 18); e.preventDefault(); }, { passive: false });
$('dialog').addEventListener('mousedown', () => advanceDialog());
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

// =====================================================================
// Update
// =====================================================================
let now = 0;
const fwd = new THREE.Vector3(), right = new THREE.Vector3();
function updatePlayer(dt) {
  const m = player.model;
  if (player.dead) {
    player.deadT += dt;
    m.body.rotation.x = -Math.min(1, player.deadT / 0.6) * Math.PI / 2;
    if (player.deadT > 3.5) respawn();
    return;
  }
  fwd.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw)); right.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
  let ix = 0, iz = 0;
  if (!state.dialog) {
    const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), s = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    ix = fwd.x * f + right.x * s; iz = fwd.z * f + right.z * s;
    if (keys.ArrowLeft) cam.yaw += dt * 2; if (keys.ArrowRight) cam.yaw -= dt * 2;
    if (keys.ArrowUp) cam.pitch = clamp(cam.pitch - dt, -0.25, 1.25); if (keys.ArrowDown) cam.pitch = clamp(cam.pitch + dt, -0.25, 1.25);
  }
  const il = Math.hypot(ix, iz);
  const sprint = keys.ShiftLeft || keys.ShiftRight;
  let speed = sprint ? 10 : 6.2;
  if (player.attackT >= 0 || player.castT >= 0) speed *= 0.35;
  if (il > 0) {
    ix /= il; iz /= il;
    if (player.attackT < 0) player.facing = angleLerp(player.facing, Math.atan2(ix, iz), Math.min(1, dt * 12));
    const nx = player.pos.x + ix * speed * dt, nz = player.pos.z + iz * speed * dt;
    if (heightAt(nx, nz) > WATER - 1.0) { player.pos.x = nx; player.pos.z = nz; }
    else if (heightAt(nx, player.pos.z) > WATER - 1.0) player.pos.x = nx;
    else if (heightAt(player.pos.x, nz) > WATER - 1.0) player.pos.z = nz;
    player.phase += dt * speed * 1.6;
  }
  resolveColliders(player.pos, 0.45);
  // jump & gravity
  const ground = heightAt(player.pos.x, player.pos.z);
  if (keys.Space && player.onGround && !state.dialog) { player.vy = 9; player.onGround = false; }
  player.vy -= 26 * dt; player.pos.y += player.vy * dt;
  if (player.pos.y <= ground) { player.pos.y = ground; player.vy = 0; player.onGround = true; }
  else if (player.pos.y - ground > 0.3) player.onGround = false;
  // attack
  if (player.attackT >= 0) {
    player.attackT += dt;
    if (!player.attackHit && player.attackT >= 0.2) { player.attackHit = true; resolveAttack(); }
    if (player.attackT >= 0.45) player.attackT = -1;
  }
  if (player.castT >= 0) { player.castT += dt; if (player.castT > 0.35) player.castT = -1; }
  player.fireCd = Math.max(0, player.fireCd - dt);
  // regen
  state.mp = Math.min(maxMp(), state.mp + dt * (3 + state.level * 0.4));
  if (now - player.lastHurt > 6) state.hp = Math.min(maxHp(), state.hp + dt * maxHp() * 0.02);
  // animation
  m.group.position.copy(player.pos); m.group.rotation.y = player.facing;
  animateBiped(m, player.phase, il > 0 ? 1 : 0, !player.onGround);
  if (player.attackT >= 0) {
    const t = player.attackT;
    m.armR.rotation.x = t < 0.15 ? lerp(0, -2.8, t / 0.15) : t < 0.28 ? lerp(-2.8, 0.5, (t - 0.15) / 0.13) : lerp(0.5, 0, (t - 0.28) / 0.17);
    m.body.rotation.y = t < 0.15 ? -0.3 * t / 0.15 : lerp(-0.3, 0.25, Math.min(1, (t - 0.15) / 0.13));
  } else m.body.rotation.y = 0;
  if (player.castT >= 0) { m.armL.rotation.x = -1.5; m.armR.rotation.x = -1.4; }
}
function updateProjectiles(dt) {
  for (let i = fireballs.length - 1; i >= 0; i--) {
    const fb = fireballs[i]; fb.life -= dt; fb.m.position.addScaledVector(fb.vel, dt);
    fb.m.rotation.x += dt * 8; fb.m.rotation.y += dt * 6;
    let hit = fb.life <= 0 || fb.m.position.y < heightAt(fb.m.position.x, fb.m.position.z) + 0.1;
    if (!hit) for (const e of enemies) if (!e.dead && e.chest().distanceTo(fb.m.position) < e.def.radius + 0.6 + (e.def.boss ? 0.8 : 0)) { hit = true; break; }
    if (hit) { explode(fb); fireballs.splice(i, 1); }
  }
}
function updateEffects(dt) {
  for (let i = effects.length - 1; i >= 0; i--) {
    const e = effects[i]; e.t += dt; const k = e.t / e.dur;
    e.m.scale.setScalar(0.2 + k * e.radius); e.m.material.opacity = 0.8 * (1 - k);
    if (k >= 1) { scene.remove(e.m); e.m.geometry.dispose(); e.m.material.dispose(); effects.splice(i, 1); }
  }
  for (const f of flickerLights) {
    const s = 1 + Math.sin(now * 13) * 0.08 + Math.sin(now * 7.3) * 0.06;
    f.flame.scale.set(s, s * (1 + Math.sin(now * 9) * 0.1), s);
    if (f.light) f.light.intensity = f.base * s;
  }
}
function updatePickups(dt) {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i]; p.t += dt;
    p.g.position.y = heightAt(p.x, p.z) + 0.5 + Math.sin(p.t * 3) * 0.12; p.g.rotation.y += dt * 2;
    if (!player.dead && Math.hypot(player.pos.x - p.x, player.pos.z - p.z) < 1.4) {
      scene.remove(p.g); pickups.splice(i, 1); state.potions++; SFX.pickup();
      floatText(player.pos.clone().setY(player.pos.y + 2.2), '+1 potion', 'heal'); save();
    }
  }
}
const camTarget = new THREE.Vector3();
function updateCamera(dt) {
  const target = state.started ? player.pos : PLACES.village;
  if (!state.started) cam.yaw += dt * 0.08;
  camTarget.set(target.x, (target.y ?? 2) + 1.7, target.z);
  const cp = Math.cos(cam.pitch), d = state.started ? cam.dist : 26;
  let x = camTarget.x + Math.sin(cam.yaw) * cp * d, z = camTarget.z + Math.cos(cam.yaw) * cp * d, y = camTarget.y + Math.sin(cam.pitch) * d + (state.started ? 0 : 6);
  // pull the camera in front of tall pillars that would block the view
  if (state.started) {
    const vx = x - camTarget.x, vz = z - camTarget.z, len = Math.hypot(vx, vz) || 1, ux = vx / len, uz = vz / len;
    let tMin = len;
    for (const c of colliders) {
      if (!c.cam) continue;
      const ox = c.x - camTarget.x, oz = c.z - camTarget.z, proj = ox * ux + oz * uz;
      if (proj < 0 || proj > tMin + c.r) continue;
      const perp2 = ox * ox + oz * oz - proj * proj, rr2 = (c.r + 0.4) ** 2;
      if (perp2 < rr2) tMin = Math.min(tMin, Math.max(1.5, proj - Math.sqrt(rr2 - perp2)));
    }
    if (tMin < len) { const k = tMin / len; x = camTarget.x + vx * k; z = camTarget.z + vz * k; y = camTarget.y + (y - camTarget.y) * k; }
  }
  y = Math.max(y, heightAt(x, z) + 0.6, WATER + 0.4);
  camera.position.set(x, y, z);
  if (state.shake > 0) { state.shake = Math.max(0, state.shake - dt); const s = state.shake * 0.6; camera.position.x += rnd(-s, s); camera.position.y += rnd(-s, s); }
  camera.lookAt(camTarget);
  sky.position.copy(camera.position);
  const sx = Math.round(target.x / 4) * 4, sz = Math.round(target.z / 4) * 4;
  sun.position.set(sx + SUN_OFFSET.x, SUN_OFFSET.y, sz + SUN_OFFSET.z); sun.target.position.set(sx, 0, sz);
}

// HUD --------------------------------------------------------------------
const hud = { hpFill: $('hpFill'), mpFill: $('mpFill'), xpFill: $('xpFill'), hpText: $('hpText'), mpText: $('mpText'), lvl: $('lvl'), gold: $('gold'), pot: $('potCount'), fireCd: $('fireCd'), prompt: $('prompt'), qTitle: $('qTitle'), qText: $('qText'), boss: $('bossbar'), bossFill: $('bossFill') };
let lastHud = '';
function updateHUD(dt) {
  const key = [Math.ceil(state.hp), Math.floor(state.mp), state.level, state.xp, state.gold, state.potions, state.stage, state.progress, state.ready].join('|');
  if (key !== lastHud) {
    lastHud = key;
    hud.hpFill.style.width = (state.hp / maxHp() * 100) + '%'; hud.hpText.textContent = Math.ceil(state.hp) + ' / ' + maxHp();
    hud.mpFill.style.width = (state.mp / maxMp() * 100) + '%'; hud.mpText.textContent = Math.floor(state.mp) + ' / ' + maxMp();
    hud.xpFill.style.width = (state.xp / xpNeed() * 100) + '%';
    hud.lvl.textContent = state.level; hud.gold.textContent = state.gold; hud.pot.textContent = state.potions;
    $('slotPot').classList.toggle('empty', state.potions === 0);
    $('slotFire').classList.toggle('empty', state.mp < 15);
    const q = QUESTS[state.stage];
    hud.qTitle.textContent = q.title;
    hud.qText.textContent = state.ready ? 'Return to Elder Maren in Ashvale.' : q.text();
  }
  hud.fireCd.style.height = (player.fireCd / 0.8 * 100) + '%';
  const nearElder = !player.dead && !state.dialog && player.pos.distanceTo(elder.pos) < 4;
  hud.prompt.classList.toggle('hidden', !nearElder);
  if (nearElder) hud.prompt.innerHTML = 'Press <b>E</b> to talk to Elder Maren';
  const bossOn = !troll.dead && troll.state === 'chase';
  hud.boss.classList.toggle('hidden', !bossOn);
  if (bossOn) hud.bossFill.style.width = (troll.hp / troll.def.hp * 100) + '%';
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) $('toast').classList.remove('show'); }
}
const headV = new THREE.Vector3();
function updateLabels() {
  for (const e of enemies) {
    const show = state.started && !e.dead && (e.hp < e.def.hp || e.state === 'chase') && e.pos.distanceTo(player.pos) < 45 && !e.def.boss;
    if (!show) { e.bar.style.display = 'none'; continue; }
    headV.set(e.pos.x, e.pos.y + e.height + 0.35, e.pos.z);
    const s = toScreen(headV);
    if (!s.on) { e.bar.style.display = 'none'; continue; }
    e.bar.style.display = 'block'; e.bar.style.left = s.x + 'px'; e.bar.style.top = s.y + 'px';
    e.bar.firstChild.style.width = (e.hp / e.def.hp * 100) + '%';
  }
  headV.set(elder.pos.x, elder.pos.y + 3.1, elder.pos.z);
  const s = toScreen(headV), dist = camera.position.distanceTo(elder.pos);
  if (state.started && s.on && dist < 60) {
    const mark = state.ready ? '?' : (state.stage === 0 ? '!' : '');
    elderLabel.style.display = 'block'; elderLabel.style.left = s.x + 'px'; elderLabel.style.top = s.y + 'px';
    const html = (mark ? '<span class="mark">' + mark + '</span>' : '') + 'Elder Maren';
    if (elderLabel.innerHTML !== html) elderLabel.innerHTML = html;
  } else elderLabel.style.display = 'none';
}

// Minimap ----------------------------------------------------------------
const mm = $('minimap'), mctx = mm.getContext('2d');
const MM = 180, mmBase = document.createElement('canvas'); mmBase.width = mmBase.height = MM;
{
  const c = mmBase.getContext('2d'), img = c.createImageData(MM, MM);
  for (let j = 0; j < MM; j++) for (let i = 0; i < MM; i++) {
    const x = (i / MM - 0.5) * WORLD, z = (j / MM - 0.5) * WORLD, h = heightAt(x, z), k = (j * MM + i) * 4;
    let r, g, b;
    if (h < WATER) { r = 52; g = 104; b = 150; }
    else if (h < WATER + 0.7) { r = 196; g = 180; b = 130; }
    else { const t = clamp(h / 30, 0, 1); r = lerp(84, 150, t); g = lerp(128, 140, t); b = lerp(60, 120, t); }
    if (FLATS.some(f => Math.hypot(x - f.x, z - f.z) < f.r * 0.7)) { r = 150; g = 120; b = 84; }
    img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}
const toMap = (x, z) => [(x / WORLD + 0.5) * MM, (z / WORLD + 0.5) * MM];
function drawMinimap() {
  mctx.drawImage(mmBase, 0, 0);
  mctx.fillStyle = 'rgba(30,20,10,.85)'; mctx.font = 'bold 9px system-ui';
  for (const [n, p] of [['Ashvale', PLACES.village], ['Ruins', PLACES.ruins]]) { const [x, y] = toMap(p.x, p.z); mctx.fillText(n, x - 14, y - 7); }
  for (const e of enemies) {
    if (e.dead) continue; const [x, y] = toMap(e.pos.x, e.pos.z);
    mctx.fillStyle = e.def.boss ? '#ff2a2a' : '#d9473a'; mctx.beginPath(); mctx.arc(x, y, e.def.boss ? 3.5 : 1.8, 0, 7); mctx.fill();
  }
  const [ex, ey] = toMap(elder.pos.x, elder.pos.z); mctx.fillStyle = '#b48cff'; mctx.fillRect(ex - 2, ey - 2, 4, 4);
  const t = questTarget();
  if (t) {
    const [tx, ty] = toMap(t.x, t.z), pulse = 4 + Math.sin(now * 5) * 1.5;
    mctx.strokeStyle = '#ffd23d'; mctx.lineWidth = 2; mctx.beginPath(); mctx.arc(tx, ty, pulse + 2, 0, 7); mctx.stroke();
  }
  const [px, py] = toMap(player.pos.x, player.pos.z);
  mctx.save(); mctx.translate(px, py); mctx.rotate(-player.facing + Math.PI);
  mctx.fillStyle = '#fff'; mctx.strokeStyle = '#000'; mctx.lineWidth = 1;
  mctx.beginPath(); mctx.moveTo(0, -6); mctx.lineTo(4, 4); mctx.lineTo(0, 2); mctx.lineTo(-4, 4); mctx.closePath(); mctx.fill(); mctx.stroke();
  mctx.restore();
}

// =====================================================================
// Main loop & start
// =====================================================================
let last = performance.now(), saveTimer = 0;
function loop() {
  requestAnimationFrame(loop);
  const t = performance.now(), dt = Math.min(0.05, (t - last) / 1000); last = t; now += dt;
  if (state.started) {
    updatePlayer(dt);
    for (const e of enemies) e.update(dt);
    updateProjectiles(dt); updatePickups(dt);
    saveTimer += dt; if (saveTimer > 10) { saveTimer = 0; save(); }
  }
  updateEffects(dt);
  updateCamera(dt);
  renderer.render(scene, camera);
  if (state.started) { updateHUD(dt); updateLabels(); drawMinimap(); }
}

function startGame(fromSave) {
  initAudio();
  const s = fromSave ? loadSave() : null;
  if (s) Object.assign(state, { level: s.level, xp: s.xp, gold: s.gold, potions: s.potions, stage: s.stage, progress: s.progress, ready: s.ready });
  else localStorage.removeItem(SAVE_KEY);
  // Enemies already defeated for a completed quest stay defeated
  if (state.stage >= 4 || (state.stage === 3 && state.ready)) { troll.dead = true; troll.deadT = 99; troll.model.group.visible = false; }
  state.hp = maxHp(); state.mp = maxMp(); state.started = true;
  cam.yaw = 0.0; cam.pitch = 0.35;
  player.facing = Math.atan2(elder.pos.x - player.pos.x, elder.pos.z - player.pos.z);
  $('title').classList.add('hidden'); $('hud').classList.remove('hidden');
  save();
  if (!s) setTimeout(() => toast('Welcome to Ashvale<small>Speak with Elder Maren by the fire.</small>', 3.5), 400);
}
$('btnNew').addEventListener('click', () => startGame(false));
$('btnContinue').addEventListener('click', () => startGame(true));
if (loadSave()) $('btnContinue').classList.remove('hidden');
$('loading').classList.add('hidden');
window.__game = { state, player, enemies, troll, heightAt, startGame, keys };
loop();
