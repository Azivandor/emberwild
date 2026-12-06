// Dev-only page (npm run dev, then /viewer.html?set=props|chars): lays out models in a grid for checking scale and look.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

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
  if (set === 'props') {
    const g = await loader.loadAsync('models/props.glb');
    for (const c of [...g.scene.children]) items.push({ name: c.name, obj: c });
  } else {
    const files = ['kaykit/Knight', 'kaykit/Mage', 'kaykit/Barbarian', 'kaykit/Rogue', 'kaykit/Skeleton_Minion', 'kaykit/Skeleton_Warrior', 'quaternius/Orc', 'quaternius/Yeti', 'quaternius/Demon', 'quaternius/Wolf', 'quaternius/Stag'];
    for (const f of files) { const g = await loader.loadAsync(`models/${f}.glb`); items.push({ name: f.split('/')[1], obj: g.scene }); }
  }
  const cols = Math.ceil(Math.sqrt(items.length)), gap = set === 'props' ? 4 : 3;
  items.forEach(({ name, obj }, i) => {
    const box = new THREE.Box3().setFromObject(obj), size = box.getSize(new THREE.Vector3());
    sizes[name] = [size.x, size.y, size.z].map(v => +v.toFixed(2));
    const x = (i % cols - cols / 2) * gap, z = Math.floor(i / cols) * gap;
    obj.position.set(x, 0, z); scene.add(obj);
    const l = font(name); l.position.set(x, -0.1, z + 1.3); l.rotation.x = -1; scene.add(l);
  });
  const rows = Math.ceil(items.length / cols);
  camera.position.set(0, cols * gap * 0.7, rows * gap + cols * gap * 0.6); camera.lookAt(0, 0, rows * gap / 2 - 1);
  renderer.render(scene, camera);
  (window as unknown as { __sizes: unknown }).__sizes = sizes;
}
main();
