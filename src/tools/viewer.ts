// Dev-only page (npm run dev, then /viewer.html?set=props|chars|creatures): lays out models in a grid for checking scale and look.
// creatures: the monsters built in code (src/models/creatures.ts) beside a KayKit skeleton, playing &anim=walk (default idle).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { buildCreature } from '../models/creatures';
import modelsJson from '../data/models.json';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc3e0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x667744, 1.5));
const sun = new THREE.DirectionalLight(0xffffff, 2.5); sun.position.set(10, 20, 10); scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x7aa25a }));
ground.rotation.x = -Math.PI / 2; scene.add(ground);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 500);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const set = new URLSearchParams(location.search).get('set') ?? 'chars';
const sizes: Record<string, number[]> = {};

const font = (text: string) => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 48;
  const x = c.getContext('2d')!; x.fillStyle = '#000'; x.font = '22px sans-serif'; x.fillText(text, 4, 30);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c) })); s.scale.set(2.4, 0.45, 1); return s;
};

async function main() {
  const items: { name: string; obj: THREE.Object3D }[] = [];
  const mixers: THREE.AnimationMixer[] = [];
  const anim = new URLSearchParams(location.search).get('anim') ?? 'idle';
  if (set === 'creatures') {
    const g = await loader.loadAsync('models/kaykit/Skeleton_Minion.glb');
    g.scene.scale.setScalar(0.85); items.push({ name: 'Skeleton (scale)', obj: g.scene });
    for (const [key, m] of Object.entries(modelsJson as Record<string, { proc?: string; params?: Record<string, string | number> }>)) {
      const focus = new URLSearchParams(location.search).get('focus'); // show just this one, close up
      if (!m.proc || (focus && focus !== key)) continue;
      const c = buildCreature(m.proc, m.params);
      const mx = new THREE.AnimationMixer(c.model), clip = c.clips.find(k => k.name === anim) ?? c.clips[0];
      mx.clipAction(clip).play(); mixers.push(mx);
      const at = new URLSearchParams(location.search).get('t'); // freeze at this many seconds into the clip
      if (at) { mx.setTime(Number(at) % clip.duration); mx.timeScale = 0; }
      items.push({ name: key, obj: c.model });
    }
  } else if (set === 'props') {
    const g = await loader.loadAsync('models/props.glb');
    const focus = new URLSearchParams(location.search).get('focus'); // one prop, close up, with axes (red +x, blue +z)
    for (const c of [...g.scene.children]) if (!focus || c.name === focus) items.push({ name: c.name, obj: c });
    if (focus) scene.add(new THREE.AxesHelper(1.5));
  } else {
    const files = ['kaykit/Knight', 'kaykit/Mage', 'kaykit/Barbarian', 'kaykit/Rogue', 'kaykit/Skeleton_Minion', 'kaykit/Skeleton_Warrior', 'quaternius/Orc', 'quaternius/Yeti', 'quaternius/Demon', 'quaternius/Wolf', 'quaternius/Stag'];
    for (const f of files) { const g = await loader.loadAsync(`models/${f}.glb`); items.push({ name: f.split('/')[1], obj: g.scene }); }
  }
  const cols = set === 'creatures' ? items.length : Math.ceil(Math.sqrt(items.length)), gap = set === 'props' ? 4 : set === 'creatures' ? 3.6 : 3;
  items.forEach(({ name, obj }, i) => {
    const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3());
    sizes[name] = [size.x, size.y, size.z].map(v => +v.toFixed(2));
    const x = (i % cols - (cols - 1) / 2) * gap, z = Math.floor(i / cols) * gap;
    obj.position.set(x, 0, z); if (set === 'creatures') obj.rotation.y = Number(new URLSearchParams(location.search).get('yaw') ?? 0.55); scene.add(obj);
    const l = font(name); l.position.set(x, -0.1, z + 1.3); l.rotation.x = -1; scene.add(l);
  });
  const rows = Math.ceil(items.length / cols);
  camera.position.set(0, cols * gap * 0.7, rows * gap + cols * gap * 0.6); camera.lookAt(0, 0, rows * gap / 2 - 1);
  if (set === 'props' && items.length === 1) {
    const sz = new THREE.Box3().setFromObject(items[0].obj).getSize(new THREE.Vector3()), r = Math.max(sz.x, sz.y, sz.z);
    camera.position.set(r * 1.4, r * 1.1, r * 1.8); camera.lookAt(0, sz.y * 0.35, 0);
  }
  if (set === 'creatures') {
    const close = items.length <= 2, h = close ? Math.max(...items.map(i => new THREE.Box3().setFromObject(i.obj).getSize(new THREE.Vector3()).y)) : 3;
    if (close) camera.position.set(1.8, h * 0.9 + 0.6, h * 1.9 + 3), camera.lookAt(1.8, h * 0.45, 0);
    else camera.position.set(0, 3.2, 10.5), camera.lookAt(0, 1.1, 0);
  }
  const clock = new THREE.Clock();
  const loop = () => { requestAnimationFrame(loop); const dt = clock.getDelta(); for (const m of mixers) m.update(dt); renderer.render(scene, camera); };
  loop();
  (window as unknown as { __sizes: unknown }).__sizes = sizes;
}
main();
