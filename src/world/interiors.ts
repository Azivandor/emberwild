import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { ROOM_IDS } from '../data';
import { prop, propSize } from '../engine/assets';
import { box } from '../engine/materials';
import { hemi, scene, sun } from '../engine/renderer';
import { state } from '../game/state';
import { $ } from '../ui/dom';
import { addCollider } from './collision';
import { bridgeDeck, heightAt } from './terrain';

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
  /** Cold underground: how cold it is in here (0 for none; 1 is a highland day; see game/cold.ts). */
  cold: number;
  /** A lower level: its door leads back up into this room, at local (x, z), not out to the street. */
  parent: { id: string; x: number; z: number; up: boolean } | null;
}

interface RoomDef {
  name: string; tw: number; td: number; build: (r: Room) => void;
  /** Fighting and spells are allowed (dungeons). */
  combat?: boolean;
  /** Dim and cold, lit only by the torch the player carries. */
  dark?: boolean;
  /** Cold underground (mines): how cold, as exposure (1 is a highland day). Only a brazier warms you in here. */
  cold?: number;
  /** Entered from inside another room, at its local (x, z) (a shaft down), instead of from the street. */
  under?: { room: string; x: number; z: number };
  /** With `under`: this level is above the other one (a stair up), not below it. */
  up?: boolean;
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
  mine: { name: 'The Frozen Mine', tw: 6, td: 8, build: buildMine, combat: true, dark: true, cold: 1, floor: 'floor_dirt_large' },
  deepmine: {
    name: 'The Deep Workings', tw: 7, td: 7, build: buildDeepMine, combat: true, dark: true, cold: 1.6,
    floor: 'floor_tile_large_rocks', under: { room: 'mine', x: -7, z: -12 },
  },
  hut: { name: "Grisel's Hut", tw: 3, td: 3, build: buildHut, floor: 'floor_wood_large_dark' },
  rootdeep: { name: 'The Rootdeep', tw: 7, td: 8, build: buildRootdeep, combat: true, dark: true, floor: 'floor_dirt_large' },
  chapel: { name: 'The Sunken Chapel', tw: 6, td: 7, build: buildChapel, combat: true, dark: true, floor: 'floor_tile_large_rocks' },
  spire: { name: 'The Rime Spire', tw: 6, td: 6, build: buildSpireHall, combat: true, dark: true, cold: 1.3, floor: 'floor_tile_large' },
  spirestair: {
    name: 'The Frozen Stair', tw: 5, td: 7, build: buildSpireStair, combat: true, dark: true, cold: 1.6,
    floor: 'floor_tile_large', under: { room: 'spire', x: 0, z: -9 }, up: true,
  },
  spirecrown: {
    name: 'The Crown of the Spire', tw: 6, td: 6, build: buildSpireCrown, combat: true, dark: true, cold: 2,
    floor: 'floor_tile_large', under: { room: 'spirestair', x: 5, z: -11 }, up: true,
  },
};

/** Braziers in cold rooms: standing near one warms you (game/cold.ts), like a campfire outdoors. */
export const ROOM_FIRES: { x: number; z: number }[] = [];

export const rooms: Record<string, Room> = {};
Object.entries(DEFS).forEach(([id, def], i) => {
  const w = def.tw * TILE, d = def.td * TILE;
  rooms[id] = {
    id, name: def.name, ox: 1500 + i * 80, oz: 1500, w, d, door: { x: doorX(def.tw), z: d / 2 - 1.4 }, outside: null,
    combat: !!def.combat, dark: !!def.dark, cold: def.cold ?? 0, parent: def.under ? { id: def.under.room, x: def.under.x, z: def.under.z, up: !!def.up } : null,
  };
});

/** The street door a room is reached from, following lower levels up to the room with a street door. */
export function streetDoor(r: Room): { x: number; z: number; facing: number } | null {
  for (let i = 0; r.parent && i < 8; i++) r = rooms[r.parent.id];
  return r.outside;
}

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
/** Ground outdoors: the land, a bridge deck, or a floor the player built. */
export const outdoorGround = (x: number, z: number) => Math.max(heightAt(x, z), bridgeDeck(x, z), builtGround(x, z));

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
  const r = currentRoom(), o = r && streetDoor(r);
  return o ?? p;
}

/** Keep a point inside the current room's walls (margin m from the walls). */
export function clampToRoom(p: { x: number; z: number }, m: number): void {
  const r = currentRoom(); if (r) clampInRoom(p, r, m);
}
export const CEILING = WALL_H;

// ---- doors ----

export type DoorHit = { room: Room; exit: boolean };

/** Where a lower level's shaft is, in world coordinates. */
const shaftPos = (child: Room) => { const p = rooms[child.parent!.id]; return { x: p.ox + child.parent!.x, z: p.oz + child.parent!.z }; };

/** The door the player is standing at, if any. */
export function doorAt(p: { x: number; z: number }): DoorHit | null {
  const r = currentRoom();
  if (r) {
    if (Math.hypot(p.x - (r.ox + r.door.x), p.z - (r.oz + r.door.z)) < 2.4) return { room: r, exit: true };
    for (const c of Object.values(rooms)) if (c.parent?.id === r.id) { const s = shaftPos(c); if (Math.hypot(p.x - s.x, p.z - s.z) < 2.4) return { room: c, exit: false }; }
    return null;
  }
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
    if (hit.exit && r.parent) {
      // back up the shaft into the level above
      state.indoors = r.parent.id;
      const s = shaftPos(r);
      who.pos.set(s.x, FLOOR_Y, s.z + 2.4);
      who.facing = 0;
    } else if (hit.exit) {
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
/** Where the torch the player carries is, in dark rooms (set by the game loop each frame). */
export const torchAt = new THREE.Vector3();

/** After the day/night update: indoors, swap daylight for warm lamplight. */
export function applyIndoorLighting(): void {
  const r = currentRoom();
  if (!r) { lamp.intensity = 0; return; }
  sun.intensity = 0;
  if (r.dark) {
    // a torch the player carries
    lamp.position.copy(torchAt);
    lamp.intensity = 13 + Math.sin(performance.now() * 0.013) * 1;
    lamp.color.setHex(r.cold ? 0xffdcc0 : 0xffc68a);
    hemi.color.copy(COLD_SKY); hemi.groundColor.copy(COLD_GROUND); hemi.intensity = r.cold ? 0.8 : 0.55;
    if (r.cold) hemi.color.setHex(0x8fb4e0);
  } else {
    lamp.position.set(r.ox, WALL_H - 0.8, r.oz);
    lamp.intensity = 14; lamp.color.setHex(0xffc68a);
    hemi.color.copy(WARM_SKY); hemi.groundColor.copy(WARM_GROUND); hemi.intensity = 0.95;
  }
  const fog = scene.fog as THREE.Fog;
  fog.near = 400; fog.far = 900;
}

// ---- building the rooms ----

/** Cobweb material: spokes and a spiral drawn on a canvas, pale and see-through. */
let _webMat: THREE.MeshBasicMaterial | null = null;
export function webMat(): THREE.MeshBasicMaterial {
  if (_webMat) return _webMat;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(235,235,245,0.85)'; g.lineWidth = 2;
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + Math.cos(a) * 128, 128 + Math.sin(a) * 128); g.stroke(); }
  g.lineWidth = 1.4; g.beginPath();
  for (let t = 0; t < 1; t += 0.002) { const a = t * Math.PI * 2 * 9, r = 8 + t * 118; const px = 128 + Math.cos(a) * r, py = 128 + Math.sin(a) * r; if (t === 0) g.moveTo(px, py); else g.lineTo(px, py); }
  g.stroke();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return (_webMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: 0.8 }));
}


