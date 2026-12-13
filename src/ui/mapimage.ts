import { clamp, lerp } from '../core/math';
import { frostAt, gloomAt, heightAt, inPlaceCore, roadDist, trackDist, WATER, WORLD } from '../world/terrain';

/** A picture of the whole world (terrain, water, roads, the Gloomwood), drawn once at start-up for the minimap and world map. */
export const MAP_RES = 560;
export const worldImage = document.createElement('canvas');
worldImage.width = worldImage.height = MAP_RES;

/** World position to pixel in worldImage. */
export const toImage = (x: number, z: number): [number, number] => [(x / WORLD + 0.5) * MAP_RES, (z / WORLD + 0.5) * MAP_RES];

export function drawWorldImage(): void {
  const c = worldImage.getContext('2d')!, img = c.createImageData(MAP_RES, MAP_RES);
  for (let j = 0; j < MAP_RES; j++) for (let i = 0; i < MAP_RES; i++) {
    const x = ((i + 0.5) / MAP_RES - 0.5) * WORLD, z = ((j + 0.5) / MAP_RES - 0.5) * WORLD, h = heightAt(x, z), k = (j * MAP_RES + i) * 4;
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
    if (inPlaceCore(x, z, 0.7)) { r = 150; g = 120; b = 84; }
    img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
  }
  c.putImageData(img, 0, 0);
}
