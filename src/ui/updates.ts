import updates from '../data/updates.json';
import { state } from '../game/state';
import { $ } from './dom';

/**
 * The update log: a wooden-log window listing what changed in each version (data/updates.json, newest first).
 * It opens by itself on the title screen the first time a new update is seen, and from the title's "Update log" button.
 */

interface Update { version: string; title: string; intro?: string; sections: { heading: string; items: string[] }[] }
const UPDATES = updates as Update[];
const SEEN_KEY = 'emberwild-update-seen';
let page = 0, open = false;
export const updatesOpen = () => open;

/** Plain text with **bold** marks, made safe for the page. */
const rich = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

function render(): void {
  const u = UPDATES[page];
  $('updNum').textContent = `Update ${u.version}`;
  $('updTitle').textContent = u.title;
  const body = $('updBody');
  body.innerHTML = (u.intro ? `<p class="uintro">${rich(u.intro)}</p>` : '') +
    u.sections.map(s => `<h4>${rich(s.heading)}</h4><ul>${s.items.map(i => `<li>${rich(i)}</li>`).join('')}</ul>`).join('');
  body.scrollTop = 0;
  ($('updOlder') as HTMLButtonElement).disabled = page >= UPDATES.length - 1;
  ($('updNewer') as HTMLButtonElement).disabled = page <= 0;
  for (const id of ['updOlder', 'updNewer']) $(id).classList.toggle('hidden', UPDATES.length < 2);
  $('updPage').textContent = UPDATES.length > 1 ? `${page + 1} of ${UPDATES.length}` : '';
}

export function openUpdates(): void {
  if (!UPDATES.length) return;
  if (document.pointerLockElement) document.exitPointerLock();
  page = 0; open = true;
  if (state.started) state.paused = true;
  $('updates').classList.remove('hidden');
  render();
}

export function closeUpdates(): void {
  open = false;
  if (state.started) state.paused = false;
  $('updates').classList.add('hidden');
  try { localStorage.setItem(SEEN_KEY, UPDATES[0].version); } catch { /* storage unavailable */ }
}

export function initUpdates(): void {
  $('updClose').addEventListener('click', closeUpdates);
  $('updOlder').addEventListener('click', () => { page = Math.min(UPDATES.length - 1, page + 1); render(); });
  $('updNewer').addEventListener('click', () => { page = Math.max(0, page - 1); render(); });
  $('btnUpdates').addEventListener('click', openUpdates);
  $('btnUpdates').textContent = `Update log · ${UPDATES[0]?.version ?? ''}`;
  addEventListener('keydown', e => { if (open && e.code === 'Escape') { e.stopImmediatePropagation(); closeUpdates(); } }, true);
  let seen: string | null = null;
  try { seen = localStorage.getItem(SEEN_KEY); } catch { /* storage unavailable */ }
  if (UPDATES.length && seen !== UPDATES[0].version) openUpdates();
}
