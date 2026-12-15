import { SFX } from '../audio/sfx';
import { CLASSES, ITEMS, RACES, RECIPES, SPELLS } from '../data';
import { assignSpell, learnSpell, SCHOOL_COLOR, SCHOOL_NAME, spellDamage, spellHeal } from '../game/spells';
import { removeItem } from '../game/state';
import type { Attr, EquipSlot, ItemDef } from '../data/types';
import { equip, unequip, dressCharacter } from '../game/equipment';
import { RARITY_COLOR, rarityOf, useItem } from '../game/items';
import { player } from '../game/player';
import { writeSave } from '../game/save';
import { warmth } from '../game/cold';
import { armor, ATTRS, attrs, critChance, maxHp, maxMp, spellPower, state } from '../game/state';
import { currentWeapon, twoHanded, WEAPON_KINDS, weaponDamage } from '../game/weapons';
import { $, toast } from './dom';

/** The bag and character panel (I, C or Tab). The world pauses while it is open. */

const SLOTS: [EquipSlot, string][] = [['weapon', 'Weapon'], ['offhand', 'Off hand'], ['head', 'Head'], ['armor', 'Armour'], ['trinket', 'Trinket']];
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

/** The bag's tabs, in order. Each item falls in exactly one (`category()`); "all" shows everything, sorted in tab order. */
export const BAG_TABS = [
  { id: 'all', label: 'All', icon: '🎒' },
  { id: 'weapons', label: 'Weapons', icon: '⚔️' },
  { id: 'clothes', label: 'Clothes', icon: '🛡️' },
  { id: 'trinkets', label: 'Trinkets', icon: '💍' },
  { id: 'potions', label: 'Potions', icon: '🧪' },
  { id: 'food', label: 'Food', icon: '🍲' },
  { id: 'magic', label: 'Magic', icon: '📖' },
  { id: 'materials', label: 'Materials', icon: '🪵' },
  { id: 'quest', label: 'Quest & tools', icon: '📜' },
] as const;
export type BagTab = typeof BAG_TABS[number]['id'];

/** Which tab an item belongs in. */
export function category(it: ItemDef): Exclude<BagTab, 'all'> {
  switch (it.type) {
    case 'weapon': case 'offhand': return 'weapons';
    case 'head': case 'armor': return 'clothes';
    case 'trinket': return 'trinkets';
    case 'consumable': return it.food ? 'food' : 'potions';
    case 'tome': return 'magic';
    case 'material': return 'materials';
    default: return 'quest';
  }
}

/** The open tab; kept while the game runs, so the bag reopens where you left it. */
let tab: BagTab = 'all';
export function setBagTab(t: BagTab): void { tab = t; renderBag(); }
/** Next or previous tab (arrow keys, Q / E). */
export function stepBagTab(d: number): void {
  const i = BAG_TABS.findIndex(t => t.id === tab), n = BAG_TABS.length;
  setBagTab(BAG_TABS[(i + d + n) % n].id);
}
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

export function typeLine(it: ItemDef): string {
  if (it.type === 'weapon') return `${KIND_NAME[it.kind!]} weapon · ${WEAPON_KINDS[it.kind!].attr.toUpperCase()}`;
  if (it.type === 'tome') { const sp = SPELLS[it.spell!]; return `Tome · teaches ${SCHOOL_NAME[sp.school]} magic`; }
  if (it.type === 'consumable' && it.food) return 'Food';
  return ({ consumable: 'Potion', tool: 'Tool', quest: 'Quest item', material: 'Crafting material', offhand: 'Off hand', head: 'Helmet', armor: 'Armour', trinket: 'Trinket' } as Record<string, string>)[it.type] ?? it.type;
}

