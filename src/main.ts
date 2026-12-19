import './style.css';
import { initAudio } from './audio/sfx';
import { validateData } from './data';
import { camera, hemi, lightDir, sun, updateLighting } from './engine/renderer';
import { updateWater } from './world/water';
import { initPostFX, quality, renderFrame, setQuality, adaptResolution, startAdapting } from './engine/postfx';
import { motes, updateMotes } from './engine/motes';
import { day } from './engine/sky';
import { updateSeeThrough } from './engine/materials';
import { cam, updateCamera } from './game/camera';
import { updateProjectiles } from './game/combat';
import { updateEffects } from './game/effects';
import { boltsInAir, enemies, spawnEnemies, updateBolts } from './game/enemies';
import { initInput } from './game/input';
import { updatePickups } from './game/items';
import { keys } from './game/keys';
import { initNpcs, npcById, updateNpcs } from './game/npcs';
import { initPlayer, player, rebuildPlayer, SPAWN_POINT, updatePlayer } from './game/player';
import { chosenName, closeCreate, creating, openCreate } from './ui/create';
import { openBag, closeBag, renderBag, setBagTab } from './ui/bag';
import { equip } from './game/equipment';
import { rollLoot, useItem } from './game/items';
import { currentWeapon } from './game/weapons';
import { cast, cooldowns, updateSpells } from './game/spells';
import { catchUpQuests, initQuests, startNewGameQuests, syncFestivalQuests, talkTo, updateQuests } from './game/quests';
import { initSnowball, snowball, snowballDebug, startSnowball, endSnowball, throwSnowball, updateSnowball } from './game/snowball';
import { updateFestive, FAIR, starsShown } from './world/festive';
import { eventOn, festivalOnDate } from './data/events';
import { applySave, clearSave, hasSave, loadSave, writeSave, SAVE_VERSION } from './game/save';
import { maxHp, maxMp, state } from './game/state';
import { $, toast } from './ui/dom';
import { updateHUD } from './ui/hud';
import { initShop, openShop } from './ui/shop';
import { craft, initCraft, openCraft } from './ui/craft';
import { closeUpdates, initUpdates, openUpdates, updatesOpen } from './ui/updates';
import { fishAction, fishing, fishSpot, pickFish, startFishing, stopFishing, updateFishing } from './game/fishing';
import { gather, nearestNode, nodeAt, resetGathering, updateGathering } from './game/gathering';
import { build, buildTarget, canPlace, homePoint, initBuilding, placePiece, rebuildAll, removePiece, selectPiece, sleep, toggleBuild, updateBuilding, usableAt } from './game/building';
import { initJournal, openJournal } from './ui/journal';
import { choose } from './game/dialog';
import { updateLabels } from './ui/labels';
import { drawMinimap, initMinimap } from './ui/minimap';
import { drawWorldImage } from './ui/mapimage';
import { fastTravel, initWorldMap, openMap, updateDiscovery } from './ui/worldmap';
import { applyRegionLook, healLevel } from './world/regions';
import { initWorld, loadedChunkCount, stepChunkBuild, updateChunks, windTime } from './world/chunks';
import { buildStructures, updateStructures, woodShowsHealed } from './world/structures';
import { applyIndoorLighting, buildInteriors, doorAt, groundAt, mapPos, rooms, torchAt, useDoor } from './world/interiors';
import { initTreasure, openTreasure, syncTreasure, treasureAt, updateTreasure } from './game/treasure';
import { BRIDGES, frostAt, gloomAt, heightAt, meadowAt, riverDist, roadDist } from './world/terrain';
import { dismount, horseDebug, horseKey, mine, mount, mounted, myHorse, resetHorses, ride, riderHorse, rollHorse, startTaming, taming, tameAction, updateHorses, wildNear, syncPaddocks } from './game/horses';
import { preloadModels } from './engine/assets';
import { modelFiles } from './models/characters';
import { CLASSES, COURSES, ENEMIES, ITEM_FILES, NPCS, PLACES, RACES } from './data';
import { poison, poisonPlayer, updatePoison } from './game/poison';
import { initLightPool, lightSources, prewarmShaders, updateLightPool } from './engine/lightpool';
import { initLanterns, lanternAt, lightLantern, syncLanterns, updateLanterns } from './game/lanterns';
import { cold, exposure, setBlizzard, updateCold, updateWeather, warmth } from './game/cold';
import { ICE_HOLES } from './world/structures';
import { race, raceDebug, resetRaces, updateRaces } from './game/races';

