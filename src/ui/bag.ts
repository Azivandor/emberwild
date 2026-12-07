import { SFX } from '../audio/sfx';
import { CLASSES, ITEMS, RACES } from '../data';
import type { Attr, EquipSlot, ItemDef } from '../data/types';
import { equip, unequip, dressCharacter } from '../game/equipment';
import { RARITY_COLOR, rarityOf, useItem } from '../game/items';
import { player } from '../game/player';
import { writeSave } from '../game/save';
import { armor, ATTRS, attrs, critChance, maxHp, maxMp, spellPower, state } from '../game/state';
import { currentWeapon, twoHanded, WEAPON_KINDS, weaponDamage } from '../game/weapons';
import { $ } from './dom';

/** The bag and character panel (I, C or Tab). The world pauses while it is open. */

const SLOTS: [EquipSlot, string][] = [['weapon', 'Weapon'], ['offhand', 'Off hand'], ['armor', 'Armour'], ['trinket', 'Trinket']];
const ATTR_INFO: Record<Attr, [string, string]> = {
  str: ['Strength', 'Swords, axes, punches'],
  dex: ['Dexterity', 'Crossbows, knives, crits'],
  int: ['Intellect', 'Spells, mana, staffs'],
  vit: ['Vitality', 'Health'],
};
const KIND_NAME: Record<string, string> = {
  blade: 'One-handed', heavy: 'Two-handed', dagger: 'Knife', staff: 'Staff', wand: 'Wand', crossbow: 'Crossbow', handbow: 'Hand crossbow',
};

let selected: string | null = null;
export const bagOpen = () => !$('bag').classList.contains('hidden');

export function openBag(): void {
  if (state.dialog || player.dead) return;
  if (document.pointerLockElement) document.exitPointerLock();
  $('bag').classList.remove('hidden');
  state.paused = true;
  selected = null;
  renderBag();
}

export function closeBag(): void {
  $('bag').classList.add('hidden');
  state.paused = false;
  writeSave();
}

export const toggleBag = () => (bagOpen() ? closeBag() : openBag());

const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

function typeLine(it: ItemDef): string {
  if (it.type === 'weapon') return `${KIND_NAME[it.kind!]} weapon · ${WEAPON_KINDS[it.kind!].attr.toUpperCase()}`;
  return { consumable: 'Potion', offhand: 'Off hand', armor: 'Armour', trinket: 'Trinket' }[it.type] ?? it.type;
}

function statLines(it: ItemDef, compare?: ItemDef): HTMLElement[] {
  const lines: HTMLElement[] = [];
  const line = (text: string, diff = 0) => { const d = el('div', diff > 0 ? 'up' : diff < 0 ? 'down' : '', text); lines.push(d); };
  if (it.damage) line(`Damage ${it.damage[0]}–${it.damage[1]}`, compare?.damage ? it.damage[0] + it.damage[1] - compare.damage[0] - compare.damage[1] : 0);
  if (it.armor) line(`Armour +${it.armor}`, compare ? it.armor - (compare.armor ?? 0) : 0);
  if (it.spellPower) line(`Spell power +${Math.round(it.spellPower * 100)}%`);
  for (const [a, v] of Object.entries(it.bonus ?? {})) line(`${ATTR_INFO[a as Attr][0]} ${v > 0 ? '+' : ''}${v}`, v);
  if (it.heal) line(`Restores ${it.heal} health`);
  if (it.mana) line(`Restores ${it.mana} mana`);
  if (it.type === 'weapon' && twoHanded(it)) line('Needs both hands');
  if (it.desc && !it.heal && !it.mana) lines.push(el('div', 'itype', it.desc));
  return lines;
}