export function buildInteriors(): void {
  for (const [id, def] of Object.entries(DEFS)) {
    if (!ROOM_IDS.includes(id)) throw new Error(`Interior "${id}" is missing from ROOM_IDS in data/index.ts`);
    const r = rooms[id];
    if (!r.outside && !r.parent) throw new Error(`Interior "${id}" has no street door (setDoor)`);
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

/** An iron brazier full of coals at local (x, z): warms whoever stands near it. */
function brazier(r: Room, x: number, z: number): void {
  ROOM_FIRES.push({ x: r.ox + x, z: r.oz + z });
  const g = new THREE.Group(); g.position.set(r.ox + x, FLOOR_Y, r.oz + z);
  for (let i = 0; i < 3; i++) {
    const leg = box(0.12, 0.9, 0.12, 0x2a2a2e), a = (i / 3) * Math.PI * 2;
    leg.position.set(Math.cos(a) * 0.4, 0.45, Math.sin(a) * 0.4); g.add(leg);
  }
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.45, 0.4, 10), new THREE.MeshStandardMaterial({ color: 0x3a3a3e, roughness: 0.6, metalness: 0.4 }));
  bowl.position.y = 1.0; g.add(bowl);
  const coals = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.06, 10), new THREE.MeshBasicMaterial({ color: 0xff6a20 }));
  coals.position.y = 1.2; g.add(coals);
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.9, 6), new THREE.MeshBasicMaterial({ color: 0xffa23a, transparent: true, opacity: 0.85 }));
  flame.position.y = 1.6; g.add(flame);
  scene.add(g);
  addCollider({ x: r.ox + x, z: r.oz + z, r: 0.8 });
}

/** A timber prop across a mine tunnel: two posts against the side walls and a beam over them, at local z. */
function timbers(r: Room, z: number, x0: number, x1: number): void {
  for (const x of [x0, x1]) {
    const post = box(0.4, WALL_H, 0.4, 0x5a4028); post.position.set(r.ox + x, FLOOR_Y + WALL_H / 2, r.oz + z); scene.add(post);
    addCollider({ x: r.ox + x, z: r.oz + z, r: 0.35 });
  }
  // flush with the ceiling, above the highest the camera goes indoors, so it never blocks the view
  const beam = box(Math.abs(x1 - x0) + 0.6, 0.24, 0.45, 0x4a3420); beam.position.set(r.ox + (x0 + x1) / 2, WALL_H - 0.12, r.oz + z); scene.add(beam);
}

/** Mine rails on the floor from local (x0, z0) to (x1, z1). */
function rails(r: Room, x0: number, z0: number, x1: number, z1: number): void {
  const len = Math.hypot(x1 - x0, z1 - z0), a = Math.atan2(x1 - x0, z1 - z0), g = new THREE.Group();
  g.position.set(r.ox + (x0 + x1) / 2, FLOOR_Y, r.oz + (z0 + z1) / 2); g.rotation.y = a;
  for (const s of [-0.5, 0.5]) { const rail = box(0.1, 0.1, len, 0x6a6e76); rail.position.set(s, 0.08, 0); g.add(rail); }
  for (let t = -len / 2 + 0.4; t < len / 2; t += 0.9) { const tie = box(1.5, 0.08, 0.3, 0x4a3420); tie.position.set(0, 0.03, t); g.add(tie); }
  scene.add(g);
}

/** A mine cart at local (x, z), turned rot, full of ore of the given colour. */
function mineCart(r: Room, x: number, z: number, rot: number, ore: number): void {
  const g = new THREE.Group(); g.position.set(r.ox + x, FLOOR_Y, r.oz + z); g.rotation.y = rot;
  const tub = box(1.3, 0.8, 1.8, 0x5a4a3a); tub.position.y = 0.75; g.add(tub);
  const load = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), new THREE.MeshStandardMaterial({ color: ore, flatShading: true, roughness: 0.5 }));
  load.position.y = 1.15; load.scale.set(1, 0.5, 1.4); g.add(load);
  for (const sx of [-0.7, 0.7]) for (const sz of [-0.55, 0.55]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.12, 10), new THREE.MeshStandardMaterial({ color: 0x2e2e32 }));
    wheel.rotation.z = Math.PI / 2; wheel.position.set(sx, 0.28, sz); g.add(wheel);
  }
  scene.add(g); addCollider({ x: r.ox + x, z: r.oz + z, r: 1.0 });
}

let _roomIce: THREE.MeshStandardMaterial | null = null;
const roomIce = () => _roomIce ??= new THREE.MeshStandardMaterial({ color: 0xbfe6f6, emissive: 0x3a7a9a, emissiveIntensity: 0.45, roughness: 0.15, transparent: true, opacity: 0.85, flatShading: true });

/** A cluster of ice crystals at local (x, z); blocks movement if `solid`. */
function iceCluster(r: Room, x: number, z: number, size: number, rng: () => number, solid = true): void {
  for (let i = 0; i < 3; i++) {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.3 * size, (1 + rng()) * size, 5), roomIce());
    c.position.set(r.ox + x + (rng() - 0.5) * size, FLOOR_Y + 0.4 * size, r.oz + z + (rng() - 0.5) * size);
    c.rotation.set((rng() - 0.5) * 0.6, rng() * 3, (rng() - 0.5) * 0.6); scene.add(c);
  }
  if (solid) addCollider({ x: r.ox + x, z: r.oz + z, r: 0.55 * size });
}

