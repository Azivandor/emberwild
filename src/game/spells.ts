import { currentRoom } from '../world/interiors';
import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { SPELLS } from '../data';
import type { SpellDef } from '../data/types';
import { floatText, toast } from '../ui/dom';
import { cam } from './camera';
import { aimFrom, launch, rollHit } from './combat';
import { spawnBurst, spawnZap } from './effects';
import { enemies, nearestEnemy, type Enemy } from './enemies';
import { player, playerAction } from './player';
import { maxHp, spellPower, state } from './state';

/**
 * Spells: four schools (fire, frost, storm, nature), cast from the spell bar (keys 1-4, Q and right mouse for
 * slot 1). Damage and healing grow with level and spell power (intellect, staffs, wands, books, amulets).
 */

export const SCHOOL_NAME = { fire: 'Fire', frost: 'Frost', storm: 'Storm', nature: 'Nature' } as const;
export const SCHOOL_COLOR = { fire: '#ff8a3a', frost: '#7fd4ff', storm: '#f3e26b', nature: '#7ddc6a' } as const;

/** Seconds of cooldown left per spell. */
export const cooldowns: Record<string, number> = {};

const scaled = (v: [number, number]) => (v[0] + v[1] * state.level) * (1 + spellPower());
export const spellDamage = (s: SpellDef) => (s.damage ? scaled(s.damage) : 0);
export const spellHeal = (s: SpellDef) => (s.heal ? scaled(s.heal) : 0);

/** Learn a spell. It goes into the first empty spell-bar slot. Returns false if already known. */
export function learnSpell(id: string): boolean {
  if (state.spells.includes(id)) return false;
  state.spells.push(id);
  const free = state.spellBar.indexOf(null);
  if (free >= 0) state.spellBar[free] = id;
  return true;
}

/** Put a known spell into a spell-bar slot (moving it if it is already on the bar). */
export function assignSpell(id: string, slot: number): void {
  const at = state.spellBar.indexOf(id);
  if (at >= 0) state.spellBar[at] = state.spellBar[slot];
  state.spellBar[slot] = id;
}

/** New characters: the class's spells, in order. */
export function giveClassSpells(list: string[]): void {
  state.spells = []; state.spellBar = [null, null, null, null];
  for (const id of list) learnSpell(id);
}

function hitAround(center: THREE.Vector3, s: SpellDef, filter: (e: Enemy) => boolean = () => true): Enemy[] {
  const hit: Enemy[] = [], c = new THREE.Vector3();
  for (const e of enemies) {
    if (e.dead || !filter(e)) continue;
    if (e.chest(c).setY(center.y).distanceTo(center) > s.radius! + e.def.radius) continue;
    hit.push(e);
  }
  return hit;
}

function damage(e: Enemy, s: SpellDef): void {
  const r = rollHit(spellDamage(s), 0.1);
  e.takeDamage(r.dmg, r.crit);
  if (s.slow) e.applyStatus('slow', s.slow);
  if (s.freeze) e.applyStatus('freeze', s.freeze);
  if (s.stun) e.applyStatus('stun', s.stun);
  if (s.push) e.push(player.pos, s.push);
}

/** Cast the spell in a spell-bar slot (0-3). */
export function castSlot(slot: number): void {
  const id = state.spellBar[slot];
  if (!id) { toast('', `No spell in slot ${slot + 1}. Learn spells from tomes (press I).`, 1.6); return; }
  cast(id);
}

