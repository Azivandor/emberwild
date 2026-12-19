/**
 * Limited-time festivals. Content with `"event": "<id>"` (places, spawns, NPCs, quests) exists only while that
 * festival is on, judged once at start-up by the player's own calendar (local dates, both ends included).
 * Add `?festival=on` or `?festival=off` to the page address to force every festival on or off (tests use this).
 */
export const FESTIVALS: Record<string, { name: string; start: string; end: string }> = {
  winter2026: { name: 'The Frostfair', start: '2026-12-01', end: '2027-01-01' },
};

const pad = (n: number) => String(n).padStart(2, '0');
export const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Is festival `id` on for the local date `date` (YYYY-MM-DD)? */
export function festivalOnDate(id: string, date: string): boolean {
  const f = FESTIVALS[id];
  return !!f && date >= f.start && date <= f.end;
}

const force = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('festival') : null;
const today = localDate(new Date());
const on: Record<string, boolean> = {};
for (const id of Object.keys(FESTIVALS)) on[id] = force === 'on' ? true : force === 'off' ? false : festivalOnDate(id, today);

/** Content tagged with festival `id` is live (no tag: always). */
export const eventOn = (id?: string): boolean => !id || !!on[id];
