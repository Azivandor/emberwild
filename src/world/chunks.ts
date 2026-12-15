import * as THREE from 'three';
import { fbm, hash2, mulberry32 } from '../core/math';
import { M, nearFade } from '../engine/materials';
import { propParts } from '../engine/assets';
import { makeWater } from './water';
import { scene } from '../engine/renderer';
import { addCollider, removeCollider, type Collider } from './collision';
import { buildNodes, dropNodes } from '../game/gathering';
import { WATER, X_MIN, X_MAX, Z_MIN, Z_MAX, inBounds, frostAt, gloomAt, heightAt, inPlaceCore, meadowAt, nearPlace, normalAt, roadDist, terrainColor, trackDist } from './terrain';

/**
 * The world is split into square chunks. Each chunk owns its terrain mesh, trees, rocks and their colliders,
 * and is built when the player comes near and thrown away when they leave. Generation is deterministic
 * (seeded per chunk), so a chunk looks the same every time it is rebuilt.
 */
const CHUNK = 70;
const SEGS = 36;
const LOAD_R = 270;
const UNLOAD_R = 330;
// Chunk (i, j) starts at (X_MIN + i*CHUNK, -420 + j*CHUNK). The grid is anchored at z = -420 (the old north edge)
// so the chunks of the original world keep their numbers, and with them their trees, rocks and gathering spots.
// The northern rows added later have negative j.
const Z_ANCHOR = -420;
const I_MAX = Math.ceil((X_MAX - X_MIN) / CHUNK), J_MIN = Math.floor((Z_MIN - Z_ANCHOR) / CHUNK), J_MAX = Math.ceil((Z_MAX - Z_ANCHOR) / CHUNK);
const chunkKey = (i: number, j: number) => i * 1000 + (j - J_MIN);

interface Chunk { group: THREE.Group; colliders: Collider[]; terrain: THREE.BufferGeometry; grass: THREE.InstancedMesh | null; nodes: THREE.Group }
const chunks = new Map<number, Chunk>();

// Broadleaf trees stay simple shapes; pines and rocks come from the KayKit pack (props.glb).
const trunkGeo = new THREE.CylinderGeometry(0.22, 0.32, 2.2, 6).translate(0, 1.1, 0);
const roundG = new THREE.IcosahedronGeometry(1.7, 1).translate(0, 3.6, 0);

// Grass: a tuft of three crossed blades, darker at the root. Drawn only in chunks close to the player.
const GRASS_PER_CHUNK = 2600, GRASS_SHOW = 95;
const grassGeo = (() => {
  const pos: number[] = [], colr: number[] = [];
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI, ca = Math.cos(a) * 0.17, sa = Math.sin(a) * 0.17, lean = (k - 1) * 0.1;
    pos.push(-ca, 0, -sa, ca, 0, sa, lean, 0.6, 0);
    colr.push(0.55, 0.55, 0.55, 0.55, 0.55, 0.55, 1.15, 1.15, 1.15);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
  g.computeVertexNormals();
  for (let i = 0; i < g.attributes.normal.count; i++) g.attributes.normal.setXYZ(i, 0, 1, 0); // light it like the ground
  return g;
})();
export const windTime = { value: 0 };
const grassMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
grassMat.onBeforeCompile = sh => {
  sh.uniforms.uWind = windTime;
  sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vec4 wp = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float sway = sin(uWind * 1.7 + wp.x * 0.21 + wp.z * 0.17) * 0.5 + sin(uWind * 3.1 + wp.x * 0.7) * 0.2;
    transformed.x += sway * 0.22 * position.y;
    transformed.z += sway * 0.12 * position.y;`);
  // both sides of a blade are lit like the ground, so back faces do not turn black
  sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
    THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
};
const PINES = ['tree_single_A', 'tree_single_B'];
const ROCKS = ['rock_single_A', 'rock_single_B', 'rock_single_C', 'rock_single_D', 'rock_single_E'];
const PINE_SCALE = 5.5, ROCK_SCALE = 7;
const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
// Break up large flat areas of one colour with soft world-space blotches and a fine grain.
terrainMat.onBeforeCompile = sh => {
  sh.vertexShader = 'varying vec3 vTerrWorld;\n' + sh.vertexShader.replace('#include <worldpos_vertex>',
    '#include <worldpos_vertex>\n  vTerrWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = `varying vec3 vTerrWorld;
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1, 0)), u.x), mix(tHash(i + vec2(0, 1)), tHash(i + vec2(1, 1)), u.x), u.y);
}
` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
  {
    vec2 w = vTerrWorld.xz;
    float big = tNoise(w * 0.045) * 0.6 + tNoise(w * 0.11) * 0.4;
    float fine = tNoise(w * 0.9) * 0.5 + tNoise(w * 2.3) * 0.5;
    diffuseColor.rgb *= 0.84 + big * 0.26 + (fine - 0.5) * 0.12;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.08, 1.02, 0.86), smoothstep(0.55, 0.8, big)); // dry, yellower patches
  }`);
};

