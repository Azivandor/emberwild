import * as THREE from 'three';

const cache = new Map<string, THREE.MeshStandardMaterial>();

/** Shared flat-shaded material per colour and options. Do not mutate the result: it is shared. */
export function M(color: number, opts: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const key = color + JSON.stringify(opts);
  let m = cache.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.85, ...opts }); cache.set(key, m); }
  return m;
}
export function mesh(geo: THREE.BufferGeometry, color: number, opts?: THREE.MeshStandardMaterialParameters): THREE.Mesh {
  const m = new THREE.Mesh(geo, M(color, opts));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}
export const box = (w: number, h: number, d: number, color: number, opts?: THREE.MeshStandardMaterialParameters) =>
  mesh(new THREE.BoxGeometry(w, h, d), color, opts);
