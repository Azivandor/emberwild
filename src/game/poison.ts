import { floatText, toast } from '../ui/dom';
import { hurtPlayer, player } from './player';
import { state } from './state';

/**
 * Venom: some monsters (enemies with `venom` in enemies.json, and venom bolts) poison you. While poisoned you lose
 * a little health every second; an antidote (a consumable with `cure`) stops it, and keeps venom out for `cure`
 * seconds after. Poison never takes you below 1 health on its own. Nothing here is saved.
 */
export const poison = {
  /** Seconds of poison left. */
  t: 0,
  /** Damage per second while poisoned. */
  dps: 0,
  /** Seconds of antidote protection left. */
  ward: 0,
  tick: 0,
  hinted: false,
};

/** Poison the player for `seconds`, `dps` damage a second (the stronger of this and any poison already in them). */
export function poisonPlayer(seconds: number, dps: number): void {
  if (player.dead || poison.ward > 0) return;
  if (poison.t <= 0) {
    floatText(player.pos.clone().setY(player.pos.y + 2.8), 'Poisoned', 'hurt');
    if (!poison.hinted) { poison.hinted = true; toast('Poisoned', 'Spider venom. It wears off, or an antidote cures it.', 3); }
  }
  poison.t = Math.max(poison.t, seconds);
  poison.dps = Math.max(poison.dps, dps);
}

/** Drink an antidote: poison gone, and none for `ward` seconds. */
export function cure(ward: number): void {
  poison.t = 0; poison.dps = 0;
  poison.ward = Math.max(poison.ward, ward);
}

export function clearPoison(): void { poison.t = 0; poison.dps = 0; }

export function updatePoison(dt: number): void {
  if (poison.ward > 0) poison.ward = Math.max(0, poison.ward - dt);
  if (poison.t <= 0 || player.dead) return;
  poison.t -= dt; poison.tick += dt;
  if (poison.tick >= 1) {
    poison.tick -= 1;
    const n = Math.min(poison.dps, state.hp - 1);
    if (n >= 1) hurtPlayer(n, true);
  }
  if (poison.t <= 0) { poison.t = 0; poison.dps = 0; }
}
