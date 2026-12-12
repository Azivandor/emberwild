import { CLASSES, ITEMS, RACES, SPELLS } from '../data';
import type { Attr, Attrs, EquipSlot } from '../data/types';

export interface QuestProgress { status: 'active' | 'ready' | 'done'; progress: number }
/** A horse you own or could tame. Stats are 1 to 5 stars; temper 1 (calm) to 5 (wild). */
export interface HorseRec { id: string; name: string; coat: string; speed: number; stamina: number; jump: number; temper: number; stable: string | null }
/** Horse races on one course: best time in seconds (0 = never finished) and number of wins. */
export interface CourseRecord { best: number; wins: number }
export interface DialogState { speaker: string; lines: string[]; i: number; onEnd?: () => void; choices?: { label: string; act: () => void }[] }

/** Everything about the current playthrough. What gets saved is chosen in save.ts. */
export const state = {
  started: false,
  /** True while a menu (inventory, character creation) is open: the world stands still. */
  paused: false,
  name: 'Wanderer',
  race: 'human',
  cls: 'warrior',
  /** Attribute points the player has spent, on top of race and class. */
  attrs: { str: 0, dex: 0, int: 0, vit: 0 } as Attrs,
  attrPoints: 0,
  equipped: {} as Partial<Record<EquipSlot, string>>,
  /** Spells the player knows, and which sit on the spell bar (keys 1-4). */
  spells: [] as string[],
  spellBar: [null, null, null, null] as (string | null)[],
  /** Active buffs: spell id -> seconds left. Not saved. */
  buffs: {} as Record<string, number>,
  time: 0,
  level: 1,
  xp: 0,
  gold: 0,
  hp: 100,
  mp: 50,
  inventory: {} as Record<string, number>,
  quests: {} as Record<string, QuestProgress>,
  /** Unique enemies (bosses) that stay dead once killed. */
  killedUniques: [] as string[],
  /** Places the player has been near (shown on the world map; towns among them can be travelled to). */
  discovered: [] as string[],
  /** Chests opened and pages read. */
  found: [] as string[],
  /** Pieces the player has built (game/building.ts). */
  builds: [] as { p: string; x: number; z: number; r: number }[],
  /** Horses kept at stables, and the id of the one out with you (or null). */
  horses: [] as HorseRec[],
  horse: null as string | null,
  courses: {} as Record<string, CourseRecord>,
  dialog: null as DialogState | null,
  /** Interior the player is in (see world/interiors.ts), or null outdoors. Not saved. */
  indoors: null as string | null,
  shake: 0,
};

export const ATTRS: Attr[] = ['str', 'dex', 'int', 'vit'];
export const POINTS_PER_LEVEL = 3;

/** Final attributes: race + class + spent points + equipment. */
export function attrs(): Attrs {
  const r = RACES[state.race].stats, c = CLASSES[state.cls].bonus;
  const out = {} as Attrs;
  for (const a of ATTRS) out[a] = r[a] + (c[a] ?? 0) + state.attrs[a];
  for (const id of Object.values(state.equipped)) if (id) for (const [a, v] of Object.entries(ITEMS[id].bonus ?? {})) out[a as Attr] += v;
  return out;
}

export const maxHp = () => 60 + attrs().vit * 8 + (state.level - 1) * 10;
export const maxMp = () => 20 + attrs().int * 6 + (state.level - 1) * 4;
export function armor(): number {
  let a = RACES[state.race].armor ?? 0;
  for (const id of Object.values(state.equipped)) if (id) a += ITEMS[id].armor ?? 0;
  for (const [id, t] of Object.entries(state.buffs)) if (t > 0) a += SPELLS[id].armor ?? 0;
  return a;
}
/** Share of incoming damage that gets through armour. */
export const damageTaken = () => 40 / (40 + armor());
export const critChance = () => 0.04 + attrs().dex * 0.01;
export function spellPower(): number {
  let p = attrs().int * 0.05;
  for (const id of Object.values(state.equipped)) if (id) p += ITEMS[id].spellPower ?? 0;
  return p;
}
export const xpNeed = () => Math.round(60 * Math.pow(state.level, 1.45));

export const itemCount = (id: string) => state.inventory[id] ?? 0;
export function addItem(id: string, n = 1): void { state.inventory[id] = itemCount(id) + n; }
export function removeItem(id: string, n = 1): boolean {
  if (itemCount(id) < n) return false;
  state.inventory[id] -= n;
  if (!state.inventory[id]) delete state.inventory[id];
  return true;
}