export function statLines(it: ItemDef, compare?: ItemDef): HTMLElement[] {
  const lines: HTMLElement[] = [];
  const line = (text: string, diff = 0) => { const d = el('div', diff > 0 ? 'up' : diff < 0 ? 'down' : '', text); lines.push(d); };
  if (it.damage) line(`Damage ${it.damage[0]}–${it.damage[1]}`, compare?.damage ? it.damage[0] + it.damage[1] - compare.damage[0] - compare.damage[1] : 0);
  if (it.armor) line(`Armour +${it.armor}`, compare ? it.armor - (compare.armor ?? 0) : 0);
  if (it.warmth) line(`Warmth +${it.warmth}`, compare ? it.warmth - (compare.warmth ?? 0) : 0);
  if (it.warm) line(`Keeps the cold off for ${Math.round(it.warm / 60)} minutes`, 0);
  if (it.spellPower) line(`Spell power +${Math.round(it.spellPower * 100)}%`);
  for (const [a, v] of Object.entries(it.bonus ?? {})) line(`${ATTR_INFO[a as Attr][0]} ${v > 0 ? '+' : ''}${v}`, v);
  if (it.type === 'tome') { const sp = SPELLS[it.spell!]; line(`Teaches ${sp.name}: ${sp.desc}`); if (state.spells.includes(it.spell!)) line('You already know this spell.', -1); }
  if (it.heal) line(`Restores ${it.heal} health`);
  if (it.mana) line(`Restores ${it.mana} mana`);
  if (it.type === 'weapon' && twoHanded(it)) line('Needs both hands');
  if (it.desc && !it.heal && !it.mana) lines.push(el('div', 'itype', it.desc));
  if (it.value > 0 && it.type !== 'quest') lines.push(el('div', 'itype', `Worth ${it.value} gold`));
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
  stat(kind.label + ' damage', String(Math.round(weaponDamage()))); stat('Armour', String(armor())); stat('Warmth', String(warmth()));
  stat('Critical hits', Math.round(critChance() * 100) + '%'); stat('Spell power', '+' + Math.round(spellPower() * 100) + '%');

  // bag: tabs, then the items of the open tab
  const rank = (id: string) => BAG_TABS.findIndex(t => t.id === category(ITEMS[id]));
  const all = Object.keys(state.inventory).sort((x, y) => rank(x) - rank(y) || ITEMS[x].name.localeCompare(ITEMS[y].name));
  const count = (t: BagTab) => (t === 'all' ? all.length : all.filter(id => category(ITEMS[id]) === t).length);
  const tabs = $('bagTabs'); tabs.replaceChildren();
  for (const t of BAG_TABS) {
    const n = count(t.id);
    const b = el('button', 'btab' + (t.id === tab ? ' on' : '') + (n || t.id === 'all' ? '' : ' none')) as HTMLButtonElement;
    b.id = 'tab_' + t.id; b.title = t.label;
    b.append(el('span', 'ti', t.icon), el('span', 'tl', t.label), el('span', 'tn', String(n)));
    b.onclick = () => { SFX.pickup(); setBagTab(t.id); };
    tabs.append(b);
  }
  const ids = tab === 'all' ? all : all.filter(id => category(ITEMS[id]) === tab);
  if (selected && !ids.includes(selected)) selected = null;
  const grid = $('bagGrid'); grid.replaceChildren();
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
  if (!ids.length) grid.append(el('div', 'itype', tab === 'all' ? 'Your bag is empty.' : `No ${BAG_TABS.find(t => t.id === tab)!.label.toLowerCase()} in your bag.`));

  renderSpells();

  // selected item
  const info = $('itemInfo'); info.replaceChildren();
  if (!selected) { info.append(el('div', 'itype', 'Click an item to see it. Double-click to equip or use. Left and right arrows switch tabs.')); return; }
  const it = ITEMS[selected];
  const name = el('div', 'iname', it.name); name.style.color = RARITY_COLOR[rarityOf(selected)];
  info.append(name, el('div', 'itype', `${rarityOf(selected)} · ${typeLine(it)}`));
  const worn = it.type !== 'consumable' && it.type !== 'tome' && it.type !== 'quest' && it.type !== 'material' && it.type !== 'tool' ? state.equipped[it.type] : undefined;
  info.append(...statLines(it, worn ? ITEMS[worn] : undefined));
  if (worn) info.append(el('div', 'itype', `Instead of: ${ITEMS[worn].name}`));
  const b = el('button', '', it.type === 'consumable' ? (it.food ? 'Eat' : 'Use') : it.type === 'tome' ? 'Read' : 'Equip') as HTMLButtonElement;
  b.id = 'itemAct';
  b.onclick = () => act(selected!);
  if (it.type === 'material') {
    const cook = Object.values(RECIPES.recipes).some(r => r.station === 'cooking' && r.needs[selected!]);
    info.append(el('div', 'itype', cook ? 'Cook it at a campfire, in Tilda\'s kitchen or at Tamsin\'s by the lake.' : 'Used for crafting. Brann smiths; Ada and Iselde brew potions.'));
  } else if (it.type === 'tool') info.append(el('div', 'itype', it.desc ?? ''));
  else if (it.type !== 'quest') info.append(b);
}

function act(id: string): void {
  const it = ITEMS[id];
  if (it.type === 'tome') {
    if (learnSpell(it.spell!)) { removeItem(id); SFX.level(); toast('New spell', `${SPELLS[it.spell!].name}: ${SPELLS[it.spell!].desc}`, 3); }
    else SFX.nope();
    renderBag(); return;
  }
  if (it.type === 'consumable') { if (useItem(id)) renderBag(); return; }
  if (equip(id)) { dressCharacter(player.char); SFX.pickup(); }
  renderBag();
}

function renderSpells(): void {
  const list = $('spellList'); list.replaceChildren();
  if (!state.spells.length) list.append(el('div', 'itype', 'You know no spells yet. Tomes teach them.'));
  for (const id of state.spells) {
    const sp = SPELLS[id];
    const row = el('div', 'spellrow');
    row.append(el('span', 'si', sp.icon));
    const n = el('div', 'sn', sp.name);
    const amount = sp.damage ? `${Math.round(spellDamage(sp))} damage` : sp.heal ? `heals ${Math.round(spellHeal(sp))}` : `${sp.duration}s`;
    const small = el('small', '', `${SCHOOL_NAME[sp.school]} · ${sp.mana} mana · ${amount} · ${sp.desc}`);
    small.style.color = SCHOOL_COLOR[sp.school];
    n.append(small);
    row.append(n);
    const keys = el('div', 'keys');
    for (let i = 0; i < 4; i++) {
      const b = el('button', state.spellBar[i] === id ? 'on' : '', String(i + 1)) as HTMLButtonElement;
      b.id = `bind_${id}_${i}`;
      b.onclick = () => { assignSpell(id, i); SFX.pickup(); renderBag(); };
      keys.append(b);
    }
    row.append(keys);
    list.append(row);
  }
}
