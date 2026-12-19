import * as THREE from 'three';
import { box, mesh } from '../engine/materials';
import { scene } from '../engine/renderer';
import { state } from '../game/state';
import { addCollider } from './collision';
import { heightAt } from './terrain';

/**
 * The winter festival look (only built while the festival is on, see data/events.ts): strings of coloured lights,
 * a decorated festival tree in Ashvale's square (its star comes back with the quest "the_stolen_star"), snowmen,
 * and the Frostfair west of Ashvale with its stall, the snowball range and a bonfire.
 * All the bulbs are one instanced mesh (one draw call); a few change colour every moment so the lights twinkle.
 */
const COLORS = [0xff4a4a, 0xffd04a, 0x5aff7a, 0x4ab0ff, 0xfff4e0, 0xff7ad0].map(c => new THREE.Color(c));
const bulbs: THREE.Vector3[] = [];
let bulbMesh: THREE.InstancedMesh | null = null;
const stars: THREE.Object3D[] = [];
let starShown = false;
/** For tests: the trees' stars are back and showing. */
export const starsShown = () => starShown && stars.length > 0 && stars.every(s => s.visible);
/** The Frostfair's centre (set when it is built). */
export const FAIR = { x: 0, z: 0 };
const wireMat = new THREE.LineBasicMaterial({ color: 0x1a1a1a });

/** A drooping string of bulbs from a to b. */
function lightString(a: THREE.Vector3, b: THREE.Vector3, sag = 0.7, spacing = 0.75): void {
  const n = Math.max(2, Math.ceil(a.distanceTo(b) / spacing)), pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, p = a.clone().lerp(b, t); p.y -= sag * 4 * t * (1 - t);
    pts.push(p);
    if (i > 0 && i < n) bulbs.push(p.clone().add(new THREE.Vector3(0, -0.08, 0)));
  }
  scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), wireMat));
}

/** A slim pole for the light strings; returns the point at its top. */
function pole(x: number, z: number, h = 4.2): THREE.Vector3 {
  const y = heightAt(x, z), p = box(0.12, h, 0.12, 0x5a4028); p.position.set(x, y + h / 2, z); scene.add(p);
  addCollider({ x, z, r: 0.2 });
  return new THREE.Vector3(x, y + h - 0.1, z);
}

/** A snowman: three snowballs, coal eyes, a carrot nose, a scarf and a little black hat. Built at (0,0,0) in a group. */
export function snowman(s = 1, scarf = 0xc0303a): THREE.Group {
  const g = new THREE.Group(), snow = 0xf4f6fa;
  const ball = (r: number, y: number) => { const b = mesh(new THREE.SphereGeometry(r, 14, 10), snow, { flatShading: false, roughness: 0.9 }); b.position.y = y; g.add(b); };
  ball(0.6, 0.5); ball(0.44, 1.25); ball(0.32, 1.82);
  for (const sd of [-1, 1]) { const e = mesh(new THREE.SphereGeometry(0.045, 6, 4), 0x111111); e.position.set(0.11 * sd, 1.9, 0.28); g.add(e); }
  for (const y of [1.15, 1.35]) { const b = mesh(new THREE.SphereGeometry(0.05, 6, 4), 0x111111); b.position.set(0, y, 0.43); g.add(b); }
  const nose = mesh(new THREE.ConeGeometry(0.05, 0.28, 6), 0xff8a2a); nose.rotation.x = Math.PI / 2; nose.position.set(0, 1.83, 0.42); g.add(nose);
  const sc = mesh(new THREE.TorusGeometry(0.32, 0.07, 6, 14), scarf); sc.rotation.x = Math.PI / 2; sc.position.y = 1.55; g.add(sc);
  const brim = mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 12), 0x1a1a1e); brim.position.y = 2.08; g.add(brim);
  const crown = mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.3, 12), 0x1a1a1e); crown.position.y = 2.25; g.add(crown);
  for (const sd of [-1, 1]) { const arm = box(0.05, 0.05, 0.75, 0x5a3a22); arm.position.set(0.5 * sd, 1.35, 0); arm.rotation.set(0, Math.PI / 2, 0.5 * sd); g.add(arm); }
  g.scale.setScalar(s);
  return g;
}

