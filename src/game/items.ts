import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { ITEMS, LOOT } from '../data';
import type { Rarity } from '../data/types';
import { prop } from '../engine/assets';
import { box } from '../engine/materials';
import { scene } from '../engine/renderer';
import { floatText, toast } from '../ui/dom';
import { groundUnder } from '../world/interiors';
import { spawnBurst } from './effects';
import { player, playerAction } from './player';
import { itemFound } from './quests';
import { writeSave } from './save';
import { drinkWarm } from './cold';
import { cure, poison } from './poison';
import { addItem, itemCount, maxHp, maxMp, removeItem, state } from './state';

export const RARITY_COLOR: Record<Rarity, string> = { common: '#e8e2d4', uncommon: '#6fdc6a', rare: '#5ab0ff', epic: '#c47dff' };
export const rarityOf = (id: string): Rarity => ITEMS[id].rarity ?? 'common';

/** Use one of a consumable from the bag. Returns true if it was used. */
export function useItem(id: string): boolean {
  const def = ITEMS[id];
  if (!def || def.type !== 'consumable' || player.dead || state.dialog) return false;
  if (itemCount(id) <= 0) { SFX.nope(); toast('', `No ${def.name.toLowerCase()}s left.`, 1); return false; }
  const at = player.pos.clone().setY(player.pos.y + 2.4);
  if (!def.heal && !def.mana && !def.warm && !def.cure) return false;
  const needHp = !!def.heal && state.hp < maxHp(), needMp = !!def.mana && state.mp < maxMp();
  if (def.warm) {
    drinkWarm(def.warm);
    floatText(at, '☕ warm', 'heal');
    spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0xffb070, 1.4, 0.4);
    if (def.heal) state.hp = Math.min(maxHp(), state.hp + def.heal);
  } else if (def.cure) {
    const was = poison.t > 0;
    cure(def.cure);
    floatText(at, was ? 'Cured' : 'Warded', 'heal');
    spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0x9aff4a, 1.4, 0.4);
    if (def.heal) state.hp = Math.min(maxHp(), state.hp + def.heal);
  } else if (!needHp && !needMp) { toast('', def.heal ? 'Already at full health.' : 'Already at full mana.', 1); return false; }
  if (def.heal && !def.warm && !def.cure) {
    const heal = Math.min(maxHp() - state.hp, def.heal);
    state.hp += heal;
    if (heal > 0) floatText(at, '+' + heal, 'heal');
    spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0x7dff8c, 1.6, 0.4);
  }
  if (def.mana) {
    const n = Math.min(maxMp() - state.mp, def.mana);
    state.mp += n;
    if (n > 0) floatText(at.clone().setY(at.y + (def.heal ? 0.5 : 0)), '+' + Math.round(n) + ' mana', 'mana');
    spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0x6fa8ff, 1.6, 0.4);
  }
  removeItem(id);
  SFX.potion();
  playerAction('use', 0.7);
  writeSave();
  return true;
}

/** Items an enemy drops, from its loot table. */
export function rollLoot(table: string): string[] {
  const t = LOOT[table], out = [...(t.guaranteed ?? [])];
  const total = t.entries.reduce((s, e) => s + e.weight, 0);
  for (let r = 0; r < t.rolls; r++) {
    if (Math.random() >= t.chance) continue;
    let w = Math.random() * total;
    for (const e of t.entries) { w -= e.weight; if (w <= 0) { out.push(e.item); break; } }
  }
  return out;
}

// ---- Items lying in the world ----
interface Pickup { item: string; g: THREE.Group; x: number; z: number; t: number }
const pickups: Pickup[] = [];

const beamGeo = new THREE.CylinderGeometry(0.12, 0.12, 3, 6, 1, true).translate(0, 1.5, 0);

function pickupModel(item: string): THREE.Group {
  const g = new THREE.Group(), def = ITEMS[item];
  if (def.type === 'consumable') {
    const col = def.mana ? 0x3d7bff : 0xe2283c, glow = def.mana ? 0x102a80 : 0x801020;
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshStandardMaterial({ color: col, emissive: glow, emissiveIntensity: 0.8, roughness: 0.2 }));
    const n = box(0.08, 0.16, 0.08, 0xb7c4cc); n.position.y = 0.24;
    g.add(b, n);
  } else {
    // a sack with a coloured beam showing how rare the find is
    const sack = prop('sack', 3.2); sack.position.y = -0.4; g.add(sack);
    const beam = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color: RARITY_COLOR[rarityOf(item)], transparent: true, opacity: 0.45, depthWrite: false }));
    beam.position.y = -0.4; beam.userData.beam = true;
    g.add(beam);
  }
  return g;
}

export function spawnPickup(item: string, x: number, z: number): void {
  const g = pickupModel(item);
  g.position.set(x, groundUnder(x, z) + 0.5, z);
  scene.add(g);
  pickups.push({ item, g, x, z, t: Math.random() * 6 });
}

export function updatePickups(dt: number): void {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i]; p.t += dt;
    p.g.position.y = groundUnder(p.x, p.z) + 0.5 + Math.sin(p.t * 3) * 0.12;
    p.g.rotation.y += dt * (ITEMS[p.item].type === 'consumable' ? 2 : 0.6);
    if (!player.dead && Math.hypot(player.pos.x - p.x, player.pos.z - p.z) < 1.4) {
      scene.remove(p.g); pickups.splice(i, 1);
      addItem(p.item);
      SFX.pickup();
      const def = ITEMS[p.item];
      floatText(player.pos.clone().setY(player.pos.y + 2.2), '+ ' + def.name, 'loot');
      if (def.type === 'material') itemFound(p.item);
      if (def.type !== 'consumable' && rarityOf(p.item) !== 'common') toast('', `Found: ${def.name}. Press I to open your bag.`, 2.2);
      writeSave();
    }
  }
}
