import placesJson from './places.json';
import enemiesJson from './enemies.json';
import spawnsJson from './spawns.json';
import npcsJson from './npcs.json';
import itemsJson from './items.json';
import questsJson from './quests.json';
import modelsJson from './models.json';
import racesJson from './races.json';
import classesJson from './classes.json';
import lootJson from './loot.json';
import spellsJson from './spells.json';
import shopsJson from './shops.json';
import roadsJson from './roads.json';
import riversJson from './rivers.json';
import treasureJson from './treasure.json';
import recipesJson from './recipes.json';
import gatheringJson from './gathering.json';
import fishingJson from './fishing.json';
import buildingJson from './building.json';
import horsesJson from './horses.json';
import coursesJson from './courses.json';
import { eventOn } from './events';
import type { SpellDef, ClassDef, CoursesFile, EnemyDef, FishingFile, GatheringFile, HorsesFile, ItemDef, PieceDef, LootTable, RecipeFile, ModelDef, NpcDef, PlaceDef, QuestFile, RaceDef, RiverDef, RoadDef, ShopDef, SpawnDef, TreasureFile } from './types';

export const PLACES = placesJson as Record<string, PlaceDef>;
export const ENEMIES = enemiesJson as unknown as Record<string, EnemyDef>;
export const SPAWNS = spawnsJson as SpawnDef[];
/** Ids of the rooms built in world/interiors.ts (DEFS there), for checking `room` references in the data. */
export const ROOM_IDS = ['tavern', 'smithy', 'store', 'inn', 'keep', 'barrow', 'lodge', 'grotto', 'mine', 'deepmine', 'spire', 'spirestair', 'spirecrown', 'chapel', 'hut', 'rootdeep'];
export const NPCS = npcsJson as Record<string, NpcDef>;
// festival places and monsters (data/events.ts) are left out entirely while their festival is off
/** Every place in places.json, including those of events that are off (quests of those events may name them). */
const ALL_PLACES = new Set(Object.keys(PLACES));
for (const [k, p] of Object.entries(PLACES)) if (!eventOn(p.event)) delete PLACES[k];
for (let i = SPAWNS.length - 1; i >= 0; i--) if (!eventOn(SPAWNS[i].event)) SPAWNS.splice(i, 1);
export const ITEMS = itemsJson as unknown as Record<string, ItemDef>;
export const QUESTS = questsJson as unknown as QuestFile;
export const MODELS = modelsJson as Record<string, ModelDef>;
export const RACES = racesJson as unknown as Record<string, RaceDef>;
export const CLASSES = classesJson as unknown as Record<string, ClassDef>;
export const LOOT = lootJson as Record<string, LootTable>;
export const SPELLS = spellsJson as unknown as Record<string, SpellDef>;
export const SHOPS = shopsJson as Record<string, ShopDef>;
export const ROADS = roadsJson as RoadDef[];
export const RIVERS = riversJson as RiverDef[];
export const TREASURE = treasureJson as unknown as TreasureFile;
export const RECIPES = recipesJson as unknown as RecipeFile;
export const GATHERING = gatheringJson as unknown as GatheringFile;
export const FISHING = fishingJson as unknown as FishingFile;
export const HORSES = horsesJson as unknown as HorsesFile;
export const COURSES = coursesJson as unknown as CoursesFile;
export const PIECES = (buildingJson as unknown as { pieces: Record<string, PieceDef> }).pieces;

/** Model files that hold equipment meshes (all are preloaded). */
/** Model files that items borrow meshes from; loaded at start-up. */
export const ITEM_FILES = [...new Set(Object.values(ITEMS).flatMap(it => [it.model?.file, it.look?.file]).filter((f): f is string => !!f))];