function standingSnowman(x: number, z: number, rot: number, s = 1, scarf?: number): void {
  const g = snowman(s, scarf); g.position.set(x, heightAt(x, z), z); g.rotation.y = rot; scene.add(g);
  addCollider({ x, z, r: 0.6 * s });
}

/** The festival tree: a tall dark fir hung with baubles and a spiral of lights; its star is hidden until it is won back. */
export function festivalTree(x: number, z: number, h = 9): void {
  const y = heightAt(x, z);
  const trunk = mesh(new THREE.CylinderGeometry(0.35, 0.45, 1.6, 8), 0x5a3a22); trunk.position.set(x, y + 0.8, z); scene.add(trunk);
  const tiers = 4;
  for (let i = 0; i < tiers; i++) {
    const r = 3.1 * (1 - i / (tiers + 0.6)), th = h * 0.36, cy = y + 1.2 + i * h * 0.19 + th / 2;
    const c = mesh(new THREE.ConeGeometry(r, th, 12), 0x1f5a32, { flatShading: true }); c.position.set(x, cy, z); scene.add(c);
  }
  // a spiral of lights round it, bottom to top
  const turns = 4.5, n = 90;
  for (let i = 0; i < n; i++) {
    const t = i / n, a = t * turns * Math.PI * 2, r = 3.0 * (1 - t) + 0.15, py = y + 1.5 + t * (h - 0.6);
    bulbs.push(new THREE.Vector3(x + Math.cos(a) * r, py, z + Math.sin(a) * r));
  }
  // baubles
  const bm = [0xd03030, 0xe0b030, 0x3060d0, 0xd0d0e0].map(c => new THREE.MeshStandardMaterial({ color: c, metalness: 0.6, roughness: 0.25, emissive: c, emissiveIntensity: 0.15 }));
  for (let i = 0; i < 26; i++) {
    const t = 0.08 + (i / 26) * 0.8, a = i * 2.4, r = 3.0 * (1 - t) + 0.1;
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), bm[i % bm.length]);
    b.position.set(x + Math.cos(a) * r, y + 1.4 + t * (h - 0.8) - 0.15, z + Math.sin(a) * r); scene.add(b);
  }
  // the star (hidden until the festival quest brings it back)
  const star = new THREE.Group(); star.position.set(x, y + h + 1.1, z);
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + Math.PI / 2, r = i % 2 ? 0.32 : 0.75; const px = Math.cos(a) * r, py = Math.sin(a) * r; if (i) shape.lineTo(px, py); else shape.moveTo(px, py); }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false }).translate(0, 0, -0.08);
  star.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffe27a })));
  const glow = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff0b0, transparent: true, opacity: 0.25, depthWrite: false }));
  star.add(glow);
  star.visible = false; scene.add(star); stars.push(star);
  addCollider({ x, z, r: 2.6 });
}

/**
 * Ashvale dressed for the festival: the tree in the square, a ring of poles round the plaza with lights between
 * them and out to the houses, snowmen, and wreaths of lights on the well and the stage.
 * spots: the house positions from townKit().
 */
