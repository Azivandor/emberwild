import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { nearFade } from './materials';

/** Loads glTF models from public/models/ once, then hands out copies. */
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, GLTF>();
const BASE = 'models/';
const PROPS = 'props.glb';

export async function preloadModels(files: string[], onProgress: (fraction: number) => void): Promise<void> {
  const loaded = new Map<string, number>(), totals = new Map<string, number>();
  const report = () => {
    let l = 0, t = 0;
    for (const f of files) { const tot = totals.get(f) ?? 0; t += tot || 1; l += tot ? Math.min(loaded.get(f) ?? 0, tot) : 0; }
    onProgress(t ? l / t : 0);
  };
  await Promise.all(files.map(f => new Promise<void>((resolve, reject) => {
    if (cache.has(f)) return resolve();
    loader.load(BASE + f, gltf => { cache.set(f, gltf); loaded.set(f, totals.get(f) ?? 1); totals.set(f, totals.get(f) ?? 1); report(); resolve(); },
      e => { if (e.total) totals.set(f, e.total); loaded.set(f, e.loaded); report(); },
      err => reject(new Error(`Could not load model ${f}: ${err instanceof Error ? err.message : String(err)}`)));
  })));
  onProgress(1);
  // scenery props dissolve when the camera gets very close to them
  cache.get(PROPS)?.scene.traverse(o => {
    const m = o as THREE.Mesh;
    if (m.isMesh) for (const mat of [m.material].flat()) nearFade(mat);
  });
}

export function gltf(file: string): GLTF {
  const g = cache.get(file);
  if (!g) throw new Error(`Model ${file} was not preloaded`);
  return g;
}

/** Independent copy of a model, including skeleton, ready to animate. */
export function cloneModel(file: string): THREE.Object3D {
  const o = cloneSkinned(gltf(file).scene);
  o.traverse(c => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.receiveShadow = true; } });
  return o;
}


/** Copy of one prop from props.glb, by name (e.g. 'building_home_A_red'), at scale s. */
export function prop(name: string, s = 1): THREE.Object3D {
  const src = gltf(PROPS).scene.getObjectByName(name);
  if (!src) throw new Error(`Unknown prop "${name}"`);
  const o = src.clone();
  o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.setScalar(s);
  o.traverse(c => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.receiveShadow = true; } });
  return o;
}

export interface PropPart { geometry: THREE.BufferGeometry; material: THREE.Material }
const partCache = new Map<string, PropPart[]>();

/**
 * Compressed models store positions as normalized 16-bit integers, which can only hold -1..1.
 * Copy to plain floats before baking transforms in, or anything larger is clipped.
 */
function toFloat(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
  return new THREE.BufferAttribute(out, a.itemSize);
}

/** A prop flattened into one geometry per material, for InstancedMesh. Transforms are baked in, origin at the prop's base. */
export function propParts(name: string): PropPart[] {
  let parts = partCache.get(name);
  if (parts) return parts;
  const src = gltf(PROPS).scene.getObjectByName(name);
  if (!src) throw new Error(`Unknown prop "${name}"`);
  src.updateWorldMatrix(true, true);
  const inv = src.matrixWorld.clone().invert();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  src.traverse(c => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const g = m.geometry.clone();
    for (const k of Object.keys(g.attributes)) {
      if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
      else g.setAttribute(k, toFloat(g.getAttribute(k)));
    }
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    const mat = m.material as THREE.Material;
    (byMat.get(mat) ?? byMat.set(mat, []).get(mat)!).push(g.index ? g.toNonIndexed() : g);
  });
  parts = [...byMat].map(([material, gs]) => ({ geometry: gs.length > 1 ? mergeGeometries(gs)! : gs[0], material }));
  partCache.set(name, parts);
  return parts;
}

/** Size of a prop at scale 1. */
export function propSize(name: string): THREE.Vector3 {
  const src = gltf(PROPS).scene.getObjectByName(name);
  if (!src) throw new Error(`Unknown prop "${name}"`);
  const o = src.clone(); o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.setScalar(1);
  return new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
}
