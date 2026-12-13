import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { prop, propSize } from '../engine/assets';
import { box } from '../engine/materials';
import { hemi, scene, sun } from '../engine/renderer';
import { state } from '../game/state';
import { $ } from '../ui/dom';
import { addCollider } from './collision';
import { heightAt } from './terrain';

/**
 * Buildings you can walk into. Each room is built far outside the map (the world is out of camera range there),
 * and walking through a door moves the player between the street and the room behind a short fade.
 * While indoors, state.indoors holds the room id; the street position of its door stands in for the player's
 * position wherever the outside world needs one (minimap, chunk streaming).
 *
 * Room layouts are hand-built below from KayKit Dungeon Remastered and Furniture Bits pieces (4 m wall and floor tiles).
 * Village builders say where each room's street door is with setDoor().
 */

const TILE = 4, WALL_H = 4;
export const FLOOR_Y = 0.05;

export interface Room {
  id: string;
  name: string;
  /** World position of the room's centre. */
  ox: number; oz: number;
  /** Size in metres. */
  w: number; d: number;
  /** Inside the room, just in front of the door (local coordinates). */
  door: { x: number; z: number };
  /** On the street, in front of the building's door. */
  outside: { x: number; z: number; facing: number } | null;
  combat: boolean;
  dark: boolean;
}

interface RoomDef {
  name: string; tw: number; td: number; build: (r: Room) => void;
  /** Fighting and spells are allowed (dungeons). */
  combat?: boolean;
  /** Dim and cold, lit only by the torch the player carries. */
  dark?: boolean;
  floor?: string;
}

const DEFS: Record<string, RoomDef> = {
  tavern: { name: 'The Ember Tankard', tw: 4, td: 3, build: buildTavern },
  smithy: { name: "Brann's Forge", tw: 3, td: 3, build: buildSmithy },
  store: { name: "Hollis's Goods", tw: 3, td: 2, build: buildStore },
  inn: { name: 'The Green Lantern', tw: 4, td: 3, build: buildInn },
  keep: { name: 'Fernhold Keep', tw: 5, td: 4, build: buildKeep, floor: 'floor_tile_large' },
  barrow: { name: 'The Old Barrow', tw: 6, td: 7, build: buildBarrow, combat: true, dark: true, floor: 'floor_dirt_large' },
  lodge: { name: 'The Last Hearth', tw: 4, td: 3, build: buildLodge, floor: 'floor_wood_large_dark' },
  grotto: { name: 'Rimefall Grotto', tw: 4, td: 4, build: buildGrotto, combat: true, dark: true, floor: 'floor_tile_large_rocks' },
};

export const rooms: Record<string, Room> = {};
Object.entries(DEFS).forEach(([id, def], i) => {
  const w = def.tw * TILE, d = def.td * TILE;
  rooms[id] = { id, name: def.name, ox: 1500 + i * 80, oz: 1500, w, d, door: { x: doorX(def.tw), z: d / 2 - 1.4 }, outside: null, combat: !!def.combat, dark: !!def.dark };
});

/** x of the doorway tile in the south (+z) wall. */
function doorX(tw: number) { return -tw * TILE / 2 + TILE / 2 + TILE * Math.floor(tw / 2); }

export const roomName = (id: string) => DEFS[id]?.name ?? id;
export const currentRoom = (): Room | null => (state.indoors ? rooms[state.indoors] : null);

/** Called by the village builder: where the street door of a room is, and which way the building faces. */
export function setDoor(id: string, x: number, z: number, facing: number): void {
  const r = rooms[id];
  if (!r) throw new Error(`No interior "${id}"`);
  r.outside = { x, z, facing };
}

/** World position for things in a room, from local coordinates. */
export const roomPos = (id: string, x: number, z: number) => new THREE.Vector3(rooms[id].ox + x, FLOOR_Y, rooms[id].oz + z);

/** Raised ground outdoors: floors the player has built (set by game/building.ts). */
let builtGround: (x: number, z: number) => number = () => -Infinity;
export function setBuiltGround(f: (x: number, z: number) => number): void { builtGround = f; }
const outdoorGround = (x: number, z: number) => Math.max(heightAt(x, z), builtGround(x, z));

