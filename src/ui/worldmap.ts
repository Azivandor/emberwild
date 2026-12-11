import { SFX } from '../audio/sfx';
import { PLACES } from '../data';
import { enemies } from '../game/enemies';
import { player } from '../game/player';
import { questTarget } from '../game/quests';
import { writeSave } from '../game/save';
import { state } from '../game/state';
import { groundAt, mapPos, travelTo } from '../world/interiors';
import { homePoint } from '../game/building';
import { $, toast } from './dom';
import { updateChunks } from '../world/chunks';
import { MAP_RES, toImage, worldImage } from './mapimage';
import { drawArrow } from './minimap';

/**
 * The world map (M). Places appear on it once the player has been near them ("discovered", saved).
 * Towns marked for travel can be clicked to travel there at once, unless enemies are chasing you.
 */

const DEFAULT_DISCOVER = 40;
let ctx: CanvasRenderingContext2D;

export const mapOpen = () => !$('worldmap').classList.contains('hidden');

/** Mark places near the player as discovered. Called a few times a second. */
export function updateDiscovery(): void {
  if (!state.started) return;
  const me = mapPos(player.pos);
  for (const [id, p] of Object.entries(PLACES)) {
    if (!p.mapLabel && !p.travel) continue;
    if (state.discovered.includes(id)) continue;
    if (Math.hypot(me.x - p.x, me.z - p.z) > (p.discover ?? DEFAULT_DISCOVER)) continue;
    state.discovered.push(id);
    SFX.quest();
    toast('Discovered', p.name + (p.travel ? ' · you can travel here from the map (M)' : ''), 3);
    writeSave();
  }
}

/** Where travellers arrive: just off the town centre. */
export const arrivalPoint = (id: string) => ({ x: PLACES[id].x + 5, z: PLACES[id].z + 9 });

const inDanger = () => enemies.some(e => !e.dead && e.state === 'chase');

export function fastTravel(id: string): boolean {
  if (id === 'camp') {
    const h = homePoint();
    if (!h) return false;
    if (inDanger()) { SFX.nope(); toast('', 'You cannot travel while enemies are chasing you.', 2.2); return false; }
    closeMap();
    travelTo(player, h.x, h.z, () => { updateChunks(h.x, h.z, 9); player.pos.y = groundAt(h.x, h.z); toast('', 'You arrive at your camp.', 2); });
    return true;
  }
  const p = PLACES[id];
  if (!p?.travel || !state.discovered.includes(id)) return false;
  if (inDanger()) { SFX.nope(); toast('', 'You cannot travel while enemies are chasing you.', 2.2); return false; }
  closeMap();
  const a = arrivalPoint(id);
  travelTo(player, a.x, a.z, () => { updateChunks(a.x, a.z, 9); toast('', `You arrive in ${p.name}.`, 2); });
  return true;
}

export function openMap(): void {
  if (state.dialog) return;
  if (document.pointerLockElement) document.exitPointerLock();
  state.paused = true;
  $('worldmap').classList.remove('hidden');
  drawMap();
}

export function closeMap(): void {
  state.paused = false;
  $('worldmap').classList.add('hidden');
}

export const toggleMap = () => (mapOpen() ? closeMap() : openMap());

/** Travel targets drawn on the map, in map pixels, for click testing. */
let targets: { id: string; x: number; y: number }[] = [];

export function drawMap(): void {
  const c = ctx;
  c.drawImage(worldImage, 0, 0);
  targets = [];
  c.textAlign = 'center';
  for (const [id, p] of Object.entries(PLACES)) {
    if (!state.discovered.includes(id)) continue;
    const [x, y] = toImage(p.x, p.region ? p.z - p.region.r * 0.45 : p.z); // region names sit in their upper part, clear of the places inside
    if (p.region) {
      c.font = 'italic 600 15px Georgia, serif'; c.fillStyle = 'rgba(220,225,255,.85)';
      c.fillText(p.name, x, y);
      continue;
    }
    if (p.travel) {
      c.fillStyle = '#ffe9a8'; c.strokeStyle = '#3a2a14'; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, 7, 0, 7); c.fill(); c.stroke();
      targets.push({ id, x, y });
    } else {
      c.fillStyle = '#3a2a14'; c.beginPath(); c.arc(x, y, 3.5, 0, 7); c.fill();
    }
    c.font = `${p.travel ? 'bold 14px' : '600 12px'} Georgia, serif`;
    c.lineWidth = 3; c.strokeStyle = 'rgba(255,245,220,.8)';
    c.strokeText(p.name, x, y - 11); c.fillStyle = '#2a1d0e'; c.fillText(p.name, x, y - 11);
  }
  const home = homePoint();
  if (home) {
    const [hx, hy] = toImage(home.x, home.z);
    c.fillStyle = '#c9783a'; c.strokeStyle = '#3a2a14'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(hx, hy - 9); c.lineTo(hx + 8, hy - 1); c.lineTo(hx + 6, hy - 1); c.lineTo(hx + 6, hy + 6); c.lineTo(hx - 6, hy + 6); c.lineTo(hx - 6, hy - 1); c.lineTo(hx - 8, hy - 1); c.closePath(); c.fill(); c.stroke();
    c.font = 'bold 13px Georgia, serif'; c.lineWidth = 3; c.strokeStyle = 'rgba(255,245,220,.8)';
    c.strokeText('Your camp', hx, hy - 13); c.fillStyle = '#2a1d0e'; c.fillText('Your camp', hx, hy - 13);
    targets.push({ id: 'camp', x: hx, y: hy });
  }
  const t = questTarget();
  if (t) {
    const [tx, ty] = toImage(t.x, t.z);
    c.strokeStyle = '#ffd23d'; c.lineWidth = 3;
    c.beginPath(); c.arc(tx, ty, 10, 0, 7); c.stroke();
  }
  const me = mapPos(player.pos), [px, py] = toImage(me.x, me.z);
  drawArrow(c, px, py, 1.6);
  // compass
  c.font = 'bold 16px Georgia, serif'; c.fillStyle = '#2a1d0e'; c.fillText('N', MAP_RES - 24, 28);
  c.beginPath(); c.moveTo(MAP_RES - 24, 34); c.lineTo(MAP_RES - 29, 48); c.lineTo(MAP_RES - 19, 48); c.closePath(); c.fill();
  c.textAlign = 'left';
}

export function initWorldMap(): void {
  const canvas = $<HTMLCanvasElement>('worldmapCanvas');
  canvas.width = canvas.height = MAP_RES;
  ctx = canvas.getContext('2d')!;
  $('worldmapClose').addEventListener('click', closeMap);
  $('minimap').addEventListener('click', () => { if (state.started && !state.paused) openMap(); });
  canvas.addEventListener('click', e => {
    const r = canvas.getBoundingClientRect(), k = MAP_RES / r.width;
    const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
    const hit = targets.find(t => Math.hypot(t.x - x, t.y - y) < 16);
    if (hit) fastTravel(hit.id);
  });
  canvas.addEventListener('mousemove', e => {
    const r = canvas.getBoundingClientRect(), k = MAP_RES / r.width;
    const x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k;
    const hit = targets.find(t => Math.hypot(t.x - x, t.y - y) < 16);
    canvas.style.cursor = hit ? 'pointer' : 'default';
    $('worldmapHint').textContent = hit ? `Click to travel to ${hit.id === 'camp' ? 'your camp' : PLACES[hit.id].name}` : 'Click a town to travel there.';
  });
}
