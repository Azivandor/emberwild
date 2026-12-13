import { QUESTS, TREASURE } from '../data';
import { npcById } from '../game/npcs';
import { questLine } from '../game/quests';
import { state } from '../game/state';
import { foundPages, setPages } from '../game/treasure';
import { $ } from './dom';

/** The quest journal (L): every quest taken, active ones first, with what to do next. The world pauses while it is open. */

export const journalOpen = () => !$('journal').classList.contains('hidden');

export function openJournal(): void {
  if (state.dialog) return;
  if (document.pointerLockElement) document.exitPointerLock();
  state.paused = true;
  $('journal').classList.remove('hidden');
  renderJournal();
}

export function closeJournal(): void {
  state.paused = false;
  $('journal').classList.add('hidden');
}

export const toggleJournal = () => (journalOpen() ? closeJournal() : openJournal());

const el = (tag: string, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

export function renderJournal(): void {
  const list = $('journalList'); list.replaceChildren();
  const ids = Object.keys(state.quests);
  const open = ids.filter(id => state.quests[id].status !== 'done');
  const done = ids.filter(id => state.quests[id].status === 'done');
  const section = (title: string, qs: string[], finished: boolean) => {
    list.append(el('h4', '', title));
    if (!qs.length) list.append(el('div', 'itype', finished ? 'None yet.' : 'Nothing to do. Talk to the people of Ashvale.'));
    for (const id of qs) {
      const q = QUESTS.quests[id];
      const row = el('div', 'jq' + (finished ? ' done' : ''));
      row.id = 'jq_' + id;
      const head = el('div', 'jt', q.title);
      head.append(el('span', 'jk', q.main ? 'Main quest' : 'Side quest'));
      row.append(head);
      if (!finished) row.append(el('div', 'jx', questLine(id)));
      else row.append(el('div', 'jx', `Given by ${npcById(q.giver).def.name}.`));
      list.append(row);
    }
  };
  section('Active', open.sort((a, b) => Number(!!QUESTS.quests[b].main) - Number(!!QUESTS.quests[a].main)), false);
  section('Completed', done, true);

  // Lore: each set of pages (the Ember Chronicle, Keeper Halden's diary), the pages found so far open to their text.
  // A set shows once one of its pages is found; the Chronicle always shows, with a hint while it is empty.
  const chests = Object.keys(TREASURE.chests), opened = chests.filter(id => state.found.includes(id)).length;
  for (const [set, ps] of Object.entries(TREASURE.pageSets)) {
    const pages = foundPages(set), all = setPages(set).length;
    if (!pages.length && set !== 'chronicle') continue;
    list.append(el('h4', '', `Lore: ${ps.name} (${pages.length} of ${all} pages)`));
    if (!pages.length) list.append(el('div', 'itype', 'No pages yet. Look for a lectern with a glowing page on it.'));
    for (const id of pages) {
      const p = TREASURE.pages[id];
      const d = el('details', 'jq lore') as HTMLDetailsElement;
      d.append(el('summary', 'jt', p.title));
      for (const line of p.text) d.append(el('p', 'jx', line));
      list.append(d);
    }
  }
  list.append(el('div', 'itype jchests', `Chests opened: ${opened} of ${chests.length}. Some are hidden far from any road.`));
}

export function initJournal(): void {
  $('journalClose').addEventListener('click', closeJournal);
}
