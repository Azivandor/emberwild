import { perf, quality } from '../engine/postfx';
import { inLanternLight, lanternAt } from '../game/lanterns';
import { poison } from '../game/poison';
import { SPELLS } from '../data';
import { cooldowns } from '../game/spells';
import { activeBoss } from '../game/enemies';
import { nearestNpc } from '../game/npcs';
import { doorAt } from '../world/interiors';
import { treasureAt } from '../game/treasure';
import { nodeAt } from '../game/gathering';
import { build, usableAt } from '../game/building';
import { fishing, fishSpot } from '../game/fishing';
import { player } from '../game/player';
import { horseNear, mounted, taming, wildNear } from '../game/horses';
import { trackedQuest } from '../game/quests';
import { CLASSES, ITEMS, RACES } from '../data';
import { currentWeapon } from '../game/weapons';
import { cold, exposure, warmth } from '../game/cold';
import { itemCount, maxHp, maxMp, state, xpNeed } from '../game/state';
import { snowball } from '../game/snowball';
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
    $('qTitle').textContent = q.title;
    $('qText').textContent = q.text;
  }
  for (let i = 0; i < 4; i++) {
    const id = state.spellBar[i], slot = $('spell' + i), sp = id ? SPELLS[id] : null;
    const sig = id ?? '';
    if (slot.dataset.spell !== sig) {
      slot.dataset.spell = sig;
      (slot.querySelector('.ico') as HTMLElement).textContent = sp ? sp.icon : '';
      (slot.querySelector('.lbl') as HTMLElement).textContent = sp ? sp.name : 'empty';
      slot.querySelector('.mana')?.remove();
      if (sp) { const m = document.createElement('span'); m.className = 'mana'; m.textContent = String(sp.mana); slot.append(m); }
    }
    slot.classList.toggle('empty', !sp || state.mp < sp.mana);
    (slot.querySelector('.cd') as HTMLElement).style.height = sp ? ((cooldowns[id!] ?? 0) / sp.cooldown) * 100 + '%' : '0';
  }
  // the cold meter shows in the highlands, or while you still have a chill on you
  {
    const exp = exposure(player.pos.x, player.pos.z), show = exp > 0 || cold.level > 0.5;
    const text = !show ? '' : cold.source && cold.level > 0.5 ? `Warming up${cold.source === 'fire' ? ' by the fire' : cold.source === 'springs' ? ' in the springs' : ''}`
      : cold.level >= 100 ? 'Freezing!' : cold.level >= 50 ? 'Chilled' : warmth() >= exp ? 'Warm enough' : 'Cold';
    const cb = $('coldBar'), ck = `${show}|${Math.round(cold.level)}|${text}`;
    if (cb.dataset.k !== ck) {
      cb.dataset.k = ck;
      cb.classList.toggle('hidden', !show);
      cb.classList.toggle('warming', !!cold.source && cold.level > 0.5);
      cb.classList.toggle('freezing', cold.level >= 100);
      $('coldFill').style.width = cold.level + '%';
      $('coldText').textContent = `❄ ${text}`;
    }
  }
  const buffs = [...Object.entries(state.buffs).map(([id, t]) => `${SPELLS[id].icon} ${Math.ceil(t)}s`), ...(cold.drinkT > 0 ? [`☕ ${Math.ceil(cold.drinkT)}s`] : []), ...(poison.t > 0 ? [`☠️ ${Math.ceil(poison.t)}s`] : []), ...(poison.ward > 0 ? [`🌿 ${Math.ceil(poison.ward)}s`] : []), ...(inLanternLight() ? ['🏮 Lantern light'] : [])].join('|');
  const bEl = $('buffs');
  if (bEl.dataset.k !== buffs) {
    bEl.dataset.k = buffs;
    bEl.replaceChildren(...(buffs ? buffs.split('|') : []).map(t => Object.assign(document.createElement('div'), { className: 'buff', textContent: t })));
  }

  const free = !player.dead && !state.dialog && !taming.on, foot = free && !mounted();
  const npc = free ? nearestNpc(player.pos) : null;
  const loot = foot && !npc ? treasureAt(player.pos) : null;
  const lamp = foot && !npc && !loot ? lanternAt(player.pos) : null;
  const own = foot && !npc && !loot && !lamp ? usableAt(player.pos) : null;
  const node = foot && !npc && !loot && !own ? nodeAt(player.pos) : null;
  const myHorse = foot && !npc && !loot && !own && !node ? horseNear() : null;
  const wild = foot && !npc && !loot && !own && !node && !myHorse ? wildNear() : null;
  const door = free && !npc && !loot && !own && !node && !myHorse && !wild ? doorAt(player.pos) : null;
  const fish = foot && !npc && !loot && !own && !node && !myHorse && !wild && !door && !fishing.on && !build.on ? fishSpot(player.pos, player.facing) : null;
  const action = npc ? `talk to ${npc.def.name}` : myHorse ? `ride ${myHorse.rec.name}` : wild ? 'climb on the wild horse' : loot ? (loot.kind === 'chest' ? 'open the chest' : 'read the page') : lamp ? 'light the old lantern' : own ? (own.kind === 'bed' ? 'sleep in your bed' : own.kind === 'campfire' ? 'cook at your campfire' : 'use your workbench') : node ? `${node.def.verb} ${ITEMS[node.def.item].name.toLowerCase()}` : door ? (door.exit ? (door.room.parent ? (door.room.parent.up ? 'go back down' : 'climb back up') : 'go outside') : door.room.parent ? `${door.room.parent.up ? 'climb up to' : 'go down to'} ${door.room.name}` : `enter ${door.room.name}`) : fish ? 'cast your line' : fishing.on && fishing.phase === 'bite' ? 'hook the fish!' : '';
  const prompt = $('prompt');
  prompt.classList.toggle('hidden', !action || snowball.on);
  if (action && prompt.dataset.text !== action) {
    prompt.dataset.text = action;
    prompt.replaceChildren('Press ', Object.assign(document.createElement('b'), { textContent: 'E' }), ` to ${action}`);
  }

  {
    const el = $('perf');
    if (!el.classList.contains('hidden')) {
      const t = `${perf.fps} fps · ${quality === 'high' ? 'High' : 'Low'} · sharpness ${Math.round(perf.sharp * 100)}%${quality === 'high' && !perf.smooth ? ' · edges unsmoothed' : ''}`;
      if (el.textContent !== t) el.textContent = t;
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