let ready = false;
async function boot(): Promise<void> {
  validateData();
  initPostFX();
  const gfx = $('btnGfx'), showGfx = () => { gfx.textContent = `Graphics: ${quality === 'high' ? 'High' : 'Low (faster)'}`; };
  showGfx();
  gfx.addEventListener('click', () => { setQuality(quality === 'high' ? 'low' : 'high'); showGfx(); });
  const keysNeeded = ['horse', ...Object.values(CLASSES).map(c => c.model), ...Object.values(ENEMIES).map(e => e.model), ...Object.values(NPCS).map(n => n.model), ...COURSES.rivalModels];
  const bar = $('loadingBar');
  await preloadModels([...new Set([...modelFiles(keysNeeded), ...ITEM_FILES]), 'props.glb'], f => { bar.style.width = `${Math.round(f * 100)}%`; });
  initWorld();
  buildStructures();
  buildInteriors();
  initPlayer();
  initNpcs();
  initTreasure();
  initLanterns();
  initSnowball();
  spawnEnemies();
  initQuests();
  initInput();
  initShop();
  initCraft();
  initUpdates();
  initBuilding();
  initJournal();
  drawWorldImage();
  initMinimap();
  initWorldMap();
  updateChunks(player.pos.x, player.pos.z, Infinity);
  initLightPool();
  updateMotes(0, 0, player.pos, 0, false); // puts the fireflies in the scene, so their shader is warmed up too
  await prewarmShaders();
  if (hasSave()) $('btnContinue').classList.remove('hidden');
  $('loading').classList.add('hidden');
  ready = true;
  loop();
}

function startGame(fromSave: boolean): void {
  initAudio();
  startAdapting(performance.now());
  const s = fromSave ? loadSave() : null;
  if (s) {
    applySave(s);
    catchUpQuests();
    syncFestivalQuests();
    if (!RACES[state.race]) state.race = 'human';
    if (!CLASSES[state.cls]) state.cls = 'warrior';
  } else {
    clearSave(); startNewGameQuests(); syncFestivalQuests();
    state.discovered = ['village'];
    state.found = [];
    state.builds = [];
    state.horses = []; state.horse = null; state.courses = {};
    state.name = chosenName();
  }
  closeCreate();
  state.indoors = null;
  player.pos.set(SPAWN_POINT.x, heightAt(SPAWN_POINT.x, SPAWN_POINT.z), SPAWN_POINT.z);
  rebuildPlayer();
  syncTreasure();
  syncLanterns();
  resetGathering();
  toggleBuild(false);
  rebuildAll();
  resetHorses();
  resetRaces();
  for (const e of enemies) if (e.unique && state.killedUniques.includes(e.unique)) e.despawn();
  state.hp = maxHp(); state.mp = maxMp(); state.started = true;
  cam.yaw = 0; cam.pitch = 0.35;
  const elder = npcById('maren');
  player.facing = Math.atan2(elder.pos.x - player.pos.x, elder.pos.z - player.pos.z);
  $('title').classList.add('hidden');
  $('hud').classList.remove('hidden');
  writeSave();
  if (!s) setTimeout(() => toast('Welcome to Ashvale', 'Speak with Elder Maren by the fire.', 3.5), 400);
}

$('btnNew').addEventListener('click', () => { initAudio(); openCreate(); });
$('cBegin').addEventListener('click', () => startGame(false));
$('cBack').addEventListener('click', () => { closeCreate(); $('title').classList.remove('hidden'); });
$('btnContinue').addEventListener('click', () => startGame(true));