/** A seam of silver in the rock at local (x, z): pale glints. */
function silverSeam(r: Room, x: number, z: number, rng: () => number): void {
  const m = new THREE.MeshStandardMaterial({ color: 0xdfe6ee, emissive: 0x8aa4c0, emissiveIntensity: 0.35, metalness: 0.6, roughness: 0.3, flatShading: true });
  for (let i = 0; i < 5; i++) {
    const c = new THREE.Mesh(new THREE.OctahedronGeometry(0.18 + rng() * 0.2, 0), m);
    c.position.set(r.ox + x + (rng() - 0.5) * 1.4, FLOOR_Y + 0.6 + rng() * 2.2, r.oz + z + (rng() - 0.5) * 1.4); scene.add(c);
  }
}

/** Icicles hanging from the ceiling across a part of the room (local x0..x1, z0..z1). */
function icicles(r: Room, x0: number, x1: number, z0: number, z1: number, n: number, rng: () => number): void {
  for (let i = 0; i < n; i++) {
    const len = 0.5 + rng() * 1.4, c = new THREE.Mesh(new THREE.ConeGeometry(0.12 + rng() * 0.14, len, 5), roomIce());
    c.rotation.x = Math.PI; c.position.set(r.ox + x0 + rng() * (x1 - x0), WALL_H - len / 2, r.oz + z0 + rng() * (z1 - z0)); scene.add(c);
  }
}

/** Rough rock and frost along the foot of every wall, so a dungeon room reads as a tunnel cut in the mountain. */
function rockyWalls(r: Room, rng: () => number, frost: number): void {
  const rock = new THREE.MeshStandardMaterial({ color: 0x6a6660, roughness: 0.95, flatShading: true });
  const snow = new THREE.MeshStandardMaterial({ color: 0xe8f2f8, roughness: 0.8, flatShading: true });
  const W = r.w / 2, D = r.d / 2;
  const lump = (x: number, z: number) => {
    if (Math.abs(x - r.door.x) < 2.2 && z > D - 2) return; // keep the doorway clear
    const s = 0.5 + rng() * 0.7, m = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), rng() < frost ? snow : rock);
    m.scale.set(s * (1 + rng()), s * (0.8 + rng() * 1.2), s * (1 + rng())); m.rotation.set(rng() * 3, rng() * 3, rng() * 3);
    m.position.set(r.ox + x, FLOOR_Y + s * 0.3, r.oz + z); scene.add(m);
  };
  for (let x = -W + 1; x < W; x += 1.6 + rng()) { lump(x, -D + 0.3); lump(x, D - 0.3); }
  for (let z = -D + 1; z < D; z += 1.6 + rng()) { lump(-W + 0.3, z); lump(W - 0.3, z); }
}

/**
 * The Frozen Mine, upper workings (24 x 32 m), from the mouth (south) inwards: the entry hall with a brazier and
 * carts, the silver gallery where Brisk's last shift stands frozen and walking, and the breach, where the ice
 * came up from below. A shaft at the back of the breach goes down to the deep workings (room "deepmine").
 * Monsters, chests and ledger pages are placed in spawns.json and treasure.json (room "mine").
 */
function buildMine(r: Room): void {
  const W = r.w / 2, D = r.d / 2, rng = mulberry32(311);
  rockyWalls(r, rng, 0.25);
  innerWall(r, -W, 6, 6, false, [3]);           // entry hall | gallery, arch at x = 2
  innerWall(r, -W, -6, 6, false, [1]);          // gallery | breach, arch at x = -6
  // entry hall: rails from the mouth to the arch, a cart, the miners' brazier and their gear
  rails(r, 2, D - 0.5, 2, 6);
  mineCart(r, 2, 9.5, 0, 0x8a8e96);
  for (const z of [13, 8.5]) timbers(r, z, -W + 0.4, W - 0.4);
  brazier(r, -7, 10.5);
  put(r, 'bed_floor', -10, 13.6, Math.PI / 2, 1, 0);
  put(r, 'crates_stacked', W - 1.4, 13.5, 0.2, 1, 0.8);
  put(r, 'barrel_small_stack', W - 1.2, 7.6, 0, 1, 0.8);
  put(r, 'sack', -W + 1.2, 7.8, 0.6, 5, 0.5);
  put(r, 'rubble_half', 7, 11, 1.2, 1, 0);
  put(r, 'candle_melted', -5.6, 11.6, 0, 1, 0);
  // the gallery: rails bending west, silver seams in the walls, the props sagging, frost on everything
  rails(r, 2, 6, -2, 0); rails(r, -2, 0, -6, -6);
  mineCart(r, -3.8, -3.2, -0.6, 0xc8d4e0);
  for (const z of [3, -3]) timbers(r, z, -W + 0.4, W - 0.4);
  for (const [x, z] of [[-W + 0.4, 4.5], [-W + 0.4, -1], [W - 0.4, 1.5], [W - 0.4, -4], [4, -6 + 0.4]]) silverSeam(r, x, z, rng);
  put(r, 'rubble_large', 9, -2.5, 0.4, 1, 0.8);
  put(r, 'rubble_half', -9.5, 1.5, 2.2, 1, 0);
  put(r, 'table_long_broken', 7.5, 4, 0.3, 1, 0.8);
  for (const [x, z, sz] of [[-9, -4.5, 0.8], [3, -5, 0.7], [10.5, 4.6, 0.6]]) iceCluster(r, x, z, sz, rng);
  icicles(r, -W, W, -6, 6, 14, rng);
  // the breach: the floor cracked open, ice welling up through it, and the shaft down to where it came from
  for (const [x, z, sz] of [[W - 1.3, -8, 1.6], [W - 1.2, -13.5, 1.8], [2, -D + 1.2, 1.5], [-2.5, -D + 1.3, 1.1], [7, -10.5, 1.0], [-W + 1.2, -8, 1.2]]) iceCluster(r, x, z, sz, rng);
  icicles(r, -W, W, -D, -6, 22, rng);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(2.4, 18).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9fd2e6, emissive: 0x1d4a5a, emissiveIntensity: 0.5, roughness: 0.08 }));
  pool.position.set(r.ox + 4, FLOOR_Y + 0.04, r.oz - 12); scene.add(pool);
  shaft(r, -7, -12);
}

