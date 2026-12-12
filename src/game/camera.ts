import { clamp, rnd } from '../core/math';
import { PLACES } from '../data';
import { camera, sky, sun, SUN_OFFSET } from '../engine/renderer';
import { cameraBlockers } from '../world/collision';
import { heightAt, WATER } from '../world/terrain';
import { CEILING, clampToRoom, groundAt } from '../world/interiors';
import * as THREE from 'three';
import { player } from './player';
import { state } from './state';

export const cam = { yaw: 0.6, pitch: 0.35, dist: 9, drag: false };
/** Added distance and height while riding (eased by game/horses.ts). */
export const camExtra = { dist: 0, height: 0 };
export const PITCH_MIN = -0.25, PITCH_MAX = 1.25;
export const addPitch = (d: number) => { cam.pitch = clamp(cam.pitch + d, PITCH_MIN, PITCH_MAX); };

const target = new THREE.Vector3();

/** Set while the character-creation screen is open: frame the player from the front, off to the right. */
export const previewCam = { on: false };

export function updateCamera(dt: number): void {
  if (previewCam.on) {
    const f = player.facing - 0.6, d = 6.2; // three-quarter view, so held weapons do not point straight at us
    const rx = Math.cos(f), rz = -Math.sin(f); // camera's right-hand side, seen from in front of the player
    target.set(player.pos.x + rx * -1.7, player.pos.y + 1.3, player.pos.z + rz * -1.7);
    camera.position.set(player.pos.x + Math.sin(f) * d + rx * -1.7, player.pos.y + 2.1, player.pos.z + Math.cos(f) * d + rz * -1.7);
    camera.lookAt(target);
    sky.position.copy(camera.position);
    return;
  }
  const v = PLACES.village;
  const tx = state.started ? player.pos.x : v.x, tz = state.started ? player.pos.z : v.z;
  const ty = state.started ? player.pos.y : heightAt(v.x, v.z);
  if (!state.started) cam.yaw += dt * 0.08; // slow orbit behind the title screen
  target.set(tx, ty + 1.7 + camExtra.height, tz);
  const cp = Math.cos(cam.pitch), d = !state.started ? 26 : state.indoors ? Math.min(cam.dist, 6.5) : cam.dist + camExtra.dist;
  let x = target.x + Math.sin(cam.yaw) * cp * d;
  let z = target.z + Math.cos(cam.yaw) * cp * d;
  let y = target.y + Math.sin(cam.pitch) * d + (state.started ? 0 : 6);

  // pull the camera in front of tall obstacles (pillars) that would block the view
  if (state.started) {
    const vx = x - target.x, vz = z - target.z, len = Math.hypot(vx, vz) || 1, ux = vx / len, uz = vz / len;
    let tMin = len;
    for (const c of cameraBlockers) {
      const ox = c.x - target.x, oz = c.z - target.z, proj = ox * ux + oz * uz;
      if (proj < 0 || proj > tMin + c.r) continue;
      const perp2 = ox * ox + oz * oz - proj * proj, r2 = (c.r + 0.4) ** 2;
      if (perp2 < r2) tMin = Math.min(tMin, Math.max(1.5, proj - Math.sqrt(r2 - perp2)));
    }
    if (tMin < len) { const k = tMin / len; x = target.x + vx * k; z = target.z + vz * k; y = target.y + (y - target.y) * k; }
  }
  if (state.indoors) {
    // stay inside the room: slide along the walls, stay under the ceiling
    const c = { x, z }; clampToRoom(c, 0.35); x = c.x; z = c.z;
    y = Math.min(Math.max(y, groundAt(x, z) + 0.6), CEILING - 0.35);
  } else y = Math.max(y, heightAt(x, z) + 0.6, WATER + 0.4);
  camera.position.set(x, y, z);
  if (state.shake > 0) {
    state.shake = Math.max(0, state.shake - dt);
    const s = state.shake * 0.6;
    camera.position.x += rnd(-s, s); camera.position.y += rnd(-s, s);
  }
  camera.lookAt(target);
  sky.position.copy(camera.position);
  // shadows follow the player, snapped to a grid to reduce shimmering
  const sx = Math.round(tx / 4) * 4, sz = Math.round(tz / 4) * 4;
  sun.position.set(sx + SUN_OFFSET.x, SUN_OFFSET.y, sz + SUN_OFFSET.z);
  sun.target.position.set(sx, 0, sz);
}
