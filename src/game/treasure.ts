import * as THREE from 'three';
import { SFX } from '../audio/sfx';
import { ITEMS, TREASURE } from '../data';
import type { ChestDef, PageDef, TreasureSpot } from '../data/types';
import { prop } from '../engine/assets';
import { box } from '../engine/materials';
import { scene } from '../engine/renderer';
import { toast } from '../ui/dom';
import { addCollider } from '../world/collision';
import { groundUnder, roomPos } from '../world/interiors';
import { openDialog } from './dialog';
import { rollLoot } from './items';
import { playerAction } from './player';
import { itemFound } from './quests';
import { writeSave } from './save';
import { addItem, state } from './state';

/**
 * Treasure in the world (data/treasure.json): chests to open and pages of the Ember Chronicle to read.
 * What has been found is saved in state.found (by id); a glint floats over anything not yet found.
 */

interface Spot { id: string; kind: 'chest' | 'page'; x: number; z: number; y: number; glint: THREE.Mesh; lid?: THREE.Object3D | null; open: number }
const spots: Spot[] = [];

const glintGeo = new THREE.OctahedronGeometry(0.18);
const glintMat = new THREE.MeshBasicMaterial({ color: 0xffe08a });
const pageGlintMat = new THREE.MeshBasicMaterial({ color: 0xbfe6ff });

function worldPos(s: TreasureSpot): { x: number; z: number } {
  if (!s.room) return { x: s.x, z: s.z };
  const p = roomPos(s.room, s.x, s.z);
  return { x: p.x, z: p.z };
}

export function initTreasure(): void {
  for (const [id, c] of Object.entries(TREASURE.chests)) {
    const { x, z } = worldPos(c), y = groundUnder(x, z);
    const name = c.tier === 'epic' ? 'chest_gold' : 'chest';
    const o = prop(name, c.tier === 'common' ? 1.1 : 1.3);
    o.position.set(x, y, z); o.rotation.y = c.rot ?? 0;
    scene.add(o);
    addCollider({ x, z, r: 0.75 });
    spots.push({ id, kind: 'chest', x, z, y, glint: addGlint(x, y + 1.9, z, glintMat), lid: o.getObjectByName(name + '_lid'), open: 0 });
  }
  for (const [id, p] of Object.entries(TREASURE.pages)) {
    const { x, z } = worldPos(p), y = groundUnder(x, z);
    // a small stone lectern with the page on it
    const g = new THREE.Group(); g.position.set(x, y, z); g.rotation.y = p.rot ?? 0;
    const post = box(0.35, 1.0, 0.35, 0x8a8478); post.position.y = 0.5; g.add(post);
    const top = box(0.8, 0.1, 0.6, 0x77716a); top.position.y = 1.05; top.rotation.x = -0.35; g.add(top);
    const sheet = box(0.5, 0.03, 0.42, 0xf3e6c4); sheet.position.set(0, 1.12, 0.02); sheet.rotation.x = -0.35; sheet.userData.sheet = true; g.add(sheet);
    scene.add(g);
    addCollider({ x, z, r: 0.45 });
    spots.push({ id, kind: 'page', x, z, y, glint: addGlint(x, y + 1.8, z, pageGlintMat), open: 0 });
  }
  syncTreasure();
}

function addGlint(x: number, y: number, z: number, mat: THREE.Material): THREE.Mesh {
  const m = new THREE.Mesh(glintGeo, mat); m.position.set(x, y, z); scene.add(m); return m;
}

/** Show or hide things to match state.found (after loading a save or starting a new game). */
export function syncTreasure(): void {
  for (const s of spots) {
    const found = state.found.includes(s.id);
    s.glint.visible = !found;
    s.open = found ? 1 : 0;
    if (s.lid) s.lid.rotation.x = -s.open * 1.6;
  }
}

/** Unfound treasure within reach of p. */
export function treasureAt(p: { x: number; z: number }): { id: string; kind: 'chest' | 'page' } | null {
  let best: Spot | null = null, bd = 2.3;
  for (const s of spots) {
    if (state.found.includes(s.id)) continue;
    const d = Math.hypot(p.x - s.x, p.z - s.z);
    if (d < bd) { best = s; bd = d; }
  }
  return best ? { id: best.id, kind: best.kind } : null;
}

export function openTreasure(id: string): void {
  if (state.found.includes(id)) return;
  const chest = TREASURE.chests[id], page = TREASURE.pages[id];
  if (chest) openChest(id, chest);
  else if (page) readPage(id, page);
}

function openChest(id: string, c: ChestDef): void {
  state.found.push(id);
  const gold = Math.round(c.gold[0] + Math.random() * (c.gold[1] - c.gold[0]));
  state.gold += gold;
  const items = rollLoot(c.loot);
  for (const it of items) addItem(it);
  SFX.chest();
  playerAction('use', 0.7);
  const names = items.map(it => ITEMS[it].name);
  toast(c.hidden ? 'Secret treasure!' : 'Treasure!', [`+${gold} gold`, ...names].join(' · '), 3.5);
  writeSave();
}

function readPage(id: string, p: PageDef): void {
  state.found.push(id);
  const set = pageSet(id);
  addItem(TREASURE.pageSets[set].item);
  itemFound(TREASURE.pageSets[set].item);
  SFX.page();
  const n = foundPages(set).length, total = setPages(set).length, name = TREASURE.pageSets[set].name;
  openDialog(`${name[0].toUpperCase() + name.slice(1)}, ${p.title}`, [...p.text, `(Page ${n} of ${total}. Read it again in your journal, L.)`]);
  writeSave();
}

/** The set a page belongs to. */
export const pageSet = (id: string) => TREASURE.pages[id].set ?? 'chronicle';
/** All pages of a set, in order. */
export const setPages = (set: string) => Object.keys(TREASURE.pages).filter(id => pageSet(id) === set);
/** Pages of a set found so far, in order. */
export const foundPages = (set = 'chronicle') => setPages(set).filter(id => state.found.includes(id));

export function updateTreasure(dt: number, time: number): void {
  for (const s of spots) {
    if (s.glint.visible) {
      s.glint.rotation.y = time * 2;
      s.glint.position.y = s.y + (s.kind === 'chest' ? 1.9 : 1.8) + Math.sin(time * 2.5 + s.x) * 0.15;
    }
    const target = state.found.includes(s.id) ? 1 : 0;
    if (s.open !== target) {
      s.open = target > s.open ? Math.min(1, s.open + dt * 2.5) : 0;
      if (s.lid) s.lid.rotation.x = -s.open * 1.6;
      s.glint.visible = !target;
    }
  }
}
