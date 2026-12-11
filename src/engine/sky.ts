import * as THREE from 'three';

/**
 * Cartoon sky with a day/night cycle: gradient, drifting clouds, sun and moon discs, stars at night.
 * updateSky() moves the sun, recolours the sky, fog and lights. Time of day is not saved: each session
 * starts in the morning.
 */

/** Real seconds for one full day. */
export const DAY_LENGTH = 720;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
uniform vec3 uTop, uHorizon, uSunDir, uSunCol, uCloudCol;
uniform float uTime, uNight;
varying vec3 vDir;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(uHorizon, uTop, pow(clamp(h * 1.6, 0.0, 1.0), 0.8));
  if (h < 0.0) col = uHorizon;

  // stars
  if (uNight > 0.01 && h > 0.0) {
    vec2 sp = d.xz / (h + 0.3) * 90.0;
    float s = hash(floor(sp));
    float star = step(0.985, s) * (1.0 - smoothstep(0.0, 0.45, length(fract(sp) - 0.5)));
    col += vec3(star) * uNight * smoothstep(0.0, 0.25, h);
  }

  // sun and moon
  float sd = dot(d, uSunDir), md = dot(d, -uSunDir);
  col += uSunCol * (smoothstep(0.9985, 0.9992, sd) * 2.0 + pow(max(sd, 0.0), 64.0) * 0.5) * step(-0.05, uSunDir.y);
  col = mix(col, vec3(0.92, 0.94, 1.0), smoothstep(0.9990, 0.9994, md) * step(0.0, -uSunDir.y));

  // clouds: puffy shapes on a plane high above, fading towards the horizon
  if (h > 0.0) {
    vec2 cp = d.xz / (h + 0.12) * 1.4 + vec2(uTime * 0.006, uTime * 0.002);
    float c = fbm(cp);
    float puff = smoothstep(0.52, 0.66, c);
    float shade = smoothstep(0.52, 0.85, fbm(cp + vec2(0.08, 0.05)));
    vec3 cc = mix(uCloudCol, uCloudCol * 0.72, shade);
    col = mix(col, cc, puff * smoothstep(0.0, 0.2, h) * 0.95);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export const skyUniforms = {
  uTop: { value: new THREE.Color() },
  uHorizon: { value: new THREE.Color() },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunCol: { value: new THREE.Color() },
  uCloudCol: { value: new THREE.Color() },
  uTime: { value: 0 },
  uNight: { value: 0 },
};

export function makeSky(): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(700, 32, 16),
    new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: skyUniforms, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG }),
  );
  m.renderOrder = -1;
  m.frustumCulled = false;
  return m;
}

/** Colours through the day. t: 0 midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset. */
interface Key { t: number; top: number; horizon: number; cloud: number; light: number; lightI: number; hemiSky: number; hemiGround: number; hemiI: number }
const KEYS: Key[] = [
  { t: 0.0, top: 0x0d1838, horizon: 0x24345c, cloud: 0x3a4870, light: 0x9fb6ff, lightI: 0.7, hemiSky: 0x7088c4, hemiGround: 0x2a3147, hemiI: 0.9 },
  { t: 0.2, top: 0x0d1838, horizon: 0x24345c, cloud: 0x3a4870, light: 0x9fb6ff, lightI: 0.6, hemiSky: 0x7088c4, hemiGround: 0x2a3147, hemiI: 0.9 },
  { t: 0.26, top: 0x4a6fb0, horizon: 0xf2b38c, cloud: 0xffc9a8, light: 0xffb27a, lightI: 1.3, hemiSky: 0xc9c4e6, hemiGround: 0x4f4a3a, hemiI: 0.95 },
  { t: 0.34, top: 0x3f7fcf, horizon: 0xc4d8e6, cloud: 0xffffff, light: 0xfff0d0, lightI: 2.6, hemiSky: 0xd6ecff, hemiGround: 0x56622f, hemiI: 1.3 },
  { t: 0.66, top: 0x3f7fcf, horizon: 0xc4d8e6, cloud: 0xffffff, light: 0xfff0d0, lightI: 2.6, hemiSky: 0xd6ecff, hemiGround: 0x56622f, hemiI: 1.3 },
  { t: 0.74, top: 0x3a4f8f, horizon: 0xf0986a, cloud: 0xffb48a, light: 0xff9a5a, lightI: 1.3, hemiSky: 0xc9b4d6, hemiGround: 0x4f423a, hemiI: 0.95 },
  { t: 0.8, top: 0x0d1838, horizon: 0x24345c, cloud: 0x3a4870, light: 0x9fb6ff, lightI: 0.6, hemiSky: 0x7088c4, hemiGround: 0x2a3147, hemiI: 0.9 },
  { t: 1.0, top: 0x0d1838, horizon: 0x24345c, cloud: 0x3a4870, light: 0x9fb6ff, lightI: 0.7, hemiSky: 0x7088c4, hemiGround: 0x2a3147, hemiI: 0.9 },
];

export const day = {
  /** 0..1, see KEYS. */
  t: 0.3,
  /** 0 by day, 1 at full night. */
  night: 0,
};

const ca = new THREE.Color(), cb = new THREE.Color();
const mixHex = (a: number, b: number, k: number, out: THREE.Color) => out.copy(ca.setHex(a)).lerp(cb.setHex(b), k);
const smooth = (k: number) => k * k * (3 - 2 * k);

/**
 * Advance the clock and apply it. lightDir receives the direction towards the light (sun by day, moon by night),
 * kept high enough that shadows stay short.
 */
export function updateSky(dt: number, time: number, fog: THREE.Fog, light: THREE.DirectionalLight, hemi: THREE.HemisphereLight, lightDir: THREE.Vector3): void {
  day.t = (day.t + dt / DAY_LENGTH) % 1;
  const t = day.t;
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
  const a = KEYS[i], b = KEYS[i + 1], k = smooth((t - a.t) / (b.t - a.t));
  const u = skyUniforms;
  mixHex(a.top, b.top, k, u.uTop.value);
  mixHex(a.horizon, b.horizon, k, u.uHorizon.value);
  mixHex(a.cloud, b.cloud, k, u.uCloudCol.value);
  mixHex(a.light, b.light, k, light.color);
  mixHex(a.hemiSky, b.hemiSky, k, hemi.color);
  mixHex(a.hemiGround, b.hemiGround, k, hemi.groundColor);
  hemi.intensity = a.hemiI + (b.hemiI - a.hemiI) * k;
  fog.color.copy(u.uHorizon.value);
  u.uTime.value = time;

  // the sun circles east to west; the moon is opposite
  const ang = (t - 0.25) * Math.PI * 2;
  const sunDir = u.uSunDir.value.set(Math.cos(ang), Math.sin(ang), 0.35).normalize();
  u.uSunCol.value.copy(light.color);
  day.night = Math.min(1, Math.max(0, -sunDir.y * 4));
  u.uNight.value = day.night;

  const up = sunDir.y >= 0 ? 1 : -1;
  lightDir.copy(sunDir).multiplyScalar(up);
  // dim the light as it crosses the horizon so the switch from sun to moon is not a jump
  const elev = Math.abs(sunDir.y);
  light.intensity = (a.lightI + (b.lightI - a.lightI) * k) * Math.min(1, elev / 0.12);
  lightDir.y = Math.max(lightDir.y, 0.45);
  lightDir.normalize();
}