/** Throws early, with a clear message, if the content files reference things that do not exist. */
export function validateData(): void {
  const errors: string[] = [];
  for (const r of ROADS) for (const k of [r.from, r.to]) if (!PLACES[k]) errors.push(`roads: unknown place "${k}"`);
  for (const [id, c] of Object.entries(TREASURE.chests)) if (!LOOT[c.loot]) errors.push(`treasure.${id}: unknown loot table "${c.loot}"`);
  for (const [k, ps] of Object.entries(TREASURE.pageSets)) if (!ITEMS[ps.item]) errors.push(`treasure.pageSets.${k}: unknown item "${ps.item}"`);
  for (const [id, pg] of Object.entries(TREASURE.pages)) if (!TREASURE.pageSets[pg.set ?? 'chronicle']) errors.push(`treasure.pages.${id}: unknown set "${pg.set}"`);
  for (const s of [...Object.values(TREASURE.chests), ...Object.values(TREASURE.pages), ...SPAWNS])
    if (s.room && !ROOM_IDS.includes(s.room)) errors.push(`unknown room "${s.room}"`);
  for (const s of SPAWNS) {
    if (!ENEMIES[s.enemy]) errors.push(`spawns: unknown enemy "${s.enemy}"`);
    if (s.place && !PLACES[s.place]) errors.push(`spawns: unknown place "${s.place}"`);
  }
  for (const [id, m] of Object.entries(MODELS)) if (!m.file === !m.proc) errors.push(`models.${id}: give either "file" or "proc"`);
  for (const [id, e] of Object.entries(ENEMIES)) if (!MODELS[e.model]) errors.push(`enemies.${id}: unknown model "${e.model}"`);
  for (const [id, n] of Object.entries(NPCS)) if (!MODELS[n.model]) errors.push(`npcs.${id}: unknown model "${n.model}"`);
  for (const [id, e] of Object.entries(ENEMIES)) if (e.loot && !LOOT[e.loot]) errors.push(`enemies.${id}: unknown loot table "${e.loot}"`);
  for (const [id, e] of Object.entries(ENEMIES)) if (e.summon && !ENEMIES[e.summon.enemy]) errors.push(`enemies.${id}: unknown summon "${e.summon.enemy}"`);
  for (const [id, t] of Object.entries(LOOT)) {
    for (const it of [...t.entries.map(e => e.item), ...(t.guaranteed ?? [])]) if (!ITEMS[it]) errors.push(`loot.${id}: unknown item "${it}"`);
  }
  for (const [id, it] of Object.entries(ITEMS)) {
    if (it.type === 'tome' && !SPELLS[it.spell ?? '']) errors.push(`items.${id}: tome teaches unknown spell "${it.spell}"`);
    if (it.type === 'weapon' && (!it.kind || !it.damage)) errors.push(`items.${id}: weapons need kind and damage`);
    for (const f of [it.model?.file, it.look?.file]) if (f && !f.startsWith('kaykit/')) errors.push(`items.${id}: "${f}" is not a KayKit model`);
    if (it.look && it.type !== 'armor') errors.push(`items.${id}: only armour can have a look`);
  }
  for (const [id, c] of Object.entries(CLASSES)) {
    if (!MODELS[c.model]) errors.push(`classes.${id}: unknown model "${c.model}"`);
    for (const [slot, it] of Object.entries(c.equip)) if (ITEMS[it]?.type !== slot) errors.push(`classes.${id}: "${it}" is not a ${slot}`);
    for (const it of Object.keys(c.items)) if (!ITEMS[it]) errors.push(`classes.${id}: unknown item "${it}"`);
    for (const sp of c.spells) if (!SPELLS[sp]) errors.push(`classes.${id}: unknown spell "${sp}"`);
  }
  for (const [id, sh] of Object.entries(SHOPS)) for (const it of sh.stock) if (!ITEMS[it]) errors.push(`shops.${id}: unknown item "${it}"`);
  for (const [id, n] of Object.entries(NPCS)) {
    if (n.room && !ROOM_IDS.includes(n.room)) errors.push(`npcs.${id}: unknown room "${n.room}"`);
    for (const m of n.menu ?? []) {
      if (m.shop && !SHOPS[m.shop]) errors.push(`npcs.${id}: unknown shop "${m.shop}"`);
      if (m.stable && !Object.values(PLACES).some(p => p.kind === 'stable')) errors.push(`npcs.${id}: a stable option needs a place of kind "stable"`);
      if (m.race && !Object.values(COURSES.courses).length) errors.push(`npcs.${id}: a race option needs a course in courses.json`);
      if (m.craft && !RECIPES.stations[m.craft]) errors.push(`npcs.${id}: unknown crafting station "${m.craft}"`);
      if (m.quest && QUESTS.quests[m.quest]?.giver !== id) errors.push(`npcs.${id}: "${m.quest}" is not one of their quests`);
    }
  }
  for (const id of QUESTS.start) if (!QUESTS.quests[id]) errors.push(`quests.start: unknown quest "${id}"`);
  for (const id of Object.keys(QUESTS.newGameItems)) if (!ITEMS[id]) errors.push(`quests.newGameItems: unknown item "${id}"`);
  for (const [id, q] of Object.entries(QUESTS.quests)) {
    if (!NPCS[q.giver]) errors.push(`quests.${id}: unknown giver "${q.giver}"`);
    if (q.next && !QUESTS.quests[q.next]) errors.push(`quests.${id}: unknown next quest "${q.next}"`);
    if (q.objective.type === 'collect' && (!ITEMS[q.objective.item] || (q.objective.enemy && !ENEMIES[q.objective.enemy]))) errors.push(`quests.${id}: bad collect objective`);
    if (q.after && !QUESTS.quests[q.after]) errors.push(`quests.${id}: unknown "after" quest "${q.after}"`);
    if (q.side && !NPCS[q.giver]?.menu?.some(m => m.quest === id)) errors.push(`quests.${id}: side quest not offered in ${q.giver}'s menu`);
    if (q.objective.type === 'kill' && !ENEMIES[q.objective.enemy]) errors.push(`quests.${id}: unknown enemy "${q.objective.enemy}"`);
    if (q.objective.type === 'talk' && !NPCS[q.objective.npc]) errors.push(`quests.${id}: unknown npc "${q.objective.npc}"`);
    if (q.objective.type === 'visit' && !ALL_PLACES.has(q.objective.place)) errors.push(`quests.${id}: unknown place "${q.objective.place}"`);
    if (q.objective.type === 'light' && q.objective.count > Object.keys(TREASURE.lanterns ?? {}).length) errors.push(`quests.${id}: more lanterns than there are`);
    if (q.objective.type === 'visit' && !q.speaker) errors.push(`quests.${id}: a visit quest needs a speaker`);
    if (q.objective.type === 'visit' && q.objective.take && !ITEMS[q.objective.take]) errors.push(`quests.${id}: unknown item "${q.objective.take}"`);
    for (const p of q.marker?.places ?? []) if (!ALL_PLACES.has(p)) errors.push(`quests.${id}: unknown marker place "${p}"`);
    for (const it of Object.keys(q.reward?.items ?? {})) if (!ITEMS[it]) errors.push(`quests.${id}: unknown reward item "${it}"`);
  }
  for (const [id, r] of Object.entries(RECIPES.recipes)) {
    if (!ITEMS[id]) errors.push(`recipes.${id}: unknown item`);
    if (!RECIPES.stations[r.station]) errors.push(`recipes.${id}: unknown station "${r.station}"`);
    for (const it of Object.keys(r.needs)) if (!ITEMS[it]) errors.push(`recipes.${id}: needs unknown item "${it}"`);
  }
  for (const id of Object.keys(FISHING.fish)) if (!ITEMS[id]) errors.push(`fishing: unknown fish item "${id}"`);
  for (const [id, n] of Object.entries(GATHERING.nodes)) if (!ITEMS[n.item]) errors.push(`gathering.${id}: unknown item "${n.item}"`);
  for (const [id, p] of Object.entries(PIECES)) for (const it of Object.keys(p.cost)) if (!ITEMS[it]) errors.push(`building.${id}: costs unknown item "${it}"`);
  for (const c of HORSES.bought) if (!HORSES.coats[c]) errors.push(`horses.bought: unknown coat "${c}"`);
  for (const h of HORSES.herds) for (const c of h.coats ?? []) if (!HORSES.coats[c]) errors.push(`horses.herds: unknown coat "${c}"`);
  if (HORSES.starWeights.length !== 5) errors.push('horses.starWeights: give 5 weights');
  for (const m of COURSES.rivalModels) if (MODELS[m]?.profile !== 'kaykit') errors.push(`courses.rivalModels: "${m}" is not a KayKit model (riders need the sitting pose)`);
  for (const [id, c] of Object.entries(COURSES.courses)) {
    if (PLACES[c.stable]?.kind !== 'stable') errors.push(`courses.${id}: "${c.stable}" is not a stable`);
    if (ITEMS[c.trophy]?.type !== 'trinket') errors.push(`courses.${id}: trophy "${c.trophy}" is not a trinket`);
    if (c.points.length < 3) errors.push(`courses.${id}: needs at least 3 gates`);
    if (c.prizes.length !== 3) errors.push(`courses.${id}: give 3 prizes`);
  }
  if (errors.length) throw new Error('Content errors:\n' + errors.join('\n'));
}