/** The head of a shaft going down at local (x, z): a black pit, a timber rim, a frame with a pulley, a ladder. */
function shaft(r: Room, x: number, z: number): void {
  const X = r.ox + x, Z = r.oz + z;
  const pit = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.4).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x050505 }));
  pit.position.set(X, FLOOR_Y + 0.03, Z - 1); scene.add(pit);
  for (const [dx, dz, w, d] of [[0, -2.3, 2.8, 0.3], [0, 0.3, 2.8, 0.3], [-1.35, -1, 0.3, 2.6], [1.35, -1, 0.3, 2.6]]) {
    const b = box(w, 0.25, d, 0x4a3420); b.position.set(X + dx, FLOOR_Y + 0.12, Z + dz); scene.add(b);
  }
  for (const s of [-1, 1]) {
    const post = box(0.3, 3.4, 0.3, 0x5a4028); post.position.set(X + s * 1.5, FLOOR_Y + 1.7, Z - 1); scene.add(post);
    addCollider({ x: X + s * 1.5, z: Z - 1, r: 0.3 });
  }
  const beam = box(3.4, 0.3, 0.35, 0x4a3420); beam.position.set(X, FLOOR_Y + 3.3, Z - 1); scene.add(beam);
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.07, 6, 12), new THREE.MeshStandardMaterial({ color: 0x3a3a3e }));
  wheel.position.set(X, FLOOR_Y + 2.9, Z - 1); scene.add(wheel);
  const rope = box(0.05, 2.6, 0.05, 0xb8a27a); rope.position.set(X + 0.35, FLOOR_Y + 1.6, Z - 1); scene.add(rope);
  put(r, 'ladder', x, z - 2.1, 0, 4, 0, -1.2);
}

/**
 * The Deep Workings (28 x 28 m), at the bottom of the shaft: the miners' last camp by the ladder, and beyond it the
 * cavern they broke into, a hall of black ice round the frozen heart of the mountain, where Rimeheart wakes.
 * Morwen's mark is cut into the ice behind it. Monsters, the hoard and the last ledger pages are placed in
 * spawns.json and treasure.json (room "deepmine").
 */
function buildDeepMine(r: Room): void {
  const W = r.w / 2, D = r.d / 2, rng = mulberry32(512);
  rockyWalls(r, rng, 0.5);
  innerWall(r, -W, 4, 7, false, [2, 3, 4]);     // camp | cavern, three arches
  // the last camp: a brazier (the last warm place), bedrolls, tools dropped where they fell
  brazier(r, -8, 9);
  for (const [x, z, rot] of [[-11, 11.5, Math.PI / 2], [-11, 6.8, Math.PI / 2]] as const) put(r, 'bed_floor', x, z, rot, 1, 0);
  put(r, 'trunk_medium_A', -W + 1, 9, Math.PI / 2, 1, 0.8);
  put(r, 'barrel_small', 9.5, 11.5, 0, 1, 0.7);
  put(r, 'rubble_large', 10, 7, 0.8, 1, 0.8);
  put(r, 'candle_melted', -6.4, 10.4, 0, 1, 0);
  mineCart(r, 5, 9.5, 0.4, 0x2a3a4e);
  rails(r, 5, D - 0.5, 5, 4.5);
  for (const z of [10]) timbers(r, z, -W + 0.4, W - 0.4);
  put(r, 'ladder', 0, D - 1.2, Math.PI, 4, 0);
  // the cavern: black ice everywhere, crystals as tall as a man, pillars of ice, the dead held inside them
  const black = new THREE.MeshStandardMaterial({ color: 0x1e2c3a, emissive: 0x0c2a3a, emissiveIntensity: 0.5, roughness: 0.1, metalness: 0.2, flatShading: true });
  const floorIce = new THREE.Mesh(new THREE.CircleGeometry(11, 24).rotateX(-Math.PI / 2), black);
  floorIce.position.set(r.ox, FLOOR_Y + 0.14, r.oz - 5); scene.add(floorIce);
  for (const [x, z, sz] of [[-W + 1.4, -2, 1.8], [-W + 1.5, -9, 2.0], [W - 1.4, -1, 1.7], [W - 1.5, -8.5, 2.1], [-9, -D + 1.5, 1.6], [9, -D + 1.4, 1.5], [-5, 1.8, 1.0], [6, 2, 1.1]]) iceCluster(r, x, z, sz, rng);
  for (const [x, z] of [[-6.5, -4], [6.5, -4], [-4, -10], [4, -10]]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.0, WALL_H, 6), roomIce());
    col.position.set(r.ox + x, FLOOR_Y + WALL_H / 2, r.oz + z); scene.add(col);
    addCollider({ x: r.ox + x, z: r.oz + z, r: 0.9 });
  }
  // miners caught in the ice: dark shapes inside pale blocks
  for (const [x, z, rot] of [[-9.5, -5.5, 0.4], [9.8, -4.5, -0.3], [-2, -12.2, 0.1]] as const) {
    const g = new THREE.Group(); g.position.set(r.ox + x, FLOOR_Y, r.oz + z); g.rotation.y = rot;
    const body = box(0.6, 1.5, 0.4, 0x243038); body.position.y = 0.9; g.add(body);
    const head = box(0.4, 0.4, 0.4, 0x243038); head.position.y = 1.85; g.add(head);
    const block = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.4, 1.1), new THREE.MeshStandardMaterial({ color: 0xcdeaf6, transparent: true, opacity: 0.55, roughness: 0.1, emissive: 0x2a4a5a, emissiveIntensity: 0.3 }));
    block.position.y = 1.2; g.add(block);
    scene.add(g); addCollider({ x: r.ox + x, z: r.oz + z, r: 0.85 });
  }
  icicles(r, -W, W, -D, 4, 34, rng);
  // the frozen heart in the north wall, cracked open where Rimeheart tore itself free, and Morwen's mark round it
  const heartMat = new THREE.MeshStandardMaterial({ color: 0x9fe8ff, emissive: 0x3fb8e8, emissiveIntensity: 0.9, roughness: 0.1, flatShading: true, transparent: true, opacity: 0.9 });
  const heart = new THREE.Mesh(new THREE.IcosahedronGeometry(1.6, 0), heartMat);
  heart.position.set(r.ox, FLOOR_Y + 2.1, r.oz - D + 0.9); scene.add(heart);
  for (const [dx, dz, sz] of [[-2.4, -D + 1, 1.4], [2.4, -D + 1.1, 1.3]]) iceCluster(r, dx, dz, sz, rng);
  addCollider({ x: r.ox, z: r.oz - D + 0.9, r: 1.8 });
  const sigilMat = new THREE.MeshBasicMaterial({ color: 0x9fe0ff, transparent: true, opacity: 0.75 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.08, 6, 40), sigilMat);
  ring.rotation.x = -Math.PI / 2; ring.position.set(r.ox, FLOOR_Y + 0.18, r.oz - 7); scene.add(ring);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2, line = box(0.08, 0.02, 2.2, 0x9fe0ff, { emissive: 0x5fc8ff });
    line.position.set(r.ox + Math.sin(a) * 2.1, FLOOR_Y + 0.18, r.oz - 7 + Math.cos(a) * 2.1); line.rotation.y = a; scene.add(line);
  }
  const glow = new THREE.PointLight(0x7fd0ff, 14, 18, 1.6); glow.position.set(r.ox, 2.2, r.oz - D + 3); scene.add(glow);
}

