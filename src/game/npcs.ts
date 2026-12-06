import * as THREE from 'three';
import { NPCS } from '../data';
import type { NpcDef } from '../data/types';
import { scene } from '../engine/renderer';
import { buildModel, type BipedModel } from '../models/characters';
import { addCollider } from '../world/collision';
import { heightAt } from '../world/terrain';

export const TALK_RANGE = 4;

export interface Npc { id: string; def: NpcDef; pos: THREE.Vector3; model: BipedModel }
export const npcs: Npc[] = [];

export function initNpcs(): void {
  for (const [id, def] of Object.entries(NPCS)) {
    const pos = new THREE.Vector3(def.x, heightAt(def.x, def.z), def.z);
    const model = buildModel(def.model) as BipedModel;
    model.group.position.copy(pos);
    model.group.rotation.y = def.facing;
    model.armL.rotation.x = -0.3;
    scene.add(model.group);
    addCollider({ x: def.x, z: def.z, r: 0.7 });
    npcs.push({ id, def, pos, model });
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