export function festiveAshvale(X: number, Z: number, spots: [number, number][]): void {
  festivalTree(X - 6, Z + 8);
  const N = 12, R = 12.5, tops: THREE.Vector3[] = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 + 0.13, px = X + Math.cos(a) * R, pz = Z + Math.sin(a) * R;
    if (Math.hypot(px - (X - 6), pz - (Z + 8)) < 4) { tops.push(new THREE.Vector3(X - 6, heightAt(X - 6, Z + 8) + 5.5, Z + 8)); continue; } // the tree stands in for this pole
    tops.push(pole(px, pz));
  }
  for (let i = 0; i < N; i++) lightString(tops[i], tops[(i + 1) % N], 0.6);
  // from each pole out to the nearest house, under its eaves
  for (const t of tops) {
    let best: [number, number] | null = null, bd = Infinity;
    for (const s of spots) { const d = Math.hypot(s[0] - t.x, s[1] - t.z); if (d < bd) { bd = d; best = s; } }
    if (!best || bd > 16) continue;
    const dx = t.x - best[0], dz = t.z - best[1], l = Math.hypot(dx, dz), ex = best[0] + (dx / l) * 4.2, ez = best[1] + (dz / l) * 4.2;
    lightString(t, new THREE.Vector3(ex, heightAt(ex, ez) + 4.6, ez), 1.0);
  }
  // across the plaza: from the tree's crown to the poles on the far side
  const crown = new THREE.Vector3(X - 6, heightAt(X - 6, Z + 8) + 7.5, Z + 8);
  for (const k of [2, 4, 7]) lightString(crown, tops[k], 1.6, 0.9);
  standingSnowman(X + 9, Z + 7, -2.2);
  standingSnowman(X - 11, Z - 2, 1.2, 0.85, 0x2a7a3a);
  standingSnowman(X + 4, Z - 12, 0.2, 1.1, 0x3060d0);
}

/**
 * The Frostfair: a clearing west of Ashvale with a striped festival stall, a snowball range (its targets are made
 * by game/snowball.ts), a bonfire (built by the caller), snowmen and light strings on poles round the edge.
 */
