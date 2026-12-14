import { clamp, lerp } from '../core/math';
import { bridgeDeck, frostAt, gloomAt, heightAt, inPlaceCore, roadDist, trackDist, WATER, WORLD_D, WORLD_W, X_MIN, Z_MIN } from '../world/terrain';

/** A picture of the whole world (terrain, water, roads, the Gloomwood), drawn once at start-up for the minimap and world map. */
/** Pixels per metre of worldImage, and its size. */
export const MAP_SCALE = 560 / WORLD_W;
export const MAP_W = Math.round(WORLD_W * MAP_SCALE), MAP_H = Math.round(WORLD_D * MAP_SCALE);
export const worldImage = document.createElement('canvas');
worldImage.width = MAP_W; worldImage.height = MAP_H;

/** World position to pixel in worldImage. */
export const toImage = (x: number, z: number): [number, number] => [(x - X_MIN) * MAP_SCALE, (z - Z_MIN) * MAP_SCALE];

export function drawWorldImage(): void {
  const c = worldImage.getContext('2d')!, img = c.createImageData(MAP_W, MAP_H);
  for (let j = 0; j < MAP_H; j++) for (let i = 0; i < MAP_W; i++) {
    const x = X_MIN + (i + 0.5) / MAP_SCALE, z = Z_MIN + (j + 0.5) / MAP_SCALE, h = heightAt(x, z), k = (j * MAP_W + i) * 4;
    let r: number, g: number, b: number;
    if (h < WATER) { if (frostAt(x, z) > 0.5) { r = 170; g = 200; b = 220; } else { r = 52; g = 104; b = 150; } }
    else if (h < WATER + 0.7) { r = 196; g = 180; b = 130; }
    else {
      const t = clamp(h / 30, 0, 1); r = lerp(84, 150, t); g = lerp(128, 140, t); b = lerp(60, 120, t);
      if (h > 26) { const s = clamp((h - 26) / 8, 0, 1); r = lerp(r, 230, s); g = lerp(g, 234, s); b = lerp(b, 240, s); }
      const fr = frostAt(x, z);
      if (fr > 0) { r = lerp(r, 226, fr * 0.8); g = lerp(g, 232, fr * 0.8); b = lerp(b, 238, fr * 0.8); }
      const gl = gloomAt(x, z);
      if (gl > 0) { r = lerp(r, 44, gl * 0.8); g = lerp(g, 62, gl * 0.8); b = lerp(b, 64, gl * 0.8); }
      if (trackDist(x, z) < 2.2) { r = lerp(r, 168, 0.6); g = lerp(g, 150, 0.6); b = lerp(b, 96, 0.6); }
      if (roadDist(x, z) < 2.6) { r = 176; g = 146; b = 100; }
    }
    if (bridgeDeck(x, z, 1.2) > -Infinity) { r = 120; g = 92; b = 62; } // bridges, darker than the roads
    if (inPlaceCore(x, z, 0.7)) { r = 150; g = 120; b = 84; }
    img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}