export function cast(id: string): boolean {
  if (state.indoors && !currentRoom()?.combat) return false; // no spells in shops and inns
  const s = SPELLS[id];
  if (player.dead || state.dialog || state.paused || player.attackT >= 0 || player.castT >= 0) return false;
  if ((cooldowns[id] ?? 0) > 0) return false;
  if (state.mp < s.mana) { SFX.nope(); toast('', 'Not enough mana.', 1); return false; }
  if (s.effect === 'heal' && state.hp >= maxHp()) { toast('', 'Already at full health.', 1); return false; }
  state.mp -= s.mana;
  cooldowns[id] = s.cooldown;
  player.castT = 0;
  const center = player.pos.clone().setY(player.pos.y + 1);

  switch (s.effect) {
    case 'projectile':
      playerAction('cast', 0.55); SFX.fire();
      launch(s.shot ?? 'fireball', 30, spellDamage(s), { radius: s.shot === 'fireball' ? s.radius : undefined, slow: s.slow });
      break;
    case 'nova': {
      playerAction(s.stun ? 'slam' : 'cast', 0.6);
      if (s.stun) { SFX.boom(); state.shake = Math.max(state.shake, 0.25); } else SFX.fire();
      spawnBurst(center, s.school === 'frost' ? 0x9fe0ff : 0xf3e26b, s.radius!, 0.4);
      for (const e of hitAround(center, s)) damage(e, s);
      break;
    }
    case 'cone': {
      playerAction('cast', 0.55); SFX.fire();
      const dir = aimFrom(center, s.radius!);
      for (let k = 1; k <= 4; k++) spawnBurst(center.clone().addScaledVector(dir, k * (s.radius! / 4)), 0xff7a20, 0.8 + k * 0.5, 0.35 + k * 0.05);
      for (const e of hitAround(center, s, e => {
        const dx = e.pos.x - player.pos.x, dz = e.pos.z - player.pos.z, d = Math.hypot(dx, dz) || 1;
        return (dx * dir.x + dz * dir.z) / d > s.arc!;
      })) damage(e, s);
      break;
    }
    case 'chain': {
      const look = new THREE.Vector3(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
      const first = nearestEnemy(s.range!, look, 0.5) ?? nearestEnemy(s.range! * 0.6);
      playerAction('cast', 0.5);
      if (!first) { toast('', 'No enemy in reach.', 1); state.mp += s.mana; cooldowns[id] = 0; return false; }
      SFX.crit();
      const chain = [first], c = new THREE.Vector3();
      while (chain.length <= s.jumps!) {
        const last = chain[chain.length - 1];
        let best: Enemy | null = null, bd = s.radius!;
        for (const e of enemies) {
          if (e.dead || chain.includes(e)) continue;
          const d = e.pos.distanceTo(last.pos);
          if (d < bd) { best = e; bd = d; }
        }
        if (!best) break;
        chain.push(best);
      }
      player.facing = Math.atan2(first.pos.x - player.pos.x, first.pos.z - player.pos.z);
      spawnZap([player.pos.clone().setY(player.pos.y + 1.8), ...chain.map(e => e.chest(c).clone())]);
      chain.forEach((e, i) => setTimeout(() => damage(e, { ...s, damage: [s.damage![0] * 0.85 ** i, s.damage![1] * 0.85 ** i] }), i * 60));
      break;
    }
    case 'heal': {
      playerAction('cast', 0.6); SFX.potion();
      const n = Math.round(Math.min(maxHp() - state.hp, spellHeal(s)));
      state.hp += n;
      floatText(player.pos.clone().setY(player.pos.y + 2.4), '+' + n, 'heal');
      spawnBurst(center, 0x7dff8c, 2, 0.5);
      break;
    }
    case 'buff':
      playerAction('cheer', 0.8); SFX.level();
      state.buffs[id] = s.duration!;
      spawnBurst(center, 0x8bbf5a, 1.8, 0.5);
      floatText(player.pos.clone().setY(player.pos.y + 2.4), s.name, 'heal');
      break;
  }
  return true;
}

export function updateSpells(dt: number): void {
  for (const id in cooldowns) cooldowns[id] = Math.max(0, cooldowns[id] - dt);
  for (const id in state.buffs) { state.buffs[id] -= dt; if (state.buffs[id] <= 0) delete state.buffs[id]; }
}
