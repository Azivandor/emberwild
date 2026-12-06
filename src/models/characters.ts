import * as THREE from 'three';
import { box, mesh } from '../engine/materials';

/**
 * Placeholder character models built from primitives. Phase 2 replaces these with animated glTF models;
 * everything else only uses buildModel() and the CharModel fields, so the swap stays local to this file.
 */

export interface BipedModel {
  kind: 'biped'; group: THREE.Group; body: THREE.Group;
  legL: THREE.Group; legR: THREE.Group; armL: THREE.Group; armR: THREE.Group;
}
export interface QuadModel {
  kind: 'quad'; group: THREE.Group; body: THREE.Group;
  legs: THREE.Group[]; head: THREE.Group; tail: THREE.Group;
}
export type CharModel = BipedModel | QuadModel;

function weaponSword() {
  const s = new THREE.Group();
  const blade = box(0.09, 1.1, 0.03, 0xdfe6ee, { metalness: 0.8, roughness: 0.25 }); blade.position.y = 0.66;
  const guard = box(0.38, 0.07, 0.09, 0xc9a227, { metalness: 0.7, roughness: 0.3 }); guard.position.y = 0.1;
  const grip = box(0.06, 0.24, 0.06, 0x5a3a1e); grip.position.y = -0.05;
  s.add(blade, guard, grip); s.rotation.x = Math.PI / 2;
  return s;
}
function weaponClub(size = 1, color = 0x6b4a2e) {
  const s = new THREE.Group();
  const h = mesh(new THREE.CylinderGeometry(0.16 * size, 0.06 * size, 1.1 * size, 6), color); h.position.y = 0.45 * size;
  s.add(h); s.rotation.x = Math.PI / 2;
  return s;
}
function weaponStaff() {
  const s = new THREE.Group();
  const p = box(0.08, 2.2, 0.08, 0x5a3b22); p.position.y = 0.4;
  const orb = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), new THREE.MeshStandardMaterial({ color: 0x8fd3ff, emissive: 0x3aa0ff, emissiveIntensity: 1.5 }));
  orb.position.y = 1.55; s.add(p, orb);
  return s;
}

interface HumanoidOpts {
  skin: number; tunic: number; pants: number; belt?: number; sleeve?: number; eye?: number; eyeGlow?: boolean;
  hat?: 'helm' | 'wizard'; hatColor?: number; crown?: boolean; ears?: boolean; beard?: boolean; tusks?: boolean;
  cape?: number; robe?: boolean; weapon?: THREE.Object3D; shield?: boolean; staff?: THREE.Object3D; scale?: number;
}

function humanoid(o: HumanoidOpts): BipedModel {
  const group = new THREE.Group(), body = new THREE.Group(); group.add(body);
  const add = (m: THREE.Object3D, x: number, y: number, z = 0) => { m.position.set(x, y, z); body.add(m); return m; };
  add(box(0.72, 0.85, 0.42, o.tunic), 0, 1.32);
  add(box(0.76, 0.12, 0.46, o.belt ?? 0x4a3020), 0, 0.96);
  add(box(0.46, 0.46, 0.46, o.skin), 0, 1.98);
  const eyeOpts = o.eyeGlow ? { emissive: o.eye, emissiveIntensity: 1 } : undefined;
  for (const s of [-1, 1]) add(box(0.08, 0.08, 0.02, o.eye ?? 0x1a1a1a, eyeOpts), s * 0.11, 2.02, 0.235);
  if (o.hat === 'helm') {
    add(box(0.52, 0.24, 0.52, 0xb8bcc4, { metalness: 0.6, roughness: 0.4 }), 0, 2.2);
    add(box(0.07, 0.2, 0.42, 0xc0392b), 0, 2.4);
  }
  if (o.hat === 'wizard') {
    add(mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.06, 10), o.hatColor!), 0, 2.22);
    add(mesh(new THREE.ConeGeometry(0.32, 0.9, 8), o.hatColor!), 0, 2.68).rotation.z = 0.15;
  }
  if (o.crown) {
    const gold = { metalness: 0.8, roughness: 0.3 };
    for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; add(box(0.08, 0.18, 0.08, 0xe0b232, gold), Math.cos(a) * 0.2, 2.28, Math.sin(a) * 0.2); }
    add(box(0.5, 0.08, 0.5, 0xe0b232, gold), 0, 2.2);
  }
  if (o.ears) for (const s of [-1, 1]) add(mesh(new THREE.ConeGeometry(0.08, 0.35, 4), o.skin), s * 0.32, 2.02).rotation.z = -s * Math.PI / 2;
  if (o.beard) add(box(0.38, 0.4, 0.12, 0xeeeeee), 0, 1.72, 0.24);
  if (o.tusks) for (const s of [-1, 1]) add(box(0.05, 0.12, 0.05, 0xf0ead8), s * 0.12, 1.86, 0.24);
  if (o.cape) add(box(0.66, 1.1, 0.06, o.cape), 0, 1.25, -0.25).rotation.x = 0.08;
  if (o.robe) add(mesh(new THREE.CylinderGeometry(0.36, 0.5, 0.9, 8), o.tunic), 0, 0.55);
  const limb = (x: number, y: number, w: number, h: number, d: number, color: number) => {
    const p = new THREE.Group(); p.position.set(x, y, 0);
    const m = box(w, h, d, color); m.position.y = -h / 2; p.add(m); body.add(p);
    return p;
  };
  const legL = limb(-0.19, 0.92, 0.26, 0.9, 0.3, o.pants), legR = limb(0.19, 0.92, 0.26, 0.9, 0.3, o.pants);
  const armL = limb(-0.5, 1.7, 0.2, 0.78, 0.22, o.sleeve ?? o.tunic), armR = limb(0.5, 1.7, 0.2, 0.78, 0.22, o.sleeve ?? o.tunic);
  for (const a of [armL, armR]) { const hnd = box(0.18, 0.16, 0.18, o.skin); hnd.position.y = -0.82; a.add(hnd); }
  if (o.weapon) { o.weapon.position.set(0, -0.8, 0.05); armR.add(o.weapon); }
  if (o.shield) {
    const s = box(0.08, 0.65, 0.55, 0x2f5a9a); s.position.set(-0.14, -0.5, 0.05);
    const boss = box(0.1, 0.18, 0.18, 0xc9a227, { metalness: 0.7 }); boss.position.set(-0.19, -0.5, 0.05);
    armL.add(s, boss);
  }
  if (o.staff) { o.staff.position.set(0, -0.8, 0.05); armL.add(o.staff); }
  group.scale.setScalar(o.scale ?? 1);
  return { kind: 'biped', group, body, legL, legR, armL, armR };
}