let last = performance.now(), saveTimer = 0, chunkTimer = 0;
const seeTarget = player.pos.clone();
function loop(): void {
  requestAnimationFrame(loop);
  const t = performance.now(), dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  state.time += dt;
  const live = state.started && !state.paused;
  if (creating.on) player.char.update(dt);
  if (live) {
    updatePlayer(dt);
    updateNpcs(dt, player.pos);
    for (const e of enemies) e.update(dt);
    updateBolts(dt);
    updateProjectiles(dt);
    updateSpells(dt);
    updatePickups(dt);
    updateTreasure(dt, state.time);
    updateLanterns(dt, state.time);
    updateGathering(dt, player.pos);
    updateFishing(dt, state.time);
    updateHorses(dt);
    updateRaces(dt);
    updateSnowball(dt); updateFestive(dt);
    updateBuilding(dt, state.time);
    updateCold(dt); updatePoison(dt); updateQuests(dt);
    { const m = mapPos(player.pos); updateWeather(dt, !state.indoors && frostAt(m.x, m.z) > 0.5); }
    chunkTimer += dt;
    if (chunkTimer > 0.25) { chunkTimer = 0; const m = mapPos(player.pos); updateChunks(m.x, m.z, 1); updateDiscovery(); }
    stepChunkBuild();
    saveTimer += dt;
    if (saveTimer > 10) { saveTimer = 0; writeSave(); }
  }
  updateEffects(dt);
  updateStructures(state.time);
  windTime.value = state.time;
  updateLighting(state.paused ? 0 : dt, state.time);
  { const m = mapPos(player.pos); applyRegionLook(m.x, m.z, dt); }
  // the torch in dark rooms: between the hero and the camera, so it lights them evenly instead of burning out the top of their head
  torchAt.copy(player.pos).lerp(camera.position, 0.75); torchAt.y = Math.min(player.pos.y + 3.6, Math.max(torchAt.y, player.pos.y + 2.4));
  applyIndoorLighting();
  updateLightPool(player.pos.x, player.pos.y, player.pos.z);
  updateWater(state.time, lightDir, sun, hemi);
  updateCamera(dt);
  seeTarget.copy(player.pos).setY(player.pos.y + 1.1);
  updateSeeThrough(camera, state.started ? seeTarget : null);
  updateMotes(dt, state.time, player.pos, day.night, !!state.indoors);
  renderFrame(1 + day.night * 0.8);
  adaptResolution(t);
  if (state.started) { updateHUD(dt); updateLabels(); drawMinimap(); }
}
boot().catch(err => {
  console.error(err);
  $('loading').textContent = `Could not load the game: ${err instanceof Error ? err.message : String(err)}`;
});

// Hooks for automated tests (scripts/smoke.cjs). Not used by the game itself.
declare global { interface Window { __game: unknown } }
window.__game = { get ready() { return ready; }, mapPos, riverDist, BRIDGES, poison, poisonPlayer, boltsInAir, cold, setBlizzard, warmth, exposure, ICE_HOLES, races: { race, debug: raceDebug, COURSES }, horses: { debug: horseDebug, ride, get mine() { return mine; }, dismount, horseKey, mount, mounted, myHorse, riderHorse, rollHorse, startTaming, taming, tameAction, wildNear, syncPaddocks }, motes, setQuality, useItem, frostAt, gloomAt, meadowAt, roadDist, PLACES, fishing, fishSpot, startFishing, stopFishing, fishAction, pickFish, cam, day, state, openBag, closeBag, renderBag, setBagTab, equip, rebuildPlayer, rollLoot, currentWeapon, cast, cooldowns, player, enemies, heightAt, startGame, keys, talkTo, doorAt, useDoor, rooms, openShop, openJournal, openMap, fastTravel, treasureAt, openTreasure, lanternAt, lightLantern, nodeAt, nearestNode, gather, openCraft, craft, openUpdates, closeUpdates, updatesOpen, build, buildTarget, canPlace, placePiece, removePiece, selectPiece, toggleBuild, usableAt, sleep, homePoint, groundAt, choose, writeSave, loadSave, SAVE_VERSION, loadedChunkCount, lightSources, woodShowsHealed, healLevel, snowball: { state: snowball, debug: snowballDebug, start: startSnowball, end: endSnowball, throw: throwSnowball }, FAIR, starsShown, eventOn, festivalOnDate };
