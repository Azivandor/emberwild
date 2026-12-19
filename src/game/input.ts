import { lanternAt, lightLantern } from './lanterns';
import { initAudio } from '../audio/sfx';
import { canvas } from '../engine/renderer';
import { $ } from '../ui/dom';
import { addPitch, cam } from './camera';
import { startAttack } from './combat';
import { castSlot } from './spells';
import { advanceDialog, choose } from './dialog';
import { closeShop, shopOpen } from '../ui/shop';
import { closeCraft, craftOpen } from '../ui/craft';
import { gather, nodeAt } from './gathering';
import { fishAction, fishing, fishSpot, startFishing } from './fishing';
import { build, placeTarget, removeTarget, rotatePiece, selectPiece, sleep, toggleBuild, usableAt } from './building';
import { openCraft } from '../ui/craft';
import { closeJournal, journalOpen, openJournal } from '../ui/journal';
import { closeMap, mapOpen, openMap } from '../ui/worldmap';
import { useItem } from './items';
import { keys } from './keys';
import { aimSnowball, endSnowball, snowball, throwSnowball } from './snowball';
import { nearestNpc } from './npcs';
import { player } from './player';
import { talkTo } from './quests';
import { openTreasure, treasureAt } from './treasure';
import { doorAt, useDoor } from '../world/interiors';
import { state } from './state';
import { bagOpen, closeBag, stepBagTab, toggleBag } from '../ui/bag';
import { dismount, horseKey, horseNear, mount, mounted, startTaming, taming, tameAction, wildNear } from './horses';
import { toast } from '../ui/dom';

/** True (with a reminder) if you are on a horse and cannot do that from the saddle. */
function inSaddle(): boolean {
  if (taming.on) return true;
  if (!mounted()) return false;
  toast('', 'Get off your horse first (H)', 1.6);
  return true;
}

function tryTalk() {
  if (player.dead) return;
  const n = nearestNpc(player.pos);
  if (n) { talkTo(n.id); return; }
  if (mounted()) {
    const door = doorAt(player.pos);
    if (door) { dismount(); useDoor(door, player, (yaw, inside) => { cam.yaw = yaw; cam.pitch = inside ? 0.6 : 0.35; }); return; }
    if (treasureAt(player.pos) || lanternAt(player.pos) || usableAt(player.pos) || nodeAt(player.pos) || fishSpot(player.pos, player.facing)) inSaddle();
    return;
  }
  const t = treasureAt(player.pos);
  if (t) { openTreasure(t.id); return; }
  const lamp = lanternAt(player.pos);
  if (lamp) { lightLantern(lamp); return; }
  const u = usableAt(player.pos);
  if (u) { if (u.kind === 'bed') sleep(); else openCraft(u.kind === 'campfire' ? 'cooking' : 'workbench'); return; }
  const g = nodeAt(player.pos);
  if (g) { gather(g.id); return; }
  if (horseNear()) { mount(); return; }
  const wild = wildNear();
  if (wild) { startTaming(wild); return; }
  const door = doorAt(player.pos);
  if (!door && fishSpot(player.pos, player.facing)) { startFishing(); return; }
  if (door) useDoor(door, player, (yaw, inside) => { cam.yaw = yaw; cam.pitch = inside ? 0.6 : 0.35; });
}