const faded = new Map<number, THREE.Material>();
/** Scatter material that dissolves near the camera (its own copy, so other users of M() are unaffected). */
const fadedM = (color: number) => faded.get(color) ?? faded.set(color, nearFade(M(color).clone())).get(color)!;

interface Placement { x: number; y: number; z: number; s: number; r: number; g?: number; f?: number }

const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pv = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), col = new THREE.Color();

function instanced(geo: THREE.BufferGeometry, color: number, list: Placement[], rng: () => number, jitter: boolean): THREE.InstancedMesh | null {
  if (!list.length) return null;
  const im = new THREE.InstancedMesh(geo, fadedM(color), list.length);
  list.forEach((t, i) => {
    q.setFromAxisAngle(UP, t.r); sc.setScalar(t.s); pv.set(t.x, t.y, t.z);
    im.setMatrixAt(i, mtx.compose(pv, q, sc));
    if (jitter) {
      col.set(color).offsetHSL((rng() - 0.5) * 0.06, (rng() - 0.5) * 0.16, rng() * 0.11 - 0.06);
      im.setColorAt(i, col);
    }
  });
  im.castShadow = true; im.receiveShadow = true;
  im.computeBoundingSphere();
  return im;
}

/**
 * Snow-dusted copies of prop materials for the Frozen Highlands: surfaces facing up turn white, as if snow had
 * settled on the branches. The copy keeps the original's shader changes (fading near the camera) and adds its own.
 */
