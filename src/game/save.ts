import { CLASSES } from '../data';
import type { Attrs, EquipSlot } from '../data/types';
import { POINTS_PER_LEVEL, state, type CourseRecord, type HorseRec, type QuestProgress } from './state';

/**
 * Versioned saves. When the save format changes:
 *   1. bump SAVE_VERSION
 *   2. add a migration from the previous version to MIGRATIONS
 * Old saves are then upgraded step by step when loaded, so players never lose progress.
 */
export const SAVE_VERSION = 10;
const KEY = 'emberwild-save';
const LEGACY_KEY = 'emberwild-save-v1'; // the v0.1 prototype stored saves here, without a version field

export interface SaveData {
  version: number;
  level: number;
  xp: number;
  gold: number;
  inventory: Record<string, number>;
  quests: Record<string, QuestProgress>;
  killedUniques: string[];
  name: string;
  race: string;
  cls: string;
  attrs: Attrs;
  attrPoints: number;
  equipped: Partial<Record<EquipSlot, string>>;
  spells: string[];
  spellBar: (string | null)[];
  discovered: string[];
  /** Chests opened and pages read (treasure.json ids). */
  found: string[];
  /** Pieces built (building.json ids on the 4 m grid). */
  builds: { p: string; x: number; z: number; r: number }[];
  /** Horses kept at stables, and which one is out with you. */
  horses: HorseRec[];
  horse: string | null;
  /** Horse races: best time (seconds) and wins per course (courses.json ids). */
  courses: Record<string, CourseRecord>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnySave = any;

const MIGRATIONS: Record<number, (s: AnySave) => AnySave> = {
  // v1 (prototype): { level, xp, gold, potions, stage 0-4, progress, ready }
  1: s => {
    const chain = ['call_for_aid', 'goblin_trouble', 'hungry_wood', 'troll_king'];
    const quests: Record<string, QuestProgress> = {};
    const stage: number = s.stage ?? 0;
    chain.forEach((id, i) => {
      if (i < stage) quests[id] = { status: 'done', progress: 0 };
      else if (i === stage) quests[id] = { status: s.ready ? 'ready' : 'active', progress: s.progress ?? 0 };
    });
    // In v1 the intro (stage 0) was the talk step and stage 1 started at the goblin quest.
    if (stage >= 1) quests.call_for_aid = { status: 'done', progress: 0 };
    const trollDead = stage >= 4 || (stage === 3 && s.ready);
    return {
      version: 2, level: s.level ?? 1, xp: s.xp ?? 0, gold: s.gold ?? 0,
      inventory: s.potions ? { potion: s.potions } : {},
      quests, killedUniques: trollDead ? ['grukk'] : [],
    };
  },
  // v2 (v0.2-v0.3): no character creation yet. Everyone was a human knight with a sword; their level-ups become points to spend.
  2: s => ({
    ...s, version: 3, name: 'Wanderer', race: 'human', cls: 'warrior',
    attrs: { str: 0, dex: 0, int: 0, vit: 0 }, attrPoints: ((s.level ?? 1) - 1) * POINTS_PER_LEVEL,
    equipped: { weapon: 'iron_sword', offhand: 'round_shield', armor: 'padded_tunic' },
  }),
  // v3 (v0.4): everyone cast fireball; now spells are learned. Keep fireball and add the class's starting spells.
  3: s => {
    const spells: string[] = CLASSES[s.cls]?.spells ?? ['fireball'];
    return { ...s, version: 4, spells: [...spells], spellBar: [0, 1, 2, 3].map(i => spells[i] ?? null) };
  },
  // v5 added a head slot; class hats used to be part of the body model, so give them back as items
  4: s => {
    const hat = CLASSES[s.cls]?.equip.head;
    return { ...s, version: 5, equipped: hat && !s.equipped.head ? { ...s.equipped, head: hat } : s.equipped };
  },
  // v6 added the world map (discovered places) and continued the main story after Grukk
  5: s => {
    const quests = { ...s.quests };
    const discovered = ['village'];
    if (quests.troll_king) discovered.push('ruins');
    if (quests.troll_king?.status === 'done' && !quests.road_to_fernhold) quests.road_to_fernhold = { status: 'active', progress: 0 };
    return { ...s, version: 6, quests, discovered };
  },
  // v7 added treasure: chests and lore pages found
  6: s => ({ ...s, version: 7, found: [] }),
  // v8 added building
  7: s => ({ ...s, version: 8, builds: [] }),
  // v9 added horses
  8: s => ({ ...s, version: 9, horses: [], horse: null }),
  // v10 added horse race records
  9: s => ({ ...s, version: 10, courses: {} }),
};

function migrate(s: AnySave): SaveData {
  let v: number = s.version ?? 1;
  while (v < SAVE_VERSION) {
    const m = MIGRATIONS[v];
    if (!m) throw new Error(`No save migration from version ${v}`);
    s = m(s); v = s.version;
  }
  return s as SaveData;
}

function read(key: string): AnySave | null {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; } catch { return null; }
}

export function loadSave(): SaveData | null {
  const s = read(KEY) ?? read(LEGACY_KEY);
  if (!s) return null;
  try { return migrate(s); } catch (e) { console.warn('Could not load save', e); return null; }
}

export const hasSave = () => loadSave() !== null;

export function writeSave(): void {
  if (!state.started) return;
  const data: SaveData = {
    version: SAVE_VERSION, level: state.level, xp: state.xp, gold: state.gold,
    inventory: state.inventory, quests: state.quests, killedUniques: state.killedUniques,
    name: state.name, race: state.race, cls: state.cls, attrs: state.attrs, attrPoints: state.attrPoints, equipped: state.equipped,
    spells: state.spells, spellBar: state.spellBar, discovered: state.discovered, found: state.found, builds: state.builds,
    horses: state.horses, horse: state.horse, courses: state.courses,
  };
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    localStorage.removeItem(LEGACY_KEY);
  } catch { /* storage full or unavailable: keep playing */ }
}

export function clearSave(): void {
  try { localStorage.removeItem(KEY); localStorage.removeItem(LEGACY_KEY); } catch { /* ignore */ }
}

export function applySave(s: SaveData): void {
  Object.assign(state, {
    level: s.level, xp: s.xp, gold: s.gold,
    inventory: { ...s.inventory }, quests: structuredClone(s.quests), killedUniques: [...s.killedUniques],
    name: s.name, race: s.race, cls: s.cls, attrs: { ...s.attrs }, attrPoints: s.attrPoints, equipped: { ...s.equipped },
    spells: [...s.spells], spellBar: [...s.spellBar], buffs: {}, discovered: [...s.discovered], found: [...s.found], builds: s.builds.map(b => ({ ...b })),
    horses: s.horses.map(h => ({ ...h })), horse: s.horse, courses: structuredClone(s.courses),
  });
}