/** Ground height under (x, z), indoors or out. */
export const groundAt = (x: number, z: number) => (state.indoors ? FLOOR_Y : outdoorGround(x, z));

/** The room a world point lies in, if any (rooms sit far outside the map). */
export function roomAt(x: number, z: number): Room | null {
  if (x < 1000) return null;
  for (const r of Object.values(rooms)) if (Math.abs(x - r.ox) <= r.w / 2 + 2 && Math.abs(z - r.oz) <= r.d / 2 + 2) return r;
  return null;
}
/** Ground height for things that may be in a room or outdoors (enemies, loot): not tied to where the player is. */
export const groundUnder = (x: number, z: number) => (roomAt(x, z) ? FLOOR_Y : outdoorGround(x, z));

/** Keep a point inside a given room's walls. */
export function clampInRoom(p: { x: number; z: number }, r: Room, m: number): void {
  p.x = Math.min(r.ox + r.w / 2 - m, Math.max(r.ox - r.w / 2 + m, p.x));
  p.z = Math.min(r.oz + r.d / 2 - m, Math.max(r.oz - r.d / 2 + m, p.z));
}

/** Where the player is on the map: the street door while indoors. */
export function mapPos(p: { x: number; z: number }): { x: number; z: number } {
  const r = currentRoom();
  return r?.outside ? r.outside : p;
}

/** Keep a point inside the current room's walls (margin m from the walls). */
export function clampToRoom(p: { x: number; z: number }, m: number): void {
  const r = currentRoom(); if (r) clampInRoom(p, r, m);
}
export const CEILING = WALL_H;

// ---- doors ----

export type DoorHit = { room: Room; exit: boolean };

/** The door the player is standing at, if any. */
export function doorAt(p: { x: number; z: number }): DoorHit | null {
  const r = currentRoom();
  if (r) return Math.hypot(p.x - (r.ox + r.door.x), p.z - (r.oz + r.door.z)) < 2.4 ? { room: r, exit: true } : null;
  for (const room of Object.values(rooms)) {
    const o = room.outside;
    if (o && Math.hypot(p.x - o.x, p.z - o.z) < 2.8) return { room, exit: false };
  }
  return null;
}

let fading = false;
/** Fade to black, run `then`, fade back in. */
function fade(then: () => void): void {
  if (fading) return;
  fading = true;
  const f = $('fade');
  f.classList.add('on');
  setTimeout(() => { then(); f.classList.remove('on'); fading = false; }, 280);
}

export interface Mover { pos: THREE.Vector3; facing: number; vy: number }

/** Walk through a door. `face` sets the camera behind the player afterwards. */
export function useDoor(hit: DoorHit, who: Mover, face: (yaw: number, indoors: boolean) => void): void {
  fade(() => {
    const r = hit.room;
    if (hit.exit) {
      state.indoors = null;
      const o = r.outside!;
      who.pos.set(o.x, heightAt(o.x, o.z), o.z);
      who.facing = o.facing;
    } else {
      state.indoors = r.id;
      who.pos.set(r.ox + r.door.x, FLOOR_Y, r.oz + r.door.z - 2.6);
      who.facing = Math.PI; // into the room (-z)
    }
    who.vy = 0;
    face(who.facing + Math.PI, !hit.exit);
  });
}

/** Fade out, move to an outdoor spot (leaving any room), fade back in. */
export function travelTo(who: Mover, x: number, z: number, then?: () => void): void {
  fade(() => {
    state.indoors = null;
    who.pos.set(x, heightAt(x, z), z);
    who.vy = 0;
    then?.();
  });
}

// ---- lighting ----

const lamp = new THREE.PointLight(0xffc68a, 0, 30, 1);
lamp.position.set(0, -500, 0);
scene.add(lamp);
const WARM_SKY = new THREE.Color(0xfff0dc), WARM_GROUND = new THREE.Color(0x5a4636);
const COLD_SKY = new THREE.Color(0x9aa6c8), COLD_GROUND = new THREE.Color(0x3a3430);
/** Where the player is, for the carried torch in dark rooms (set by the game loop). */
export const torchAt = new THREE.Vector3();

