import { SFX } from '../audio/sfx';
import { ITEMS, RECIPES } from '../data';
import type { RecipeDef } from '../data/types';
import { RARITY_COLOR, rarityOf } from '../game/items';
import { playerAction } from '../game/player';
import { writeSave } from '../game/save';
import { addItem, itemCount, removeItem, state } from '../game/state';
import { $, toast } from './dom';
import { statLines, typeLine } from './bag';

/**
 * A crafting window, opened from an NPC's menu (`craft: "<station>"` in npcs.json): the station's recipes
 * (recipes.json) on the left, the materials in the bag in the middle, and what the picked recipe needs.
 * The world pauses while it is open.
 */

let station: string | null = null;
let picked: string | null = null;
export const craftOpen = () => station !== null;

/** A station's recipes; your own workbench can make every recipe. */
const recipesOf = (st: string) => Object.entries(RECIPES.recipes).filter(([, r]) => st === 'workbench' || r.station === st);

/** The gold fee for a recipe here: none at your own workbench. */
const fee = (r: RecipeDef) => (station === 'workbench' ? 0 : r.gold ?? 0);

/** Whether the bag holds everything a recipe needs, and gold for any fee. */
export function canCraft(id: string): boolean {
  const r = RECIPES.recipes[id];
  return !!r && state.gold >= fee(r) && Object.entries(r.needs).every(([it, n]) => itemCount(it) >= n);
}

/** Make one of a recipe's item: use up its materials and fee. */
export function craft(id: string): boolean {
  if (!canCraft(id)) { SFX.nope(); return false; }
  const r = RECIPES.recipes[id];
  for (const [it, n] of Object.entries(r.needs)) removeItem(it, n);
  state.gold -= fee(r);
  addItem(id, r.count ?? 1);
  SFX.chest();
  playerAction('use', 0.7);
  toast('Crafted', `${ITEMS[id].name}${(r.count ?? 1) > 1 ? ` ×${r.count}` : ''}`, 2);
  writeSave();
  return true;
}

export function openCraft(st: string): void {
  if (document.pointerLockElement) document.exitPointerLock();
  station = st;
  picked = recipesOf(st).find(([id]) => canCraft(id))?.[0] ?? recipesOf(st)[0]?.[0] ?? null;
  state.paused = true;
  $('craft').classList.remove('hidden');
  renderCraft();
}

export function closeCraft(): void {
  station = null;
  state.paused = false;
  $('craft').classList.add('hidden');
  writeSave();
}

const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

function row(id: string): HTMLElement {
  const it = ITEMS[id], ok = canCraft(id);
  const r = el('div', 'shoprow' + (picked === id ? ' sel' : '') + (ok ? '' : ' cant'));
  r.id = `craft_${id}`;
  r.append(el('span', 'si', it.icon));
  const n = el('span', 'sn', it.name); n.style.color = RARITY_COLOR[rarityOf(id)];
  r.append(n);
  if (ok) r.append(el('span', 'ready', 'ready'));
  r.onclick = () => { picked = id; renderCraft(); };
  r.ondblclick = () => { craft(id); renderCraft(); };
  return r;
}

function needsList(r: RecipeDef): HTMLElement {
  const box = el('div', 'needs');
  box.append(el('div', 'itype', 'Needs:'));
  for (const [it, n] of Object.entries(r.needs)) {
    const have = itemCount(it);
    box.append(el('div', have >= n ? 'have' : 'lack', `${ITEMS[it].icon} ${ITEMS[it].name}  ${Math.min(have, n)}/${n}`));
  }
  if (fee(r)) box.append(el('div', state.gold >= fee(r) ? 'have' : 'lack', `🪙 ${fee(r)} gold`));
  return box;
}

export function renderCraft(): void {
  if (!station) return;
  const st = RECIPES.stations[station];
  $('craftName').textContent = st.name;
  $('craftGreet').textContent = st.greeting;
  $('craftGold').textContent = String(state.gold);
  $('craftList').replaceChildren(...recipesOf(station).map(([id]) => row(id)));

  // materials this station uses that are in the bag
  const used = new Set(recipesOf(station).flatMap(([, r]) => Object.keys(r.needs)));
  const mats = [...used].filter(it => itemCount(it) > 0).sort((a, b) => ITEMS[a].name.localeCompare(ITEMS[b].name));
  const matList = $('craftMats');
  matList.replaceChildren(...mats.map(it => {
    const r = el('div', 'shoprow');
    r.append(el('span', 'si', ITEMS[it].icon), el('span', 'sn', ITEMS[it].name), el('span', 'sp', `×${itemCount(it)}`));
    return r;
  }));
  if (!mats.length) matList.append(el('div', 'itype', 'You carry nothing this station can use. Gather herbs and ore in the wild (E), or take parts from monsters.'));

  const info = $('craftInfo'); info.replaceChildren();
  if (!picked) { info.append(el('div', 'itype', 'Click a recipe to see what it needs.')); return; }
  const it = ITEMS[picked], r = RECIPES.recipes[picked];
  const name = el('div', 'iname', it.name); name.style.color = RARITY_COLOR[rarityOf(picked)];
  info.append(name, el('div', 'itype', `${rarityOf(picked)} · ${typeLine(it)}`), ...statLines(it), needsList(r));
  if (itemCount(picked) > 0) info.append(el('div', 'itype', `You have ${itemCount(picked)}.`));
  const b = el('button', '', 'Make') as HTMLButtonElement;
  b.id = 'craftAct';
  b.disabled = !canCraft(picked);
  const id = picked;
  b.onclick = () => { craft(id); renderCraft(); };
  info.append(b);
}

export function initCraft(): void {
  $('craftClose').addEventListener('click', closeCraft);
}
