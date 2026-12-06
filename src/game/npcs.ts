import * as THREE from 'three';
import { NPCS } from '../data';
import type { NpcDef } from '../data/types';
import { scene } from '../engine/renderer';
import { Character } from '../models/characters';
import { addCollider } from '../world/collision';
import { heightAt } from '../world/terrain';

export const TALK_RANGE = 4;

export interface Npc { id: string; def: NpcDef; pos: THREE.Vector3; char: Character }
export const npcs: Npc[] = [];

export function initNpcs(): void {
  for (const [id, def] of Object.entries(NPCS)) {
    const pos = new THREE.Vector3(def.x, heightAt(def.x, def.z), def.z);
    const char = new Character(def.model);
    char.root.position.copy(pos);
    char.root.rotation.y = def.facing;
    char.play('idle');
    scene.add(char.root);
    addCollider({ x: def.x, z: def.z, r: 0.7 });
    npcs.push({ id, def, pos, char });
  }
}

export function npcById(id: string): Npc {
  const n = npcs.find(n => n.id === id);
  if (!n) throw new Error(`Unknown NPC "${id}"`);
  return n;
}

export function nearestNpc(p: THREE.Vector3, range = TALK_RANGE): Npc | null {
  let best: Npc | null = null, bd = range;
  for (const n of npcs) { const d = n.pos.distanceTo(p); if (d < bd) { best = n; bd = d; } }
  return best;
}

/** Animate NPCs; they turn to face the player when close. */
export function updateNpcs(dt: number, player: THREE.Vector3): void {
  for (const n of npcs) {
    const dx = player.x - n.pos.x, dz = player.z - n.pos.z;
    const want = dx * dx + dz * dz < 100 ? Math.atan2(dx, dz) : n.def.facing;
    let d = want - n.char.root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    n.char.root.rotation.y += d * Math.min(1, dt * 3);
    n.char.update(dt);
  }
}
