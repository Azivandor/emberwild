import placesJson from './places.json';
import enemiesJson from './enemies.json';
import spawnsJson from './spawns.json';
import npcsJson from './npcs.json';
import itemsJson from './items.json';
import questsJson from './quests.json';
import modelsJson from './models.json';
import type { EnemyDef, ItemDef, ModelDef, NpcDef, PlaceDef, QuestFile, SpawnDef } from './types';

export const PLACES = placesJson as Record<string, PlaceDef>;
export const ENEMIES = enemiesJson as unknown as Record<string, EnemyDef>;
export const SPAWNS = spawnsJson as SpawnDef[];
export const NPCS = npcsJson as Record<string, NpcDef>;
export const ITEMS = itemsJson as Record<string, ItemDef>;
export const QUESTS = questsJson as unknown as QuestFile;
export const MODELS = modelsJson as Record<string, ModelDef>;

/** Throws early, with a clear message, if the content files reference things that do not exist. */
export function validateData(): void {
  const errors: string[] = [];
  for (const s of SPAWNS) {
    if (!ENEMIES[s.enemy]) errors.push(`spawns: unknown enemy "${s.enemy}"`);
    if (s.place && !PLACES[s.place]) errors.push(`spawns: unknown place "${s.place}"`);
  }
  for (const [id, e] of Object.entries(ENEMIES)) if (!MODELS[e.model]) errors.push(`enemies.${id}: unknown model "${e.model}"`);
  for (const [id, n] of Object.entries(NPCS)) if (!MODELS[n.model]) errors.push(`npcs.${id}: unknown model "${n.model}"`);
  for (const [id, e] of Object.entries(ENEMIES)) if (e.drop && !ITEMS[e.drop.item]) errors.push(`enemies.${id}: unknown drop item "${e.drop.item}"`);
  for (const id of QUESTS.start) if (!QUESTS.quests[id]) errors.push(`quests.start: unknown quest "${id}"`);
  for (const id of Object.keys(QUESTS.newGameItems)) if (!ITEMS[id]) errors.push(`quests.newGameItems: unknown item "${id}"`);
  for (const [id, q] of Object.entries(QUESTS.quests)) {
    if (!NPCS[q.giver]) errors.push(`quests.${id}: unknown giver "${q.giver}"`);
    if (q.next && !QUESTS.quests[q.next]) errors.push(`quests.${id}: unknown next quest "${q.next}"`);
    if (q.objective.type === 'kill' && !ENEMIES[q.objective.enemy]) errors.push(`quests.${id}: unknown enemy "${q.objective.enemy}"`);
    if (q.objective.type === 'talk' && !NPCS[q.objective.npc]) errors.push(`quests.${id}: unknown npc "${q.objective.npc}"`);
    for (const p of q.marker?.places ?? []) if (!PLACES[p]) errors.push(`quests.${id}: unknown marker place "${p}"`);
    for (const it of Object.keys(q.reward?.items ?? {})) if (!ITEMS[it]) errors.push(`quests.${id}: unknown reward item "${it}"`);
  }
  if (errors.length) throw new Error('Content errors:\n' + errors.join('\n'));
}
