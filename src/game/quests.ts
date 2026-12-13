import { SFX } from '../audio/sfx';
import { events } from '../core/events';
import { ITEMS, PLACES, QUESTS, SPAWNS } from '../data';
import type { QuestDef } from '../data/types';
import { toast } from '../ui/dom';
import { openDialog } from './dialog';
import { enemies } from './enemies';
import { npcById } from './npcs';
import { player } from './player';
import { mapPos } from '../world/interiors';
import { gainXp } from './progression';
import { writeSave } from './save';
import { addItem, itemCount, maxHp, maxMp, removeItem, state } from './state';
import { openShop } from '../ui/shop';
import { openCraft } from '../ui/craft';
import { day } from '../engine/sky';
import type { Choice } from './dialog';
import { stableMenu } from './horses';
import { raceMenu, raceTarget } from './races';

/**
 * Data-driven quests (see data/quests.json). Each quest has one objective:
 *   talk: speak to an NPC; completes immediately when you do
 *   kill: defeat N enemies of a type, then return to the giver
 *   collect: kills of an enemy type sometimes yield a quest item (or, with no enemy, items found in the world); bring N to the giver
 * Main quests start from `start` or a previous quest's `next`. Side quests (`side`) are offered from the giver's
 * dialogue menu, once their `after` quest is done.
 * Finishing a quest grants its reward and starts its `next` quest, whose `offer` lines are said in the same conversation.
 */
const Q = QUESTS.quests;

const quest = (id: string): QuestDef => Q[id];
const entries = () => Object.entries(state.quests);

/**
 * After loading a save: a finished quest whose `next` was added in a later update (a new chapter) starts now,
 * so players who had already finished the story carry on with it.
 */
export function catchUpQuests(): void {
  for (const [id, p] of entries()) {
    const next = quest(id)?.next;
    if (p.status === 'done' && next && Q[next] && !state.quests[next]) startQuest(next, true);
  }
}

export function startNewGameQuests(): void {
  for (const id of QUESTS.start) state.quests[id] = { status: 'active', progress: 0 };
  for (const [item, n] of Object.entries(QUESTS.newGameItems)) addItem(item, n);
}

function startQuest(id: string, announce: boolean): void {
  state.quests[id] = { status: 'active', progress: 0 };
  syncCollect(id);
  // a boss that was already beaten before the quest asked for it counts straight away
  const o = quest(id).objective;
  if (o.type === 'kill' && SPAWNS.some(s => s.enemy === o.enemy && s.unique && state.killedUniques.includes(s.unique)))
    state.quests[id] = { status: 'ready', progress: o.count };
  if (announce) { toast('New quest', quest(id).title); SFX.quest(); }
  events.emit('questChanged', { id });
}

function completeQuest(id: string): void {
  const q = quest(id), r = q.reward;
  state.quests[id].status = 'done';
  if (q.objective.type === 'collect') removeItem(q.objective.item, q.objective.count);
  if (r) {
    state.gold += r.gold ?? 0;
    for (const [item, n] of Object.entries(r.items ?? {})) addItem(item, n);
    const parts = [r.xp && `+${r.xp} XP`, r.gold && `+${r.gold} gold`, ...Object.entries(r.items ?? {}).map(([i, n]) => `+${n} ${ITEMS[i]?.name ?? i}`)].filter(Boolean);
    SFX.quest();
    toast('Quest complete!', parts.join(' · '), 3.2);
    if (r.xp) gainXp(r.xp);
  }
  if (q.next) startQuest(q.next, !r);
  if (q.finale) toast(q.finale.toast, q.finale.subtitle, 5);
  events.emit('questChanged', { id });
  writeSave();
}

/** Collect quests: progress is the number of quest items in the bag. */
function syncCollect(id: string): void {
  const o = quest(id).objective, p = state.quests[id];
  if (o.type !== 'collect' || p.status === 'done') return;
  p.progress = Math.min(o.count, itemCount(o.item));
  p.status = p.progress >= o.count ? 'ready' : 'active';
}

