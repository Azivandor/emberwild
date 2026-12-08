import { clamp, lerp } from '../core/math';
import { PLACES } from '../data';
import { enemies } from '../game/enemies';
import { npcs } from '../game/npcs';
import { player } from '../game/player';
import { questTarget } from '../game/quests';
import { state } from '../game/state';
import { heightAt, inPlaceCore, WATER, WORLD } from '../world/terrain';
import { $ } from './dom';
import { mapPos } from '../world/interiors';

const SIZE = 180;
const base = document.createElement('canvas');
base.width = base.height = SIZE;
let ctx: CanvasRenderingContext2D;

const toMap = (x: number, z: number): [number, number] => [(x / WORLD + 0.5) * SIZE, (z / WORLD + 0.5) * SIZE];

export function initMinimap(): void {
  ctx = $<HTMLCanvasElement>('minimap').getContext('2d')!;
  const c = base.getContext('2d')!, img = c.createImageData(SIZE, SIZE);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const x = (i / SIZE - 0.5) * WORLD, z = (j / SIZE - 0.5) * WORLD, h = heightAt(x, z), k = (j * SIZE + i) * 4;
    let r: number, g: number, b: number;
    if (h < WATER) { r = 52; g = 104; b = 150; }
    else if (h < WATER + 0.7) { r = 196; g = 180; b = 130; }
    else { const t = clamp(h / 30, 0, 1); r = lerp(84, 150, t); g = lerp(128, 140, t); b = lerp(60, 120, t); }
    if (inPlaceCore(x, z, 0.7)) { r = 150; g = 120; b = 84; }
    img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}

export function drawMinimap(): void {
  ctx.drawImage(base, 0, 0);
  ctx.fillStyle = 'rgba(30,20,10,.85)';
  ctx.font = 'bold 9px system-ui';
  for (const p of Object.values(PLACES)) {
    if (!p.mapLabel) continue;
    const [x, y] = toMap(p.x, p.z);
    ctx.fillText(p.name, x - 14, y - 7);
  }
  for (const e of enemies) {
    if (e.dead) continue;
    const [x, y] = toMap(e.pos.x, e.pos.z);
    ctx.fillStyle = e.def.boss ? '#ff2a2a' : '#d9473a';
    ctx.beginPath(); ctx.arc(x, y, e.def.boss ? 3.5 : 1.8, 0, 7); ctx.fill();
  }
  ctx.fillStyle = '#b48cff';
  for (const n of npcs) { if (n.def.room) continue; const [x, y] = toMap(n.pos.x, n.pos.z); ctx.fillRect(x - 2, y - 2, 4, 4); }
  const t = questTarget();
  if (t) {
    const [tx, ty] = toMap(t.x, t.z), pulse = 4 + Math.sin(state.time * 5) * 1.5;
    ctx.strokeStyle = '#ffd23d'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(tx, ty, pulse + 2, 0, 7); ctx.stroke();
  }
  const me = mapPos(player.pos), [px, py] = toMap(me.x, me.z);
  ctx.save();
  ctx.translate(px, py); ctx.rotate(-player.facing + Math.PI);
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, -6); ctx.lineTo(4, 4); ctx.lineTo(0, 2); ctx.lineTo(-4, 4); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}
