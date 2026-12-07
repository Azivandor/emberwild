// Smoke test: builds nothing itself. Run `npm run build` first, then `npm run smoke`.
// Note: headless WebGL is slow (~8 fps) and game time is capped per frame, so in-game timers run ~2.5x slower here.
// Serves dist/, plays through the main systems in headless Chromium and fails on any page error or broken check.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const DIST = path.join(__dirname, '..', 'dist');
const SHOTS = process.env.SMOKE_SHOTS || '';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.glb': 'model/gltf-binary' };

function serve() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = path.join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html'));
      if (!p.startsWith(DIST) || !fs.existsSync(p)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    });
    srv.listen(0, () => resolve(srv));
  });
}

let failures = 0;
function check(cond, msg) { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failures++; }

(async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.error('dist/ missing: run npm run build first'); process.exit(1); }
  const srv = await serve();
  const url = `http://localhost:${srv.address().port}/`;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const g = (fn, arg) => page.evaluate(fn, arg);
  const shot = async name => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const waitReady = () => page.waitForFunction(() => window.__game && window.__game.ready, null, { timeout: 60000 });
  const quest = id => g(`window.__game.state.quests[${JSON.stringify(id)}]?.status`);
  const talkAll = async () => { // talk to Maren and click through the whole conversation
    await g(() => window.__game.talkTo('maren'));
    for (let i = 0; i < 10 && await g(() => !!window.__game.state.dialog); i++) await page.keyboard.press('KeyE');
  };
  const kill = (type, n) => g(([t, n]) => { let k = 0; for (const e of window.__game.enemies) if (e.type === t && !e.dead && k < n) { e.takeDamage(99999, false); k++; } }, [type, n]);

  try {
    // --- Old prototype save is upgraded ---
    await page.goto(url);
    await page.evaluate(() => localStorage.setItem('emberwild-save-v1', JSON.stringify({ level: 3, xp: 10, gold: 50, potions: 4, stage: 2, progress: 3, ready: false })));
    await page.reload(); await waitReady();
    check(await page.isVisible('#btnContinue'), 'Continue button shows for a prototype save');
    await page.click('#btnContinue'); await page.waitForTimeout(300);
    check(await quest('hungry_wood') === 'active' && await quest('goblin_trouble') === 'done', 'prototype save migrated to quest ids');
    check(await g(() => window.__game.state.quests.hungry_wood.progress) === 3, 'migrated quest progress kept');
    check(await g(() => window.__game.state.inventory.potion) === 4 && await g(() => window.__game.state.level) === 3, 'migrated level and potions kept');
    check(await g(() => JSON.parse(localStorage.getItem('emberwild-save')).version) === await g(() => window.__game.SAVE_VERSION), 'save rewritten in current format');

    // --- New game, full main quest line ---
    await page.reload(); await waitReady();
    await shot('1-title');
    await page.click('#btnNew'); await page.waitForTimeout(500);
    check(await page.isVisible('#create'), 'New Journey opens character creation');
    await shot('1b-create');
    await page.click('#cBegin'); await page.waitForTimeout(800);
    check(await g(() => window.__game.state.cls === 'warrior' && window.__game.state.equipped.weapon === 'iron_sword'), 'default character is a warrior with a sword');
    check(await quest('call_for_aid') === 'active', 'new game starts the first quest');
    check(await g(() => window.__game.loadedChunkCount()) > 0, 'world chunks loaded');
    await g(() => window.__game.player.pos.set(4.5, 2, 6.5));
    await page.waitForTimeout(200);
    check(await page.isVisible('#prompt'), 'talk prompt shows near the elder');
    await page.keyboard.press('KeyE'); await page.waitForTimeout(200);
    check(await page.isVisible('#dialog'), 'E opens dialogue');
    await shot('2-dialog');
    for (let i = 0; i < 10 && await g(() => !!window.__game.state.dialog); i++) await page.keyboard.press('KeyE');
    check(await quest('goblin_trouble') === 'active', 'goblin quest offered after intro');

    await kill('goblin', 6);
    check(await quest('goblin_trouble') === 'ready', 'killing 6 goblins completes the objective');
    await talkAll();
    check(await quest('hungry_wood') === 'active', 'turn-in starts the wolf quest');
    check(await g(() => window.__game.state.level) >= 2, 'XP from kills and rewards levels up');
    await kill('wolf', 5); await talkAll();
    check(await quest('troll_king') === 'active', 'wolf turn-in starts the troll quest');

    // --- Real combat against the boss ---
    await g(() => { const G = window.__game; G.player.pos.set(112, 4, -108); });
    const hp0 = await g(() => window.__game.enemies.find(e => e.unique === 'grukk').hp);
    for (let i = 0; i < 9; i++) { await page.keyboard.press(i % 3 ? 'KeyJ' : 'KeyQ'); await page.waitForTimeout(450); }
    await shot('3-boss');
    const hp1 = await g(() => window.__game.enemies.find(e => e.unique === 'grukk').hp);
    check(hp1 < hp0, `sword and fireball damage the boss (${hp0} -> ${hp1})`);
    check(await page.isVisible('#bossbar'), 'boss health bar shows');
    await g(() => { window.__game.state.hp = 9999; });
    await kill('troll', 1); await talkAll();
    check(await quest('troll_king') === 'done', 'troll quest completes');
    check(await g(() => window.__game.state.killedUniques.includes('grukk')), 'boss recorded as killed');

    // --- Save and reload ---
    await g(() => window.__game.writeSave());
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(300);
    check(await quest('troll_king') === 'done', 'progress survives a reload');
    check(await g(() => window.__game.enemies.find(e => e.unique === 'grukk').dead), 'killed boss stays dead after reload');
    await page.waitForTimeout(500);
    await shot('4-end');

    // --- Death and respawn ---
    await g(() => { const G = window.__game; G.player.pos.set(64, 3, 64); G.state.hp = 1; G.enemies.filter(e => e.type === 'goblin').forEach(e => e.reset()); });
    await page.waitForFunction(() => window.__game.player.dead, null, { timeout: 15000 }).catch(() => {});
    check(await g(() => window.__game.player.dead), 'player can die');
    await page.waitForFunction(() => !window.__game.player.dead, null, { timeout: 30000 }).catch(() => {});
    check(!(await g(() => window.__game.player.dead)), 'player respawns');

    // --- Chunk streaming ---
    await g(() => window.__game.player.pos.set(-170, 5, -170));
    await page.waitForTimeout(4000);
    check(await g(() => window.__game.loadedChunkCount()) > 0, 'chunks stream in at the far corner');

    // --- Old v2 save becomes a warrior with points to spend ---
    await g(() => localStorage.setItem('emberwild-save', JSON.stringify({ version: 2, level: 4, xp: 0, gold: 10, inventory: { potion: 1 }, quests: { call_for_aid: { status: 'done', progress: 0 }, goblin_trouble: { status: 'active', progress: 2 } }, killedUniques: [] })));
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(500);
    check(await g(() => { const s = window.__game.state; return s.cls === 'warrior' && s.attrPoints === 9 && s.equipped.weapon === 'iron_sword' && s.level === 4; }), 'v2 save upgraded: warrior, level kept, 9 points to spend');
    check(await g(() => window.__game.player.char.model.getObjectByName('handslotr').children.some(c => c.userData.held)), 'equipped weapon is in the hand');

    // --- Bag: spend a point and equip a new weapon ---
    await page.keyboard.press('KeyI'); await page.waitForTimeout(300);
    check(await page.isVisible('#bag') && await g(() => window.__game.state.paused), 'I opens the bag and pauses');
    const str0 = await g(() => window.__game.state.attrs.str);
    await page.click('#plus_str');
    check(await g(() => window.__game.state.attrs.str) === str0 + 1 && await g(() => window.__game.state.attrPoints) === 8, 'spending a point raises strength');
    await g(() => { window.__game.state.inventory.hand_axe = 1; window.__game.renderBag(); });
    await page.click('#item_hand_axe'); await page.click('#itemAct');
    check(await g(() => window.__game.state.equipped.weapon === 'hand_axe' && window.__game.state.inventory.iron_sword === 1), 'equipping swaps the weapon into the hand and the old one into the bag');
    await shot('5-bag');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    check(!(await page.isVisible('#bag')) && !(await g(() => window.__game.state.paused)), 'Esc closes the bag');
    check(await g(() => window.__game.rollLoot('troll').includes('grukks_crown')), "Grukk always drops his crown");

    // --- A new elf ranger shoots goblins ---
    await page.reload(); await waitReady();
    await page.click('#btnNew'); await page.click('#choice_elf'); await page.click('#choice_ranger'); await page.waitForTimeout(300);
    await page.click('#cBegin'); await page.waitForTimeout(500);
    check(await g(() => window.__game.state.race === 'elf' && window.__game.currentWeapon().kind.label === 'Shoot'), 'elf ranger starts with a crossbow');
    await g(() => { const G = window.__game; G.state.hp = 9999; G.player.pos.set(64, 3, 58); G.cam.yaw = Math.PI; });
    const gob0 = await g(() => window.__game.enemies.filter(e => e.type === 'goblin').reduce((s, e) => s + e.hp, 0));
    for (let i = 0; i < 6; i++) { await page.keyboard.press('KeyJ'); await page.waitForTimeout(700); }
    await shot('6-ranger');
    const gob1 = await g(() => window.__game.enemies.filter(e => e.type === 'goblin').reduce((s, e) => s + e.hp, 0));
    check(gob1 < gob0, `crossbow bolts hurt goblins (${gob0} -> ${gob1})`);
  } catch (e) {
    check(false, 'unexpected exception: ' + e.message);
  }
  check(errors.length === 0, 'no page errors' + (errors.length ? ':\n  ' + errors.join('\n  ') : ''));
  await browser.close(); srv.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})();