export function buildFrostfair(X: number, Z: number): void {
  FAIR.x = X; FAIR.z = Z;
  // trodden snow over the clearing
  const snowGround = mesh(new THREE.CircleGeometry(15, 32).rotateX(-Math.PI / 2), 0xe8eef4, { roughness: 1 }); snowGround.position.set(X, heightAt(X, Z) + 0.03, Z); snowGround.castShadow = false; scene.add(snowGround);
  // the stall: a counter under a red and white striped awning
  { const sx = X - 1, sz = Z + 8, g = new THREE.Group(); g.position.set(sx, heightAt(sx, sz), sz);
    const counter = box(4.4, 1.0, 1.0, 0x7a5a38); counter.position.set(0, 0.5, 0); g.add(counter);
    const top = box(4.6, 0.08, 1.2, 0x9a7a52); top.position.set(0, 1.04, 0); g.add(top);
    for (const sx2 of [-2.1, 2.1]) for (const sz2 of [-0.4, 1.4]) { const post = box(0.12, 2.8, 0.12, 0x6a4a2e); post.position.set(sx2, 1.4, sz2); g.add(post); }
    for (let i = 0; i < 8; i++) { const stripe = box(0.6, 0.06, 2.1, i % 2 ? 0xf4f2ee : 0xc0303a); stripe.position.set(-2.1 + 0.3 + i * 0.6, 2.85, 0.5); stripe.rotation.x = 0.22; g.add(stripe); }
    // wares: wrapped gifts, a jar of sweets, mugs
    const gift = (x: number, s: number, c: number, r: number) => { const b = box(0.34 * s, 0.3 * s, 0.34 * s, c); b.position.set(x, 1.08 + 0.15 * s, 0); b.rotation.y = r; g.add(b);
      const rib = box(0.36 * s, 0.31 * s, 0.06, 0xffd04a); rib.position.copy(b.position); rib.rotation.y = r; g.add(rib); };
    gift(-1.6, 1, 0x3060d0, 0.3); gift(-1.1, 0.8, 0x2a8a3a, -0.2); gift(1.5, 1.2, 0xc0303a, 0.1);
    for (let i = 0; i < 3; i++) { const mug = mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.16, 8), 0xe0d8c8); mug.position.set(0.1 + i * 0.25, 1.16, 0.1); g.add(mug); }
    scene.add(g); addCollider({ x: sx, z: sz, r: 2.2 }); addCollider({ x: sx - 1.6, z: sz, r: 0.9 }); addCollider({ x: sx + 1.6, z: sz, r: 0.9 });
    lightString(new THREE.Vector3(sx - 2.1, g.position.y + 2.9, sz + 1.5), new THREE.Vector3(sx + 2.1, g.position.y + 2.9, sz + 1.5), 0.3, 0.45); }
  // the snowball range: a throwing mark, a low snow wall behind the targets, a painted board
  { const mx = X + 6, mz = Z - 5, my = heightAt(mx, mz);
    const mark = box(0.18, 0.03, 2.2, 0xc0303a); mark.position.set(mx - 0.6, my + 0.05, mz); scene.add(mark);
    for (let i = -6; i <= 6; i++) { const wx = X - 10 + Math.abs(i) * 0.35, wz = mz + i * 1.3, w = mesh(new THREE.SphereGeometry(0.75, 8, 6), 0xf0f4f8, { roughness: 1 }); w.scale.set(1, 0.6, 1.1); w.position.set(wx, heightAt(wx, wz) + 0.2, wz); scene.add(w); }
    const bx = mx + 1.8, bz = mz - 2.6, g = new THREE.Group(); g.position.set(bx, heightAt(bx, bz), bz); g.rotation.y = -Math.PI / 2;
    for (const s of [-0.7, 0.7]) { const p = box(0.1, 1.8, 0.1, 0x6a4a2e); p.position.set(s, 0.9, 0); g.add(p); }
    const board = box(1.8, 0.8, 0.06, 0x3060a0); board.position.y = 1.6; g.add(board);
    for (let i = 0; i < 3; i++) { const sb = mesh(new THREE.SphereGeometry(0.14, 8, 6), 0xffffff); sb.position.set(-0.5 + i * 0.5, 1.6, 0.06); g.add(sb); }
    scene.add(g); addCollider({ x: bx, z: bz, r: 0.6 });
    // a pile of ready-made snowballs
    for (let i = 0; i < 9; i++) { const sb = mesh(new THREE.SphereGeometry(0.15, 8, 6), 0xffffff); sb.position.set(mx + 0.7 + (i % 3) * 0.28, my + 0.15 + Math.floor(i / 3) * 0.18, mz + 1.6 + (i % 2) * 0.1); scene.add(sb); } }
  // light strings on poles round the edge, leaving the east side open
  const tops: THREE.Vector3[] = [];
  for (let i = 0; i < 10; i++) { const a = Math.PI * 0.25 + (i / 9) * Math.PI * 1.5; tops.push(pole(X + Math.cos(a) * 14, Z + Math.sin(a) * 14, 3.8)); }
  for (let i = 0; i < tops.length - 1; i++) lightString(tops[i], tops[i + 1], 0.5);
  standingSnowman(X + 2, Z + 11, Math.PI, 1, 0x2a7a3a);
  standingSnowman(X - 6, Z + 9, 2.6, 0.8);
  standingSnowman(X + 10, Z + 4, -1.6, 1.25, 0x3060d0);
  festivalTree(X - 9, Z + 6, 6);
}

/** Make the instanced bulbs once every builder has added its strings. */
/** A wrapped present (a box with a ribbon cross and bow), standing on the ground. */
function gift(x: number, z: number, s: number, c: number, rot: number): void {
  const g = new THREE.Group(), y = heightAt(x, z);
  const b = box(s, s * 0.8, s, c); b.position.y = s * 0.4; g.add(b);
  const r1 = box(s * 1.02, s * 0.82, s * 0.18, 0xf2d24a); r1.position.y = s * 0.4; g.add(r1);
  const r2 = box(s * 0.18, s * 0.82, s * 1.02, 0xf2d24a); r2.position.y = s * 0.4; g.add(r2);
  const bow = mesh(new THREE.TorusGeometry(s * 0.14, s * 0.05, 5, 10), 0xf2d24a); bow.position.y = s * 0.86; g.add(bow);
  g.position.set(x, y, z); g.rotation.y = rot; scene.add(g);
}