/** Ice steps climbing towards the north wall from local (x, z): the way up to the floor above. */
function iceStair(r: Room, x: number, z: number): void {
  for (let i = 0; i < 6; i++) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(3, 0.5 + i * 0.55, 0.8), roomIce());
    st.position.set(r.ox + x, FLOOR_Y + (0.5 + i * 0.55) / 2, r.oz + z - 1.6 - i * 0.75); scene.add(st);
  }
  for (const s2 of [-1, 1]) addCollider({ x: r.ox + x + s2 * 1.9, z: r.oz + z - 3, r: 0.5 });
  addCollider({ x: r.ox + x, z: r.oz + z - 4.2, r: 1.2 });
}

/** A traveller (or a soldier, or an acolyte who failed her) frozen standing inside a block of ice. */
function frozenFigure(r: Room, x: number, z: number, rot: number): void {
  const g = new THREE.Group(); g.position.set(r.ox + x, FLOOR_Y, r.oz + z); g.rotation.y = rot;
  const body = box(0.6, 1.5, 0.4, 0x243038); body.position.y = 0.9; g.add(body);
  const head = box(0.4, 0.4, 0.4, 0x243038); head.position.y = 1.85; g.add(head);
  const block = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.4, 1.1), new THREE.MeshStandardMaterial({ color: 0xcdeaf6, transparent: true, opacity: 0.55, roughness: 0.1, emissive: 0x2a4a5a, emissiveIntensity: 0.3 }));
  block.position.y = 1.2; g.add(block);
  scene.add(g); addCollider({ x: r.ox + x, z: r.oz + z, r: 0.85 });
}

/** A sigil on a room's floor at local (x, z). */
function roomSigil(r: Room, x: number, z: number, rad: number): void {
  const m = new THREE.MeshBasicMaterial({ color: 0x9fe0ff, transparent: true, opacity: 0.75 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(rad, 0.08, 6, 40), m); ring.rotation.x = -Math.PI / 2; ring.position.set(r.ox + x, FLOOR_Y + 0.18, r.oz + z); scene.add(ring);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2, line = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, rad * 0.7), m);
    line.position.set(r.ox + x + Math.sin(a) * rad * 0.65, FLOOR_Y + 0.18, r.oz + z + Math.cos(a) * rad * 0.65); line.rotation.y = a; scene.add(line);
  }
}

/** Walls of ice over the stone: blades leaning on every wall, so the Spire's rooms look grown, not built. */
function iceWalls(r: Room, rng: () => number): void {
  const W = r.w / 2, D = r.d / 2;
  const blade = (x: number, z: number) => {
    if (Math.abs(x - r.door.x) < 2.4 && z > D - 2) return;
    const h = 1.5 + rng() * 2.4, c = new THREE.Mesh(new THREE.ConeGeometry(0.35 + rng() * 0.35, h, 5), roomIce());
    c.position.set(r.ox + x, FLOOR_Y + h / 2 - 0.1, r.oz + z); c.rotation.set((rng() - 0.5) * 0.3, rng() * 3, (rng() - 0.5) * 0.3); scene.add(c);
  };
  // a skin of ice over the stone walls (with a gap for the door) and a glaze over the floor tiles
  const sheet = new THREE.MeshStandardMaterial({ color: 0xcfeaf6, emissive: 0x2a5a74, emissiveIntensity: 0.35, roughness: 0.1, transparent: true, opacity: 0.78, flatShading: true });
  const panel = (x0: number, x1: number, z: number, along: 'x' | 'z') => {
    const len = x1 - x0; if (len <= 0.1) return;
    const m = new THREE.Mesh(new THREE.BoxGeometry(along === 'x' ? len : 0.12, WALL_H, along === 'x' ? 0.12 : len), sheet);
    if (along === 'x') m.position.set(r.ox + (x0 + x1) / 2, FLOOR_Y + WALL_H / 2, r.oz + z); else m.position.set(r.ox + z, FLOOR_Y + WALL_H / 2, r.oz + (x0 + x1) / 2);
    scene.add(m);
  };
  panel(-W, W, -D + 0.12, 'x');
  panel(-W, r.door.x - 1.8, D - 0.12, 'x'); panel(r.door.x + 1.8, W, D - 0.12, 'x');
  panel(-D, D, -W + 0.12, 'z'); panel(-D, D, W - 0.12, 'z');
  const glaze = new THREE.Mesh(new THREE.PlaneGeometry(r.w - 0.3, r.d - 0.3), new THREE.MeshStandardMaterial({ color: 0x9cc4dc, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.4 }));
  glaze.rotation.x = -Math.PI / 2; glaze.position.set(r.ox, FLOOR_Y + 0.12, r.oz); scene.add(glaze);
  for (let x = -W + 0.8; x < W; x += 1.2 + rng()) { blade(x, -D + 0.5); blade(x, D - 0.5); }
  for (let z = -D + 0.8; z < D; z += 1.2 + rng()) { blade(-W + 0.5, z); blade(W - 0.5, z); }
}

/**
 * The Rime Spire, its hall (24 x 24 m): pillars of ice, the people Morwen froze standing where they stood, her sigil in
 * the middle, and ice steps up to the next floor at the north end. Guards and acolytes in spawns.json (room "spire").
 */