/** After the day/night update: indoors, swap daylight for warm lamplight. */
export function applyIndoorLighting(): void {
  const r = currentRoom();
  if (!r) { lamp.intensity = 0; return; }
  sun.intensity = 0;
  if (r.dark) {
    // a torch the player carries
    lamp.position.set(torchAt.x, torchAt.y + 2.6, torchAt.z);
    lamp.intensity = 22 + Math.sin(performance.now() * 0.013) * 1.5;
    hemi.color.copy(COLD_SKY); hemi.groundColor.copy(COLD_GROUND); hemi.intensity = 0.55;
  } else {
    lamp.position.set(r.ox, WALL_H - 0.8, r.oz);
    lamp.intensity = 14;
    hemi.color.copy(WARM_SKY); hemi.groundColor.copy(WARM_GROUND); hemi.intensity = 0.95;
  }
  const fog = scene.fog as THREE.Fog;
  fog.near = 400; fog.far = 900;
}

// ---- building the rooms ----

export function buildInteriors(): void {
  for (const [id, def] of Object.entries(DEFS)) {
    const r = rooms[id];
    if (!r.outside) throw new Error(`Interior "${id}" has no street door (setDoor)`);
    shell(r, def.tw, def.td);
    def.build(r);
  }
}

/** Place a prop in a room at local (x, z), turned rot, optionally blocking movement. */
function put(r: Room, name: string, x: number, z: number, rot = 0, scale = 1, collide = 0.75, y = 0): THREE.Object3D {
  const o = prop(name, scale);
  o.position.set(r.ox + x, FLOOR_Y + y, r.oz + z); o.rotation.y = rot;
  scene.add(o);
  if (collide > 0) {
    const sz = propSize(name);
    addCollider({ x: r.ox + x, z: r.oz + z, r: (Math.min(sz.x, sz.z) / 2) * scale * collide + 0.15 });
  }
  return o;
}

/** Floor, four walls (the doorway in the middle of the south wall), a ceiling with beams. */
function shell(r: Room, tw: number, td: number): void {
  const floor = DEFS[r.id].floor ?? (r.id === 'smithy' ? 'floor_tile_large' : 'floor_wood_large');
  for (let i = 0; i < tw; i++) for (let j = 0; j < td; j++)
    put(r, floor, -r.w / 2 + TILE / 2 + i * TILE, -r.d / 2 + TILE / 2 + j * TILE, 0, 1, 0, -0.0);
  // each wall's +z side faces into the room
  const sides: [number, number, number, number][] = [[0, -1, 0, tw], [0, 1, Math.PI, tw], [-1, 0, Math.PI / 2, td], [1, 0, -Math.PI / 2, td]];
  for (const [sx, sz, rot, n] of sides) for (let k = 0; k < n; k++) {
    const along = -n * TILE / 2 + TILE / 2 + k * TILE;
    const x = sx ? (sx * r.w) / 2 : along, z = sz ? (sz * r.d) / 2 : along;
    const isDoor = sz === 1 && Math.abs(x - r.door.x) < 0.1;
    const window = !r.dark && !isDoor && (k === 1 || k === n - 2) && sz !== -1 && n > 2;
    const plain = r.dark ? ['wall', 'wall_cracked', 'wall', 'wall_broken'][(k + sx * 3 + sz * 5 + 8) % 4] : 'wall';
    put(r, isDoor ? 'wall_doorway' : window ? 'wall_window_closed' : plain, x, z, rot, 1, 0);
  }
  // a closed wooden door fills the doorway
  const door = box(2.1, 2.9, 0.15, 0x5a3a22);
  door.position.set(r.ox + r.door.x, FLOOR_Y + 1.45, r.oz + r.d / 2 + 0.1); scene.add(door);
  for (const s of [-1, 1]) {
    const band = box(2.2, 0.15, 0.2, 0x2e2622); band.position.set(r.ox + r.door.x, FLOOR_Y + 1.45 + s * 0.8, r.oz + r.d / 2 + 0.02); scene.add(band);
  }
  // darkness around the room, seen where walls near the camera fade out
  const dark = new THREE.Mesh(new THREE.BoxGeometry(r.w + 8, 14, r.d + 8), new THREE.MeshBasicMaterial({ color: 0x0d0906, side: THREE.BackSide, fog: false }));
  dark.position.set(r.ox, 3, r.oz); scene.add(dark);
  // ceiling and beams
  const ceil = box(r.w + 1, 0.3, r.d + 1, r.dark ? 0x2a2826 : 0x3b2a1e);
  ceil.position.set(r.ox, WALL_H + 0.15, r.oz); ceil.castShadow = false; scene.add(ceil);
  for (let i = 1; i < tw; i++) {
    const beam = box(0.4, 0.45, r.d, r.dark ? 0x3e3a36 : 0x5c4030);
    beam.position.set(r.ox - r.w / 2 + i * TILE, WALL_H - 0.22, r.oz); beam.castShadow = false; scene.add(beam);
  }
  // torches by the door
  for (const s of [-1, 1]) put(r, 'torch_mounted', r.door.x + s * 2.6, r.d / 2 - 0.5, Math.PI, 1, 0, 2.2);
}