/** An item was found outside combat (a lore page): update collect quests that want it. */
export function itemFound(item: string): void {
  for (const [id, p] of entries()) {
    const o = quest(id).objective;
    if (o.type !== 'collect' || o.item !== item || p.status !== 'active') continue;
    syncCollect(id);
    if (state.quests[id].status === 'ready') { SFX.quest(); toast('Objective complete', `Return to ${npcById(quest(id).giver).def.name}.`); }
    events.emit('questChanged', { id });
  }
}

export function initQuests(): void {
  events.on('enemyKilled', ({ enemy }) => {
    for (const [id, p] of entries()) {
      const o = quest(id).objective;
      if (o.type === 'collect' && p.status === 'active' && o.enemy === enemy && Math.random() < (o.chance ?? 1)) {
        addItem(o.item);
        syncCollect(id);
        SFX.pickup();
        if (state.quests[id].status === 'ready') { SFX.quest(); toast('Objective complete', `Return to ${npcById(quest(id).giver).def.name}.`); }
        else toast('', `+1 ${ITEMS[o.item].name} (${p.progress}/${o.count})`, 1.6);
        continue;
      }
      if (p.status !== 'active' || o.type !== 'kill' || o.enemy !== enemy) continue;
      p.progress++;
      if (p.progress >= o.count) {
        p.status = 'ready';
        SFX.quest();
        toast('Objective complete', `Return to ${npcById(quest(id).giver).def.name}.`);
      }
    }
    writeSave();
  });
}

/** What an NPC says when the player talks to them, with any quest hand-ins. */
export function talkTo(npcId: string): void {
  const npc = npcById(npcId);
  const handIn = entries().find(([id, p]) => {
    const q = quest(id);
    return (p.status === 'ready' && q.giver === npcId) || (p.status === 'active' && q.objective.type === 'talk' && q.objective.npc === npcId);
  });
  if (handIn) {
    const [id] = handIn, q = quest(id), next = q.next ? quest(q.next) : undefined;
    openDialog(npc.def.name, [...q.complete, ...(next?.offer ?? [])], () => completeQuest(id));
    return;
  }
  const active = entries().find(([id, p]) => p.status === 'active' && quest(id).giver === npcId && quest(id).progress);
  const menu = npcMenu(npcId);
  openDialog(npc.def.name, active ? quest(active[0]).progress! : npc.def.idle, undefined, menu.length ? menu : undefined);
}

/** A side quest the NPC could offer now: not yet taken, and its `after` quest is done. */
function offerable(id: string): boolean {
  const q = quest(id);
  return !state.quests[id] && (!q.after || state.quests[q.after]?.status === 'done');
}

/** The NPC's dialogue choices: talk topics, their shop, crafting, a bed at the inn, side quests on offer, goodbye. */
function npcMenu(npcId: string): Choice[] {
  const npc = npcById(npcId), opts = npc.def.menu ?? [];
  if (!opts.length) return [];
  const back = () => openDialog(npc.def.name, ['Anything else?'], undefined, npcMenu(npcId));
  const out: Choice[] = [];
  for (const m of opts) {
    if (m.quest) {
      const qid = m.quest, q = quest(qid);
      if (!offerable(qid)) continue;
      out.push({ label: m.label, act: () => openDialog(npc.def.name, q.offer ?? [q.text], undefined, [
        { label: 'I will do it.', act: () => { startQuest(qid, true); writeSave(); openDialog(npc.def.name, q.progress ?? ['Good luck.']); } },
        { label: 'Not right now.', act: back },
      ]) });
    } else if (m.shop) {
      const shop = m.shop;
      out.push({ label: m.label, act: () => openShop(shop) });
    } else if (m.craft) {
      const st = m.craft;
      out.push({ label: m.label, act: () => openCraft(st) });
    } else if (m.stable) {
      out.push({ label: m.label, act: () => openDialog(npc.def.name, ['What can I do for you?'], undefined, stableMenu(npc.def.name, npc.pos, back)) });
    } else if (m.race) {
      out.push({ label: m.label, act: () => openDialog(npc.def.name, ['Fancy your chances? Pay the entry, bring your own horse, and beat my riders round the gates.'], undefined, raceMenu(npc.def.name, npc.pos, back)) });
    } else if (m.rest !== undefined) {
      const cost = m.rest;
      out.push({ label: `${m.label} (${cost} gold)`, act: () => rest(npc.def.name, cost) });
    } else if (m.say) {
      const lines = m.say;
      out.push({ label: m.label, act: () => openDialog(npc.def.name, lines, undefined, npcMenu(npcId)) });
    }
  }
  out.push({ label: 'Goodbye.', act: () => {} });
  return out;
}