function wolf(): QuadModel {
  const group = new THREE.Group(), body = new THREE.Group(); group.add(body);
  const fur = 0x6f6b66, dark = 0x45423e;
  const torso = box(0.6, 0.55, 1.35, fur); torso.position.y = 0.85; body.add(torso);
  const mane = box(0.7, 0.65, 0.5, dark); mane.position.set(0, 0.92, 0.45); body.add(mane);
  const head = new THREE.Group(); head.position.set(0, 1.05, 0.8); body.add(head);
  head.add(box(0.42, 0.4, 0.45, fur));
  const snout = box(0.24, 0.2, 0.34, dark); snout.position.set(0, -0.07, 0.36); head.add(snout);
  for (const s of [-1, 1]) {
    const ear = mesh(new THREE.ConeGeometry(0.08, 0.22, 4), dark); ear.position.set(s * 0.13, 0.28, -0.06); head.add(ear);
    const eye = box(0.06, 0.05, 0.02, 0xffb020, { emissive: 0xff8000, emissiveIntensity: 1.2 }); eye.position.set(s * 0.12, 0.06, 0.23); head.add(eye);
  }
  const legs: THREE.Group[] = [];
  for (const [x, z] of [[-0.2, 0.5], [0.2, 0.5], [-0.2, -0.5], [0.2, -0.5]]) {
    const p = new THREE.Group(); p.position.set(x, 0.65, z);
    const l = box(0.15, 0.66, 0.16, fur); l.position.y = -0.33; p.add(l); body.add(p); legs.push(p);
  }
  const tail = new THREE.Group(); tail.position.set(0, 1.0, -0.65);
  const tm = box(0.14, 0.14, 0.6, dark); tm.position.z = -0.3; tail.add(tm); tail.rotation.x = 0.5; body.add(tail);
  return { kind: 'quad', group, body, legs, head, tail };
}

const PRESETS: Record<string, () => CharModel> = {
  knight: () => humanoid({ skin: 0xe8b98f, tunic: 0x2f5a9a, pants: 0x3b3328, sleeve: 0x7c8794, hat: 'helm', cape: 0x8e2a22, weapon: weaponSword(), shield: true }),
  elder: () => humanoid({ skin: 0xe2b48c, tunic: 0x5b3a7a, pants: 0x3a2850, robe: true, beard: true, hat: 'wizard', hatColor: 0x47306a, staff: weaponStaff() }),
  goblin: () => humanoid({ skin: 0x6fa04a, tunic: 0x6b4a2b, pants: 0x3d2b1a, ears: true, eye: 0xffd200, eyeGlow: true, weapon: weaponClub(1), scale: 0.8 }),
  troll: () => humanoid({ skin: 0x7f9180, tunic: 0x4b3b2a, pants: 0x2f2a22, belt: 0x6b4a2e, crown: true, tusks: true, eye: 0xff4020, eyeGlow: true, weapon: weaponClub(2.2, 0x4a3324), scale: 2.2 }),
  wolf,
};

export function buildModel(key: string): CharModel {
  const f = PRESETS[key];
  if (!f) throw new Error(`Unknown model "${key}"`);
  return f();
}

export function animateBiped(m: BipedModel, phase: number, amount: number, airborne: boolean): void {
  const s = Math.sin(phase) * 0.75 * amount;
  m.legL.rotation.x = airborne ? -0.5 : s;
  m.legR.rotation.x = airborne ? 0.3 : -s;
  m.armL.rotation.x = -s * 0.8;
  m.armR.rotation.x = s * 0.8;
  m.body.position.y = Math.abs(Math.cos(phase)) * 0.06 * amount;
}