function buildTavern(r: Room): void {
  const W = r.w / 2, D = r.d / 2;
  // bar along the back wall, kegs behind it
  put(r, 'table_long', -3, -D + 3.2, Math.PI / 2, 1, 0.9);
  put(r, 'bottle_A_labeled_green', -4, -D + 3.2, 0, 1, 0, 1);
  put(r, 'bottle_B_brown', -2.2, -D + 3.0, 0, 1, 0, 1);
  put(r, 'plate_stack', -3.2, -D + 3.3, 0, 0.8, 0, 1);
  put(r, 'keg_decorated', -4, -D + 1.3, 0, 1, 0.8);
  put(r, 'barrel_small_stack', 1, -D + 1, 0, 1, 0.8);
  put(r, 'shelf_small_candles', -1, -D + 0.5, 0, 1, 0, 2.6);
  put(r, 'banner_patternA_red', 4, -D + 0.1, 0, 1, 0);
  // tables with stools and food
  for (const [x, z] of [[2.5, -0.5], [5.2, 2.6], [-4.5, 2.4]]) {
    put(r, 'table_medium', x, z, 0.3, 1, 0.9);
    put(r, 'plate_food_A', x, z, 0.8, 0.7, 0, 1);
    put(r, 'candle_lit', x + 0.5, z - 0.4, 0, 0.6, 0, 1);
    for (const [dx, dz] of [[1.4, 0], [-1.4, 0], [0, 1.4]]) put(r, 'stool', x + dx, z + dz, 0, 1, 0);
  }
  put(r, 'barrel_large', W - 1.2, -D + 1.2, 0, 1, 0.8);
  put(r, 'crates_stacked', -W + 1.4, D - 2.6, 0.3, 1, 0.8);
  put(r, 'rug_rectangle_A', 0, 2.6, 0, 1, 0);
  put(r, 'banner_shield_red', -W + 0.1, -1.5, Math.PI / 2, 1, 0);
  put(r, 'banner_shield_red', W - 0.1, -1.5, -Math.PI / 2, 1, 0);
}