export function renderBag(): void {
  const r = RACES[state.race], c = CLASSES[state.cls];
  $('bagName').textContent = state.name;
  $('bagWho').textContent = `Level ${state.level} ${r.name} ${c.name}`;
  $('bagGold').textContent = String(state.gold);

  // equipment
  const eq = $('eqSlots'); eq.replaceChildren();
  for (const [slot, label] of SLOTS) {
    const id = state.equipped[slot], it = id ? ITEMS[id] : null;
    const d = el('div', 'eq' + (it ? '' : ' empty'));
    d.append(el('span', 'em', it ? it.icon : '·'));
    const t = el('div'); t.append(el('span', 'sl', label), document.createTextNode(it ? it.name : 'Empty'));
    if (it) t.style.color = RARITY_COLOR[rarityOf(id!)];
    d.append(t);
    if (it) { d.title = 'Click to take off'; d.onclick = () => { unequip(slot); dressCharacter(player.char); SFX.pickup(); renderBag(); }; }
    eq.append(d);
  }

  // attributes
  $('bagPoints').textContent = state.attrPoints ? `· ${state.attrPoints} to spend` : '';
  const al = $('attrList'); al.replaceChildren();
  const A = attrs();
  for (const a of ATTRS) {
    const row = el('div', 'attr');
    row.append(el('span', 'an', ATTR_INFO[a][0]), el('span', 'av', String(A[a])));
    if (state.attrPoints > 0) {
      const b = el('button', 'plus', '+') as HTMLButtonElement;
      b.id = 'plus_' + a;
      b.onclick = () => { state.attrPoints--; state.attrs[a]++; if (a === 'vit') state.hp += 8; if (a === 'int') state.mp += 6; SFX.pickup(); renderBag(); };
      row.append(b);
    }
    row.append(el('span', 'ah', ATTR_INFO[a][1]));
    al.append(row);
  }
  const { kind } = currentWeapon();
  const der = $('derived'); der.replaceChildren();
  const stat = (k: string, v: string) => { const d = el('div', '', k); d.append(el('b', '', v)); der.append(d); };
  stat('Health', String(maxHp())); stat('Mana', String(maxMp()));
  stat(kind.label + ' damage', String(Math.round(weaponDamage()))); stat('Armour', String(armor()));
  stat('Critical hits', Math.round(critChance() * 100) + '%'); stat('Spell power', '+' + Math.round(spellPower() * 100) + '%');

  // bag
  const grid = $('bagGrid'); grid.replaceChildren();
  const ids = Object.keys(state.inventory).sort((x, y) => (ITEMS[x].type === 'consumable' ? 0 : 1) - (ITEMS[y].type === 'consumable' ? 0 : 1) || ITEMS[x].name.localeCompare(ITEMS[y].name));
  if (selected && !ids.includes(selected)) selected = null;
  for (const id of ids) {
    const it = ITEMS[id];
    const cell = el('div', 'cell' + (id === selected ? ' sel' : ''), it.icon);
    cell.id = 'item_' + id;
    cell.style.borderColor = RARITY_COLOR[rarityOf(id)];
    cell.title = it.name;
    if (state.inventory[id] > 1) cell.append(el('span', 'n', String(state.inventory[id])));
    cell.onclick = () => { selected = id; renderBag(); };
    cell.ondblclick = () => act(id);
    grid.append(cell);
  }
  if (!ids.length) grid.append(el('div', 'itype', 'Your bag is empty.'));

  // selected item
  const info = $('itemInfo'); info.replaceChildren();
  if (!selected) { info.append(el('div', 'itype', 'Click an item to see it. Double-click to equip or use.')); return; }
  const it = ITEMS[selected];
  const name = el('div', 'iname', it.name); name.style.color = RARITY_COLOR[rarityOf(selected)];
  info.append(name, el('div', 'itype', `${rarityOf(selected)} · ${typeLine(it)}`));
  const worn = it.type !== 'consumable' ? state.equipped[it.type] : undefined;
  info.append(...statLines(it, worn ? ITEMS[worn] : undefined));
  if (worn) info.append(el('div', 'itype', `Instead of: ${ITEMS[worn].name}`));
  const b = el('button', '', it.type === 'consumable' ? 'Use' : 'Equip') as HTMLButtonElement;
  b.id = 'itemAct';
  b.onclick = () => act(selected!);
  info.append(b);
}

function act(id: string): void {
  const it = ITEMS[id];
  if (it.type === 'consumable') { if (useItem(id)) renderBag(); return; }
  if (equip(id)) { dressCharacter(player.char); SFX.pickup(); }
  renderBag();
}
