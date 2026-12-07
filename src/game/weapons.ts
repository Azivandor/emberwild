import { ITEMS } from '../data';
import type { Attr, ItemDef, WeaponKind } from '../data/types';
import type { Anim } from '../models/characters';
import { attrs, state } from './state';

/**
 * How each kind of weapon fights. time: seconds per attack; hitAt: when the blow lands (or the shot leaves);
 * reach and arc (minimum facing dot product) for melee; ranged weapons fire a projectile instead.
 */
export interface WeaponKindDef {
  label: string;
  attr: Attr;
  time: number;
  hitAt: number;
  reach: number;
  arc: number;
  anims: Anim[];
  ranged?: 'bolt' | 'spark';
}

export const WEAPON_KINDS: Record<WeaponKind | 'unarmed', WeaponKindDef> = {
  blade: { label: 'Strike', attr: 'str', time: 0.45, hitAt: 0.2, reach: 2.4, arc: 0.2, anims: ['attack', 'attack2'] },
  heavy: { label: 'Cleave', attr: 'str', time: 0.75, hitAt: 0.38, reach: 2.9, arc: -0.25, anims: ['heavy', 'heavy2'] },
  dagger: { label: 'Stab', attr: 'dex', time: 0.32, hitAt: 0.14, reach: 2.1, arc: 0.3, anims: ['stab', 'slash'] },
  staff: { label: 'Bonk', attr: 'int', time: 0.55, hitAt: 0.26, reach: 2.7, arc: 0.1, anims: ['heavy2', 'heavy'] },
  wand: { label: 'Zap', attr: 'int', time: 0.5, hitAt: 0.2, reach: 0, arc: 0, anims: ['cast'], ranged: 'spark' },
  crossbow: { label: 'Shoot', attr: 'dex', time: 0.7, hitAt: 0.3, reach: 0, arc: 0, anims: ['shoot'], ranged: 'bolt' },
  handbow: { label: 'Shoot', attr: 'dex', time: 0.5, hitAt: 0.22, reach: 0, arc: 0, anims: ['shoot1h'], ranged: 'bolt' },
  unarmed: { label: 'Punch', attr: 'str', time: 0.4, hitAt: 0.18, reach: 2.0, arc: 0.3, anims: ['punch'] },
};

const UNARMED: ItemDef = { name: 'Fists', type: 'weapon', kind: 'blade', icon: '✊', value: 0, damage: [3, 5] };

export function currentWeapon(): { item: ItemDef; kind: WeaponKindDef } {
  const id = state.equipped.weapon;
  const item = id ? ITEMS[id] : UNARMED;
  return { item, kind: WEAPON_KINDS[id ? item.kind! : 'unarmed'] };
}

/** Damage of one weapon hit before randomness and crits. */
export function weaponDamage(): number {
  const { item, kind } = currentWeapon();
  const [a, b] = item.damage!;
  return ((a + b) / 2) * (1 + attrs()[kind.attr] * 0.05 + (state.level - 1) * 0.05);
}

/** True if the weapon needs both hands (no shield or book). */
export const twoHanded = (it: ItemDef) => it.kind === 'heavy' || it.kind === 'staff' || it.kind === 'crossbow';