function buildSmithy(r: Room): void {
  const W = r.w / 2, D = r.d / 2;
  put(r, 'table_long', 0, -D + 3.4, Math.PI / 2, 1, 0.9);            // counter
  put(r, 'sword_shield', -3, -D + 0.3, 0, 1, 0, 1.8);
  put(r, 'sword_shield', 3, -D + 0.3, 0, 1, 0, 1.8);
  put(r, 'weaponrack', -W + 1, 0, Math.PI / 2, 7, 0.6);
  put(r, 'weaponrack', -W + 1, 2.5, Math.PI / 2, 7, 0.6);
  put(r, 'chest', W - 1.3, -D + 1.3, -Math.PI / 4, 1, 0.8);
  put(r, 'crates_stacked', W - 1.4, D - 2.4, 0.2, 1, 0.8);
  put(r, 'barrel_large', -W + 1.2, -D + 1.2, 0, 0.8, 0.8);
  put(r, 'resource_stone', 3.6, 1.2, 0.5, 4, 0.6);
  put(r, 'banner_thin_yellow', 0, -D + 0.1, 0, 1, 0);
  // an anvil and a glowing hearth
  const anvil = box(1.1, 0.5, 0.5, 0x3d3f44); anvil.position.set(r.ox + 1.8, FLOOR_Y + 1.0, r.oz - 0.4); scene.add(anvil);
  const foot = box(0.5, 0.8, 0.45, 0x2c2e32); foot.position.set(r.ox + 1.8, FLOOR_Y + 0.4, r.oz - 0.4); scene.add(foot);
  addCollider({ x: r.ox + 1.8, z: r.oz - 0.4, r: 0.8 });
  const hearth = box(2.6, 1.0, 1.4, 0x6b6560); hearth.position.set(r.ox - 3.4, FLOOR_Y + 0.5, r.oz - D + 1.2); scene.add(hearth);
  const coals = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.1, 1.0), new THREE.MeshBasicMaterial({ color: 0xff6a20 }));
  coals.position.set(r.ox - 3.4, FLOOR_Y + 1.03, r.oz - D + 1.2); scene.add(coals);
  addCollider({ x: r.ox - 3.4, z: r.oz - D + 1.2, r: 1.3 });
}

function buildStore(r: Room): void {
  const W = r.w / 2, D = r.d / 2;
  put(r, 'table_medium_tablecloth', 0, -D + 2.6, 0, 1, 0.9);         // counter
  put(r, 'coin_stack_medium', 0.4, -D + 2.6, 0, 0.6, 0, 1);
  put(r, 'book_set', -0.5, -D + 2.5, 0.3, 1, 0, 1);
  put(r, 'wall_shelves', -4, -D, 0, 1, 0);
  put(r, 'shelf_B_large_decorated', 3.5, -D + 0.3, 0, 1, 0, 1.4);
  put(r, 'shelf_B_large_decorated', 3.5, -D + 0.3, 0, 1, 0, 2.4);
  put(r, 'cabinet_medium_decorated', W - 0.6, 0.5, -Math.PI / 2, 1, 0.8);
  put(r, 'barrel_large', -W + 1.1, 1.8, 0, 0.8, 0.8);
  put(r, 'box_stacked', -W + 1.6, -0.6, 0.2, 0.6, 0.8);
  put(r, 'trunk_medium_A', W - 1.4, D - 1.4, -0.4, 1, 0.8);
  put(r, 'sack', 2.5, 2.2, 0.4, 5, 0.5);
  put(r, 'rug_oval_A', 0, 1.2, 0, 1, 0);
  put(r, 'candle_triple', 1.2, -D + 2.4, 0, 0.8, 0, 1);
}

function buildInn(r: Room): void {
  const W = r.w / 2, D = r.d / 2;
  // a long bar on the east side, kegs and shelves behind it
  put(r, 'table_long_tablecloth_decorated_A', 4.2, -1.5, 0, 1, 0.9);
  put(r, 'keg', W - 0.9, -3.2, -Math.PI / 2, 1, 0.8);
  put(r, 'keg_decorated', W - 0.9, -1.2, -Math.PI / 2, 1, 0.8);
  put(r, 'shelf_large', W - 0.3, 1.4, -Math.PI / 2, 1, 0);
  put(r, 'bottle_A_labeled_green', 4.0, -2.2, 0, 1, 0, 1);
  put(r, 'plate_stack', 4.3, -0.6, 0, 0.8, 0, 1);
  put(r, 'candle_triple', 4.1, -1.4, 0, 0.8, 0, 1);
  // a reading corner for Iselde: armchair, rug, bookshelf
  put(r, 'rug_oval_A', -4.5, -3.0, 0, 1, 0);
  put(r, 'armchair', -5.4, -3.6, 0.5, 1, 0.8);
  put(r, 'shelf_B_large_decorated', -3, -D + 0.3, 0, 1, 0, 0);
  put(r, 'table_small_decorated_A', -3.6, -2.2, 0, 1, 0.8);
  put(r, 'book_set', -3.6, -2.2, 0.4, 1, 0, 0.95);
  put(r, 'pictureframe_large_A', 1.5, -D + 0.15, 0, 1, 0, 1.6);
  // tables in the middle
  for (const [x, z] of [[0, 0.5], [-4.5, 2.6], [1.5, 3.4]]) {
    put(r, 'table_medium', x, z, 0.4, 1, 0.9);
    put(r, 'plate_food_A', x, z, 0.2, 0.7, 0, 1);
    put(r, 'candle_lit', x - 0.4, z + 0.3, 0, 0.6, 0, 1);
    for (const [dx, dz] of [[1.4, 0], [-1.4, 0]]) put(r, 'chair', x + dx, z + dz, dx > 0 ? -Math.PI / 2 : Math.PI / 2, 1, 0);
  }
  put(r, 'barrel_large', -W + 1.1, D - 2.4, 0, 0.9, 0.8);
  put(r, 'banner_thin_yellow', -W + 0.1, 0, Math.PI / 2, 1, 0);
}

