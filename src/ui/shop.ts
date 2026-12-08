import { SFX } from '../audio/sfx';
import { ITEMS, SHOPS } from '../data';
import { RARITY_COLOR, rarityOf } from '../game/items';
import { writeSave } from '../game/save';
import { addItem, itemCount, removeItem, state } from '../game/state';
import { $ } from './dom';
import { statLines, typeLine } from './bag';

/** A shop window: the shop's stock on the left, the player's bag on the right. The world pauses while it is open. */

/** Shops buy at this fraction of an item's value. */
export const SELL_RATE = 0.4;
export const buyPrice = (id: string) => ITEMS[id].value;
export const sellPrice = (id: string) => Math.max(1, Math.floor(ITEMS[id].value * SELL_RATE));

let shopId: string | null = null;
let picked: { id: string; side: 'buy' | 'sell' } | null = null;
export const shopOpen = () => shopId !== null;

export function openShop(id: string): void {
  if (document.pointerLockElement) document.exitPointerLock();
  shopId = id; picked = null;
  state.paused = true;
  $('shop').classList.remove('hidden');
  renderShop();
}

export function closeShop(): void {
  shopId = null;
  state.paused = false;
  $('shop').classList.add('hidden');
  writeSave();
}

const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

export function buy(id: string): boolean {
  if (state.gold < buyPrice(id)) { SFX.nope(); return false; }
  state.gold -= buyPrice(id); addItem(id); SFX.pickup();
  return true;
}

export function sell(id: string): boolean {
  if (itemCount(id) <= 0 || ITEMS[id].type === 'quest') { SFX.nope(); return false; }
  removeItem(id); state.gold += sellPrice(id); SFX.pickup();
  return true;
}

function row(id: string, side: 'buy' | 'sell'): HTMLElement {
  const it = ITEMS[id], price = side === 'buy' ? buyPrice(id) : sellPrice(id);
  const r = el('div', 'shoprow' + (picked?.id === id && picked.side === side ? ' sel' : ''));
  r.id = `${side}_${id}`;
  r.append(el('span', 'si', it.icon));
  const n = el('span', 'sn', it.name + (side === 'sell' && itemCount(id) > 1 ? ` ×${itemCount(id)}` : ''));
  n.style.color = RARITY_COLOR[rarityOf(id)];
  r.append(n);
  const p = el('span', 'sp' + (side === 'buy' && state.gold < price ? ' poor' : ''), `${price} 🪙`);
  r.append(p);
  r.onclick = () => { picked = { id, side }; renderShop(); };
  r.ondblclick = () => { (side === 'buy' ? buy : sell)(id); renderShop(); };
  return r;
}

export function renderShop(): void {
  if (!shopId) return;
  const sh = SHOPS[shopId];
  $('shopName').textContent = sh.name;
  $('shopGreet').textContent = sh.greeting;
  $('shopGold').textContent = String(state.gold);
  const buyList = $('shopBuy'); buyList.replaceChildren(...sh.stock.map(id => row(id, 'buy')));
  const mine = Object.keys(state.inventory).filter(id => ITEMS[id].type !== 'quest' && ITEMS[id].value > 0)
    .sort((a, b) => ITEMS[a].name.localeCompare(ITEMS[b].name));
  const sellList = $('shopSell');
  sellList.replaceChildren(...mine.map(id => row(id, 'sell')));
  if (!mine.length) sellList.append(el('div', 'itype', 'Nothing to sell. Equipped items must be taken off first.'));

  const info = $('shopInfo'); info.replaceChildren();
  if (!picked || (picked.side === 'sell' && itemCount(picked.id) <= 0)) {
    info.append(el('div', 'itype', 'Click an item to see it. Double-click to buy or sell.'));
    return;
  }
  const { id, side } = picked, it = ITEMS[id];
  const name = el('div', 'iname', it.name); name.style.color = RARITY_COLOR[rarityOf(id)];
  info.append(name, el('div', 'itype', `${rarityOf(id)} · ${typeLine(it)}`), ...statLines(it));
  const b = el('button', '', side === 'buy' ? `Buy for ${buyPrice(id)} gold` : `Sell for ${sellPrice(id)} gold`) as HTMLButtonElement;
  b.id = 'shopAct';
  b.disabled = side === 'buy' && state.gold < buyPrice(id);
  b.onclick = () => { (side === 'buy' ? buy : sell)(id); renderShop(); };
  info.append(b);
}

export function initShop(): void {
  $('shopClose').addEventListener('click', closeShop);
}
