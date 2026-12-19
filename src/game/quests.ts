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
import { litCount, nearestUnlit } from './lanterns';
import { eventOn } from '../data/events';
import { onRibbon, startSnowball, PRIZES, RIBBON_SCORE, ROUND } from './snowball';

/**
 * Data-driven quests (see data/quests.json). Each quest has one objective:
 *   talk: speak to an NPC; completes immediately when you do
 *   kill: defeat N enemies of a type, then return to the giver
 *   collect: kills of an enemy type sometimes yield a quest item (or, with no enemy, items found in the world); bring N to the giver
 *   visit: reach a place outdoors
 * A quest with a `speaker` needs no hand-in: it completes where the player is once its objective is met.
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
  // a boss beaten before its quest asked for it (in an older version, which kept the quest waiting forever)
  for (const id of Object.keys(state.quests)) if (state.quests[id].status === 'active') bossAlreadyBeaten(id);
}

/** A kill quest for a boss the player has already beaten is ready to hand in: bosses never come back. */
function bossAlreadyBeaten(id: string): void {
  const o = quest(id)?.objective;
  if (o?.type === 'kill' && SPAWNS.some(s => s.enemy === o.enemy && s.unique && state.killedUniques.includes(s.unique)))
    state.quests[id] = { status: 'ready', progress: o.count };
}

/**
 * Festival quests (`event` in quests.json, data/events.ts): while the festival is on, its invitation starts by
 * itself; once it is over, unfinished festival quests are dropped (finished ones stay in the journal).
 */
export function syncFestivalQuests(): void {
  for (const id of Object.keys(state.quests)) {
    const ev = quest(id)?.event;
    if (ev && !eventOn(ev) && state.quests[id].status !== 'done') delete state.quests[id];
  }
  for (const [id, q] of Object.entries(Q)) if (q.event && eventOn(q.event) && !q.side && !q.after && !state.quests[id] && q.objective.type === 'talk') startQuest(id, false);
}

export function startNewGameQuests(): void {
  for (const id of QUESTS.start) state.quests[id] = { status: 'active', progress: 0 };
  for (const [item, n] of Object.entries(QUESTS.newGameItems)) addItem(item, n);
}

function startQuest(id: string, announce: boolean): void {
  state.quests[id] = { status: 'active', progress: 0 };
  syncCollect(id);
  syncLight(id);
  bossAlreadyBeaten(id);
  if (announce) { toast('New quest', quest(id).title); SFX.quest(); }
  events.emit('questChanged', { id });
}