/** Hearthold's lodge: long tables for the miners, kegs, a fur-strewn corner and a bed by the wall. */
function buildLodge(r: Room): void {
  const W = r.w / 2, D = r.d / 2;
  put(r, 'table_long', -2, -0.6, 0, 1, 0.9);
  put(r, 'table_long', 3, 1.6, 0, 1, 0.9);
  for (const [x, z] of [[-2, -0.6], [3, 1.6]]) {
    for (const dx of [-1.6, 0, 1.6]) for (const side of [-1, 1]) put(r, 'stool', x + dx, z + side * 1.1, 0, 1, 0);
    put(r, 'plate_food_A', x - 0.8, z, 0.3, 0.7, 0, 1);
    put(r, 'candle_lit', x + 0.6, z, 0, 0.6, 0, 1);
    put(r, 'bottle_B_brown', x, z + 0.2, 0, 1, 0, 1);
  }
  put(r, 'keg_decorated', W - 0.9, -D + 1.2, -Math.PI / 2, 1, 0.8);
  put(r, 'keg', W - 0.9, -D + 3.0, -Math.PI / 2, 1, 0.8);
  put(r, 'barrel_small_stack', -W + 1.0, -D + 1.0, 0, 1, 0.8);
  put(r, 'shelf_small_candles', 1.5, -D + 0.5, 0, 1, 0, 2.6);
  put(r, 'banner_thin_yellow', -W + 0.1, -1, Math.PI / 2, 1, 0);
  put(r, 'rug_rectangle_A', -3.5, 3.4, 0, 1, 0);
  put(r, 'armchair', -4.6, 2.6, 2.4, 1, 0.8);
  put(r, 'bed_floor', W - 1.6, D - 2.4, 0, 1, 0.8);
  put(r, 'trunk_medium_A', -W + 1.0, D - 2.2, Math.PI / 2, 1, 0.8);
  put(r, 'crates_stacked', W - 1.2, 0.6, 0.2, 1, 0.8);
}

function buildKeep(r: Room): void {
  const W = r.w / 2, D = r.d / 2;
  // great hall: a long table, the captain's seat at the head, banners and pillars
  put(r, 'rug_rectangle_A', 0, 0, Math.PI / 2, 1.4, 0);
  put(r, 'table_long', 0, -1.5, 0, 1, 0.9);
  put(r, 'table_long', 0, 1.5, 0, 1, 0.9);
  for (const z of [-2.5, -0.5, 0.5, 2.5]) for (const s of [-1, 1]) put(r, 'chair', s * 1.3, z, s > 0 ? -Math.PI / 2 : Math.PI / 2, 1, 0);
  put(r, 'plate_food_A', 0, -1.2, 0, 0.7, 0, 1);
  put(r, 'candle_triple', 0, 0.6, 0, 0.8, 0, 1);
  put(r, 'chair_A_wood', 0, -D + 2.2, 0, 1.4, 0.6);
  for (const x of [-6, 6]) for (const z of [-3, 3]) put(r, 'pillar', x, z, 0, 1, 0.5);
  put(r, 'banner_patternA_red', -3, -D + 0.1, 0, 1, 0);
  put(r, 'banner_patternA_red', 3, -D + 0.1, 0, 1, 0);
  put(r, 'banner_shield_red', -W + 0.1, -2, Math.PI / 2, 1, 0);
  put(r, 'banner_shield_red', W - 0.1, -2, -Math.PI / 2, 1, 0);
  put(r, 'sword_shield', -W + 0.3, 2.5, Math.PI / 2, 1, 0, 1.8);
  put(r, 'sword_shield', W - 0.3, 2.5, -Math.PI / 2, 1, 0, 1.8);
  put(r, 'weaponrack', W - 1, -D + 1.2, -Math.PI / 4, 7, 0.6);
  put(r, 'chest_gold', -W + 1.3, -D + 1.3, Math.PI / 4, 1, 0.8);
  put(r, 'barrel_small_stack', -W + 1.2, D - 2.4, 0, 1, 0.8);
}

