import { PLACES } from '../data';
import { enemies } from '../game/enemies';
import { npcs } from '../game/npcs';
import { player } from '../game/player';
import { questTarget } from '../game/quests';
import { state } from '../game/state';
import { WORLD } from '../world/terrain';
import { $ } from './dom';
import { mapPos } from '../world/interiors';
import { MAP_RES, worldImage } from './mapimage';

/** The small map in the corner: the area around the player, north up. M opens the whole world map (worldmap.ts). */
const SIZE = 180;
/** Metres shown across the minimap. */
const VIEW = 300;
let ctx: CanvasRenderingContext2D;

export function initMinimap(): void {
  ctx = $<HTMLCanvasElement>('minimap').getContext('2d')!;
}

/** Draw the player's arrow at (x, y) on a 2D map. */
export function drawArrow(c: CanvasRenderingContext2D, x: number, y: number, size = 1): void {
  c.save();
  c.translate(x, y); c.rotate(-player.facing + Math.PI); c.scale(size, size);
  c.fillStyle = '#fff'; c.strokeStyle = '#000'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(0, -6); c.lineTo(4, 4); c.lineTo(0, 2); c.lineTo(-4, 4); c.closePath(); c.fill(); c.stroke();
  c.restore();
}

export function drawMinimap(): void {
  const me = mapPos(player.pos);
  const toMap = (x: number, z: number): [number, number] => [((x - me.x) / VIEW + 0.5) * SIZE, ((z - me.z) / VIEW + 0.5) * SIZE];
  const px = MAP_RES / WORLD;
  ctx.fillStyle = '#6d6a5e'; ctx.fillRect(0, 0, SIZE, SIZE); // beyond the edge of the world
  ctx.drawImage(worldImage, (me.x - VIEW / 2 + WORLD / 2) * px, (me.z - VIEW / 2 + WORLD / 2) * px, VIEW * px, VIEW * px, 0, 0, SIZE, SIZE);
  ctx.font = 'bold 9px system-ui'; ctx.textAlign = 'center';
  for (const [id, p] of Object.entries(PLACES)) {
    if (!p.mapLabel || p.region || !state.discovered.includes(id)) continue;
    const [x, y] = toMap(p.x, p.z);
    if (x < -30 || x > SIZE + 30 || y < -10 || y > SIZE + 10) continue;
    ctx.fillStyle = 'rgba(30,20,10,.85)';
    ctx.fillText(p.name, x, y - 7);
  }
  ctx.textAlign = 'left';
  for (const e of enemies) {
    if (e.dead) continue;
    const [x, y] = toMap(e.pos.x, e.pos.z);
    if (x < 0 || x > SIZE || y < 0 || y > SIZE) continue;
    ctx.fillStyle = e.def.boss ? '#ff2a2a' : '#d9473a';
    ctx.beginPath(); ctx.arc(x, y, e.def.boss ? 3.5 : 2, 0, 7); ctx.fill();
  }
  // what you have built: floors and walls in brown
  ctx.fillStyle = '#7a5232';
  const k = SIZE / VIEW;
  for (const b of state.builds) {
    if (b.p === 'floor' || b.p === 'roof') { const [x, y] = toMap(b.x * 4, b.z * 4); if (x > -8 && x < SIZE && y > -8 && y < SIZE) ctx.fillRect(x, y, 4 * k, 4 * k); }
  }
  ctx.fillStyle = '#b48cff';
  for (const n of npcs) { if (n.def.room) continue; const [x, y] = toMap(n.pos.x, n.pos.z); ctx.fillRect(x - 2, y - 2, 4, 4); }
  const t = questTarget();
  if (t) {
    let [tx, ty] = toMap(t.x, t.z);
    const off = tx < 6 || tx > SIZE - 6 || ty < 6 || ty > SIZE - 6;
    // off the edge: pin the marker to the border in the target's direction
    if (off) {
      const dx = tx - SIZE / 2, dy = ty - SIZE / 2, k = (SIZE / 2 - 7) / Math.max(Math.abs(dx), Math.abs(dy));
      tx = SIZE / 2 + dx * k; ty = SIZE / 2 + dy * k;
    }
    const pulse = 4 + Math.sin(state.time * 5) * 1.5;
    ctx.strokeStyle = '#ffd23d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(tx, ty, off ? 4 : pulse + 2, 0, 7); ctx.stroke();
    if (off) { ctx.fillStyle = '#ffd23d'; ctx.beginPath(); ctx.arc(tx, ty, 2, 0, 7); ctx.fill(); }
  }
  drawArrow(ctx, SIZE / 2, SIZE / 2);
}
