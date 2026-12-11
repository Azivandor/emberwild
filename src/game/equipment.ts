import * as THREE from 'three';
import { CLASSES, ITEMS, RACES } from '../data';
import type { EquipSlot } from '../data/types';
import { gltf } from '../engine/assets';
import type { Character } from '../models/characters';
import { addItem, itemCount, maxHp, maxMp, removeItem, state } from './state';
import { giveClassSpells } from './spells';
import { twoHanded } from './weapons';

/** Equip an item from the bag. Whatever was in that slot goes back to the bag. */
export function equip(id: string): boolean {
  const it = ITEMS[id];
  if (!it || it.type === 'consumable' || it.type === 'tome' || it.type === 'quest' || it.type === 'material' || it.type === 'tool' || itemCount(id) <= 0) return false;
  const slot = it.type as EquipSlot;
  removeItem(id);
  unequip(slot);
  state.equipped[slot] = id;
  // a two-handed weapon pushes the shield off; a shield pushes a two-handed weapon off
  if (slot === 'weapon' && twoHanded(it)) unequip('offhand');
  if (slot === 'offhand' && state.equipped.weapon && twoHanded(ITEMS[state.equipped.weapon])) unequip('weapon');
  clampVitals();
  return true;
}

export function unequip(slot: EquipSlot): void {
  const id = state.equipped[slot];
  if (!id) return;
  delete state.equipped[slot];
  addItem(id);
  clampVitals();
}

function clampVitals() {
  state.hp = Math.min(state.hp, maxHp());
  state.mp = Math.min(state.mp, maxMp());
}

/** Starting kit for a new character of a class. */
export function giveClassKit(cls: string): void {
  const c = CLASSES[cls];
  for (const [item, n] of Object.entries(c.items)) addItem(item, n);
  for (const id of Object.values(c.equip)) { addItem(id); equip(id); }
  giveClassSpells(c.spells);
}

// ---- What the player looks like ----

/** Bone each visible slot hangs its mesh on (three.js drops the dots: handslot.r -> handslotr). */
const MOUNT: Partial<Record<EquipSlot, string>> = { weapon: 'handslotr', offhand: 'handslotl', head: 'head' };

/** Show what is equipped: weapon and off hand in the hands, helmet on the head, body armour, race looks. */
export function dressCharacter(c: Character): void {
  for (const [slot, bone] of Object.entries(MOUNT) as [EquipSlot, string][]) {
    const b = c.model.getObjectByName(bone);
    if (!b) continue;
    for (const old of b.children.filter(o => o.userData.held)) b.remove(old);
    const id = state.equipped[slot];
    const m = id ? ITEMS[id].model : undefined;
    if (!m) continue;
    const src = gltf(m.file).scene.getObjectByName(m.node);
    if (!src) { console.warn(`No mesh "${m.node}" in ${m.file}`); continue; }
    const o = src.clone();
    o.userData.held = true;
    const tint = m.tint ? new THREE.Color(m.tint) : null;
    o.traverse(x => {
      x.castShadow = true;
      const mesh = x as THREE.Mesh;
      if (tint && mesh.isMesh) { const mat = (mesh.material as THREE.MeshStandardMaterial).clone(); mat.color.multiply(tint); mesh.material = mat; }
    });
    b.add(o);
  }
  wearArmour(c);
  raceLook(c);
}

const BODY_PARTS = ['_Body', '_ArmLeft', '_ArmRight'];
const isBodyPart = (o: THREE.Object3D) => (o as THREE.SkinnedMesh).isSkinnedMesh && BODY_PARTS.some(p => o.name.endsWith(p));

/**
 * Body armour with a `look` swaps the character's torso and arms for those of another KayKit model.
 * All KayKit characters share one skeleton, so the borrowed meshes are re-bound to this character's bones by name.
 */
function wearArmour(c: Character): void {
  const own: THREE.Object3D[] = [];
  c.model.traverse(o => { if (o.userData.armour) own.push(o); });
  own.forEach(o => o.removeFromParent());
  const id = state.equipped.armor, look = id ? ITEMS[id].look : undefined;
  c.model.traverse(o => { if (isBodyPart(o) && !o.userData.armour) o.visible = !look; });
  if (!look) return;

  const bones = new Map<string, THREE.Bone>();
  c.model.traverse(o => { if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone); });
  const tint = look.tint ? new THREE.Color(look.tint) : null;
  const parts: THREE.SkinnedMesh[] = [];
  gltf(look.file).scene.traverse(o => { if (isBodyPart(o)) parts.push(o as THREE.SkinnedMesh); });
  for (const src of parts) {
    const skel = src.skeleton;
    const mine = skel.bones.map(b => bones.get(b.name));
    if (mine.some(b => !b)) { console.warn(`${look.file}: skeleton does not match`); return; }
    const m = new THREE.SkinnedMesh(src.geometry, src.material);
    m.name = src.name;
    if (tint) { const mat = (src.material as THREE.MeshStandardMaterial).clone(); mat.color.multiply(tint); m.material = mat; }
    m.userData.armour = true;
    m.castShadow = true; m.receiveShadow = true;
    m.frustumCulled = false;
    // sit where the original body sits, and follow this character's bones
    const body = c.model.getObjectByProperty('isSkinnedMesh', true)!;
    body.parent!.add(m);
    m.position.copy(src.position); m.quaternion.copy(src.quaternion); m.scale.copy(src.scale);
    m.bind(new THREE.Skeleton(mine as THREE.Bone[], skel.boneInverses), src.bindMatrix);
  }
}

const skin = new THREE.MeshStandardMaterial({ color: 0xe9b48e, roughness: 0.8, flatShading: true });
const beardMat = new THREE.MeshStandardMaterial({ color: 0xa8542a, roughness: 1, flatShading: true });

function raceLook(c: Character): void {
  const r = RACES[state.race];
  const head = c.model.getObjectByName('head');
  if (head) {
    for (const old of head.children.filter(o => o.userData.race)) head.remove(old);
    const add = (o: THREE.Object3D) => { o.userData.race = true; o.traverse(x => { x.castShadow = true; }); head.add(o); };
    if (r.features?.includes('ears')) {
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.42, 5), skin);
        ear.position.set(side * 0.56, 0.5, -0.02);
        ear.rotation.set(0, 0, -side * 1.15);
        add(ear);
      }
    }
    if (r.features?.includes('beard')) {
      const beard = new THREE.Mesh(new THREE.ConeGeometry(0.34, 0.62, 7), beardMat);
      beard.position.set(0, 0.02, 0.38);
      beard.rotation.set(Math.PI + 0.25, 0, 0);
      beard.scale.set(1, 1, 0.55);
      add(beard);
    }
  }
  const [x, y, z] = r.scale;
  c.root.scale.set(x, y, z);
}
