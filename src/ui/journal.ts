import { QUESTS } from '../data';
import { npcById } from '../game/npcs';
import { questLine } from '../game/quests';
import { state } from '../game/state';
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
}

export function initJournal(): void {
  $('journalClose').addEventListener('click', closeJournal);
}
