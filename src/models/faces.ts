import * as THREE from 'three';

/**
 * Calmer faces for the KayKit characters. Their eyes and eyebrows are separate little pieces of the head mesh;
 * the stock brows are thick and steeply slanted, which reads as a permanent scowl. At load time we level and thin
 * the brows and make the eyes a bit smaller. Geometry is shared between copies of a model, so each is done once.
 */
const done = new WeakSet<THREE.BufferGeometry>();

const BROW_TILT = 0.12;  // radians the outer end of each brow is lifted (relaxed, friendly)
const BROW_THIN = 0.7;
const BROW_LIFT = 0.02;
const EYE_SCALE = 0.75;

export function calmFaces(model: THREE.Object3D): void {
  model.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !/_Head(_Hooded)?$/.test(m.name) || m.name.startsWith('Skeleton') || done.has(m.geometry)) return;
    done.add(m.geometry);
    calmHead(m.geometry);
  });
}

interface Piece { vs: number[]; x: number; y: number; z: number }

/** Groups the vertices of a mesh into separate pieces (joined by shared triangles or identical positions). */
function pieces(g: THREE.BufferGeometry): Piece[] {
  const pos = g.attributes.position, idx = g.index;
  if (!idx) return [];
  const key = (i: number) => `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
  const parent = new Map<string, string>();
  const find = (k: string): string => { while (parent.get(k) !== k) { parent.set(k, parent.get(parent.get(k)!)!); k = parent.get(k)!; } return k; };
  const vk: string[] = [];
  for (let i = 0; i < pos.count; i++) { const k = key(i); vk.push(k); if (!parent.has(k)) parent.set(k, k); }
  for (let t = 0; t < idx.count; t += 3) {
    const a = find(vk[idx.getX(t)]), b = find(vk[idx.getX(t + 1)]);
    parent.set(b, a);
    parent.set(find(vk[idx.getX(t + 2)]), a);
  }
  const groups = new Map<string, number[]>();
  for (let i = 0; i < pos.count; i++) { const r = find(vk[i]); if (!groups.has(r)) groups.set(r, []); groups.get(r)!.push(i); }
  return [...groups.values()].map(vs => {
    let x = 0, y = 0, z = 0;
    for (const i of vs) { x += pos.getX(i); y += pos.getY(i); z += pos.getZ(i); }
    return { vs, x: x / vs.length, y: y / vs.length, z: z / vs.length };
  });
}

function calmHead(g: THREE.BufferGeometry): void {
  const pos = g.attributes.position, nrm = g.attributes.normal;
  const all = pieces(g);
  if (all.length < 5) return;
  const head = all.reduce((a, b) => (a.vs.length > b.vs.length ? a : b));
  // eyes and brows: small pieces on the front of the face, left and right of the nose (ears are further out)
  const face = all.filter(p => p !== head && Math.abs(p.x) > 0.2 && Math.abs(p.x) < 0.6 && p.z > 0.4);
  for (const side of [-1, 1]) {
    const mine = face.filter(p => Math.sign(p.x) === side).sort((a, b) => b.y - a.y);
    if (mine.length < 2) continue;
    const [brow, eye] = mine;

    let sxx = 0, sxy = 0;
    for (const i of brow.vs) { const dx = pos.getX(i) - brow.x, dy = pos.getY(i) - brow.y; sxx += dx * dx; sxy += dx * dy; }
    const turn = -(Math.atan2(sxy, sxx) + side * BROW_TILT), c = Math.cos(turn), s = Math.sin(turn);
    for (const i of brow.vs) {
      const dx = pos.getX(i) - brow.x, dy = pos.getY(i) - brow.y;
      pos.setXY(i, brow.x + dx * c - dy * s, brow.y + (dx * s + dy * c) * BROW_THIN + BROW_LIFT);
      if (nrm) { const nx = nrm.getX(i), ny = nrm.getY(i); nrm.setXY(i, nx * c - ny * s, nx * s + ny * c); }
    }
    for (const i of eye.vs) {
      pos.setXYZ(i, eye.x + (pos.getX(i) - eye.x) * EYE_SCALE, eye.y + (pos.getY(i) - eye.y) * EYE_SCALE, eye.z + (pos.getZ(i) - eye.z) * EYE_SCALE);
    }
  }
  pos.needsUpdate = true;
  if (nrm) nrm.needsUpdate = true;
  g.computeBoundingSphere();
}
