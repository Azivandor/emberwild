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

/** The player's chest in view space (camera at the origin), updated every frame by updateSeeThrough(). */
const seeThrough = { value: new THREE.Vector3(0, 0, -1e6) };
const tmpV = new THREE.Vector3();
export function updateSeeThrough(camera: THREE.Camera, target: THREE.Vector3 | null): void {
  if (!target) { seeThrough.value.set(0, 0, -1e6); return; }
  camera.updateMatrixWorld();
  seeThrough.value.copy(tmpV.copy(target)).applyMatrix4(camera.matrixWorldInverse);
}

/**
 * Make a material dissolve (screen-door dither) when it is closer than `dist` to the camera, or when it stands
 * between the camera and the player, so trees and walls do not hide the hero. Patches the material in place.
 */
export function nearFade<T extends THREE.Material>(mat: T, dist = 4.5): T {
  if (mat.userData.nearFade) return mat;
  mat.userData.nearFade = true;
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uSeeThrough = seeThrough;
    sh.fragmentShader = 'uniform vec3 uSeeThrough;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      {
        float dither = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
        float camDist = length(vViewPosition);
        if (camDist < ${dist.toFixed(2)}) {
          float k = camDist / ${dist.toFixed(2)};
          if (dither > k * k * 0.9) discard;
        }
        // in the way: inside a soft cylinder from the camera to the player, in front of the player
        vec3 f = -vViewPosition;
        float t = dot(f, uSeeThrough) / max(dot(uSeeThrough, uSeeThrough), 0.001);
        if (t > 0.0 && t < 0.85) {
          float d = length(f - uSeeThrough * t);
          float k = smoothstep(1.2, 2.6, d);
          if (dither > k * 0.85 + 0.15) discard;
        }
      }`);
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => key() + '|nearFade';
  mat.needsUpdate = true;
  return mat;
}