export function initInput(): void {
  addEventListener('keydown', e => {
    if (!state.started) return;
    if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
    if (e.repeat) return;
    if (craftOpen()) { if (e.code === 'Escape' || e.code === 'KeyE') closeCraft(); return; }
    if (shopOpen()) { if (e.code === 'Escape' || e.code === 'KeyE') closeShop(); return; }
    if (journalOpen()) { if (['Escape', 'KeyL'].includes(e.code)) closeJournal(); return; }
    if (mapOpen()) { if (['Escape', 'KeyM'].includes(e.code)) closeMap(); return; }
    if (['KeyI', 'KeyC', 'Tab'].includes(e.code) && !state.dialog) { toggleBag(); return; }
    if (e.code === 'KeyL' && !state.dialog && !bagOpen()) { openJournal(); return; }
    if (e.code === 'KeyM' && !state.dialog && !bagOpen()) { openMap(); return; }
    if (bagOpen()) {
      if (e.code === 'Escape') closeBag();
      else if (e.code === 'ArrowLeft' || e.code === 'KeyQ') stepBagTab(-1);
      else if (e.code === 'ArrowRight' || e.code === 'KeyE') stepBagTab(1);
      return;
    }
    keys[e.code] = true;
    if (snowball.on) { // Snowball Toss: throw, or Esc to give up; everything else is ignored
      if (e.code === 'Escape') endSnowball(true);
      else if (['KeyE', 'Space', 'KeyJ', 'Enter'].includes(e.code)) throwSnowball();
      return;
    }
    if (state.dialog) {
      const n = e.code.startsWith('Digit') ? Number(e.code.slice(5)) - 1 : -1;
      if (n >= 0) choose(n);
      else if (e.code === 'Escape' && state.dialog.choices) choose(state.dialog.choices.length - 1);
      else if (['KeyE', 'Space', 'Enter'].includes(e.code)) advanceDialog();
      return;
    }
    if (build.on) {
      const d = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'].indexOf(e.code);
      if (d >= 0) { selectPiece(d); return; }
      if (e.code === 'KeyR') { rotatePiece(); return; }
      if (e.code === 'KeyX') { removeTarget(); return; }
      if (e.code === 'KeyB' || e.code === 'Escape') { toggleBuild(false); return; }
    } else if (e.code === 'KeyB') { if (!inSaddle()) toggleBuild(true); return; }
    if (e.code === 'KeyP') { document.getElementById('perf')!.classList.toggle('hidden'); return; }
    if (e.code === 'KeyH') { horseKey(); return; }
    if (e.code === 'KeyE' && taming.on) { tameAction(); return; }
    const digit = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
    if ((e.code === 'KeyJ' || e.code === 'KeyQ' || digit >= 0) && inSaddle()) return;
    if (e.code === 'KeyJ') startAttack();
    if (e.code === 'KeyQ') castSlot(0);
    if (digit >= 0) castSlot(digit);
    if (e.code === 'KeyR') useItem('potion');
    if (e.code === 'KeyF') useItem('mana_potion');
    if (e.code === 'KeyE') { if (fishing.on) fishAction(); else tryTalk(); }
  });
  addEventListener('keyup', e => { keys[e.code] = false; });
  addEventListener('blur', () => { for (const k in keys) keys[k] = false; cam.drag = false; });

  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('mousedown', e => {
    if (!state.started || state.paused) return;
    initAudio();
    if (state.dialog) { advanceDialog(); return; }
    if (snowball.on) { if (e.button === 0) throwSnowball(); return; }
    const locked = document.pointerLockElement === canvas;
    if (e.button === 0) {
      if (!locked) {
        // Pointer lock can be refused (for example inside some iframes); right-drag still works then.
        try { const p = canvas.requestPointerLock() as unknown as Promise<void> | undefined; p?.catch?.(() => {}); } catch { /* refused */ }
      }
      if (taming.on) tameAction(); else if (mounted()) { if (locked) inSaddle(); } else if (build.on) placeTarget(); else if (fishing.on && fishing.phase !== 'wait') fishAction(); else startAttack();
    } else if (e.button === 2) {
      if (locked) { if (!inSaddle()) castSlot(0); } else cam.drag = true;
    }
  });
  addEventListener('mouseup', e => { if (e.button === 2) cam.drag = false; });
  addEventListener('mousemove', e => {
    if ((document.pointerLockElement === canvas || cam.drag) && snowball.on) { aimSnowball(-e.movementX * 0.0035); return; }
    if (document.pointerLockElement === canvas || cam.drag) {
      cam.yaw -= e.movementX * 0.0035;
      addPitch(e.movementY * 0.003);
    }
  });
  canvas.addEventListener('wheel', e => { cam.dist = Math.max(4, Math.min(18, cam.dist + Math.sign(e.deltaY) * 0.8)); e.preventDefault(); }, { passive: false });
  $('dialog').addEventListener('mousedown', () => advanceDialog());
  $('slotBag').addEventListener('click', () => toggleBag());
  $('bagClose').addEventListener('click', () => closeBag());
}