const frosted = new Map<THREE.Material, THREE.Material>();
function frostedMat(m: THREE.Material): THREE.Material {
  let f = frosted.get(m);
  if (f) return f;
  const c = m.clone(), prev = m.onBeforeCompile, key = m.customProgramCacheKey.bind(m);
  c.onBeforeCompile = (sh, r) => {
    prev.call(c, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      {
        vec3 upView = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        float snowy = smoothstep(0.15, 0.55, dot(normal, upView));
        diffuseColor.rgb = mix(diffuseColor.rgb * vec3(0.85, 0.92, 0.95), vec3(0.9, 0.94, 0.97), snowy * 0.85);
      }`);
  };
  c.customProgramCacheKey = () => key() + '|frost';
  c.userData = { ...m.userData };
  frosted.set(m, (f = c));
  return f;
}

/** One InstancedMesh per material of a KayKit prop, all sharing the same placements. */
function instancedProp(name: string, list: Placement[], scale: number, rng: () => number, frost = false): THREE.InstancedMesh[] {
  if (!list.length) return [];
  // pale green-grey tints; in gloomy woods darker and bluer
  const tints = list.map(t => {
    const g = t.g ?? 0, f = t.f ?? 0; // f: frosted in the highlands, paler and greyer
    return col.setHSL(0.25 + (rng() - 0.5) * 0.08 + g * 0.2 + f * 0.1, (0.25 - g * 0.1) * (1 - f * 0.7), Math.min(1, (0.82 + rng() * 0.2) * (1 - g * 0.25) * (1 + f * 0.22))).clone();
  });
  return propParts(name).map(part => {
    const im = new THREE.InstancedMesh(part.geometry, frost ? frostedMat(part.material as THREE.Material) : part.material, list.length);
    list.forEach((t, i) => {
      q.setFromAxisAngle(UP, t.r); sc.setScalar(t.s * scale); pv.set(t.x, t.y, t.z);
      im.setMatrixAt(i, mtx.compose(pv, q, sc));
      im.setColorAt(i, tints[i]);
    });
    im.castShadow = true; im.receiveShadow = true;
    im.computeBoundingSphere();
    return im;
  });
}

/**
 * Build one chunk in steps (terrain, trees and rocks, grass, meshes), yielding between them so that streaming a
 * chunk in while walking spreads over a few frames instead of one long hitch. Nothing is shown until the last step.
 */
function* buildChunk(i: number, j: number): Generator<void, Chunk> {
  const x0 = X_MIN + i * CHUNK, z0 = Z_ANCHOR + j * CHUNK;
  const group = new THREE.Group();
  const colliders: Collider[] = [];

  // Terrain
  const g = new THREE.PlaneGeometry(CHUNK, CHUNK, SEGS, SEGS).rotateX(-Math.PI / 2).translate(x0 + CHUNK / 2, 0, z0 + CHUNK / 2);
  const pos = g.attributes.position as THREE.BufferAttribute, nor = g.attributes.normal as THREE.BufferAttribute;
  const cols = new Float32Array(pos.count * 3), n = new THREE.Vector3(), c = new THREE.Color();
  for (let k = 0; k < pos.count; k++) {
    const x = pos.getX(k), z = pos.getZ(k), y = heightAt(x, z);
    pos.setY(k, y);
    normalAt(x, z, n); nor.setXYZ(k, n.x, n.y, n.z);
    terrainColor(x, y, z, n.y, c); cols[k * 3] = c.r; cols[k * 3 + 1] = c.g; cols[k * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeBoundingSphere();
  const terrain = new THREE.Mesh(g, terrainMat);
  terrain.receiveShadow = true;
  group.add(terrain);
  yield;

  // Scatter: trees and rocks
  const rng = mulberry32(Math.floor(hash2(i * 7 + 3, j * 13 + 5) * 2 ** 31) + 1337);
  const rr = (a: number, b: number) => a + rng() * (b - a);
  const pines: Placement[][] = PINES.map(() => []), rocks: Placement[][] = ROCKS.map(() => []), oaks: Placement[] = [];
  for (let k = 0; k < 260; k++) {
    const x = x0 + rng() * CHUNK, z = z0 + rng() * CHUNK;
    if (!inBounds(x, z, -15)) continue;
    const h = heightAt(x, z), g = gloomAt(x, z);
    if (h < WATER + 0.9 || h > 30 || nearPlace(x, z, 1.15) || roadDist(x, z) < 6 || trackDist(x, z) < 8) continue;
    // open meadows between the woods; a few less in the Gloomwood
    if (meadowAt(x, z) < -g * 0.15 && rng() > 0.08) continue;
    const s = rr(0.8, 1.5) * (1 + g * 0.15);
    const f = frostAt(x, z);
    const t = { x, z, y: h - 0.1, s, r: rr(0, Math.PI * 2), g, f };
    if (h > 12 || g > 0.3 || f > 0.3 || rng() < 0.6) pines[Math.floor(rng() * PINES.length)].push(t); else oaks.push(t);
    colliders.push({ x, z, r: 0.5 * s });
  }
  for (let k = 0; k < 60; k++) {
    const x = x0 + rng() * CHUNK, z = z0 + rng() * CHUNK;
    if (!inBounds(x, z)) continue;
    const h = heightAt(x, z);
    if (h < WATER - 0.5 || nearPlace(x, z, 0.9) || roadDist(x, z) < 4 || trackDist(x, z) < 6) continue;
    const s = rr(0.4, 1.8);
    rocks[Math.floor(rng() * ROCKS.length)].push({ x, z, y: h - s * 0.15, s, r: rr(0, 6), g: gloomAt(x, z), f: frostAt(x, z) });
    if (s > 1) colliders.push({ x, z, r: s * 1.0 });
  }
  yield;
  // Grass on gentle green slopes, thinning out near villages and shores
  const grassAt: Placement[] = [];
  for (let k = 0; k < GRASS_PER_CHUNK * 2 && grassAt.length < GRASS_PER_CHUNK; k++) {
    const x = x0 + rng() * CHUNK, z = z0 + rng() * CHUNK;
    if (!inBounds(x, z, -15)) continue;
    const h = heightAt(x, z);
    if (h < WATER + 0.8 || h > 24 || inPlaceCore(x, z, 0.75) || roadDist(x, z) < 2.2 || trackDist(x, z) < 2.5) continue;
    if (normalAt(x, z, n).y < 0.88 || fbm(x * 0.04 - 7, z * 0.04 + 3) < -0.25 || frostAt(x, z) > 0.35) continue;
    grassAt.push({ x, z, y: h - 0.05, s: rr(0.7, 1.4), r: rr(0, 6.28) });
  }
  let grass: THREE.InstancedMesh | null = null;
  if (grassAt.length) {
    grass = new THREE.InstancedMesh(grassGeo, grassMat, grassAt.length);
    grassAt.forEach((t, k) => {
      q.setFromAxisAngle(UP, t.r); sc.set(t.s, t.s * rr(0.8, 1.3), t.s); pv.set(t.x, t.y, t.z);
      grass!.setMatrixAt(k, mtx.compose(pv, q, sc));
      terrainColor(t.x, t.y, t.z, 1, col); col.offsetHSL(rr(-0.02, 0.02), 0.05, rr(-0.05, 0.03));
      grass!.setColorAt(k, col);
    });
    grass.receiveShadow = true;
    grass.computeBoundingSphere();
    group.add(grass);
  }
  yield;

  for (const im of [
    instanced(trunkGeo, 0x6b4a2e, oaks, rng, false),
    instanced(roundG, 0x3f9a4c, oaks, rng, true),
    ...PINES.flatMap((n, k) => instancedProp(n, pines[k].filter(t => (t.f ?? 0) <= 0.5), PINE_SCALE, rng)),
    ...PINES.flatMap((n, k) => instancedProp(n, pines[k].filter(t => (t.f ?? 0) > 0.5), PINE_SCALE, rng, true)),
    ...ROCKS.flatMap((n, k) => instancedProp(n, rocks[k], ROCK_SCALE, rng)),
  ]) if (im) group.add(im);

  for (const cl of colliders) addCollider(cl);
  // herbs, ore and crystals to gather (placed after the colliders, so they avoid tree trunks)
  const nodes = buildNodes(i, j, x0, z0, CHUNK);
  group.add(nodes);
  scene.add(group);
  return { group, colliders, terrain: g, grass, nodes };
}

function disposeChunk(ch: Chunk) {
  scene.remove(ch.group);
  dropNodes(ch.nodes);
  for (const cl of ch.colliders) removeCollider(cl);
  ch.terrain.dispose();
  ch.group.traverse(o => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
}

const chunkDist = (i: number, j: number, x: number, z: number) =>
  Math.hypot(X_MIN + (i + 0.5) * CHUNK - x, Z_ANCHOR + (j + 0.5) * CHUNK - z);

/**
 * Build chunks near (x, z) and drop far ones. maxBuilds limits work per call so moving around
 * does not cause long frame hitches; pass Infinity to load everything nearby at once.
 */
export function updateChunks(x: number, z: number, maxBuilds = 1): void {
  const wanted: { i: number; j: number; d: number }[] = [];
  for (let i = 0; i < I_MAX; i++) for (let j = J_MIN; j < J_MAX; j++) {
    const d = chunkDist(i, j, x, z), k = chunkKey(i, j), ch = chunks.get(k);
    if (ch && d > UNLOAD_R) { disposeChunk(ch); chunks.delete(k); }
    else if (ch?.grass) ch.grass.visible = d < GRASS_SHOW;
    else if (!ch && d < LOAD_R) wanted.push({ i, j, d });
  }
  wanted.sort((a, b) => a.d - b.d);
  if (maxBuilds === Infinity) { // all at once (start-up, fast travel): finish any half-built one first
    while (pending) stepChunkBuild();
    for (const w of wanted) { const k = chunkKey(w.i, w.j); if (chunks.has(k)) continue; const gen = buildChunk(w.i, w.j); let r = gen.next(); while (!r.done) r = gen.next(); chunks.set(k, r.value); }
    return;
  }
  if (!pending && wanted.length) { const w = wanted[0]; pending = { key: chunkKey(w.i, w.j), gen: buildChunk(w.i, w.j) }; stepChunkBuild(); }
}

/** The chunk being built a step per frame, if any. */
let pending: { key: number; gen: Generator<void, Chunk> } | null = null;
/** Each frame: one more step of the chunk being built. */
export function stepChunkBuild(): void {
  if (!pending) return;
  const r = pending.gen.next();
  if (r.done) { chunks.set(pending.key, r.value); pending = null; }
}

export const loadedChunkCount = () => chunks.size;

export function initWorld(): void {
  scene.add(makeWater());
}
