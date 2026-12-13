import { ITEMS, PLACES } from '../data';
import { day } from '../engine/sky';
import { toast } from '../ui/dom';
import { currentRoom, ROOM_FIRES } from '../world/interiors';
import { frostAt } from '../world/terrain';
import { SPRING_POOLS, FIRES } from '../world/structures';
import { player } from './player';
import { maxHp, state } from './state';

/**
 * The cold of the Frozen Highlands. Out in the snow a cold meter (0-100) fills unless your clothes are warm
 * enough: each worn item can give `warmth`, a hot drink (`warm` seconds) adds 2 for a while. Night adds to the
 * cold and a blizzard much more. Fires, the hot springs, being indoors and the shelter of Hearthold's walls warm
 * you back up. Cold rooms underground (the mine) chill you as well; only their braziers warm you there.
 * At half full you are Chilled (slower on foot); full, you are Freezing and slowly lose health,
 * though the cold alone never takes you below a fifth of it. Nothing here is saved: you load in warm.
 */
export const cold = {
  level: 0,
  /** Seconds left of a hot drink's warmth. */
  drinkT: 0,
  /** Where the warmth is coming from right now ('' when none), for the HUD. */
  source: '' as '' | 'fire' | 'springs' | 'shelter' | 'indoors',
  /** True while the player stands in a hot spring. */
  bathing: false,
  /** Blizzard strength, 0-1 (set by updateWeather). */
  blizzard: 0,
  shown: { chilled: false, freezing: false, hint: false },
};

const DRINK_WARMTH = 2, CHILLED = 50, FREEZING = 100;

/** Total warmth of the clothes worn, plus a hot drink. */
export function warmth(): number {
  let w = 0;
  for (const id of Object.values(state.equipped)) if (id) w += ITEMS[id].warmth ?? 0;
  if (cold.drinkT > 0) w += DRINK_WARMTH;
  return w;
}

/** How cold it is here and now: 0 outside the highlands, 1 by day, more at night and in a blizzard. */
export function exposure(x: number, z: number): number {
  if (state.indoors) return currentRoom()?.cold ?? 0;
  if (frostAt(x, z) < 0.5) return 0;
  return 1 + day.night * 0.5 + cold.blizzard * 1.5;
}

/** Slower on foot while chilled. */
export const coldSpeed = () => (cold.level >= CHILLED ? 0.85 : 1);
export const isChilled = () => cold.level >= CHILLED;

function warmSource(x: number, z: number): typeof cold.source {
  if (state.indoors && !currentRoom()?.cold) return 'indoors';
  cold.bathing = SPRING_POOLS.some(p => Math.hypot(x - p.x, z - p.z) < p.r - 0.3);
  if (cold.bathing) return 'springs';
  if (FIRES.some(f => Math.hypot(x - f.x, z - f.z) < 7)) return 'fire';
  if (state.indoors && ROOM_FIRES.some(f => Math.hypot(x - f.x, z - f.z) < 5)) return 'fire';
  if (state.builds.some(b => b.p === 'campfire' && Math.hypot(x - b.x, z - b.z) < 7)) return 'fire';
  // inside a highland town's walls the wind can't reach you
  if (state.indoors) return '';
  for (const p of Object.values(PLACES)) if (p.kind === 'hold' && p.flat && Math.hypot(x - p.x, z - p.z) < p.flat.r) return 'shelter';
  return '';
}

export function updateCold(dt: number): void {
  cold.drinkT = Math.max(0, cold.drinkT - dt);
  if (player.dead) { cold.level = 0; return; }
  const { x, z } = player.pos, exp = exposure(x, z);
  cold.source = warmSource(x, z);
  if (cold.source === 'indoors' || cold.source === 'springs') cold.level -= dt * 20;
  else if (cold.source === 'fire') cold.level -= dt * 12;
  else if (cold.source === 'shelter' || exp === 0) cold.level -= dt * 6;
  else { const net = exp - warmth(); cold.level += dt * (net > 0 ? 1.4 * net : 3 * net); }
  cold.level = Math.max(0, Math.min(FREEZING, cold.level));
  // a soak in the springs mends you too
  if (cold.bathing) state.hp = Math.min(maxHp(), state.hp + dt * maxHp() * 0.03);
  if (cold.level >= FREEZING) state.hp = Math.max(Math.min(state.hp, maxHp() * 0.2), state.hp - dt * maxHp() * 0.01);

  if (!cold.shown.hint && cold.level > 20) {
    cold.shown.hint = true;
    toast('The cold bites', 'Warm clothes, a fire or a hot drink will keep it off.', 3.5);
  }
  const chilled = cold.level >= CHILLED, freezing = cold.level >= FREEZING;
  if (chilled && !cold.shown.chilled) toast('Chilled', 'You are slowing down. Find a fire, or warmer clothes.', 2.5);
  if (freezing && !cold.shown.freezing) toast('Freezing!', 'The cold is hurting you. Get warm!', 2.5);
  cold.shown.chilled = chilled; cold.shown.freezing = freezing;
}

/** Start a hot drink's warmth. */
export function drinkWarm(seconds: number): void { cold.drinkT = Math.max(cold.drinkT, seconds); }

// ---- Blizzards ----
/** Blizzards come and go while you are in the highlands: calm for a few minutes, then a storm for a minute or two. */
const weather = { t: 0, next: 150, len: 0, on: false };
export function updateWeather(dt: number, inFrost: boolean): void {
  if (!inFrost) { cold.blizzard = Math.max(0, cold.blizzard - dt * 0.2); return; }
  weather.t += dt;
  if (!weather.on && weather.t > weather.next) {
    weather.on = true; weather.t = 0; weather.len = 60 + Math.random() * 50;
    toast('A blizzard is coming', 'The wind is rising. Stay near a fire, or wrap up warm.', 3.5);
  } else if (weather.on && weather.t > weather.len) {
    weather.on = false; weather.t = 0; weather.next = 180 + Math.random() * 180;
    toast('', 'The blizzard dies down.', 2);
  }
  cold.blizzard += ((weather.on ? 1 : 0) - cold.blizzard) * Math.min(1, dt * 0.15);
}

/** Test hook: start or stop a blizzard now. */
export function setBlizzard(on: boolean): void {
  weather.on = on; weather.t = 0; weather.len = 90; weather.next = 999;
  cold.blizzard = on ? 1 : 0;
}