/**
 * A wall across the inside of a room, `n` tiles long from local (x0, z0) along +x (or +z if `alongZ`),
 * with doorways at the listed tile indices. Adds colliders so nothing walks through it.
 */
function innerWall(r: Room, x0: number, z0: number, n: number, alongZ: boolean, doors: number[]): void {
  for (let k = 0; k < n; k++) {
    const c = k * TILE + TILE / 2;
    const x = alongZ ? x0 : x0 + c, z = alongZ ? z0 + c : z0;
    const door = doors.includes(k);
    put(r, door ? 'wall_arched' : ['wall', 'wall_cracked'][k % 2], x, z, alongZ ? Math.PI / 2 : 0, 1, 0);
    const offs = door ? [-1.75, 1.75] : [-1.5, -0.5, 0.5, 1.5];
    for (const o of offs) addCollider({ x: r.ox + (alongZ ? x : x + o), z: r.oz + (alongZ ? z + o : z), r: door ? 0.45 : 0.7 });
  }
}

/**
 * The Old Barrow, a small dungeon (24 x 28 m), rooms from the door (south) inwards:
 * entry hall, a side vault to the west, the pillared hall, and the crypt of the Barrow King at the north end.
 * Enemies and chests for it are placed in spawns.json and treasure.json (room "barrow").
 */
function buildBarrow(r: Room): void {
  const W = r.w / 2, D = r.d / 2; // 12, 14
  innerWall(r, -W, 2, 6, false, [3]);           // entry hall | pillared hall, door at x = 2
  innerWall(r, -4, 2, 3, true, [1]);            // entry hall | west vault, door at z = 8
  innerWall(r, -W, -6, 6, false, [1]);          // pillared hall | crypt, door at x = -6
  // entry hall: rubble, broken furniture, old weapons
  put(r, 'rubble_large', 9, 11, 0.4, 1, 0.8);
  put(r, 'rubble_half', 6, 4.5, 1.2, 1, 0);
  put(r, 'table_long_broken', 8, 7, 0.3, 1, 0.8);
  put(r, 'sword_shield_broken', W - 0.3, 9, -Math.PI / 2, 1, 0, 1.6);
  put(r, 'barrel_small', 10.5, 3.5, 0, 1, 0.7);
  put(r, 'candle_melted', 7.6, 7.2, 0, 1, 0, 0.95);
  // west vault: bedrolls, a trunk, keys on the wall
  put(r, 'bed_floor', -9.5, 11.5, 0, 1, 0);
  put(r, 'bed_floor', -6.5, 11.5, 0, 1, 0);
  put(r, 'trunk_large_A', -10.6, 4.5, Math.PI / 2, 1, 0.8);
  put(r, 'keyring_hanging', -W + 0.2, 8, Math.PI / 2, 1, 0, 1.6);
  put(r, 'coin_stack_large', -8, 4, 0.6, 1, 0);
  // pillared hall
  for (const x of [-7, 0, 7]) for (const z of [-3.2, -0.6]) {
    if (x === 0 && z === -0.6) continue;
    put(r, 'column', x, z, 0, 1, 0.55);
  }
  put(r, 'floor_tile_big_spikes', 5, -2, 0, 1, 0);
  put(r, 'rubble_half', -10, 0, 0.5, 1, 0);
  put(r, 'banner_patternC_green', 0, 2 - 0.4, Math.PI, 1, 0, 0);
  // the crypt: the king's dais, pillars, banners and his hoard
  for (const x of [-9, -3, 3, 9]) put(r, 'pillar_decorated', x, -10, 0, 1, 0.55);
  const dais = box(8, 0.4, 3.4, 0x4a4642); dais.position.set(r.ox + 4, FLOOR_Y + 0.2, r.oz - D + 2); scene.add(dais);
  put(r, 'coin_stack_large', 6.5, -D + 1.4, 0, 1, 0, 0.4);
  put(r, 'coin_stack_large', 1.5, -D + 1.6, 1.1, 1, 0, 0.4);
  put(r, 'banner_patternC_green', -4, -D + 0.1, 0, 1, 0);
  put(r, 'banner_patternC_green', 4, -D + 0.1, 0, 1, 0);
  for (const [x, z] of [[-W + 1, -D + 1], [W - 1, -D + 1]]) put(r, 'torch_lit', x, z, 0, 1, 0);
}

