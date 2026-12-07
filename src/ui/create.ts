import { CLASSES, RACES } from '../data';
import { giveClassKit } from '../game/equipment';
import { previewCam } from '../game/camera';
import { player, rebuildPlayer } from '../game/player';
import { attrs, maxHp, maxMp, state } from '../game/state';
import { currentWeapon } from '../game/weapons';
import { heightAt } from '../world/terrain';
import { $ } from './dom';

/** Character creation: pick a name, race and class. The real character stands by the fire as a preview. */

const RACE_ICON: Record<string, string> = { human: '🧑', elf: '🧝', dwarf: '🧔' };
const CLASS_ICON: Record<string, string> = { warrior: '🛡️', barbarian: '🪓', mage: '🔮', ranger: '🏹' };

export const creating = { on: false };

function choice(id: string, icon: string, name: string, on: boolean, pick: () => void): HTMLElement {
  const d = document.createElement('div');
  d.className = 'choice' + (on ? ' on' : '');
  d.id = 'choice_' + id;
  const i = document.createElement('span'); i.className = 'ce'; i.textContent = icon;
  d.append(i, name);
  d.onclick = pick;
  return d;
}

function apply(): void {
  // fresh kit for the chosen class, so the preview holds the right weapon
  state.inventory = {}; state.equipped = {};
  giveClassKit(state.cls);
  state.hp = maxHp(); state.mp = maxMp();
  rebuildPlayer();
  render();
}

function render(): void {
  const races = $('cRaces'); races.replaceChildren();
  for (const [id, r] of Object.entries(RACES)) races.append(choice(id, RACE_ICON[id] ?? '🙂', r.name, state.race === id, () => { state.race = id; apply(); }));
  const classes = $('cClasses'); classes.replaceChildren();
  for (const [id, c] of Object.entries(CLASSES)) classes.append(choice(id, CLASS_ICON[id] ?? '⚔️', c.name, state.cls === id, () => { state.cls = id; apply(); }));
  const r = RACES[state.race], c = CLASSES[state.cls];
  $('cDesc').replaceChildren(
    Object.assign(document.createElement('b'), { textContent: r.name + ': ' }), r.desc, document.createElement('br'),
    Object.assign(document.createElement('b'), { textContent: c.name + ': ' }), c.desc,
  );
  const A = attrs(), st = $('cStats'); st.replaceChildren();
  const stat = (k: string, v: string | number) => { const d = document.createElement('div'); d.textContent = k; d.append(Object.assign(document.createElement('b'), { textContent: String(v) })); st.append(d); };
  stat('Health', maxHp()); stat('Mana', maxMp()); stat('Attack', currentWeapon().kind.label);
  stat('Strength', A.str); stat('Dexterity', A.dex); stat('Intellect', A.int); stat('Vitality', A.vit);
}

export function openCreate(): void {
  creating.on = true; previewCam.on = true;
  $('title').classList.add('hidden');
  $('create').classList.remove('hidden');
  // stand a little away from the fire so the elder is not in the shot
  player.pos.set(-6, heightAt(-6, 12), 12);
  player.facing = 3.3;
  apply();
}

export function closeCreate(): void {
  creating.on = false; previewCam.on = false;
  $('create').classList.add('hidden');
}

/** The name typed in, cleaned up. */
export function chosenName(): string {
  const n = ($('cName') as HTMLInputElement).value.replace(/\s+/g, ' ').trim().slice(0, 16);
  return n || 'Wanderer';
}
