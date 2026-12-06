import type * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { floatText, toast } from '../ui/dom';
import { spawnBurst } from './effects';
import { player } from './player';
import { writeSave } from './save';
import { maxHp, maxMp, state, xpNeed } from './state';

export function gainXp(n: number, at?: THREE.Vector3): void {
  state.xp += n;
  if (at) floatText(at, '+' + n + ' XP', 'xp');
  let leveled = false;
  while (state.xp >= xpNeed()) { state.xp -= xpNeed(); state.level++; leveled = true; }
  if (leveled) {
    state.hp = maxHp(); state.mp = maxMp();
    SFX.level();
    toast('Level ' + state.level + '!', 'Health and mana increased.');
    spawnBurst(player.pos.clone().setY(player.pos.y + 1), 0xffe08a, 3, 0.6);
  }
  writeSave();
}