/**
 * Rimefall Grotto, a small ice cave behind the frozen waterfall (16 x 16 m): ice crystals along the walls, icicles,
 * a frozen pool, and in the far corner the camp where Keeper Halden wrote the last page of his diary.
 * Monsters, a chest and the page are placed in spawns.json and treasure.json (room "grotto").
 */
function buildGrotto(r: Room): void {
  const W = r.w / 2, D = r.d / 2;
  const ice = new THREE.MeshStandardMaterial({ color: 0xbfe6f6, emissive: 0x3a7a9a, emissiveIntensity: 0.45, roughness: 0.15, transparent: true, opacity: 0.85, flatShading: true });
  const rng = mulberry32(77);
  const crystal = (x: number, z: number, size: number) => {
    for (let i = 0; i < 3; i++) {
      const c = new THREE.Mesh(new THREE.ConeGeometry(0.3 * size, (1 + rng()) * size, 5), ice);
      c.position.set(r.ox + x + (rng() - 0.5) * size, FLOOR_Y + 0.4 * size, r.oz + z + (rng() - 0.5) * size);
      c.rotation.set((rng() - 0.5) * 0.6, rng() * 3, (rng() - 0.5) * 0.6); scene.add(c);
    }
    addCollider({ x: r.ox + x, z: r.oz + z, r: 0.55 * size });
  };
  for (const [x, z, s] of [[-W + 1.2, -4, 1.6], [-W + 1, 3, 1.2], [W - 1.2, -2, 1.5], [W - 1, 4.5, 1.1], [-3, -D + 1.2, 1.4], [4, -D + 1, 1.7], [-1.5, 1.5, 1.0]]) crystal(x, z, s);
  for (let i = 0; i < 26; i++) {
    const len = 0.6 + rng() * 1.6, c = new THREE.Mesh(new THREE.ConeGeometry(0.15 + rng() * 0.15, len, 5), ice);
    c.rotation.x = Math.PI; c.position.set(r.ox + (rng() - 0.5) * (r.w - 2), WALL_H - len / 2, r.oz + (rng() - 0.5) * (r.d - 2)); scene.add(c);
  }
  const pool = new THREE.Mesh(new THREE.CircleGeometry(2.6, 18).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9fd2e6, emissive: 0x1d4a5a, emissiveIntensity: 0.5, roughness: 0.08 }));
  pool.position.set(r.ox + 2.5, FLOOR_Y + 0.04, r.oz - 2); scene.add(pool);
  // Halden's last camp: a bedroll, a cold lantern, his satchel
  put(r, 'bed_floor', -W + 2, -D + 2.2, Math.PI / 2, 1, 0);
  put(r, 'candle_melted', -W + 3.6, -D + 1.2, 0, 1, 0);
  put(r, 'trunk_medium_A', -W + 1.2, -D + 4.4, Math.PI / 2, 1, 0.8);
  const glow = new THREE.PointLight(0x7fd0ff, 10, 14, 1.6); glow.position.set(r.ox + 2.5, 1.2, r.oz - 2); scene.add(glow);
}
