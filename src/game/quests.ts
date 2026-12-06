import { SFX } from '../audio/sfx';
import { events } from '../core/events';
import { PLACES, QUESTS } from '../data';
import type { QuestDef } from '../data/types';
import { toast } from '../ui/dom';
import { openDialog } from './dialog';
import { enemies } from './enemies';
import { npcById } from './npcs';
import { player } from './player';
import { gainXp } from './progression';
import { writeSave } from './save';
import { addItem, state } from './state';

/**
 * Data-driven quests (see data/quests.json). Each quest has one objective:
 *   talk: speak to an NPC; completes immediately when you do
 *   kill: defeat N enemies of a type, then return to the giver
 * Finishing a quest grants its reward and starts its `next` quest, whose `offer` lines are said in the same conversation.
 */
const Q = QUESTS.quests;

const quest = (id: string): QuestDef => Q[id];
const entries = () => Object.entries(state.quests);

export function startNewGameQuests(): void {
  for (const id of QUESTS.start) state.quests[id] = { status: 'active', progress: 0 };
  for (const [item, n] of Object.entries(QUESTS.newGameItems)) addItem(item, n);
}

function startQuest(id: string, announce: boolean): void {
  state.quests[id] = { status: 'active', progress: 0 };
  if (announce) { toast('New quest', quest(id).title); SFX.quest(); }
  events.emit('questChanged', { id });
}

function completeQuest(id: string): void {
  const q = quest(id), r = q.reward;
  state.quests[id].status = 'done';
  if (r) {
    state.gold += r.gold ?? 0;
    for (const [item, n] of Object.entries(r.items ?? {})) addItem(item, n);
    const parts = [r.xp && `+${r.xp} XP`, r.gold && `+${r.gold} gold`, ...Object.entries(r.items ?? {}).map(([i, n]) => `+${n} ${i}${n > 1 ? 's' : ''}`)].filter(Boolean);
    SFX.quest();
    toast('Quest complete!', parts.join(' · '), 3.2);
    if (r.xp) gainXp(r.xp);
  }
  if (q.next) startQuest(q.next, !r);
  if (q.finale) toast(q.finale.toast, q.finale.subtitle, 5);
  events.emit('questChanged', { id });
  writeSave();
}

export function initQuests(): void {
  events.on('enemyKilled', ({ enemy }) => {
    for (const [id, p] of entries()) {
      const o = quest(id).objective;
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
  openDialog(npc.def.name, active ? quest(active[0]).progress! : npc.def.idle);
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
    const fin = entries().map(([qid]) => quest(qid).finale).find(Boolean);
    return fin ? { title: fin.title, text: fin.text } : { title: 'Free roam', text: 'Explore the wilds.' };
  }
  const q = quest(id), p = state.quests[id];
  if (p.status === 'ready') return { title: q.title, text: `Return to ${npcById(q.giver).def.name}.` };
  const count = q.objective.type === 'kill' ? q.objective.count : 1;
  return { title: q.title, text: q.text.replace('{progress}', String(p.progress)).replace('{count}', String(count)) };
}

/** Where the minimap should point for the tracked quest. */
export function questTarget(): { x: number; z: number } | null {
  const id = trackedId(); if (!id) return null;
  const q = quest(id), p = state.quests[id];
  if (p.status === 'ready') return npcById(q.giver).pos;
  if (q.objective.type === 'talk') return npcById(q.objective.npc).pos;
  if (!q.marker) return null;
  let places = q.marker.places.map(k => PLACES[k]);
  const enemy = q.marker.enemy;
  if (enemy) {
    const alive = places.filter(pl => enemies.some(e => !e.dead && e.type === enemy && Math.hypot(e.home.x - pl.x, e.home.z - pl.z) < 10));
    if (alive.length) places = alive;
  }
  const dist = (pl: { x: number; z: number }) => Math.hypot(pl.x - player.pos.x, pl.z - player.pos.z);
  return places.reduce((a, b) => (dist(a) < dist(b) ? a : b));
}
