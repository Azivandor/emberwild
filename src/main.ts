import './style.css';
import { initAudio } from './audio/sfx';
import { validateData } from './data';
import { camera, renderer, scene } from './engine/renderer';
import { cam, updateCamera } from './game/camera';
import { updateProjectiles } from './game/combat';
import { updateEffects } from './game/effects';
import { enemies, spawnEnemies } from './game/enemies';
import { initInput } from './game/input';
import { updatePickups } from './game/items';
import { keys } from './game/keys';
import { initNpcs, npcById } from './game/npcs';
import { initPlayer, player, updatePlayer } from './game/player';
import { initQuests, startNewGameQuests, talkTo } from './game/quests';
import { applySave, clearSave, hasSave, loadSave, writeSave, SAVE_VERSION } from './game/save';
import { maxHp, maxMp, state } from './game/state';
import { $, toast } from './ui/dom';
import { updateHUD } from './ui/hud';
import { updateLabels } from './ui/labels';
import { drawMinimap, initMinimap } from './ui/minimap';
import { initWorld, loadedChunkCount, updateChunks } from './world/chunks';
import { buildStructures, updateStructures } from './world/structures';
import { heightAt } from './world/terrain';

validateData();
initWorld();
buildStructures();
initPlayer();
initNpcs();
spawnEnemies();
initQuests();
initInput();
initMinimap();
updateChunks(player.pos.x, player.pos.z, Infinity);

function startGame(fromSave: boolean): void {
  initAudio();
  const s = fromSave ? loadSave() : null;
  if (s) applySave(s);
  else { clearSave(); startNewGameQuests(); }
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

$('btnNew').addEventListener('click', () => startGame(false));
$('btnContinue').addEventListener('click', () => startGame(true));
if (hasSave()) $('btnContinue').classList.remove('hidden');
$('loading').classList.add('hidden');

let last = performance.now(), saveTimer = 0, chunkTimer = 0;
function loop(): void {
  requestAnimationFrame(loop);
  const t = performance.now(), dt = Math.min(0.05, (t - last) / 1000);
  last = t;
  state.time += dt;
  if (state.started) {
    updatePlayer(dt);
    for (const e of enemies) e.update(dt);
    updateProjectiles(dt);
    updatePickups(dt);
    chunkTimer += dt;
    if (chunkTimer > 0.25) { chunkTimer = 0; updateChunks(player.pos.x, player.pos.z, 1); }
    saveTimer += dt;
    if (saveTimer > 10) { saveTimer = 0; writeSave(); }
  }
  updateEffects(dt);
  updateStructures(state.time);
  updateCamera(dt);
  renderer.render(scene, camera);
  if (state.started) { updateHUD(dt); updateLabels(); drawMinimap(); }
}
loop();

// Hooks for automated tests (scripts/smoke.cjs). Not used by the game itself.
declare global { interface Window { __game: unknown } }
window.__game = { state, player, enemies, heightAt, startGame, keys, talkTo, writeSave, loadSave, SAVE_VERSION, loadedChunkCount };
