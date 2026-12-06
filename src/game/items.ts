import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { ITEMS } from '../data';
import { box } from '../engine/materials';
import { scene } from '../engine/renderer';
import { floatText, toast } from '../ui/dom';
import { heightAt } from '../world/terrain';
import { spawnBurst } from './effects';
import { player, playerAction } from './player';
import { writeSave } from './save';
import { addItem, itemCount, maxHp, removeItem, state } from './state';

/** Use one of an item from the inventory. Returns true if it was used. */
export function useItem(id: string): boolean {
  const def = ITEMS[id];
  if (!def || player.dead || state.dialog) return false;
  if (itemCount(id) <= 0) { SFX.nope(); toast('', `No ${def.name.toLowerCase()}s left.`, 1); return false; }
  if (def.heal) {
    if (state.hp >= maxHp()) { toast('', 'Already at full health.', 1); return false; }
    removeItem(id);
    const heal = Math.min(maxHp() - state.hp, def.heal);
    state.hp += heal;
    SFX.potion();
    playerAction('use', 0.7);
    floatText(player.pos.clone().setY(player.pos.y + 2.4), '+' + heal, 'heal');
    spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0x7dff8c, 1.6, 0.4);
  }
  writeSave();
  return true;
}

// ---- Items lying in the world ----
interface Pickup { item: string; g: THREE.Group; x: number; z: number; t: number }
const pickups: Pickup[] = [];

function pickupModel(): THREE.Group {
  const g = new THREE.Group();
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshStandardMaterial({ color: 0xe2283c, emissive: 0x801020, emissiveIntensity: 0.8, roughness: 0.2 }));
  const n = box(0.08, 0.16, 0.08, 0xb7c4cc); n.position.y = 0.24;
  g.add(b, n);
  return g;
}

export function spawnPickup(item: string, x: number, z: number): void {
  const g = pickupModel();
  g.position.set(x, heightAt(x, z) + 0.5, z);
  scene.add(g);
  pickups.push({ item, g, x, z, t: Math.random() * 6 });
}

export function updatePickups(dt: number): void {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i]; p.t += dt;
    p.g.position.y = heightAt(p.x, p.z) + 0.5 + Math.sin(p.t * 3) * 0.12;
    p.g.rotation.y += dt * 2;
    if (!player.dead && Math.hypot(player.pos.x - p.x, player.pos.z - p.z) < 1.4) {
      scene.remove(p.g); pickups.splice(i, 1);
      addItem(p.item);
      SFX.pickup();
      floatText(player.pos.clone().setY(player.pos.y + 2.2), '+1 ' + ITEMS[p.item].name.toLowerCase(), 'heal');
      writeSave();
    }
  }
}