function buildSpireHall(r: Room): void {
  const D = r.d / 2, rng = mulberry32(901);
  iceWalls(r, rng);
  roomSigil(r, 0, 0, 3.5);
  for (const [x, z] of [[-6, -5], [6, -5], [-6, 5], [6, 5]]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.1, WALL_H, 6), roomIce());
    col.position.set(r.ox + x, FLOOR_Y + WALL_H / 2, r.oz + z); scene.add(col); addCollider({ x: r.ox + x, z: r.oz + z, r: 1.0 });
  }
  for (const [x, z, rot] of [[-9.5, 1, 0.6], [9.5, -1.5, -0.5], [-3.5, -8.5, 0.2], [9, 8.5, -2.4]] as const) frozenFigure(r, x, z, rot);
  for (const [x, z, sz] of [[-9.6, -9.6, 1.6], [9.6, -9.6, 1.5], [-9.8, 9, 1.2]]) iceCluster(r, x, z, sz, rng);
  icicles(r, -r.w / 2, r.w / 2, -D, D, 26, rng);
  iceStair(r, 0, -9 + 1.6);
}

/** The Frozen Stair (20 x 28 m): a long climbing gallery, ice falls down the walls, the next steps at the far end. */
function buildSpireStair(r: Room): void {
  const W = r.w / 2, D = r.d / 2, rng = mulberry32(902);
  iceWalls(r, rng);
  innerWall(r, -W, 2, 5, false, [1, 3]);   // a wall across the gallery with two arches
  for (const [x, z, sz] of [[-7.5, 9, 1.5], [7.4, 7, 1.3], [-7.5, -4, 1.8], [-1, -12.5, 1.4], [-7.5, -12, 1.6], [2, -5, 0.9]]) iceCluster(r, x, z, sz, rng);
  for (const [x, z, rot] of [[7.6, -2.5, -0.7], [-3, 6.5, 0.4]] as const) frozenFigure(r, x, z, rot);
  // a frozen fall down the east wall
  for (let i = 0; i < 8; i++) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.3 + rng() * 0.3, 0.6 + rng() * 0.3, WALL_H, 6), roomIce());
    c.position.set(r.ox + W - 0.7, FLOOR_Y + WALL_H / 2, r.oz + 9 - i * 0.7); scene.add(c);
  }
  addCollider({ x: r.ox + W - 0.8, z: r.oz + 6.5, r: 1.6 });
  icicles(r, -W, W, -D, D, 30, rng);
  iceStair(r, 5, -11 + 1.6);
}

let stolenFire: THREE.Group | null = null;
/** Each frame: the caged blue fire in the Crown is there until Morwen is beaten (the player carries it home). */
export function updateStolenFire(): void {
  if (stolenFire) stolenFire.visible = !state.killedUniques.includes('morwen');
}

/**
 * The Crown of the Spire (24 x 24 m), where Morwen waits: a great sigil on the floor, and at the north end the stolen
 * North Fire, burning cold and blue inside a cage of ice. Morwen and the hoard in spawns.json and treasure.json.
 */
function buildSpireCrown(r: Room): void {
  const W = r.w / 2, D = r.d / 2, rng = mulberry32(903);
  iceWalls(r, rng);
  roomSigil(r, 0, -2, 5.5);
  for (const [x, z] of [[-8, -6], [8, -6], [-8, 4], [8, 4]]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.0, WALL_H, 6), roomIce());
    col.position.set(r.ox + x, FLOOR_Y + WALL_H / 2, r.oz + z); scene.add(col); addCollider({ x: r.ox + x, z: r.oz + z, r: 0.9 });
  }
  // the stolen fire: a cold blue flame on a plinth, in a cage of ice blades (gone once Morwen falls: see updateStolenFire)
  const plinth = box(2.6, 1.0, 2.6, 0x2a3a4a); plinth.position.set(r.ox, FLOOR_Y + 0.5, r.oz - D + 2.2); scene.add(plinth);
  const cage = new THREE.Group(); cage.position.set(r.ox, FLOOR_Y, r.oz - D + 2.2); scene.add(cage);
  const fire = new THREE.Mesh(new THREE.ConeGeometry(0.8, 2.4, 7), new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.9 }));
  fire.position.y = 2.2; cage.add(fire);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2, c = new THREE.Mesh(new THREE.ConeGeometry(0.22, 3.2, 5), roomIce());
    c.position.set(Math.cos(a) * 1.6, 1.6, Math.sin(a) * 1.6); c.rotation.set(Math.sin(a) * -0.2, 0, Math.cos(a) * 0.2); cage.add(c);
  }
  stolenFire = cage;
  addCollider({ x: r.ox, z: r.oz - D + 2.2, r: 1.9 });
  for (const [x, z, sz] of [[-W + 1.4, -D + 1.4, 1.8], [W - 1.4, -D + 1.4, 1.8], [-W + 1.3, 6, 1.2]]) iceCluster(r, x, z, sz, rng);
  icicles(r, -W, W, -D, D, 30, rng);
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

/**
 * The Sunken Chapel's crypt (24 x 28 m), from the door (south) inwards: the flooded nave with its broken pews, the crypt
 * hall of coffins between columns, and the sanctum at the north end, where the water is deepest and an altar stands on a
 * dais. Water lies on the floor in sheets (only a look: it is shallow). Enemies and the chest: spawns.json, treasure.json.
 */
