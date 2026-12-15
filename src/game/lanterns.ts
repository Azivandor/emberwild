import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { TREASURE } from '../data';
import { box, mesh } from '../engine/materials';
import { scene } from '../engine/renderer';
import { toast } from '../ui/dom';
import { addCollider } from '../world/collision';
import { heightAt } from '../world/terrain';
import { clearPoison, poison } from './poison';
import { player, playerAction } from './player';
import { lanternLit } from './quests';
import { writeSave } from './save';
import { maxHp, maxMp, state } from './state';

/**
 * The Pilgrims' Way: old lantern posts along the Gloomwood roads (treasure.json `lanterns`). Press E by one to light
 * it; lit ones are saved in state.found by id, like opened chests, so this needs no save change. Standing near a lit
 * lantern (outdoors) mends health and mana quickly and burns off poison. A `light` quest counts them.
 */

interface Lamp { id: string; x: number; z: number; flame: THREE.Group; glass: THREE.Mesh; t0: number }
const lamps: Lamp[] = [];
const REACH = 2.4, WARD = 7;

const unlitGlass = new THREE.MeshStandardMaterial({ color: 0x2a2a26, roughness: 0.4, transparent: true, opacity: 0.85 });
const litGlass = new THREE.MeshStandardMaterial({ color: 0xffd890, emissive: 0xffb050, emissiveIntensity: 1.4, transparent: true, opacity: 0.9 });
const flameOuter = new THREE.MeshBasicMaterial({ color: 0xffa23a });
const flameInner = new THREE.MeshBasicMaterial({ color: 0xfff0a0 });
const haloMat = new THREE.MeshBasicMaterial({ color: 0xffc060, transparent: true, opacity: 0.18, depthWrite: false });

export function initLanterns(): void {
  for (const [id, l] of Object.entries(TREASURE.lanterns ?? {})) {
    const y = heightAt(l.x, l.z), g = new THREE.Group(); g.position.set(l.x, y, l.z); g.rotation.y = l.rot ?? 0;
    // a mossy stone post with an iron arm, the lantern hanging from it
    const base = mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.4, 7), 0x6a6a62, { flatShading: true }); base.position.y = 0.2; g.add(base);
    const post = box(0.26, 2.6, 0.26, 0x77756c); post.position.y = 1.5; g.add(post);
    const moss = box(0.3, 0.5, 0.3, 0x55663a); moss.position.y = 0.55; g.add(moss);
    const arm = box(0.9, 0.08, 0.08, 0x2e2e30); arm.position.set(0.4, 2.7, 0); g.add(arm);
    const hook = box(0.04, 0.25, 0.04, 0x2e2e30); hook.position.set(0.78, 2.55, 0); g.add(hook);
    const cap = mesh(new THREE.ConeGeometry(0.24, 0.2, 4), 0x2e2e30); cap.position.set(0.78, 2.4, 0); cap.rotation.y = Math.PI / 4; g.add(cap);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.38, 0.28), unlitGlass); glass.position.set(0.78, 2.1, 0); g.add(glass);
    const foot = box(0.32, 0.05, 0.32, 0x2e2e30); foot.position.set(0.78, 1.89, 0); g.add(foot);
    const flame = new THREE.Group(); flame.position.set(0.78, 2.04, 0); g.add(flame);
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 6), flameOuter); outer.position.y = 0.06; flame.add(outer);
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.12, 6), flameInner); inner.position.y = 0.04; flame.add(inner);
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8), haloMat); flame.add(halo);
    scene.add(g); addCollider({ x: l.x, z: l.z, r: 0.45 });
    lamps.push({ id, x: l.x, z: l.z, flame, glass, t0: Math.random() * 10 });
  }
  syncLanterns();
}

const lit = (id: string) => state.found.includes(id);
/** Lanterns lit so far. */
export const litCount = () => lamps.filter(l => lit(l.id)).length;
export const lanternTotal = () => lamps.length;

/** Show each lantern lit or dark, to match state.found (after loading a save or starting a new game). */
export function syncLanterns(): void {
  for (const l of lamps) { const on = lit(l.id); l.flame.visible = on; l.glass.material = on ? litGlass : unlitGlass; }
}

/** An unlit lantern within reach of p. */
export function lanternAt(p: { x: number; z: number }): string | null {
  if (state.indoors) return null;
  let best: Lamp | null = null, bd = REACH;
  for (const l of lamps) {
    if (lit(l.id)) continue;
    const d = Math.hypot(p.x - l.x, p.z - l.z);
    if (d < bd) { best = l; bd = d; }
  }
  return best?.id ?? null;
}

export function lightLantern(id: string): void {
  if (lit(id)) return;
  state.found.push(id);
  syncLanterns();
  SFX.potion();
  playerAction('use', 0.7);
  const n = litCount(), total = lamps.length;
  toast('Lantern lit', n >= total ? 'Every lantern on the Pilgrims\' Way burns again.' : `${n} of ${total} on the Pilgrims' Way. Rest by it to mend.`, 3);
  lanternLit();
  writeSave();
}

/** Flicker the flames; near a lit lantern, mend quickly and burn off poison. */
export function updateLanterns(dt: number, time: number): void {
  let near = false;
  for (const l of lamps) {
    if (!l.flame.visible) continue;
    const s = 1 + Math.sin(time * 9 + l.t0) * 0.08 + Math.sin(time * 23 + l.t0 * 3) * 0.05;
    l.flame.scale.set(s, 1 + (s - 1) * 2, s);
    if (!state.indoors && !player.dead && Math.hypot(player.pos.x - l.x, player.pos.z - l.z) < WARD) near = true;
  }
  if (!near) return;
  state.hp = Math.min(maxHp(), state.hp + dt * maxHp() * 0.04);
  state.mp = Math.min(maxMp(), state.mp + dt * maxMp() * 0.04);
  if (poison.t > 0) { clearPoison(); toast('', 'The lantern light burns the venom out of you.', 2); }
}

/** The unlit lantern nearest p (for the quest marker). */
export function nearestUnlit(p: { x: number; z: number }): { x: number; z: number } | null {
  let best: Lamp | null = null, bd = Infinity;
  for (const l of lamps) { if (lit(l.id)) continue; const d = Math.hypot(p.x - l.x, p.z - l.z); if (d < bd) { best = l; bd = d; } }
  return best && { x: best.x, z: best.z };
}

/** True while the player stands in a lit lantern's light (for the HUD). */
export function inLanternLight(): boolean {
  if (state.indoors) return false;
  return lamps.some(l => lit(l.id) && Math.hypot(player.pos.x - l.x, player.pos.z - l.z) < WARD);
}