function completeQuest(id: string): void {
  const q = quest(id), r = q.reward;
  state.quests[id].status = 'done';
  if (q.objective.type === 'collect') removeItem(q.objective.item, q.objective.count);
  if (q.objective.type === 'visit' && q.objective.take) removeItem(q.objective.take, 1);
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

/** Light quests: progress is the number of Pilgrims' Way lanterns lit (lanterns.ts). */
function syncLight(id: string): void {
  const o = quest(id).objective, p = state.quests[id];
  if (o.type !== 'light' || p.status === 'done') return;
  p.progress = Math.min(o.count, litCount());
  p.status = p.progress >= o.count ? 'ready' : 'active';
}

/** A lantern was lit: update light quests. */
export function lanternLit(): void {
  for (const [id, p] of entries()) {
    if (quest(id).objective.type !== 'light' || p.status !== 'active') continue;
    syncLight(id);
    if (state.quests[id].status === 'ready') readyToast(id);
    events.emit('questChanged', { id });
  }
}

/** An item was found outside combat (a lore page): update collect quests that want it. */
export function itemFound(item: string): void {
  for (const [id, p] of entries()) {
    const o = quest(id).objective;
    if (o.type !== 'collect' || o.item !== item || p.status !== 'active') continue;
    syncCollect(id);
    if (state.quests[id].status === 'ready') readyToast(id);
    events.emit('questChanged', { id });
  }
}

export function initQuests(): void {
  onRibbon(() => itemFound('champion_ribbon'));
  events.on('enemyKilled', ({ enemy }) => {
    for (const [id, p] of entries()) {
      const o = quest(id).objective;
      if (o.type === 'collect' && p.status === 'active' && o.enemy === enemy && Math.random() < (o.chance ?? 1)) {
        addItem(o.item);
        syncCollect(id);
        SFX.pickup();
        if (state.quests[id].status === 'ready') readyToast(id);
        else toast('', `+1 ${ITEMS[o.item].name} (${p.progress}/${o.count})`, 1.6);
        continue;
      }
      if (p.status !== 'active' || o.type !== 'kill' || o.enemy !== enemy) continue;
      p.progress++;
      if (p.progress >= o.count) {
        p.status = 'ready';
        readyToast(id);
      }
    }
    writeSave();
  });
}

/** "Objective complete": go back to the giver, unless the quest completes by itself (it has a `speaker`). */
function readyToast(id: string): void {
  SFX.quest();
  if (!quest(id).speaker) toast('Objective complete', `Return to ${npcById(quest(id).giver).def.name}.`);
}

let speakIn = 0;
/**
 * Each frame: a `visit` objective is met when the player reaches its place (outdoors); a ready quest with a `speaker`
 * then completes where the player is, after a short pause (to let a boss fall), unless a conversation is open.
 */
export function updateQuests(dt: number): void {
  if (state.dialog || player.dead) return;
  for (const [id, p] of entries()) {
    const q = quest(id), o = q.objective;
    if (p.status !== 'active' || o.type !== 'visit' || state.indoors) continue;
    const pl = PLACES[o.place];
    if (Math.hypot(player.pos.x - pl.x, player.pos.z - pl.z) > (o.r ?? 20)) continue;
    state.quests[id] = { status: 'ready', progress: 1 };
    events.emit('questChanged', { id });
  }
  const ready = entries().find(([id, p]) => p.status === 'ready' && quest(id).speaker);
  if (!ready) { speakIn = 1.0; return; }
  if ((speakIn -= dt) > 0) return;
  const [id] = ready, q = quest(id), next = q.next ? quest(q.next) : undefined;
  openDialog(q.speaker!, [...q.complete, ...(next?.offer ?? [])], () => completeQuest(id));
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
  return !state.quests[id] && eventOn(q.event) && (!q.after || state.quests[q.after]?.status === 'done');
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
    } else if (m.snowball) {
      const rules = [`Stand on the red mark. Snowmen pop up down the range: knock them over before they sink. A golden one is worth three.`,
        `Turn with A and D, or the mouse; throw with E, Space or a click. ${ROUND} seconds. ${PRIZES.map(([n, t]) => `${n} points wins ${t} token${t > 1 ? 's' : ''}`).reverse().join(', ')}, and ${RIBBON_SCORE} earns the champion's ribbon.`];
      out.push({ label: m.label, act: () => openDialog(npc.def.name, rules, undefined, [
        { label: 'Let me at them!', act: startSnowball },
        { label: 'Not right now.', act: back },
      ]) });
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
  if (p.status === 'ready') return q.speaker ? 'Done!' : `Return to ${npcById(q.giver).def.name}.`;
  const count = q.objective.type === 'talk' || q.objective.type === 'visit' ? 1 : q.objective.count;
  return q.text.replace('{progress}', String(p.progress)).replace('{count}', String(count));
}

/** Where the minimap should point for the tracked quest. */
export function questTarget(): { x: number; z: number } | null {
  const gate = raceTarget(); if (gate) return gate;
  const id = trackedId(); if (!id) return null;
  const q = quest(id), p = state.quests[id];
  if (p.status === 'ready') return q.speaker ? null : npcById(q.giver).mapPos;
  if (q.objective.type === 'talk') return npcById(q.objective.npc).mapPos;
  if (q.objective.type === 'visit') return PLACES[q.objective.place];
  if (q.objective.type === 'light') return nearestUnlit(mapPos(player.pos));
  if (!q.marker) return null;
  let places = q.marker.places.map(k => PLACES[k]).filter(Boolean);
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