function buildChapel(r: Room): void {
  const W = r.w / 2, D = r.d / 2; // 12, 14
  innerWall(r, -W, 4, 6, false, [2]);   // nave | crypt hall, door at x = -2
  innerWall(r, -W, -6, 6, false, [4]);  // crypt hall | sanctum, door at x = 6
  const water = new THREE.MeshStandardMaterial({ color: 0x2f5a50, emissive: 0x0c2a24, emissiveIntensity: 0.6, roughness: 0.05, metalness: 0.2, transparent: true, opacity: 0.75 });
  const sheet = (x: number, z: number, w: number, d: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), water);
    m.position.set(r.ox + x, FLOOR_Y + 0.06, r.oz + z); scene.add(m);
  };
  // the nave: broken pews in two rows, water pooled along the west side
  sheet(-6, 9, 10, 8);
  for (const z of [6.5, 9, 11.5]) for (const x of [-7, 5]) {
    put(r, z === 9 && x === 5 ? 'table_long_broken' : 'table_long', x, z, 0, 0.8, 0.6, z === 9 && x === 5 ? 0 : -0.35);
  }
  put(r, 'rubble_half', 10, 12, 0.4, 1, 0);
  put(r, 'candle_melted', -10.5, 5, 0, 1, 0);
  // the crypt hall: columns and stone coffins, water across the middle
  sheet(1, -1, 16, 6);
  for (const x of [-8, -2, 4, 10]) for (const z of [-4.2, 2.2]) put(r, 'column', x, z, 0, 1, 0.55);
  const coffin = (x: number, z: number, open: boolean) => {
    const base = box(1.1, 0.7, 2.4, 0x5e5c56); base.position.set(r.ox + x, FLOOR_Y + 0.35, r.oz + z); scene.add(base);
    const lid = box(1.2, 0.18, 2.5, 0x6e6c66); lid.position.set(r.ox + x + (open ? 0.7 : 0), FLOOR_Y + 0.79, r.oz + z + (open ? 0.3 : 0)); lid.rotation.set(0, open ? 0.35 : 0, open ? 0.2 : 0); scene.add(lid);
    addCollider({ x: r.ox + x, z: r.oz + z - 0.6, r: 0.6 }); addCollider({ x: r.ox + x, z: r.oz + z + 0.6, r: 0.6 });
  };
  coffin(-10, -1, true); coffin(-5, -1, false); coffin(7, -1, true); coffin(-10, 3, false);
  put(r, 'candle_triple', -5, -1, 0, 1, 0, 0.88);
  put(r, 'skeleton_shield', 9.8, 3, 0.5, 1, 0);
  // the sanctum: a dais with the altar, deep water before it, lilies growing in the dark
  sheet(-2, -9, 18, 5);
  const dais = box(9, 0.4, 3.2, 0x4a4842); dais.position.set(r.ox - 2, FLOOR_Y + 0.2, r.oz - D + 1.8); scene.add(dais);
  const altar = box(2.6, 1.0, 1.1, 0x6a6860); altar.position.set(r.ox - 2, FLOOR_Y + 0.9, r.oz - D + 1.5); scene.add(altar);
  addCollider({ x: r.ox - 2, z: r.oz - D + 1.5, r: 1.2 });
  for (const x of [-3, -1]) put(r, 'candle_lit', x, -D + 1.5, 0, 1, 0, 1.4);
  for (const x of [-9, 5]) put(r, 'pillar_decorated', x, -D + 2, 0, 1, 0.55);
  put(r, 'banner_patternC_green', -6, -D + 0.1, 0, 1, 0);
  put(r, 'banner_patternC_green', 2, -D + 0.1, 0, 1, 0);
  for (const [x, z] of [[-8, -9], [-4, -8], [3, -9.5], [6, -8.5]]) put(r, 'waterlily_A', x, z, x, 3, 0, 0.02);
  const glow = new THREE.PointLight(0x5fe0c0, 9, 16, 1.6); glow.position.set(r.ox - 2, 2, r.oz - D + 3); scene.add(glow);
}

/** Grisel's hut: one cluttered room round a cauldron, bottles on every shelf, herbs hanging from the beams. */
function buildHut(r: Room): void {
  const W = r.w / 2, D = r.d / 2; // 6, 6
  const rng = mulberry32(313);
  // the cauldron at the back, glowing green
  const pot = new THREE.Group(); pot.position.set(r.ox - 1.5, FLOOR_Y, r.oz - 2.6); scene.add(pot);
  const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.85, 12, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x23211f, side: THREE.DoubleSide, roughness: 0.6 }));
  bowl.position.y = 0.9; pot.add(bowl);
  const brew = new THREE.Mesh(new THREE.CircleGeometry(0.8, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x8aff5a })); brew.position.y = 0.8; pot.add(brew);
  const embers = new THREE.Mesh(new THREE.CircleGeometry(0.6, 10).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff7a2a })); embers.position.y = 0.03; pot.add(embers);
  addCollider({ x: pot.position.x, z: pot.position.z, r: 1.0 });
  // shelves of bottles, a table of jars, her bed in the corner
  put(r, 'shelf_B_large_decorated', W - 0.5, -2, -Math.PI / 2, 1, 0.8);
  put(r, 'shelves', -W + 0.5, -2.5, Math.PI / 2, 1, 0.8);
  put(r, 'table_medium', 2.6, 1.4, 0.2, 1, 0.9);
  for (const [x, z, b] of [[2.1, 1.2, 'bottle_A_labeled_green'], [2.9, 1.6, 'bottle_B_brown'], [3.2, 1.0, 'bottle_A_labeled_green'], [2.4, 1.8, 'candle_lit']] as const) put(r, b, x, z, rng() * 6, 1, 0, 0.95);
  put(r, 'book_set', 1.9, 0.9, 0.5, 1, 0, 0.95);
  put(r, 'bed_floor', -W + 1.6, D - 2.6, 0, 1, 0.8);
  put(r, 'rug_oval_A', -1, 0.8, 0.3, 1, 0);
  put(r, 'armchair', -3.4, 1.2, 2.4, 1, 0.8);
  put(r, 'candle_triple', -W + 0.6, 1.5, 0, 1, 0, 0);
  put(r, 'barrel_small', W - 0.8, D - 2.2, 0, 1, 0.8);
  // herbs and charms hanging from the beams
  for (let i = 0; i < 16; i++) {
    const x = -W + 1 + rng() * (r.w - 2), z = -D + 1 + rng() * (r.d - 3);
    const len = 0.4 + rng() * 0.5;
    const bunch = new THREE.Mesh(new THREE.ConeGeometry(0.14, len, 5), new THREE.MeshStandardMaterial({ color: [0x5a7a3a, 0x7a5a8a, 0x8a7a3a, 0x3f6a5a][i % 4], roughness: 0.9, flatShading: true }));
    bunch.position.set(r.ox + x, 4 - 0.5 - len / 2, r.oz + z); scene.add(bunch);
  }
  for (let i = 0; i < 4; i++) {
    const skull = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), new THREE.MeshStandardMaterial({ color: 0xe0d8c4, flatShading: true }));
    skull.position.set(r.ox + W - 0.5, FLOOR_Y + 2.45 + (i % 2) * 0.05, r.oz - 3.4 + i * 0.5); scene.add(skull);
  }
}

/**
 * The Rootdeep (28 x 32 m), under the Hollow Oak, from the door (south) inwards: a tunnel of roots strung with webs,
 * the egg hall, and the brood chamber at the north end, its walls and ceiling hung with silk. Enemies and chests for it
 * are in spawns.json and treasure.json (room "rootdeep").
 */
