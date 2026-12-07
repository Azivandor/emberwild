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
  if (!it || it.type === 'consumable' || it.type === 'tome' || itemCount(id) <= 0) return false;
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

const HAND: Partial<Record<EquipSlot, string>> = { weapon: 'handslotr', offhand: 'handslotl' };

/** Put the equipped weapon and off-hand in the character's hands, and apply race looks. */
export function dressCharacter(c: Character): void {
  for (const [slot, bone] of Object.entries(HAND) as [EquipSlot, string][]) {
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
    o.traverse(x => { x.castShadow = true; });
    b.add(o);
  }
  raceLook(c);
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
