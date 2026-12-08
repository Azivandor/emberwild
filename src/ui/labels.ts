import * as THREE from 'three';
import { camera } from '../engine/renderer';
import { enemies } from '../game/enemies';
import { npcs } from '../game/npcs';
import { player } from '../game/player';
import { npcMarker } from '../game/quests';
import { state } from '../game/state';
import { labelsEl, toScreen } from './dom';
import { rooms } from '../world/interiors';
import { heightAt } from '../world/terrain';

export function createHealthBar(): HTMLDivElement {
  const bar = document.createElement('div');
  bar.className = 'hpbar';
  bar.appendChild(document.createElement('div'));
  bar.style.display = 'none';
  labelsEl.appendChild(bar);
  return bar;
}

const npcLabels = new Map<string, HTMLDivElement>();
const doorLabels = new Map<string, HTMLDivElement>();
const v = new THREE.Vector3();

/** Position enemy health bars and NPC name tags over their heads. */
export function updateLabels(): void {
  for (const e of enemies) {
    const show = !e.dead && !e.def.boss && (e.hp < e.def.hp || e.state === 'chase') && e.pos.distanceTo(player.pos) < 45;
    if (!show) { e.bar.style.display = 'none'; continue; }
    const s = toScreen(v.set(e.pos.x, e.pos.y + e.def.height + 0.35, e.pos.z));
    if (!s.on) { e.bar.style.display = 'none'; continue; }
    e.bar.style.display = 'block';
    e.bar.style.left = s.x + 'px';
    e.bar.style.top = s.y + 'px';
    (e.bar.firstChild as HTMLDivElement).style.width = (e.hp / e.def.hp) * 100 + '%';
  }
  // shop and tavern names over their street doors
  for (const r of Object.values(rooms)) {
    let el = doorLabels.get(r.id);
    if (!el) { el = document.createElement('div'); el.className = 'doorname'; el.textContent = r.name; labelsEl.appendChild(el); doorLabels.set(r.id, el); }
    const o = r.outside;
    const s = o && !state.indoors ? toScreen(v.set(o.x, heightAt(o.x, o.z) + 4.2, o.z)) : null;
    if (!state.started || !o || !s?.on || camera.position.distanceTo(v) > 40) { el.style.display = 'none'; continue; }
    el.style.display = 'block'; el.style.left = s.x + 'px'; el.style.top = s.y + 'px';
  }
  for (const n of npcs) {
    let el = npcLabels.get(n.id);
    if (!el) {
      el = document.createElement('div'); el.className = 'npcname';
      const mark = document.createElement('span'); mark.className = 'mark';
      el.append(mark, document.createTextNode(n.def.name));
      labelsEl.appendChild(el); npcLabels.set(n.id, el);
    }
    const s = toScreen(v.set(n.pos.x, n.pos.y + 3.1, n.pos.z));
    if (!state.started || !s.on || camera.position.distanceTo(n.pos) > 60) { el.style.display = 'none'; continue; }
    el.style.display = 'block'; el.style.left = s.x + 'px'; el.style.top = s.y + 'px';
    const mark = el.firstChild as HTMLSpanElement, m = npcMarker(n.id);
    if (mark.textContent !== m) { mark.textContent = m; mark.style.display = m ? 'block' : 'none'; }
  }
}
