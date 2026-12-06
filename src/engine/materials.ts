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

/**
 * Make a material dissolve (screen-door dither) when it is closer than `dist` to the camera, so trees and walls
 * between the camera and the player do not fill the screen. Patches the material in place.
 */
export function nearFade<T extends THREE.Material>(mat: T, dist = 4.5): T {
  if (mat.userData.nearFade) return mat;
  mat.userData.nearFade = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      {
        float camDist = length(vViewPosition);
        if (camDist < ${dist.toFixed(2)}) {
          float k = camDist / ${dist.toFixed(2)};
          float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
          if (dither > k * k * 0.9) discard;
        }
      }`);
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '|nearFade';
  mat.needsUpdate = true;
  return mat;
}