/** Sleep at the inn: full health and mana, and it is morning when you wake. */
function rest(speaker: string, cost: number): void {
  if (state.gold < cost) { SFX.nope(); openDialog(speaker, [`That's ${cost} gold for a bed, love. Come back when your purse is heavier.`]); return; }
  state.gold -= cost;
  state.hp = maxHp(); state.mp = maxMp();
  day.t = 0.3;
  SFX.quest();
  toast('Rested', 'You wake at dawn, fully healed.', 2.5);
  writeSave();
}

/** Marker over an NPC's head: '!' if they are the target of a talk objective, '?' if a quest is ready to hand in. */
export function npcMarker(npcId: string): '' | '!' | '?' {
  let mark: '' | '!' | '?' = '';
  for (const [id, p] of entries()) {
    const q = quest(id);
    if (p.status === 'ready' && q.giver === npcId) return '?';
    if (p.status === 'active' && q.objective.type === 'talk' && q.objective.npc === npcId) mark = '!';
  }
  return mark;
}

function trackedId(): string | null {
  const open = entries().filter(([, p]) => p.status !== 'done').map(([id]) => id);
  return open.find(id => quest(id).main) ?? open[0] ?? null;
}

/** Title and text for the quest tracker panel. */
export function trackedQuest(): { title: string; text: string } {
  const id = trackedId();
  if (!id) {
    const fin = entries().map(([qid]) => quest(qid).finale).filter(Boolean).pop(); // the latest chapter's ending
    return fin ? { title: fin.title, text: fin.text } : { title: 'Free roam', text: 'Explore the wilds.' };
  }
  return { title: quest(id).title, text: questLine(id) };
}

/** What to do next for a quest, e.g. "Slay goblins at the camps (2/6)". */
export function questLine(id: string): string {
  const q = quest(id), p = state.quests[id];
  if (p.status === 'ready') return `Return to ${npcById(q.giver).def.name}.`;
  const count = q.objective.type === 'talk' ? 1 : q.objective.count;
  return q.text.replace('{progress}', String(p.progress)).replace('{count}', String(count));
}

/** Where the minimap should point for the tracked quest. */
export function questTarget(): { x: number; z: number } | null {
  const gate = raceTarget(); if (gate) return gate;
  const id = trackedId(); if (!id) return null;
  const q = quest(id), p = state.quests[id];
  if (p.status === 'ready') return npcById(q.giver).mapPos;
  if (q.objective.type === 'talk') return npcById(q.objective.npc).mapPos;
  if (!q.marker) return null;
  let places = q.marker.places.map(k => PLACES[k]);
  const enemy = q.marker.enemy;
  const me0 = mapPos(player.pos);
  // a region (the Gloomwood): point at the nearest live enemy of that type in it, once the player is inside
  const region = places.find(pl => pl.region);
  if (enemy && region && Math.hypot(me0.x - region.x, me0.z - region.z) < region.region!.r) {
    let best: { x: number; z: number } | null = null, bd = Infinity;
    for (const e of enemies) {
      if (e.dead || e.type !== enemy || Math.hypot(e.home.x - region.x, e.home.z - region.z) > region.region!.r) continue;
      const d = Math.hypot(e.pos.x - me0.x, e.pos.z - me0.z);
      if (d < bd) { bd = d; best = { x: e.pos.x, z: e.pos.z }; }
    }
    if (best) return best;
  }
  if (enemy) {
    const alive = places.filter(pl => enemies.some(e => !e.dead && e.type === enemy && Math.hypot(e.home.x - pl.x, e.home.z - pl.z) < 10));
    if (alive.length) places = alive;
  }
  const me = mapPos(player.pos), dist = (pl: { x: number; z: number }) => Math.hypot(pl.x - me.x, pl.z - me.z);
  return places.reduce((a, b) => (dist(a) < dist(b) ? a : b));
}
