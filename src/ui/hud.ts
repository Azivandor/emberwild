import { FIREBALL_COOLDOWN } from '../game/combat';
import { activeBoss } from '../game/enemies';
import { nearestNpc } from '../game/npcs';
import { player } from '../game/player';
import { trackedQuest } from '../game/quests';
import { CLASSES, RACES } from '../data';
import { currentWeapon } from '../game/weapons';
import { itemCount, maxHp, maxMp, state, xpNeed } from '../game/state';
import { $, updateToast } from './dom';

let lastKey = '';

export function updateHUD(dt: number): void {
  const pots = itemCount('potion'), manas = itemCount('mana_potion');
  const q = trackedQuest();
  const w = currentWeapon();
  const key = [Math.ceil(state.hp), Math.floor(state.mp), state.level, state.xp, state.gold, pots, manas, q.title, q.text, state.name, state.attrPoints, w.item.name, maxHp(), maxMp()].join('|');
  if (key !== lastKey) {
    lastKey = key;
    $('hpFill').style.width = (state.hp / maxHp()) * 100 + '%';
    $('hpText').textContent = Math.ceil(state.hp) + ' / ' + maxHp();
    $('mpFill').style.width = (state.mp / maxMp()) * 100 + '%';
    $('mpText').textContent = Math.floor(state.mp) + ' / ' + maxMp();
    $('xpFill').style.width = (state.xp / xpNeed()) * 100 + '%';
    $('lvl').textContent = String(state.level);
    $('gold').textContent = String(state.gold);
    $('potCount').textContent = String(pots);
    $('manaCount').textContent = String(manas);
    $('slotMana').classList.toggle('empty', manas === 0);
    $('pname').textContent = state.name;
    $('pwho').textContent = `${RACES[state.race].name} ${CLASSES[state.cls].name}`;
    $('pointsBadge').textContent = '+' + state.attrPoints;
    $('pointsBadge').classList.toggle('hidden', state.attrPoints === 0);
    $('atkIcon').textContent = w.item.icon;
    $('atkLabel').textContent = w.kind.label;
    $('slotPot').classList.toggle('empty', pots === 0);
    $('slotFire').classList.toggle('empty', state.mp < 15);
    $('qTitle').textContent = q.title;
    $('qText').textContent = q.text;
  }
  $('fireCd').style.height = (player.fireCd / FIREBALL_COOLDOWN) * 100 + '%';

  const npc = !player.dead && !state.dialog ? nearestNpc(player.pos) : null;
  const prompt = $('prompt');
  prompt.classList.toggle('hidden', !npc);
  if (npc) {
    const text = `Press E to talk to ${npc.def.name}`;
    if (prompt.dataset.text !== text) {
      prompt.dataset.text = text;
      prompt.replaceChildren('Press ', Object.assign(document.createElement('b'), { textContent: 'E' }), ` to talk to ${npc.def.name}`);
    }
  }

  const boss = activeBoss();
  $('bossbar').classList.toggle('hidden', !boss);
  if (boss) {
    $('bossName').textContent = boss.def.name;
    $('bossFill').style.width = (boss.hp / boss.def.hp) * 100 + '%';
  }
  updateToast(dt);
}