/** The grumbler's hollow in the hills west of the fair: a heap of snatched presents, a sack and a broken sled. */
export function buildSnowden(X: number, Z: number): void {
  const disc = mesh(new THREE.CircleGeometry(9, 24), 0xeef2f8, { flatShading: false, roughness: 1 });
  disc.rotation.x = -Math.PI / 2; disc.position.set(X, heightAt(X, Z) + 0.06, Z); scene.add(disc);
  const cols = [0xc0303a, 0x2e7a44, 0x3a6ac8, 0xe8e0d0, 0x8a3ac0];
  const heap: [number, number, number][] = [[-4, -3, 0.9], [-3.2, -4, 0.7], [-4.6, -4.4, 0.6], [-3.6, -2.2, 0.5], [-5, -2.8, 0.75], [-2.6, -3.2, 0.45], [-4.2, -5.2, 0.55]];
  heap.forEach(([dx, dz, s], i) => gift(X + dx, Z + dz, s, cols[i % cols.length], i * 0.7));
  addCollider({ x: X - 4, z: Z - 3.6, r: 1.6 });
  const sack = mesh(new THREE.SphereGeometry(0.8, 10, 8), 0x7a5a3a); sack.scale.set(1, 1.2, 1);
  sack.position.set(X + 3.5, heightAt(X + 3.5, Z - 4) + 0.8, Z - 4); scene.add(sack);
  addCollider({ x: X + 3.5, z: Z - 4, r: 0.8 });
  // the sled: two runners and a tipped-up bed with a split plank
  const sled = new THREE.Group();
  for (const sd of [-1, 1]) { const r = box(0.08, 0.12, 2.2, 0xc0303a); r.position.set(0.5 * sd, 0.1, 0); sled.add(r); }
  const bed = box(1.2, 0.08, 1.6, 0x8a5a32); bed.position.set(0, 0.35, -0.1); bed.rotation.z = 0.25; sled.add(bed);
  const plank = box(0.3, 0.06, 1.0, 0x8a5a32); plank.position.set(0.9, 0.05, 0.6); plank.rotation.y = 0.6; sled.add(plank);
  sled.position.set(X + 4.5, heightAt(X + 4.5, Z + 3), Z + 3); sled.rotation.set(0, 0.8, 0.35); scene.add(sled);
  addCollider({ x: X + 4.5, z: Z + 3, r: 1.1 });
}

export function finishFestive(): void {
  if (!bulbs.length) return;
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  bulbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 6, 4), mat, bulbs.length);
  const m = new THREE.Matrix4();
  bulbs.forEach((p, i) => { m.makeTranslation(p.x, p.y, p.z); bulbMesh!.setMatrixAt(i, m); bulbMesh!.setColorAt(i, COLORS[i % COLORS.length]); });
  bulbMesh.frustumCulled = false;
  scene.add(bulbMesh);
}

let twinkleT = 0, twinkleK = 0;
const dim = new THREE.Color();
/** Each frame: a few bulbs dim or brighten (twinkle), and the trees' stars show once the festival star is back. */
export function updateFestive(dt: number): void {
  if (!bulbMesh) return;
  const shown = state.quests.the_stolen_star?.status === 'done';
  if (shown !== starShown) { starShown = shown; for (const s of stars) s.visible = shown; }
  for (const s of stars) if (s.visible) s.rotation.y += dt * 0.8;
  if ((twinkleT -= dt) > 0) return;
  twinkleT = 0.12;
  const n = bulbs.length;
  for (let j = 0; j < Math.max(1, n >> 5); j++) {
    const i = (twinkleK = (twinkleK + 37) % n), c = COLORS[i % COLORS.length];
    bulbMesh.setColorAt(i, Math.random() < 0.35 ? dim.copy(c).multiplyScalar(0.25) : c);
  }
  bulbMesh.instanceColor!.needsUpdate = true;
}

/** How much festive snow falls here (0..1): over Ashvale and the Frostfair, while the festival is on. */
export function festiveSnowAt(x: number, z: number): number {
  if (!bulbMesh) return 0;
  const d = Math.min(Math.hypot(x, z), Math.hypot(x - FAIR.x, z - FAIR.z));
  return d < 90 ? 1 : d > 130 ? 0 : 1 - (d - 90) / 40;
}