function buildRootdeep(r: Room): void {
  const W = r.w / 2, D = r.d / 2; // 14, 16
  const rng = mulberry32(919);
  innerWall(r, -W, 6, 7, false, [2]);   // root tunnel | egg hall, door at x = -4
  innerWall(r, -W, -4, 7, false, [5]);  // egg hall | brood chamber, door at x = 8
  const bark = new THREE.MeshStandardMaterial({ color: 0x3e3028, roughness: 1, flatShading: true });
  /** A root from a to b (local, with heights), thick at a. */
  const root = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, rad: number) => {
    const a = new THREE.Vector3(r.ox + ax, ay, r.oz + az), b = new THREE.Vector3(r.ox + bx, by, r.oz + bz), len = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.4, rad, len, 6).translate(0, len / 2, 0), bark);
    m.position.copy(a); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); scene.add(m);
  };
  // roots pushing down through the ceiling and along the walls everywhere
  for (let i = 0; i < 34; i++) {
    const x = -W + 1 + rng() * (r.w - 2), z = -D + 1 + rng() * (r.d - 2);
    const side = rng() < 0.5;
    if (side) { const wx = x < 0 ? -W + 0.4 : W - 0.4; root(wx, 4, z, wx + (x < 0 ? 1 : -1) * (0.6 + rng()), 0.1, z + (rng() - 0.5) * 3, 0.35 + rng() * 0.25); }
    else root(x, 4.1, z, x + (rng() - 0.5) * 2, 3.3 + rng() * 0.4, z + (rng() - 0.5) * 2, 0.2 + rng() * 0.15);
  }
  /** A web filling a corner or spanning a gap: a flat sheet, local centre (x, y, z), turned rot. */
  const sheet = (x: number, y: number, z: number, size: number, rot: number, tilt = 0) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), webMat());
    m.position.set(r.ox + x, y, r.oz + z); m.rotation.set(tilt, rot, 0); scene.add(m);
  };
  const cocoon = (x: number, z: number, hang: boolean) => {
    const c = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), new THREE.MeshStandardMaterial({ color: 0xe4e0d4, roughness: 0.9, flatShading: true }));
    c.scale.set(0.85, 1.7, 0.85);
    if (hang) { c.position.set(r.ox + x, 2.4 + rng() * 0.6, r.oz + z); const t = box(0.03, 1.2, 0.03, 0xe8e8f0); t.position.set(r.ox + x, 3.6, r.oz + z); scene.add(t); }
    else { c.position.set(r.ox + x, FLOOR_Y + 0.4, r.oz + z); c.rotation.z = Math.PI / 2 - 0.1; c.rotation.y = rng() * 3; addCollider({ x: r.ox + x, z: r.oz + z, r: 0.7 }); }
    scene.add(c);
  };
  const eggMat = new THREE.MeshStandardMaterial({ color: 0xe8e4f0, emissive: 0x7a5aa0, emissiveIntensity: 0.5, roughness: 0.4 });
  const clutch = (x: number, z: number, n: number) => {
    for (let i = 0; i < n; i++) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.28 + rng() * 0.12, 8, 6), eggMat);
      e.position.set(r.ox + x + (rng() - 0.5) * 1.6, FLOOR_Y + 0.25, r.oz + z + (rng() - 0.5) * 1.6); e.scale.y = 1.25; scene.add(e);
    }
    addCollider({ x: r.ox + x, z: r.oz + z, r: 1.0 });
  };
  const fungus = (x: number, z: number, color: number) => {
    const m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, roughness: 0.5, flatShading: true });
    for (let i = 0; i < 4; i++) {
      const s = 0.18 + rng() * 0.22, h = s * 1.8;
      const stem = box(s * 0.35, h, s * 0.35, 0xd8d2c0); stem.position.set(r.ox + x + (rng() - 0.5), FLOOR_Y + h / 2, r.oz + z + (rng() - 0.5)); scene.add(stem);
      const cap = new THREE.Mesh(new THREE.SphereGeometry(s, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), m); cap.scale.y = 0.5; cap.position.set(stem.position.x, FLOOR_Y + h, stem.position.z); scene.add(cap);
    }
  };
  // the root tunnel: webs in the corners, a few old bones, glowing fungi
  sheet(-W + 1.6, 2.6, D - 1.6, 3.4, Math.PI / 4);
  sheet(W - 1.6, 2.6, D - 3, 3.4, -Math.PI / 4);
  sheet(4, 3.6, 10, 4.2, 0, -0.5);
  cocoon(6, 9, false); cocoon(-9, 12, true); cocoon(10, 12, true);
  put(r, 'skeleton_blade', -8, 9, 0.6, 1, 0);
  fungus(-11, 8, 0x9a6bff); fungus(11.5, 14, 0x6fe0c0);
  // the egg hall
  for (const [x, z, n] of [[-9, 2, 7], [-2, -1, 5], [6, 3, 8], [11, -1, 6]] as const) clutch(x, z, n);
  for (const [x, z] of [[-12, -1], [3, 0.5], [9, 4.8]]) cocoon(x, z, true);
  sheet(-W + 1.6, 2.6, -4 + 1.6, 3.4, -Math.PI / 4); sheet(W - 1.6, 2.6, 4.4, 3.4, Math.PI / 4);
  sheet(0, 3.85, 1, 6, 0, -Math.PI / 2 + 0.15);
  fungus(-5, 4, 0x6fe0c0); fungus(12, 1.5, 0x9a6bff);
  // the brood chamber: silk across the ceiling, cocoons all round the walls, a great nest in the middle
  for (let i = 0; i < 5; i++) sheet(-10 + i * 5, 3.85, -10 + (rng() - 0.5) * 4, 6, rng() * 3, -Math.PI / 2 + (rng() - 0.5) * 0.3);
  for (const [x, z] of [[-12, -14], [-12, -8], [12, -13], [12, -7], [-6, -15], [5, -15]]) cocoon(x, z, rng() < 0.5);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2, nest = new THREE.Mesh(new THREE.TorusGeometry(3.2, 0.5, 5, 9, 0.7), bark);
    nest.position.set(r.ox + Math.cos(a) * 0.3, FLOOR_Y + 0.25, r.oz - 10 + Math.sin(a) * 0.3); nest.rotation.set(-Math.PI / 2 + (rng() - 0.5) * 0.3, 0, a); scene.add(nest);
  }
  const silk = new THREE.Mesh(new THREE.CircleGeometry(3, 16).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xd8d4e4, roughness: 0.9 }));
  silk.position.set(r.ox, FLOOR_Y + 0.08, r.oz - 10); scene.add(silk);
  clutch(-8, -12, 8); clutch(8, -11, 7);
  fungus(-12, -4.8, 0x9a6bff); fungus(12.5, -15, 0x6fe0c0); fungus(-1, -15, 0xc07bff);
}
