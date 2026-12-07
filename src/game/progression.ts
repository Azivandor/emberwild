import type * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { floatText, toast } from '../ui/dom';
import { spawnBurst } from './effects';
import { player } from './player';
import { writeSave } from './save';
import { RACES } from '../data';
import { maxHp, maxMp, POINTS_PER_LEVEL, state, xpNeed } from './state';

export function gainXp(n: number, at?: THREE.Vector3): void {
  n = Math.round(n * (1 + (RACES[state.race].xpBonus ?? 0)));
  state.xp += n;
  if (at) floatText(at, '+' + n + ' XP', 'xp');
  let leveled = false;
  while (state.xp >= xpNeed()) { state.xp -= xpNeed(); state.level++; state.attrPoints += POINTS_PER_LEVEL; leveled = true; }
  if (leveled) {
    state.hp = maxHp(); state.mp = maxMp();
    SFX.level();
    toast('Level ' + state.level + '!', `+${POINTS_PER_LEVEL} attribute points: press C to spend them.`, 3.2);
    spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0xffe08a, 3, 0.6);
  }
  writeSave();
}
