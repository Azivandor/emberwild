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
  const url = `http://localhost:${srv.address().port}/?festival=on`; // the winter festival forced on, whatever the date
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const g = (fn, arg) => page.evaluate(fn, arg);
  const shot = async name => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const waitReady = () => page.waitForFunction(() => window.__game && window.__game.ready, null, { timeout: 60000 });
  const quest = id => g(`window.__game.state.quests[${JSON.stringify(id)}]?.status`);
  const talkAll = async (npc = 'maren') => { // talk to an NPC and click through the whole conversation
    await g(n => window.__game.talkTo(n), npc);
    for (let i = 0; i < 10 && await g(() => !!window.__game.state.dialog); i++) {
      const asking = await g(() => { const d = window.__game.state.dialog; return !!d.choices && d.i === d.lines.length - 1; });
      await page.keyboard.press(asking ? 'Escape' : 'KeyE'); // Escape picks "Goodbye"
    }
  };
  const leaveDialogs = async () => { // finish a conversation that ends in choices: always take the last one (goodbye)
    for (let i = 0; i < 16 && await g(() => !!window.__game.state.dialog); i++) {
      const asking = await g(() => { const d = window.__game.state.dialog; return !!d.choices && d.i === d.lines.length - 1; });
      await page.keyboard.press(asking ? 'Escape' : 'KeyE');
    }
  };
  const closeDialogs = async () => { for (let i = 0; i < 12 && await g(() => !!window.__game.state.dialog); i++) await page.keyboard.press('KeyE'); };
  const pick = async label => { // click through to the end of a conversation, then pick the choice starting with label
    for (let i = 0; i < 10 && await g(() => { const d = window.__game.state.dialog; return !!d && d.i < d.lines.length - 1; }); i++) await page.keyboard.press('KeyE');
    await g(l => { const G = window.__game, d = G.state.dialog; G.choose(d.choices.findIndex(c => c.label.startsWith(l))); }, label);
    await page.waitForTimeout(100);
  };
  const kill = (type, n) => g(([t, n]) => { let k = 0; for (const e of window.__game.enemies) if (e.type === t && !e.dead && k < n) { e.takeDamage(99999, false); k++; } }, [type, n]);

  try {
    // --- Old prototype save is upgraded ---
    await page.goto(url);
    await page.evaluate(() => localStorage.setItem('emberwild-save-v1', JSON.stringify({ level: 3, xp: 10, gold: 50, potions: 4, stage: 2, progress: 3, ready: false })));
    await page.reload(); await waitReady();
    // --- Update log: opens by itself the first time, closes with Esc, stays closed after that ---
    check(await page.isVisible('#updates') && (await page.textContent('#updNum')).startsWith('Update '), 'the update log opens by itself for a new update');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    check(!(await page.isVisible('#updates')), 'Esc closes the update log');
    await page.click('#btnUpdates'); await page.waitForTimeout(200);
    check(await page.isVisible('#updates'), 'the title screen button opens the update log');
    await page.click('#updClose'); await page.waitForTimeout(200);
    // --- Graphics switch: Low draws without effects, High brings them back, and the choice is remembered ---
    await page.click('#btnGfx'); await page.waitForTimeout(600);
    check((await page.textContent('#btnGfx')).includes('Low') && await g(() => localStorage.getItem('emberwild-gfx')) === 'low', 'graphics can be switched to Low');
    await page.click('#btnGfx'); await page.waitForTimeout(600);
    check((await page.textContent('#btnGfx')).includes('High') && await g(() => localStorage.getItem('emberwild-gfx')) === 'high', 'graphics can be switched back to High');
    // The rest runs on Low: the glow costs a lot in the software renderer used here, and game timers follow frame rate.
    await page.click('#btnGfx'); await page.waitForTimeout(300);
    check(await page.isVisible('#btnContinue'), 'Continue button shows for a prototype save');
    await page.click('#btnContinue'); await page.waitForTimeout(300);
    check(await quest('hungry_wood') === 'active' && await quest('goblin_trouble') === 'done', 'prototype save migrated to quest ids');
    check(await g(() => window.__game.state.quests.hungry_wood.progress) === 3, 'migrated quest progress kept');
    check(await g(() => window.__game.state.inventory.potion) === 4 && await g(() => window.__game.state.level) === 3, 'migrated level and potions kept');
    check(await g(() => JSON.parse(localStorage.getItem('emberwild-save')).version) === await g(() => window.__game.SAVE_VERSION), 'save rewritten in current format');
    check(await g(() => Array.isArray(window.__game.state.horses) && window.__game.state.horses.length === 0 && window.__game.state.horse === null), 'migrated save has an empty stable');
    check(await g(() => JSON.stringify(window.__game.state.courses) === '{}'), 'migrated save has no race records');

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

    // --- The story goes on: Fernhold, the world map, the Gloomwood ---
    check(await quest('road_to_fernhold') === 'active', 'after Grukk the road to Fernhold opens');
    check(!(await g(() => window.__game.state.discovered.includes('fernhold'))), 'Fernhold starts undiscovered');
    await g(() => { const G = window.__game; G.player.pos.set(-205, G.heightAt(-205, 210), 210); });
    await page.waitForFunction(() => window.__game.state.discovered.includes('fernhold'), null, { timeout: 10000 }).catch(() => {});
    check(await g(() => window.__game.state.discovered.includes('fernhold')), 'walking into Fernhold discovers it');
    await page.keyboard.press('KeyM'); await page.waitForTimeout(300);
    check(await page.isVisible('#worldmap') && await g(() => window.__game.state.paused), 'M opens the world map and pauses');
    await shot('12-map');
    check(await g(() => window.__game.fastTravel('village')), 'clicking a known town travels there');
    await page.waitForTimeout(1200);
    check(!(await page.isVisible('#worldmap')) && await g(() => Math.hypot(window.__game.player.pos.x, window.__game.player.pos.z) < 20), 'fast travel lands in Ashvale');
    check(await g(() => { const G = window.__game; G.state.discovered = G.state.discovered.filter(d => d !== 'fernhold'); return !G.fastTravel('fernhold'); }), 'undiscovered towns cannot be travelled to');
    await g(() => window.__game.state.discovered.push('fernhold'));
    await g(() => window.__game.fastTravel('fernhold')); await page.waitForTimeout(1200);
    await g(() => { const G = window.__game, o = G.rooms.inn.outside; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); });
    await page.waitForTimeout(300);
    await page.keyboard.press('KeyE'); await page.waitForTimeout(1000);
    check(await g(() => window.__game.state.indoors) === 'inn', 'the Green Lantern inn can be entered');
    await shot('13-inn');
    await talkAll('iselde');
    check(await quest('road_to_fernhold') === 'done' && await quest('shades_of_the_gloom') === 'active', 'Iselde continues the story');
    await g(() => { window.__game.state.indoors = null; });
    await kill('shade', 5);
    check(await quest('shades_of_the_gloom') === 'ready', 'five shades complete the objective');
    await talkAll('iselde');
    check(await quest('embers_of_the_hollow') === 'active', 'cold embers quest follows');
    await g(() => { window.__game._rnd = Math.random; Math.random = () => 0.01; });
    await kill('imp', 3);
    await g(() => { Math.random = window.__game._rnd; });
    check(await quest('embers_of_the_hollow') === 'ready' && await g(() => window.__game.state.inventory.cold_ember) === 3, 'imps drop three cold embers');
    await talkAll('iselde');
    check(await quest('hollow_flame') === 'active' && await g(() => window.__game.state.inventory.ember_ward) === 1 && !(await g(() => window.__game.state.inventory.cold_ember)), 'embers handed in for the ember ward');
    await g(() => { const G = window.__game; G.state.hp = 9999; G.player.pos.set(-60, G.heightAt(-60, 352), 352); });
    await page.waitForTimeout(2500);
    await shot('14-shrine');
    await kill('hollow', 1); await talkAll('iselde');
    check(await quest('hollow_flame') === 'done' && await g(() => window.__game.state.inventory.emberheart) === 1, 'the Hollow Flame falls and the story ends with the Emberheart');
    check(await quest('chill_from_the_north') === 'active', 'a cold wind from the north: Act 2 begins');
    // --- Act 2: the Frozen Highlands and Hearthold ---
    await g(() => { const G = window.__game; G.state.indoors = null; G.state.hp = 9999; G.player.pos.set(80, G.heightAt(80, -268), -268); });
    await page.waitForTimeout(2500);
    check(await g(() => window.__game.state.discovered.includes('hearthold')), 'Hearthold is found on arrival');
    check(await g(() => { const G = window.__game; return G.frostAt(80, -285) > 0.9 && G.frostAt(0, 0) === 0 && G.heightAt(104, -215) > 0; }), 'Hearthold lies in the snowy highlands, over a dry pass');
    await shot('15-hearthold');
    await talkAll('edda');
    check(await quest('chill_from_the_north') === 'done' && await quest('wolves_of_the_ridge') === 'active', 'Warden Edda asks for help with the wolves');
    await kill('frost_wolf', 6);
    check(await quest('wolves_of_the_ridge') === 'ready', 'six frost wolves complete the objective');
    await talkAll('edda');
    check(await quest('wolves_of_the_ridge') === 'done' && await g(() => (window.__game.state.inventory.frostfang_charm ?? 0) >= 1), 'the pass is open and Edda rewards you');
    await g(() => window.__game.talkTo('sella')); await pick('Show me');
    check(await page.isVisible('#shop') && (await page.textContent('#shop')).includes('Highland mail'), "Sella's shop sells highland gear");
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    check(!(await page.isVisible('#shop')), "Esc closes Sella's shop");
    await leaveDialogs();
    await g(() => { const G = window.__game; G.player.pos.set(G.rooms.lodge.outside.x, G.heightAt(G.rooms.lodge.outside.x, G.rooms.lodge.outside.z), G.rooms.lodge.outside.z); });
    await page.waitForTimeout(1500);
    await g(() => { const G = window.__game; G.useDoor(G.doorAt(G.player.pos), G.player, () => {}); });
    await page.waitForFunction(() => window.__game.state.indoors === 'lodge', null, { timeout: 8000 }).catch(() => {});
    check(await g(() => window.__game.state.indoors === 'lodge'), 'the Last Hearth lodge can be entered');
    await g(() => { window.__game.state.indoors = null; });
    await g(() => { window.__game.talkTo('rowan'); });
    check(await g(() => (window.__game.state.dialog?.choices ?? []).map(c => c.label).join('|')).then(l => l.includes('Do you need help?') && l.includes('Any work')), 'Captain Rowan offers two side quests');
    await page.keyboard.press('Escape');

    // --- v0.17: the far north ---
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-28, G.heightAt(-28, -548), -548); });
    await page.waitForFunction(() => window.__game.state.discovered.includes('northTemple'), null, { timeout: 30000 }).catch(() => {});
    check(await g(() => window.__game.state.discovered.includes('northTemple') && Math.abs(window.__game.player.pos.z + 548) < 3), 'the world reaches far north: the Temple of the North Fire is found');
    await g(() => { const G = window.__game; G.player.pos.set(0, G.heightAt(0, -695), -695); });
    await page.waitForTimeout(800);
    check(await g(() => { const z = window.__game.player.pos.z; return z >= -671 && z < -660; }), 'the north edge of the world stops the player');
    check(await g(() => window.__game.heightAt(-152, -482) > -1.2 + 2), 'Glassmere is frozen solid ground you can walk on');
    const deerTest = await g(() => { const G = window.__game; const e = G.enemies.find(e => e.type === 'deer' && !e.dead); e.reset();
      G.player.pos.set(e.pos.x + 8, G.heightAt(e.pos.x + 8, e.pos.z), e.pos.z); window.__deer = e; return Math.hypot(e.pos.x - G.player.pos.x, e.pos.z - G.player.pos.z); });
    await page.waitForFunction(d0 => { const G = window.__game, e = window.__deer; return e.scaredT > 0 && Math.hypot(e.pos.x - G.player.pos.x, e.pos.z - G.player.pos.z) > d0 + 2; }, deerTest, { timeout: 60000 }).catch(() => {});
    check(await g(d0 => { const G = window.__game, e = window.__deer; return e.state === 'idle' && Math.hypot(e.pos.x - G.player.pos.x, e.pos.z - G.player.pos.z) > d0 + 2; }, deerTest), 'a deer runs away when you come close');
    check(await g(() => { const G = window.__game; const s = G.enemies.find(e => e.type === 'stag' && !e.dead); s.reset();
      G.player.pos.set(s.pos.x + 5, G.heightAt(s.pos.x + 5, s.pos.z), s.pos.z); const calm = s.state === 'idle'; s.takeDamage(1, false); const angry = s.state === 'chase'; s.reset(); return calm && angry; }), 'a stag leaves you alone until you hit it');
    await g(() => { const G = window.__game; G.player.pos.set(G.rooms.grotto.outside.x, G.heightAt(G.rooms.grotto.outside.x, G.rooms.grotto.outside.z), G.rooms.grotto.outside.z); });
    await page.waitForTimeout(1500);
    await g(() => { const G = window.__game; G.useDoor(G.doorAt(G.player.pos), G.player, () => {}); });
    await page.waitForFunction(() => window.__game.state.indoors === 'grotto', null, { timeout: 8000 }).catch(() => {});
    check(await g(() => window.__game.state.indoors === 'grotto'), 'the cave behind Rimefall can be entered');
    await g(() => { window.__game.openTreasure('halden_6'); });
    check(await g(() => { const s = window.__game.state; return s.found.includes('halden_6') && s.inventory.keeper_page === 1 && !s.inventory.ember_page && /Halden/.test(s.dialog?.speaker ?? ''); }), "Keeper Halden's diary pages are a lore set of their own");
    await closeDialogs();
    await g(() => { window.__game.state.indoors = null; });
    check(await g(() => { const G = window.__game; const all = Array.from({ length: 300 }, () => G.horses.rollHorse().coat);
      return !all.includes('snowcoat') && G.horses.rollHorse(['snowcoat']).coat === 'snowcoat' && G.horses.debug.herds.some(h => h.coats?.includes('snowcoat')); }), 'Snowcoat horses live only in their own herd');
    await g(() => { const G = window.__game; G.state.inventory.venison = 1; G.player.pos.set(-317, G.heightAt(-317, -414), -414); G.talkTo('ansel'); }); await pick('Cook at the fire');
    check(await g(() => window.__game.craft('roast_venison') && window.__game.state.inventory.roast_venison === 1 && !window.__game.state.inventory.venison), 'Ansel the hunter lets you roast venison');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);

    // --- v0.18: living in the cold ---
    const gear0 = await g(() => { const G = window.__game, e = G.state.equipped, was = { head: e.head, armor: e.armor, trinket: e.trinket }; e.head = null; e.armor = null; e.trinket = null; G.cold.drinkT = 0; G.setBlizzard(false); G.cold.level = 60; G.player.pos.set(20, G.heightAt(20, -470), -470); return was; });
    await page.waitForTimeout(3000);
    check(await g(() => { const G = window.__game; return G.cold.level > 60 && G.warmth() === 0 && G.cold.source === ''; }), 'out in the snow with no warm clothes, the cold builds');
    check(await page.isVisible('#coldBar') && /Chilled|Freezing/.test(await page.textContent('#coldText')), 'the cold meter shows on the HUD');
    check(await g(() => { const G = window.__game, e0 = G.exposure(20, -470); G.setBlizzard(true); const e1 = G.exposure(20, -470); G.setBlizzard(false); return e1 > e0 + 1; }), 'a blizzard makes it much colder');
    await g(() => { const G = window.__game; G.player.pos.set(84, G.heightAt(84, -285), -285); G.cold.level = 60; });
    await page.waitForTimeout(2500);
    check(await g(() => { const G = window.__game; return G.cold.source === 'fire' && G.cold.level < 60; }), "Hearthold's fire warms you up");
    check(await g(() => { const G = window.__game; G.state.inventory.spiced_cider = 1; const ok = G.useItem('spiced_cider'); return ok && G.cold.drinkT > 0 && G.warmth() >= 2; }), 'hot cider keeps the cold off');
    check(await g(() => { const G = window.__game; G.cold.drinkT = 0; G.state.equipped.armor = 'fur_coat'; G.state.equipped.head = 'fur_hood'; const w = G.warmth(); return w === 3; }), 'fur clothes are warm');
    await g(was => { const G = window.__game; Object.assign(G.state.equipped, was); G.cold.level = 0; }, gear0);
    await g(() => { const G = window.__game; G.state.gold += 50; G.state.inventory.frost_pelt = 1; G.state.inventory.deer_hide = 1; G.talkTo('ragna'); }); await pick('Use the forge');
    check((await page.textContent('#craftName')) === 'The Hearthold forge' && await g(() => window.__game.craft('fur_hood') && window.__game.state.inventory.fur_hood === 1), 'Ragna the smith makes a fur hood');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await g(() => window.__game.talkTo('ragna')); await pick('Do you need anything'); await pick('I will do it'); await closeDialogs();
    check(await quest('silver_in_the_stone') === 'active', 'Ragna offers a side quest');
    await g(() => { const G = window.__game; G.state.inventory.silver_ore = 6; Object.assign(G.state.quests.silver_in_the_stone, { status: 'ready', progress: 6 }); }); await g(() => { const G = window.__game; G.player.pos.set(66, G.heightAt(66, -287), -287); });
    await talkAll('ragna'); await talkAll('ragna');
    check(await quest('silver_in_the_stone') === 'done' && await g(() => window.__game.state.inventory.silver_pendant === 1), 'six silver ore win a Hearth pendant');
    check(await g(() => { const G = window.__game, h = G.ICE_HOLES[0]; G.state.inventory.fishing_rod = 1; G.player.pos.set(h.x + 2.5, G.heightAt(h.x + 2.5, h.z), h.z); const s = G.fishSpot(G.player.pos, -Math.PI / 2);
      const at = s && s.clone(); let ice = 0, other = 0; for (let k = 0; k < 200; k++) { const f = G.pickFish(at); if (f === 'icefin' || f === 'glass_pike') ice++; else other++; }
      let lake = 0; for (let k = 0; k < 200; k++) if (['icefin', 'glass_pike'].includes(G.pickFish({ x: -18.5, y: -1.2, z: -72 }))) lake++;
      return !!s && Math.hypot(s.x - h.x, s.z - h.z) < 0.1 && ice === 200 && other === 0 && lake === 0; }), 'ice fishing: only icefin and glass pike bite through the holes in Glassmere');
    check(await g(() => { const G = window.__game; for (const q of ['pelts_for_sella', 'firewood_for_the_hearth', 'ice_on_the_line', 'the_old_stag', 'raiders_on_the_road']) if (G.state.quests[q]) return false;
      const labels = n => { G.talkTo(n); const d = G.state.dialog; const l = (d?.choices ?? []).map(c => c.label).join('|'); G.state.dialog = null; return l; };
      return labels('sella').includes('Need any more pelts') && labels('tobin').includes('Can I do anything') && labels('ansel').includes('Any hunting work'); }), 'Hearthold folk offer side quests');

    // --- 0.19: the Frozen Mine ---
    check(await quest('the_sealed_mine') === 'active', 'after the wolves, Edda sends you to the mine');
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(1, G.heightAt(1, -309), -309); });
    await page.waitForFunction(() => window.__game.state.discovered.includes('frozenMine'), null, { timeout: 10000 }).catch(() => {});
    check(await g(() => window.__game.state.discovered.includes('frozenMine')), 'the Frozen Mine is found on arrival');
    await talkAll('dagny');
    check(await quest('the_sealed_mine') === 'done' && await quest('cold_iron') === 'active', 'Dagny asks for cold iron');
    const enter = () => g(() => new Promise(res => { const G = window.__game; G.useDoor(G.doorAt(G.player.pos), G.player, () => {}); setTimeout(res, 700); }));
    await g(() => { const G = window.__game, o = G.rooms.mine.outside; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); });
    check(await g(() => window.__game.doorAt(window.__game.player.pos)?.room.id === 'mine'), 'the mine mouth is a door');
    await enter();
    check(await g(() => { const G = window.__game, m = G.mapPos(G.player.pos); return G.state.indoors === 'mine' && Math.abs(m.x - G.rooms.mine.outside.x) < 0.01; }), 'walking in takes you into the upper workings');
    await g(() => { const G = window.__game, r = G.rooms.mine; G.cold.level = 30; G.player.pos.set(r.ox + 2, 0.05, r.oz - 2); }); await page.waitForTimeout(1500);
    check(await g(() => { const G = window.__game; return G.exposure(0, 0) > 0 && G.cold.source === '' && G.cold.level > 30; }), 'the mine is cold inside');
    await g(() => { const G = window.__game, r = G.rooms.mine; G.player.pos.set(r.ox - 7, 0.05, r.oz + 12); }); await page.waitForTimeout(1500);
    check(await g(() => window.__game.cold.source === 'fire'), "the miners' brazier warms you");
    await g(() => { const G = window.__game; G.state.inventory.cold_iron = 5; Object.assign(G.state.quests.cold_iron, { status: 'ready', progress: 5 }); });
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(1, G.heightAt(1, -309), -309); });
    await talkAll('dagny');
    check(await quest('cold_iron') === 'done' && await quest('the_deep_mine') === 'active' && await g(() => (window.__game.state.inventory.miners_lantern ?? 0) >= 1 && !window.__game.state.inventory.cold_iron), 'five pieces of cold iron, and Dagny points to the deep mine');
    await g(() => { const G = window.__game, r = G.rooms.mine; G.state.indoors = 'mine'; G.player.pos.set(r.ox - 7, 0.05, r.oz - 10.2); });
    check(await g(() => { const d = window.__game.doorAt(window.__game.player.pos); return d?.room.id === 'deepmine' && !d.exit; }), 'the shaft leads down');
    await enter();
    check(await g(() => { const G = window.__game, m = G.mapPos(G.player.pos); return G.state.indoors === 'deepmine' && Math.abs(m.x - G.rooms.mine.outside.x) < 0.01 && G.exposure(0, 0) > G.rooms.mine.cold; }), 'down the shaft to the deep workings, colder still');
    await shot('19-deepmine');
    await kill('rimeheart', 1);
    check(await quest('the_deep_mine') === 'ready' && await g(() => window.__game.state.killedUniques.includes('rimeheart')), 'Rimeheart falls');
    await g(() => { const G = window.__game, r = G.rooms.deepmine; G.player.pos.set(r.ox + r.door.x, 0.05, r.oz + r.door.z); });
    await enter();
    check(await g(() => window.__game.state.indoors === 'mine'), 'the ladder climbs back up to the upper workings');
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(1, G.heightAt(1, -309), -309); });
    await talkAll('dagny');
    check(await quest('the_deep_mine') === 'done' && await g(() => (window.__game.state.inventory.pick_of_the_deep ?? 0) === 1), "Dagny gives you her father's pick");
    check(await g(() => { const G = window.__game; G.talkTo('dagny'); const d = G.state.dialog; const ok = (d?.choices ?? []).some(c => c.label.startsWith('Is there anything else')); G.state.dialog = null; return ok; }), "Dagny offers the lost shift's ledger quest");
    await closeDialogs();

    // --- Act 2's end: Ansel, Morwen's marks, the Rime Spire and the North Fire ---
    check(await quest('the_hunters_eye') === 'active', 'Dagny sends you to Ansel');
    await talkAll('ansel');
    check(await quest('the_hunters_eye') === 'done' && await quest('the_rimecallers_trail') === 'active', "Ansel sends you to Morwen's marks");
    check(await g(() => window.__game.enemies.some(e => e.type === 'rime_acolyte' && !e.room)), 'rime acolytes guard the marks');
    const hpBefore = await g(() => window.__game.state.hp);
    await g(() => { const G = window.__game, e = G.enemies.find(e => e.type === 'rime_acolyte' && !e.room && !e.dead); e.boltCd = 0; const x = e.pos.x + 11, z = e.pos.z; G.state.indoors = null; G.player.pos.set(x, G.heightAt(x, z), z); G.state.hp = 99999; });
    await page.waitForFunction(() => window.__game.boltsInAir() > 0, null, { timeout: 25000 }).catch(() => {});
    check(await g(() => window.__game.boltsInAir() > 0), 'a rime acolyte throws frost bolts from a distance');
    await g(hp => { const G = window.__game; G.player.pos.set(-317, G.heightAt(-317, -414), -414); G.state.hp = hp; G.cold.level = 0; }, hpBefore); await page.waitForTimeout(1500);
    for (let i = 1; i <= 4; i++) { await g(id => window.__game.openTreasure(id), 'rime_' + i); await closeDialogs(); }
    check(await quest('the_rimecallers_trail') === 'ready', "four of Morwen's notes found");
    await talkAll('ansel');
    check(await quest('the_rimecallers_trail') === 'done' && await quest('the_rime_spire') === 'active' && await g(() => !window.__game.state.inventory.rime_note), 'the notes point to the Rime Spire');
    await g(() => { const G = window.__game, o = G.rooms.spire.outside; G.state.indoors = null; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); });
    check(await g(() => window.__game.doorAt(window.__game.player.pos)?.room.id === 'spire'), 'the Spire has a door');
    await enter();
    check(await g(() => window.__game.state.indoors === 'spire'), 'into the Spire');
    await g(() => { const G = window.__game, r = G.rooms.spire; G.player.pos.set(r.ox, 0.05, r.oz - 9.4); });
    check(await g(() => { const d = window.__game.doorAt(window.__game.player.pos); return d?.room.id === 'spirestair' && !d.exit; }), 'stairs climb from the hall');
    await enter();
    await g(() => { const G = window.__game, r = G.rooms.spirestair; G.player.pos.set(r.ox + 5, 0.05, r.oz - 11.4); });
    await enter();
    check(await g(() => window.__game.state.indoors === 'spirecrown' && window.__game.exposure(0, 0) > window.__game.rooms.spire.cold), 'up the Frozen Stair to the Crown, colder still');
    await shot('20-crown');
    await kill('morwen', 1);
    await page.waitForFunction(() => window.__game.state.dialog?.speaker === 'The North Fire', null, { timeout: 20000 }).catch(() => {});
    check(await g(() => window.__game.state.dialog?.speaker === 'The North Fire'), 'when Morwen falls the North Fire speaks, with no walk back');
    await closeDialogs();
    check(await quest('the_rime_spire') === 'done' && await quest('the_north_fire') === 'active' && await g(() => window.__game.state.inventory.north_flame === 1 && window.__game.rollLoot('morwen').includes('rimecaller_staff')), 'you carry the North Fire, and Morwen always drops her staff');
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-28, G.heightAt(-28, -552), -552); });
    await page.waitForFunction(() => window.__game.state.dialog?.speaker === 'The North Fire', null, { timeout: 20000 }).catch(() => {});
    await closeDialogs();
    check(await quest('the_north_fire') === 'done' && await g(() => !window.__game.state.inventory.north_flame && window.__game.state.inventory.emberbearer_cloak === 1), 'the North Fire burns in its temple again');
    check(await g(() => Object.entries(window.__game.state.quests).every(([id, p]) => p.status === 'done' || !['the_hunters_eye', 'the_rimecallers_trail', 'the_rime_spire', 'the_north_fire'].includes(id))), 'Act 2 ends with no story quest left open');

    // --- The Ashwater: a river across the north road, crossed only by bridges with camps on them ---
    check(await g(() => { const G = window.__game; return [-380, -250, -60, 40, 150, 300, 400].every(x => { let lo = 99; for (let z = -260; z <= -90; z += 1) lo = Math.min(lo, G.heightAt(x, z)); return lo < -2.5; }); }), 'the river is too deep to wade all the way across the map');
    check(await g(() => { const G = window.__game; return G.BRIDGES.length === 3 && G.BRIDGES.every(b => G.heightAt(b.x, b.z) < -2.5 && G.groundAt(b.x, b.z) > -1); }), 'three bridges have decks you can stand on above deep water');
    await g(() => { const G = window.__game, b = G.BRIDGES[0]; G.state.indoors = null; G.player.pos.set(b.x, G.groundAt(b.x, b.z) + 0.3, b.z); });
    await page.waitForTimeout(1200);
    check(await g(() => { const G = window.__game, b = G.BRIDGES[0]; return Math.abs(G.player.pos.y - G.groundAt(b.x, b.z)) < 0.4; }), 'the player stands on the Tollgate Bridge');
    check(await g(() => ['tollman', 'toll_archer', 'tollmaster', 'river_troll', 'goblin_raider', 'goblin_shaman', 'goblin_warchief'].every(t => window.__game.enemies.some(e => e.type === t && !e.room))), 'tollmen, river trolls and goblin raiders hold the bridges');
    for (const [type, what] of [['toll_archer', 'toll archers shoot arrows'], ['goblin_shaman', 'goblin firecallers throw fire']]) {
      await g(() => { for (const e of window.__game.enemies) e.reset && !e.dead && e.reset(); });
      await g(t => { const G = window.__game, e = G.enemies.find(e => e.type === t && !e.dead); const x = e.pos.x + 11, z = e.pos.z; G.player.pos.set(x, G.groundAt(x, z), z); G.state.hp = 99999; }, type);
      await page.waitForFunction(() => window.__game.boltsInAir() > 0, null, { timeout: 25000 }).catch(() => {});
      check(await g(() => window.__game.boltsInAir() > 0), what);
    }
    await g(hp => { const G = window.__game; G.player.pos.set(9, G.heightAt(9, -22), -22); G.state.hp = hp; }, hpBefore); await page.waitForTimeout(800);
    await g(() => window.__game.talkTo('corin'));
    await pick('Is there anything'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_toll_road') === 'active', 'Corin asks you to break the toll gang');
    await kill('tollmaster', 1);
    check(await quest('the_toll_road') === 'ready' && await g(() => window.__game.rollLoot('tollmaster').includes('tollbreaker')), 'the Tollmaster falls, and always drops his axe');
    await talkAll('corin');
    check(await quest('the_toll_road') === 'done', 'Corin rewards you for opening the road');
    await g(() => { const G = window.__game; G.player.pos.set(35, G.heightAt(35, 4), 4); });
    await g(() => window.__game.talkTo('ada'));
    await pick('Something wrong'); await pick('I will do it'); await closeDialogs();
    check(await quest('under_mossback') === 'active', 'Ada asks you to drive off the river trolls');
    await kill('river_troll', 3);
    await talkAll('ada');
    check(await quest('under_mossback') === 'done', 'three river trolls gone, and Ada pays up');
    check(await g(() => { const G = window.__game, b = G.BRIDGES[1], at = { x: b.x + 12, y: 0, z: b.z }, lake = { x: -18.5, y: 0, z: -72 }; const r = new Set(), l = new Set(); for (let i = 0; i < 200; i++) { r.add(G.pickFish(at)); l.add(G.pickFish(lake)); } return r.has('ashwater_trout') && !l.has('ashwater_trout') && !l.has('river_perch'); }), 'trout bite in the river, not in the lakes');

    // --- Beyond the river: Weirford, the Old Mill, the Sunken Chapel ---
    check(await g(() => ['weirford', 'oldMill', 'sunkenChapel'].every(p => window.__game.PLACES[p] && window.__game.PLACES[p].z < -180)), 'Weirford, the Old Mill and the Sunken Chapel lie north of the river');
    await g(() => { const G = window.__game, p = G.PLACES.weirford; G.state.indoors = null; G.player.pos.set(-312, G.heightAt(-312, -186), -186); });
    await page.waitForTimeout(800);
    await g(() => window.__game.talkTo('hob'));
    await pick('Something'); await pick('I will do it'); await closeDialogs();
    check(await quest('things_in_the_shallows') === 'active', 'Old Hob asks you to put down the drowned');
    await kill('drowned', 5);
    await talkAll('hob');
    check(await quest('things_in_the_shallows') === 'done', 'five drowned, and Hob pays up');
    await g(() => window.__game.talkTo('nell'));
    await pick('You said'); await pick('I will do it'); await closeDialogs();
    check(await quest('brams_log') === 'active', "Nell asks you to find her father's log");
    for (let i = 1; i <= 4; i++) { await g(id => window.__game.openTreasure(id), 'ferry_' + i); await closeDialogs(); }
    check(await quest('brams_log') === 'ready', "all four pages of Bram's log found");
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-312, G.heightAt(-312, -186), -186); });
    await talkAll('nell');
    check(await quest('brams_log') === 'done' && await g(() => window.__game.state.inventory.ferrymans_lantern === 1), "Nell gives you Bram's lantern");
    await g(() => window.__game.talkTo('nell'));
    await pick('About the chapel'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_sunken_chapel') === 'active', 'Nell sends you to the Sunken Chapel');
    await g(() => { const G = window.__game, o = G.rooms.chapel.outside; G.state.indoors = null; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); });
    check(await g(() => window.__game.doorAt(window.__game.player.pos)?.room.id === 'chapel'), 'the chapel has a door');
    await enter();
    check(await g(() => window.__game.state.indoors === 'chapel' && window.__game.enemies.some(e => e.type === 'prioress' && e.room?.id === 'chapel')), 'down into the flooded crypt, where its prioress waits');
    await g(() => { for (const e of window.__game.enemies) if (e.type === 'drowned_priest' && e.room && !e.dead) e.reset && e.reset(); const G = window.__game, r = G.rooms.chapel; G.player.pos.set(r.ox, 0.05, r.oz + 6); G.state.hp = 99999; });
    await page.waitForFunction(() => window.__game.boltsInAir() > 0, null, { timeout: 25000 }).catch(() => {});
    check(await g(() => window.__game.boltsInAir() > 0), 'drowned sisters throw water from a distance');
    await kill('prioress', 1);
    check(await quest('the_sunken_chapel') === 'ready' && await g(() => window.__game.rollLoot('prioress').includes('tidecaller_staff')), 'the prioress falls, and always drops her staff');
    await g(hp => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-312, G.heightAt(-312, -186), -186); G.state.hp = hp; }, hpBefore);
    await talkAll('nell');
    check(await quest('the_sunken_chapel') === 'done', 'Nell thanks you for ending it');

    // --- Deep in the Gloomwood: Grisel's hut, venom, the Hollow Oak and the Rootdeep, Wisplight Glade ---
    check(await g(() => ['griselsHut', 'hollowOak', 'wisplight'].every(p => { const G = window.__game, q = G.PLACES[p]; return G.gloomAt(q.x, q.z) > 0.5; })), "Grisel's hut, the Hollow Oak and the glade are deep in the Gloomwood");
    await g(() => window.__game.talkTo('iselde'));
    await pick('Does anyone'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_marsh_witch') === 'active', 'Iselde tells you of a hedge-witch in the marsh');
    await g(() => { const G = window.__game, o = G.rooms.hut.outside; G.state.indoors = null; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); });
    check(await g(() => window.__game.doorAt(window.__game.player.pos)?.room.id === 'hut'), "Grisel's hut has a door");
    await enter();
    check(await g(() => window.__game.state.indoors === 'hut'), "in through the door of Grisel's hut");
    await talkAll('grisel');
    check(await quest('the_marsh_witch') === 'done' && await g(() => window.__game.state.inventory.antidote >= 2), 'Grisel lets you in, and gives you antidotes');
    await g(() => { const G = window.__game; G.state.hp = 400; G.poisonPlayer(6, 3); });
    check(await g(() => window.__game.poison.t > 0), 'venom poisons you');
    await page.waitForFunction(() => window.__game.state.hp < 400, null, { timeout: 15000 }).catch(() => {});
    check(await g(() => window.__game.state.hp < 400), 'poison wears your health down');
    await g(() => window.__game.useItem('antidote'));
    check(await g(() => { const G = window.__game; G.poisonPlayer(6, 3); return G.poison.t === 0 && G.poison.ward > 0; }), 'an antidote cures the poison and keeps venom out for a while');
    await g(() => { window.__game.poison.ward = 0; });
    await g(() => { window.__game.state.inventory.spider_silk = 6; window.__game.talkTo('grisel'); });
    await pick('Need any silk'); await pick('I will do it'); await closeDialogs();
    await talkAll('grisel');
    check(await quest('silk_for_the_loom') === 'done' && await g(() => !window.__game.state.inventory.spider_silk), 'six skeins of silk for Grisel');
    check(await g(() => { const G = window.__game; G.state.inventory.spider_silk = 8; G.state.inventory.venom_sac = 2; G.state.gold += 100; return G.craft('silkweave_robe') !== false && G.state.inventory.silkweave_robe === 1; }), 'Grisel weaves a silk robe');
    await g(() => window.__game.talkTo('grisel'));
    await pick('Is there anywhere'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_wisplight') === 'active', 'Grisel tells you of a hidden glade');
    await g(() => { const G = window.__game, p = G.PLACES.wisplight; G.state.indoors = null; G.player.pos.set(p.x + 6, G.heightAt(p.x + 6, p.z + 6), p.z + 6); });
    await page.waitForFunction(() => window.__game.state.quests.the_wisplight.status === 'done' || !!window.__game.state.dialog, null, { timeout: 15000 }).catch(() => {});
    await closeDialogs();
    check(await quest('the_wisplight') === 'done', 'the wisps still dance in the glade');
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-60, G.heightAt(-60, 300), 300); });
    await page.waitForFunction(() => !!window.__game.nearestNode('gloomcap', window.__game.player.pos), null, { timeout: 20000 }).catch(() => {});
    check(await g(() => { const G = window.__game, n = G.nearestNode('gloomcap', G.player.pos); return !!n && G.gloomAt(n.x, n.z) > 0.6; }), 'gloomcaps grow in the deep wood');
    await g(() => { const G = window.__game, o = G.rooms.hut.outside; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); G.talkTo('grisel'); });
    await pick('Who taught'); await pick('I will do it'); await closeDialogs();
    check(await quest('hespers_leaves') === 'active', "Grisel asks you to find her teacher's book");
    for (let i = 1; i <= 4; i++) { await g(id => window.__game.openTreasure(id), 'leaf_' + i); await closeDialogs(); }
    await talkAll('grisel');
    check(await quest('hespers_leaves') === 'done' && await g(() => window.__game.state.inventory.silkweave_hat >= 1), "Hesper's four pages, and her hat");
    await g(() => window.__game.talkTo('grisel'));
    await pick('About the Hollow'); await pick('I will do it'); await closeDialogs();
    check(await quest('mother_of_the_brood') === 'active', 'Grisel sends you into the roots under the Hollow Oak');
    await g(() => { const G = window.__game, o = G.rooms.rootdeep.outside; G.state.indoors = null; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); });
    check(await g(() => window.__game.doorAt(window.__game.player.pos)?.room.id === 'rootdeep'), 'the split in the Hollow Oak is a door');
    await enter();
    check(await g(() => window.__game.state.indoors === 'rootdeep' && window.__game.enemies.some(e => e.type === 'broodmother' && e.room?.id === 'rootdeep')), 'down into the Rootdeep, where the brood mother waits');
    await g(() => { for (const e of window.__game.enemies) if (e.type === 'venom_spider' && e.room && !e.dead) e.reset && e.reset(); const G = window.__game, r = G.rooms.rootdeep; G.player.pos.set(r.ox + 1, 0.05, r.oz + 5); G.state.hp = 99999; G.poison.ward = 0; });
    await page.waitForFunction(() => window.__game.boltsInAir() > 0, null, { timeout: 25000 }).catch(() => {});
    check(await g(() => window.__game.boltsInAir() > 0), 'spitting spiders throw venom from a distance');
    await kill('broodmother', 1);
    check(await quest('mother_of_the_brood') === 'ready' && await g(() => window.__game.rollLoot('broodmother').includes('broodfang')), 'the brood mother dies, and always leaves her fang');
    await g(hp => { const G = window.__game; G.state.indoors = null; G.poison.t = 0; const o = G.rooms.hut.outside; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); G.state.hp = hp; }, hpBefore);
    await talkAll('grisel');
    check(await quest('mother_of_the_brood') === 'done', 'Grisel rewards you for killing her');

    // --- v0.24: Thornfield, the rotwoods and Osric; the Pilgrims' Way lanterns ---
    check(await g(() => { const G = window.__game, p = G.PLACES.thornfield; return G.gloomAt(p.x, p.z) > 0.5 && G.roadDist(p.x - 14, p.z + 3) < 6; }), 'Thornfield is in the Gloomwood, at the end of a track');
    await g(() => { const G = window.__game, p = G.PLACES.thornfield; G.state.indoors = null; G.player.pos.set(p.x - 18, G.heightAt(p.x - 18, p.z + 6), p.z + 6); });
    await page.waitForFunction(() => window.__game.state.discovered.includes('thornfield'), null, { timeout: 20000 }).catch(() => {});
    check(await g(() => window.__game.state.discovered.includes('thornfield')), 'Thornfield is found on arrival');
    check(await g(() => { const G = window.__game; return G.enemies.some(e => e.type === 'rotwood' && !e.dead) && G.enemies.some(e => e.type === 'gnarlbark'); }), 'rotwoods walk at Thornfield, and something bigger');
    await g(() => { const G = window.__game; G.player.pos.set(-246, G.heightAt(-246, 202), 202); G.talkTo('osric'); });
    await pick('What happened'); await pick('I will do it'); await closeDialogs();
    check(await quest('thornfield') === 'active', 'Osric the woodcutter asks you to clear his old camp');
    await kill('rotwood', 4);
    await talkAll('osric');
    check(await quest('thornfield') === 'done', 'four rotwoods felled for Osric');
    check(await g(() => { const got = new Set(); for (let i = 0; i < 60; i++) for (const it of window.__game.rollLoot('rotwood')) got.add(it); return got.has('heartwood'); }), 'rotwoods drop heartwood');
    await g(() => { window.__game.state.inventory.heartwood = 5; window.__game.talkTo('osric'); });
    await pick('Need any wood'); await pick('I will do it'); await closeDialogs();
    await talkAll('osric');
    check(await quest('heartwood_for_osric') === 'done' && await g(() => window.__game.state.inventory.heartwood_shield >= 1), 'five heartwood for Osric, and a shield');
    check(await g(() => { const G = window.__game; G.state.inventory.heartwood = 5; G.state.inventory.spider_silk = 3; G.state.gold += 100; return G.craft('heartwood_crossbow') !== false && G.state.inventory.heartwood_crossbow === 1; }), 'Osric makes a heartwood crossbow');
    await g(() => window.__game.talkTo('osric'));
    await pick('About the biggest'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_old_one') === 'active', 'Osric tells you of the biggest one');
    await kill('gnarlbark', 1);
    check(await quest('the_old_one') === 'ready' && await g(() => window.__game.rollLoot('gnarlbark').includes('elderwood_maul')), 'the old one falls, and always leaves its maul');
    await talkAll('osric');
    check(await quest('the_old_one') === 'done', 'Osric thanks you for felling it');
    check(await quest('hollow_flame') === 'done', 'the Hollow Flame is out before the lanterns');
    await g(() => window.__game.talkTo('iselde'));
    await pick('What were the posts'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_pilgrims_way') === 'active', "Iselde asks you to light the Pilgrims' Way");
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-168.9, G.heightAt(-168.9, 247.1), 247.1); });
    await page.waitForFunction(() => (document.querySelector('#prompt')?.textContent ?? '').includes('light the old lantern'), null, { timeout: 15000 }).catch(() => {});
    check((await page.textContent('#prompt')).includes('light the old lantern'), 'by a dark lantern the prompt offers to light it');
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => window.__game.state.found.includes('lantern_1'), null, { timeout: 10000 }).catch(() => {});
    check(await g(() => window.__game.state.found.includes('lantern_1') && window.__game.state.quests.the_pilgrims_way.progress === 1), 'lighting a lantern counts for the quest');
    check(await g(() => { const G = window.__game; G.state.hp = 50; G.poisonPlayer(6, 3); return true; }) && await page.waitForFunction(() => window.__game.poison.t === 0 && window.__game.state.hp > 50, null, { timeout: 15000 }).then(() => true).catch(() => false), 'lantern light mends you and burns off venom');
    for (let i = 2; i <= 6; i++) await g(id => window.__game.lightLantern(id), 'lantern_' + i);
    check(await quest('the_pilgrims_way') === 'ready', 'all six lanterns lit');
    await g(hp => { window.__game.state.hp = hp; }, hpBefore);
    await talkAll('iselde');
    check(await quest('the_pilgrims_way') === 'done' && await g(() => window.__game.state.inventory.pilgrim_charm === 1), "Iselde gives you a pilgrim's charm");

    // --- v0.25: the Cinder camp, the Pilgrims' Rest, Brother Wendel and the healing of the wood ---
    check(await g(() => { const G = window.__game; return ['cinderCamp', 'pilgrimRest'].every(k => G.gloomAt(G.PLACES[k].x, G.PLACES[k].z) > 0.5) && G.roadDist(-31, 331) < 4; }), "the Cinder camp and the Pilgrims' Rest are in the Gloomwood, a track runs from the shrine to the Rest");
    check(await g(() => { const G = window.__game; return G.enemies.some(e => e.type === 'smoulder') && G.enemies.filter(e => e.type === 'cinder_flinger').length >= 4; }), 'flingers nest round the Cinder camp, and its master sits on the hoard');
    check(await g(() => !window.__game.woodShowsHealed() && window.__game.healLevel() < 0.01), 'the wood is still grey');
    await g(() => window.__game.talkTo('iselde'));
    await pick('Is anyone tending'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_shrine_keeper') === 'active', 'Iselde tells of an old pilgrim back at the shrine');
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-18, G.heightAt(-18, 333), 333); });
    await page.waitForFunction(() => window.__game.state.discovered.includes('pilgrimRest'), null, { timeout: 20000 }).catch(() => {});
    check(await g(() => window.__game.state.discovered.includes('pilgrimRest')), "the Pilgrims' Rest is found on arrival");
    await talkAll('wendel');
    check(await quest('the_shrine_keeper') === 'done', 'Brother Wendel is found');
    await g(() => window.__game.talkTo('wendel'));
    await pick('Why is the wood'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_ember_hoard') === 'active', 'Wendel tells of the stolen embers');
    await g(() => window.__game.talkTo('wendel'));
    await pick('The imps are back'); await pick('I will do it'); await closeDialogs();
    await kill('cinder_flinger', 5);
    await talkAll('wendel');
    check(await quest('fire_in_the_trees') === 'done', 'five flingers stopped for Wendel');
    await kill('smoulder', 1);
    check(await quest('the_ember_hoard') === 'ready' && await g(() => window.__game.rollLoot('smoulder').includes('hoardfire_brand')), 'the hoard-king falls, and always leaves his blade');
    await talkAll('wendel');
    check(await quest('the_ember_hoard') === 'done' && await quest('heart_of_the_wood') === 'active' && await g(() => window.__game.state.inventory.greenwood_ember === 1), 'Wendel finds the green-gold ember in the hoard and gives it to you');
    await g(() => { const G = window.__game, p = G.PLACES.shrine; G.player.pos.set(p.x + 3, G.heightAt(p.x + 3, p.z - 3), p.z - 3); });
    await page.waitForFunction(() => window.__game.state.quests.heart_of_the_wood?.status === 'done', null, { timeout: 20000 }).catch(() => {});
    await closeDialogs();
    check(await quest('heart_of_the_wood') === 'done' && await g(() => !window.__game.state.inventory.greenwood_ember && window.__game.state.inventory.heartleaf === 1), 'the ember laid on the shrine altar');
    await page.waitForFunction(() => window.__game.woodShowsHealed() && window.__game.healLevel() > 0.3, null, { timeout: 30000 }).catch(() => {});
    check(await g(() => window.__game.woodShowsHealed() && window.__game.healLevel() > 0.3), 'the grey lifts from the wood, and the Hollow Oak is in leaf');
    await g(() => window.__game.talkTo('wendel'));
    await pick('What happened to Brother'); await pick('I will do it'); await closeDialogs();
    for (let i = 1; i <= 4; i++) { await g(id => window.__game.openTreasure(id), 'roll_' + i); await closeDialogs(); }
    await talkAll('wendel');
    check(await quest('cedds_roll') === 'done' && await g(() => window.__game.state.inventory.cedds_beads === 1), "Cedd's roll found, and Wendel gives you his prayer beads");

    // --- The Frostfair (winter festival) ---
    check(await g(() => { const G = window.__game; return G.eventOn('winter2026') && !!G.PLACES.frostfair && !!G.PLACES.grumbleDen && G.enemies.filter(e => e.type === 'gift_goblin').length >= 8 && G.enemies.some(e => e.type === 'grumblesnow'); }), 'the Frostfair, gift-snatchers and their master are out while the festival is on');
    check(await g(() => { const G = window.__game; return G.festivalOnDate('winter2026', '2026-12-31') && G.festivalOnDate('winter2026', '2027-01-01') && !G.festivalOnDate('winter2026', '2027-01-02') && !G.festivalOnDate('winter2026', '2026-11-30'); }), "the festival ends after New Year's Day");
    await g(() => { const G = window.__game; if (G.horses.mounted()) G.horses.dismount(); G.state.indoors = null; G.player.pos.set(-74, G.heightAt(-74, 30), 30); });
    check(await quest('frostfair_invite') === 'active', 'the Frostfair invitation starts by itself');
    await talkAll('merriwen');
    check(await quest('frostfair_invite') === 'done' && await g(() => window.__game.state.inventory.frost_token >= 2), 'Merriwen welcomes you with festival tokens');
    await g(() => window.__game.talkTo('merriwen')); await pick('Anything I can'); await pick('I will do it'); await closeDialogs();
    await kill('gift_goblin', 6);
    await talkAll('merriwen');
    check(await quest('gift_snatchers') === 'done', 'six gift-snatchers chased off');
    await g(() => window.__game.talkTo('merriwen')); await pick('Where is the star'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_stolen_star') === 'active' && !(await g(() => window.__game.starsShown())), 'the festival trees stand without their stars');
    await kill('grumblesnow', 1);
    await talkAll('merriwen');
    await page.waitForTimeout(300);
    check(await quest('the_stolen_star') === 'done' && await g(() => window.__game.starsShown()), 'the star is won back and shines on the trees again');
    await g(() => { const G = window.__game; G.state.inventory.frost_token = 20; G.talkTo('merriwen'); }); await pick('Show me the stall');
    check((await page.textContent('#craftName')) === "Merriwen's festival stall" && await g(() => window.__game.craft('icicle_blade') && window.__game.state.inventory.icicle_blade === 1 && window.__game.state.inventory.frost_token === 6), 'tokens buy an icicle blade at the stall');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await g(() => window.__game.talkTo('jory')); await pick('Is there a prize'); await pick('I will do it'); await closeDialogs();
    await g(() => window.__game.talkTo('jory')); await pick('Play Snowball'); await pick('Let me at them');
    await page.waitForTimeout(300);
    check(await g(() => { const G = window.__game, s = G.snowball.state; return s.on && Math.hypot(G.player.pos.x - s.x, G.player.pos.z - s.z) < 1; }) && await page.isVisible('#snowbar'), 'Jory starts a round of Snowball Toss on the mark');
    await page.waitForFunction(() => window.__game.snowball.debug.targets.some(t => t.up), null, { timeout: 30000 }).catch(() => {});
    check(await g(() => window.__game.snowball.debug.targets.some(t => t.up && t.g.visible)), 'snowman targets pop up on the range');
    const thrown = await g(() => { const G = window.__game; G.snowball.state.cool = 0; G.snowball.throw(); return G.snowball.state.throws; });
    check(thrown === 1 && await g(() => window.__game.snowball.debug.balls.some(b => b.live && b.m.visible)), 'a snowball flies');
    await g(() => { const G = window.__game; G.snowball.state.score = 24; G.snowball.end(false); });
    await page.waitForTimeout(200); await closeDialogs();
    check(await g(() => { const G = window.__game; return !G.snowball.state.on && G.state.inventory.frost_token === 9; }) && !(await page.isVisible('#snowbar')), 'a top score wins three tokens');
    check(await quest('snowball_champion') === 'ready', "twenty points win the champion's ribbon");
    await talkAll('jory');
    check(await quest('snowball_champion') === 'done', 'Jory names you Snowball Champion');
    await g(hp => { window.__game.state.hp = hp; }, hpBefore);


    // --- Treasure: chests, lore pages, the Ember Chronicle ---
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(48, G.heightAt(48, -16), -16); });
    await page.waitForTimeout(600);
    const gold0 = await g(() => window.__game.state.gold);
    check((await page.textContent('#prompt')).includes('open the chest'), 'the prompt offers to open a chest');
    await page.keyboard.press('KeyE'); await page.waitForTimeout(400);
    check(await g(() => window.__game.state.found.includes('ashvale_mill')) && await g(() => window.__game.state.gold) > gold0, 'opening a chest gives gold and marks it found');
    check(await g(() => window.__game.treasureAt(window.__game.player.pos)) === null, 'an opened chest cannot be opened twice');
    await g(() => window.__game.talkTo('iselde')); await pick('Are you looking'); await pick('I will do it'); await closeDialogs();
    check(await quest('ember_chronicle') === 'active', 'Iselde offers the Ember Chronicle side quest');
    await g(() => { const G = window.__game; G.player.pos.set(-6, G.heightAt(-6, -26), -26); });
    await page.waitForTimeout(600);
    await page.keyboard.press('KeyE'); await page.waitForTimeout(400);
    check(await g(() => { const s = window.__game.state; return s.found.includes('page_1') && !!s.dialog && s.quests.ember_chronicle.progress === 1; }), 'reading a lore page shows it and counts for the quest');
    await shot('15-page');
    await closeDialogs();
    for (let i = 2; i <= 8; i++) { await g(id => window.__game.openTreasure(id), 'page_' + i); await closeDialogs(); }
    check(await quest('ember_chronicle') === 'ready', 'all eight pages complete the Chronicle');
    await talkAll('iselde');
    check(await quest('ember_chronicle') === 'done' && await g(() => window.__game.state.inventory.chronicle_circlet) === 1, 'Iselde rewards the circlet');
    await page.keyboard.press('KeyL'); await page.waitForTimeout(300);
    check((await page.textContent('#journalList')).includes('8 of 8 pages'), 'the journal keeps the pages read');
    await page.keyboard.press('Escape');

    // --- The Old Barrow: a dungeon with fighting indoors ---
    await g(() => window.__game.talkTo('fenn')); await pick('Heard any old'); await pick('I will do it'); await closeDialogs();
    check(await quest('the_barrow_king') === 'active', 'Old Fenn offers the Barrow King');
    await g(() => { const G = window.__game, o = G.rooms.barrow.outside; G.player.pos.set(o.x, G.heightAt(o.x, o.z), o.z); });
    await page.waitForTimeout(600);
    await page.keyboard.press('KeyE'); await page.waitForTimeout(1000);
    check(await g(() => window.__game.state.indoors) === 'barrow', 'the barrow door leads into the dungeon');
    const sk = () => g(() => { const G = window.__game, e = G.enemies.filter(e => e.room?.id === 'barrow' && e.type === 'skeleton' && !e.dead).sort((a, b) => a.pos.distanceTo(G.player.pos) - b.pos.distanceTo(G.player.pos))[0]; return e ? e.hp : -1; });
    const skHp0 = await sk();
    await page.waitForFunction(() => window.__game.enemies.some(e => e.room?.id === 'barrow' && !e.dead && e.pos.distanceTo(window.__game.player.pos) < 3), null, { timeout: 20000 }).catch(() => {});
    for (let i = 0; i < 8; i++) {
      await g(() => { const G = window.__game, e = G.enemies.filter(e => e.room?.id === 'barrow' && !e.dead).sort((a, b) => a.pos.distanceTo(G.player.pos) - b.pos.distanceTo(G.player.pos))[0]; if (e) G.player.facing = Math.atan2(e.pos.x - G.player.pos.x, e.pos.z - G.player.pos.z); G.state.hp = 9999; });
      await page.keyboard.press('KeyJ'); await page.waitForTimeout(450);
    }
    await page.waitForFunction(() => window.__game.enemies.some(e => e.room?.id === 'barrow' && (e.dead || e.hp < e.def.hp)), null, { timeout: 15000 }).catch(() => {});
    check(await g(() => window.__game.enemies.some(e => e.room?.id === 'barrow' && (e.dead || e.hp < e.def.hp))), `fighting works inside the barrow (${skHp0})`);
    check(await g(() => window.__game.enemies.filter(e => e.room?.id === 'barrow').every(e => Math.abs(e.pos.x - window.__game.rooms.barrow.ox) < 14 && Math.abs(e.pos.z - window.__game.rooms.barrow.oz) < 16)), 'barrow enemies stay inside its walls');
    await shot('16-barrow');
    await g(() => { window.__game.state.hp = 9999; });
    await kill('barrow_king', 1); await page.waitForTimeout(300);
    check(await quest('the_barrow_king') === 'ready' && await g(() => window.__game.state.killedUniques.includes('odric')), 'the Barrow King falls');
    check(await g(() => window.__game.rollLoot('barrow_king').includes('barrow_crown')), 'the Barrow King always drops his crown');
    await g(() => window.__game.openTreasure('barrow_crypt'));
    await g(() => { window.__game.state.indoors = null; });
    await talkAll('fenn');
    check(await quest('the_barrow_king') === 'done', 'Old Fenn takes the news of the Barrow King');

    // --- Gathering and crafting ---
    await g(() => window.__game.talkTo('ada')); await pick('Could you help'); await pick('I will do it'); await closeDialogs();
    check(await quest('herbs_for_ada') === 'active', 'Ada offers the herb side quest');
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(20, G.heightAt(20, 30), 30); });
    await page.waitForTimeout(1500);
    const herb = await g(() => { const G = window.__game, n = G.nearestNode('redcap', G.player.pos); if (!n) return null; const x = n.x + 0.8, z = n.z + 0.8; G.player.pos.set(x, G.heightAt(x, z), z); return n.id; });
    check(!!herb, 'redcap grows near Ashvale');
    await page.waitForTimeout(600);
    check((await page.textContent('#prompt')).includes('pick redcap'), 'the prompt offers to pick an herb');
    await page.keyboard.press('KeyE'); await page.waitForTimeout(400);
    check(await g(() => (window.__game.state.inventory.redcap ?? 0) > 0 && window.__game.state.quests.herbs_for_ada.progress > 0), 'picking an herb puts it in the bag and counts for the quest');
    check(await g(() => window.__game.nodeAt(window.__game.player.pos)?.id) !== herb, 'a picked herb is gone until it grows back');
    for (let i = 0; i < 6 && await quest('herbs_for_ada') !== 'ready'; i++)
      await g(() => { const G = window.__game, n = G.nearestNode('redcap', G.player.pos); if (n) G.gather(n.id); });
    check(await quest('herbs_for_ada') === 'ready', 'five redcap complete the herb quest');
    await talkAll('ada');
    check(await quest('herbs_for_ada') === 'done', 'Ada takes the herbs');
    await g(() => { const G = window.__game; G.state.inventory.redcap = 2; delete G.state.inventory.potion; G.talkTo('ada'); }); await pick('Can you brew');
    check(await page.isVisible('#craft') && (await page.textContent('#craftName')) === 'Alchemy', 'Ada opens the alchemy window');
    await page.click('#craft_potion'); await page.click('#craftAct'); await page.waitForTimeout(200);
    check(await g(() => window.__game.state.inventory.potion === 1 && !window.__game.state.inventory.redcap), 'brewing a potion uses up two redcap');
    check(await page.isDisabled('#craftAct'), 'a recipe without its materials cannot be made');
    await shot('17-craft');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    check(!(await page.isVisible('#craft')) && !(await g(() => window.__game.state.paused)), 'Esc closes the crafting window');
    await g(() => { const G = window.__game; Object.assign(G.state.inventory, { beetle_chitin: 4, iron_ore: 2 }); G.state.gold += 50; G.talkTo('brann'); }); await pick('Can you make');
    check((await page.textContent('#craftName')) === 'Smithing', 'Brann opens the smithing window');
    check(await g(() => window.__game.craft('chitin_shield') && window.__game.state.inventory.chitin_shield === 1 && !window.__game.state.inventory.beetle_chitin), 'Brann makes a chitin shield');
    check(await g(() => window.__game.equip('chitin_shield') && window.__game.state.equipped.offhand === 'chitin_shield'), 'a crafted shield can be worn');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    check(await g(() => window.__game.rollLoot('beetle').includes('beetle_chitin') && window.__game.rollLoot('golem').includes('golem_heart')), 'beetles drop chitin and golems their heartstone');
    check(await g(() => { const G = window.__game; G.state.inventory.iron_ore = 1; return !G.equip('iron_ore'); }), 'materials cannot be equipped');

    // --- Building: a small house with a bed ---
    check(await g(() => !!window.__game.nearestNode('log', window.__game.player.pos) && !!window.__game.nearestNode('boulder', window.__game.player.pos)), 'fallen logs and boulders give timber and stone');
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(0, G.heightAt(0, 0), 0); Object.assign(G.state.inventory, { timber: 40, stone: 40, redcap: 2, iron_ore: 2 }); });
    check(await g(() => window.__game.canPlace({ p: 'floor', x: 0, z: 0, r: 0 }).why.includes('town')), 'you cannot build inside a town');
    const site = await g(() => { const G = window.__game;
      for (let r = 10; r < 40; r++) for (let a = 0; a < 6.28; a += 0.4) { const i = Math.floor((30 + Math.cos(a) * r * 4) / 4), j = Math.floor((40 + Math.sin(a) * r * 4) / 4);
        if ([[0, 0], [1, 0]].every(([di, dj]) => G.canPlace({ p: 'floor', x: i + di, z: j + dj, r: 0 }).ok)) return { i, j }; } return null; });
    check(!!site, 'there is open ground to build on');
    await g(([i, j]) => { const G = window.__game; G.player.pos.set(i * 4 + 4, G.heightAt(i * 4 + 4, j * 4 + 8), j * 4 + 8); }, [site.i, site.j]);
    await page.keyboard.press('KeyB'); await page.waitForTimeout(400);
    check(await g(() => window.__game.build.on) && await page.isVisible('#buildbar') && !(await page.isVisible('#actions')), 'B opens build mode with the piece bar');
    check(await g(() => !window.__game.canPlace({ p: 'roof', x: 500, z: 500, r: 0 }).ok), 'a roof needs something to stand on');
    const t0 = await g(() => window.__game.state.inventory.timber);
    check(await g(([i, j]) => { const G = window.__game; return G.placePiece({ p: 'floor', x: i, z: j, r: 0 }) && G.placePiece({ p: 'floor', x: i + 1, z: j, r: 0 })
      && G.placePiece({ p: 'wall', x: i, z: j, r: 0 }) && G.placePiece({ p: 'doorway', x: i, z: j + 1, r: 0 }) && G.placePiece({ p: 'roof', x: i, z: j, r: 0 })
      && G.placePiece({ p: 'bed', x: i * 4 + 2, z: j * 4 + 2, r: 0 }) && G.placePiece({ p: 'workbench', x: i * 4 + 6, z: j * 4 + 2, r: 0 }); }, [site.i, site.j]), 'floors, walls, a roof, a bed and a workbench can be built');
    check(await g(() => window.__game.state.inventory.timber) === t0 - 2 - 2 - 1 - 4 - 4 - 4, 'building uses up timber');
    check(await g(([i, j]) => { const G = window.__game, x = i * 4 + 5, z = j * 4 + 2; return G.groundAt(x, z) > G.heightAt(x, z); }, [site.i, site.j]), 'a floor raises the ground you walk on');
    check(await g(([i, j]) => !window.__game.canPlace({ p: 'wall', x: i, z: j, r: 0 }).ok, [site.i, site.j]), 'two pieces cannot share a spot');
    await g(([i, j]) => { const G = window.__game; G.placePiece({ p: 'fence', x: i + 3, z: j, r: 1 }); }, [site.i, site.j]);
    const t1 = await g(() => window.__game.state.inventory.timber);
    check(await g(([i, j]) => window.__game.removePiece({ p: 'fence', x: i + 3, z: j, r: 1 }), [site.i, site.j]) && await g(() => window.__game.state.inventory.timber) === t1 + 1, 'taking a piece down gives its materials back');
    await shot('18-build');
    await page.keyboard.press('KeyB'); await page.waitForTimeout(200);
    check(!(await g(() => window.__game.build.on)) && await page.isVisible('#actions'), 'B again leaves build mode');
    await g(([i, j]) => { const G = window.__game; G.player.pos.set(i * 4 + 2, G.groundAt(i * 4 + 2, j * 4 + 3.2), j * 4 + 3.2); G.state.hp = 5; }, [site.i, site.j]);
    await page.waitForTimeout(400);
    check((await page.textContent('#prompt')).includes('sleep in your bed'), 'the prompt offers to sleep in your bed');
    await page.keyboard.press('KeyE'); await page.waitForTimeout(300);
    check(await g(() => window.__game.state.hp === window.__game.state.hp && window.__game.state.hp > 5), 'sleeping in your bed heals you');
    check(await g(() => { const G = window.__game; G.openCraft('workbench'); const ok = document.querySelectorAll('#craftList .shoprow').length > 10; return ok; }), 'your workbench can make every recipe');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await g(([i, j]) => { const G = window.__game; G.placePiece({ p: 'campfire', x: i * 4 + 9, z: j * 4 + 6, r: 0 }); G.player.pos.set(i * 4 + 10, G.groundAt(i * 4 + 10, j * 4 + 6.5), j * 4 + 6.5); }, [site.i, site.j]);
    await page.waitForTimeout(400);
    check((await page.textContent('#prompt')).includes('cook at your campfire'), 'the prompt offers to cook at your campfire');
    await page.keyboard.press('KeyE'); await page.waitForTimeout(200);
    check(await page.isVisible('#craft') && (await page.textContent('#craftName')) === 'Cooking', 'your campfire opens the cooking window');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);

    // --- Fishing and cooking ---
    const toShore = () => g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-18.5, G.heightAt(-18.5, -68), -68); G.player.facing = -2.36; G.player.lastHurt = -99; });
    await g(() => { delete window.__game.state.inventory.fishing_rod; delete window.__game.state.inventory.silverfin; });
    await toShore(); await page.waitForTimeout(600);
    check(await g(() => !window.__game.fishSpot(window.__game.player.pos, window.__game.player.facing)), 'you cannot fish without a rod');
    await g(() => window.__game.talkTo('tamsin')); await pick('Could you use'); await pick('I will do it'); await closeDialogs();
    check(await quest('line_in_the_water') === 'active', 'Tamsin offers the fishing side quest');
    await g(() => { window.__game.state.gold = 100; window.__game.talkTo('tamsin'); }); await pick('Show me your tackle');
    check(await page.isVisible('#shop'), "Tamsin's tackle opens her shop");
    await page.dblclick('#buy_fishing_rod'); await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    check(await g(() => window.__game.state.inventory.fishing_rod === 1 && window.__game.state.gold < 100), 'you can buy a fishing rod');
    await toShore(); await page.waitForTimeout(500);
    check((await page.textContent('#prompt')).includes('cast your line'), 'facing the lake with a rod offers to cast');
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => window.__game.fishing.phase === 'wait', null, { timeout: 20000 }).catch(() => {});
    check(await g(() => window.__game.fishing.on && window.__game.fishing.phase === 'wait'), 'casting puts the float in the water');
    // a bite left too long gets away, and the line stays in for another
    await g(() => { window.__game.fishing.wait = 0; });
    await page.waitForFunction(() => window.__game.fishing.phase === 'bite', null, { timeout: 20000 }).catch(() => {});
    check(await g(() => !!window.__game.fishing.fish), 'a fish bites');
    await page.waitForFunction(() => window.__game.fishing.phase === 'wait', null, { timeout: 30000 }).catch(() => {});
    check(await g(() => window.__game.fishing.on && window.__game.fishing.phase === 'wait'), 'too slow, and the fish gets away (the line stays in)');
    const landOne = async (hit = true) => {
      await g(() => { window.__game.fishing.wait = 0; });
      await page.waitForFunction(() => window.__game.fishing.phase === 'bite', null, { timeout: 20000 });
      await g(() => { window.__game.fishing.fish = 'silverfin'; });
      await page.keyboard.press('KeyE'); await page.waitForTimeout(150);
      await g(h => { const f = window.__game.fishing; f.marker = h ? f.zoneAt + f.zone / 2 : (f.zoneAt > 0.5 ? 0.02 : 0.98); f.dir = 0; }, hit);
      await page.keyboard.press('KeyE'); await page.waitForTimeout(150);
    };
    await landOne(false);
    check(await g(() => !window.__game.fishing.on && !window.__game.state.inventory.silverfin), 'missing the green zone loses the fish');
    for (let i = 0; i < 3; i++) {
      await toShore(); await page.waitForTimeout(150);
      await page.keyboard.press('KeyE');
      await page.waitForFunction(() => window.__game.fishing.phase === 'wait', null, { timeout: 20000 });
      await landOne(true);
    }
    check(await g(() => window.__game.state.inventory.silverfin === 3 && !window.__game.fishing.on), 'reeling in on the green lands the fish');
    check(await quest('line_in_the_water') === 'ready', 'three silverfin complete the fishing quest');
    await shot('19-fishing');
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => window.__game.fishing.phase === 'wait', null, { timeout: 20000 });
    await g(() => { window.__game.keys.KeyW = true; }); await page.waitForTimeout(800); await g(() => { window.__game.keys.KeyW = false; });
    check(await g(() => !window.__game.fishing.on), 'walking away reels the line in');
    check(await g(() => { const G = window.__game;
      const c = id => { let n = 0; for (let k = 0; k < 400; k++) if (G.pickFish(G.player.pos) === id) n++; return n; };
      return c('gloom_eel') === 0; }), 'gloom eels do not bite outside the Gloomwood');
    await talkAll('tamsin');
    check(await quest('line_in_the_water') === 'done' && await g(() => window.__game.state.inventory.anglers_stew === 1), 'Tamsin takes the fish and gives a stew');
    await g(() => { const G = window.__game; G.state.inventory.silverfin = 1; G.talkTo('tamsin'); }); await pick('Can I cook');
    check((await page.textContent('#craftName')) === 'Cooking', 'Tamsin lets you cook');
    check(await g(() => window.__game.craft('grilled_silverfin') && window.__game.state.inventory.grilled_silverfin === 1 && !window.__game.state.inventory.silverfin), 'grilling a silverfin');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    check(await g(() => { const G = window.__game; G.state.hp = 10; return G.useItem('anglers_stew') && G.state.hp > 100 && !G.state.inventory.anglers_stew; }), 'eating the stew heals you');

    // --- Horses ---
    const H = () => g(() => { const h = window.__game.horses; return { mounted: h.mounted(), taming: h.taming.on, mine: h.myHorse(), kept: window.__game.state.horses.length, out: window.__game.state.horse }; });
    check(await g(() => { const G = window.__game; for (let i = 0; i < 300; i++) { const r = G.horses.rollHorse(); if (![r.speed, r.stamina, r.jump, r.temper].every(v => v >= 1 && v <= 5)) return false; }
      for (let i = 0; i < 50; i++) { const r = G.horses.rollHorse(['emberhide']); if (Math.min(r.speed, r.stamina, r.jump) < 3) return false; } return true; }), 'horse stats roll 1 to 5 stars (rare coats roll higher)');
    await g(() => { const G = window.__game; G.state.indoors = null; G.player.pos.set(-195, G.heightAt(-195, 92), 92); });
    await page.waitForFunction(() => window.__game.horses.debug.herds[0].horses.length >= 3, null, { timeout: 20000 }).catch(() => {});
    check(await g(() => window.__game.horses.debug.herds[0].horses.length) === 4, 'a wild herd appears as you come near');
    const besideWild = k => g(k => { const G = window.__game, h = G.horses.debug.herds[0].horses[k]; h.mode = 'wild'; h.target = null; h.shyUntil = 0;
      G.player.pos.set(h.pos.x + 2, G.heightAt(h.pos.x + 2, h.pos.z), h.pos.z); G.player.facing = -Math.PI / 2; }, k);
    await besideWild(0);
    await page.waitForFunction(() => (document.getElementById('prompt').textContent ?? '').includes('climb on the wild horse'), null, { timeout: 8000 }).catch(() => {});
    check((await page.textContent('#prompt')).includes('climb on the wild horse'), 'standing by a wild horse offers to climb on');
    await page.keyboard.press('KeyE');
    await page.waitForFunction(() => window.__game.horses.taming.on, null, { timeout: 8000 }).catch(() => {});
    check((await H()).taming && await page.isVisible('#tamebar'), 'climbing on starts the taming bar');
    // (the horse you climbed on is the nearest one, which need not be the one you were put beside)
    await g(() => { const t = window.__game.horses.taming; window.__game._tamed = t.horse; t.speed = 0; t.dir = 0; t.marker = t.zoneAt > 0.5 ? 0.01 : 0.99; });
    await page.keyboard.press('KeyE'); await page.waitForTimeout(300);
    check(await g(() => { const G = window.__game, h = G._tamed; return !G.horses.taming.on && !G.horses.mounted() && h.mode === 'flee' && h.shyUntil > G.state.time; }), 'missing the mark throws you off and the horse bolts');
    await page.waitForTimeout(1500);
    await g(() => { for (const h of window.__game.horses.debug.herds[0].horses) { h.mode = 'wild'; h.t = 5; h.shyUntil = 0; } });
    await besideWild(1); await page.waitForTimeout(300);
    await page.keyboard.press('KeyE'); await page.waitForTimeout(200);
    for (let i = 0; i < 3; i++) { await g(() => { const t = window.__game.horses.taming; t.speed = 0; t.dir = 0; t.marker = t.zoneAt + t.zone / 2; }); await page.keyboard.press('KeyE'); await page.waitForTimeout(150); }
    let hs = await H();
    check(hs.mounted && !!hs.mine?.name && hs.kept === 0, 'three good holds tame the horse, and you ride it');
    check(await g(() => window.__game.horses.debug.herds[0].horses.length) === 3, 'the tamed horse leaves its herd');
    await page.keyboard.press('KeyJ'); await page.waitForTimeout(200);
    check(await g(() => window.__game.player.attackT < 0), 'no attacking from the saddle');
    const from = await g(() => window.__game.player.pos.clone());
    await g(() => { const G = window.__game; G.cam.yaw = Math.PI; G.keys.KeyW = true; G.keys.ShiftLeft = true; });
    await page.waitForFunction(() => { const h = window.__game.horses.mine; return h.stamina < 4 + h.rec.stamina * 2.5 - 0.3; }, null, { timeout: 30000 }).catch(() => {});
    await g(() => { const G = window.__game; G.keys.KeyW = false; G.keys.ShiftLeft = false; });
    check(await g(f => { const G = window.__game, h = G.horses.mine; return Math.hypot(G.player.pos.x - f.x, G.player.pos.z - f.z) > 2 && h.stamina < 4 + h.rec.stamina * 2.5; }, from), 'galloping carries you along and uses stamina');
    await shot('20-riding');
    await page.keyboard.press('KeyH'); await page.waitForTimeout(300);
    check(!(await H()).mounted, 'H gets you off');
    await page.waitForFunction(() => document.getElementById('prompt').textContent.includes('ride '), null, { timeout: 5000 }).catch(() => {});
    check((await page.textContent('#prompt')).includes('ride '), 'standing by your horse offers to ride');
    await page.keyboard.press('KeyH'); await page.waitForTimeout(300);
    check((await H()).mounted, 'H gets you back on');
    // fences are solid: walk straight at one and you stop at it
    await g(() => window.__game.horses.dismount());
    const a4 = Math.PI / 4;
    for (const [label, sx, sz, dx, dz, limit] of [
      ['the fence by Ashvale\'s gate', Math.cos(a4) * 52.8, Math.sin(a4) * 52.8, -Math.sin(a4), Math.cos(a4), 3.6],
      ['the paddock fence', -23 + 9, 82 + 2, 1, 0, 2.5]]) {
      await g(([x, z, dx, dz]) => { const G = window.__game; G.player.pos.set(x, G.heightAt(x, z), z); G.cam.yaw = Math.atan2(-dx, -dz); G.keys.KeyW = true; }, [sx, sz, dx, dz]);
      await page.waitForTimeout(2500);
      check(await g(([x, z, dx, dz, lim]) => { const G = window.__game; G.keys.KeyW = false; const p = G.player.pos, along = (p.x - x) * dx + (p.z - z) * dz; return along > 1 && along < lim; }, [sx, sz, dx, dz, limit]), `${label} is solid`);
    }
    await g(() => { const G = window.__game, h = G.horses.mine; G.player.pos.set(h.pos.x + 1.5, h.pos.y, h.pos.z); }); await page.waitForTimeout(300);
    await g(() => window.__game.horses.mount());
    // stables
    await g(() => { const G = window.__game, o = G.PLACES.ashvale_stables; G.player.pos.set(o.x - 2, G.heightAt(o.x - 2, o.z + 7), o.z + 7); });
    await page.waitForTimeout(800);
    await g(() => window.__game.talkTo('odo')); await pick('See to my horses'); await pick('Keep');
    hs = await H();
    check(hs.kept === 1 && hs.out === hs.mine?.id && hs.mine?.stable === 'ashvale_stables' && hs.mounted, 'the stablemaster keeps your tamed horse for good');
    await leaveDialogs();
    await g(() => window.__game.talkTo('odo')); await pick('See to my horses'); await pick('Put');
    hs = await H();
    check(!hs.mounted && hs.out === null && await g(() => window.__game.horses.debug.paddocked.length) === 1, 'a kept horse can wait in the paddock');
    await leaveDialogs();
    await g(() => { window.__game.state.gold = 200; window.__game.talkTo('odo'); }); await pick('See to my horses'); await pick('Buy a horse');
    check(await g(() => { const G = window.__game, b = G.state.horses[1]; return G.state.horses.length === 2 && G.state.gold === 50 && Math.max(b.speed, b.stamina, b.jump) <= 3; }), 'you can buy an ordinary horse');
    await leaveDialogs();
    const bought = await g(() => window.__game.state.horses[1].name);
    await g(() => window.__game.talkTo('odo')); await pick('See to my horses'); await pick('Ride ' + bought);
    hs = await H();
    check(hs.out === hs.mine?.id && hs.mine?.name === bought && await g(() => window.__game.horses.debug.paddocked.length) === 1, 'you can take a kept horse out');
    await leaveDialogs();
    await g(() => { const G = window.__game; G.player.pos.x += 30; G.player.pos.y = G.heightAt(G.player.pos.x, G.player.pos.z); });
    await page.keyboard.press('KeyH'); await page.waitForTimeout(200);
    check(await g(() => window.__game.horses.mine.mode === 'come'), 'H whistles your horse over');
    await page.waitForFunction(() => window.__game.horses.mine.mode === 'wait', null, { timeout: 40000 }).catch(() => {});
    check(await g(() => window.__game.horses.mine.mode === 'wait' && window.__game.horses.mine.pos.distanceTo(window.__game.player.pos) < 3.5), 'your horse comes when called');
    await page.keyboard.press('KeyH'); await page.waitForTimeout(200);
    check((await H()).mounted, 'and you can climb on');
    check(!(await g(() => window.__game.state.dialog)), 'no conversation left open');

    // --- Horse races ---
    const R = () => g(() => { const G = window.__game, r = G.races.race; return { on: r.on, over: r.over, t: r.t, k: r.k, total: r.total, rivals: r.rivals.length, gates: r.gates.length }; });
    await g(() => { const G = window.__game, o = G.PLACES.ashvale_stables; G.state.gold = 100; G.player.pos.set(o.x - 2, G.heightAt(o.x - 2, o.z + 7), o.z + 7); });
    await page.waitForTimeout(500);
    await g(() => window.__game.talkTo('odo')); await pick('Enter a race'); await pick('Race the Meadow Run');
    let rs = await R();
    check(rs.on && rs.t < 0 && rs.rivals === 3 && rs.gates === 9 && await g(() => window.__game.state.gold) === 90 && (await H()).mounted, 'a race starts from the stablemaster: entry paid, you in the saddle beside 3 rivals');
    check(!(await g(() => window.__game.state.dialog)) && await page.isVisible('#racebar'), 'the race board shows and the conversation closes');
    const startAt = await g(() => window.__game.player.pos.toArray());
    await page.keyboard.down('KeyW'); await page.waitForTimeout(700);
    check(await g(p => { const q = window.__game.player.pos; return window.__game.races.race.t >= 0 || Math.hypot(q.x - p[0], q.z - p[2]) < 0.3; }, startAt), 'the horse waits for the countdown');
    await page.keyboard.up('KeyW');
    await page.waitForFunction(() => window.__game.races.race.t > 0.3, null, { timeout: 90000 }).catch(() => {});
    check(await g(() => !window.__game.horses.ride?.hold && window.__game.races.race.t > 0), 'and goes on Go');
    const toGate = i => g(i => { const G = window.__game, gt = G.races.race.gates[i]; G.player.pos.set(gt.x, G.heightAt(gt.x, gt.z), gt.z); }, i);
    await toGate(3); await page.waitForTimeout(400);
    check((await R()).k === 0, 'gates must be ridden in order');
    for (let i = 1; i <= 9; i++) {
      await toGate(i % 9);
      await page.waitForFunction(k => window.__game.races.race.k >= k || !window.__game.races.race.on, i, { timeout: 5000 }).catch(() => {});
    }
    rs = await R();
    check(!rs.on && rs.k === rs.total, 'riding through every gate finishes the race');
    check(await g(() => { const G = window.__game, c = G.state.courses.meadow_run; return G.state.gold === 130 && c && c.wins === 1 && c.best > 0 && (G.state.inventory.rosette_meadow ?? 0) === 1; }), 'winning pays the prize, records the time and gives a rosette');
    await page.waitForFunction(() => !window.__game.races.race.over, null, { timeout: 90000 }).catch(() => {});
    check(await g(() => window.__game.races.race.rivals.length === 0 && window.__game.races.race.gates.length === 0), 'the gates and rivals are cleared away afterwards');
    // a second run: get off halfway and the race is lost
    await g(() => window.__game.talkTo('odo')); await pick('Enter a race'); await pick('Race the Meadow Run');
    await page.waitForFunction(() => window.__game.races.race.t > 0.2, null, { timeout: 90000 }).catch(() => {});
    await page.keyboard.press('KeyH'); await page.waitForTimeout(400);
    rs = await R();
    check(!rs.on && await g(() => window.__game.state.gold === 120 && window.__game.state.courses.meadow_run.wins === 1 && (window.__game.state.inventory.rosette_meadow ?? 0) === 1), 'getting off ends the race with no prize');
    await page.keyboard.press('KeyH'); await page.waitForTimeout(200);
    check((await H()).mounted && !(await g(() => window.__game.state.dialog)), 'back in the saddle after the race');

    // --- Save and reload ---
    await g(() => window.__game.writeSave());
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(300);
    check(await quest('troll_king') === 'done', 'progress survives a reload');
    check(await g(() => window.__game.enemies.find(e => e.unique === 'grukk').dead), 'killed boss stays dead after reload');
    check(await g(() => ['ashvale_mill', 'page_8', 'barrow_crypt'].every(id => window.__game.state.found.includes(id))), 'opened chests and read pages survive a reload');
    check(await g(() => window.__game.state.builds.length === 8 && !!window.__game.homePoint() && !!window.__game.usableAt(window.__game.homePoint())), 'what you built survives a reload');
    check(await g(() => { const G = window.__game; return G.state.horses.length === 2 && !!G.state.horse && G.horses.debug.paddocked.length === 1 && !G.horses.mounted(); }), 'your kept horses survive a reload');
    check(await g(() => window.__game.state.courses.meadow_run?.wins === 1), 'race records survive a reload');
    await page.waitForTimeout(500);
    await shot('4-end');

    // --- Death and respawn ---
    await g(() => { const G = window.__game; G.player.pos.set(64, 3, 64); G.state.hp = 1; G.enemies.filter(e => e.type === 'goblin').forEach(e => e.reset()); });
    await page.waitForFunction(() => window.__game.player.dead, null, { timeout: 15000 }).catch(() => {});
    check(await g(() => window.__game.player.dead), 'player can die');
    await page.waitForFunction(() => !window.__game.player.dead, null, { timeout: 75000 }).catch(() => {});
    check(!(await g(() => window.__game.player.dead)), 'player respawns');
    check(await g(() => { const G = window.__game, h = G.homePoint(); return Math.hypot(G.player.pos.x - h.x, G.player.pos.z - h.z) < 2; }), 'you wake beside your bed after a fall');

    // --- Chunk streaming ---
    await g(() => window.__game.player.pos.set(-170, 5, -170));
    await page.waitForTimeout(4000);
    check(await g(() => window.__game.loadedChunkCount()) > 0, 'chunks stream in at the far corner');

    // --- A v5 save that had finished the old ending picks up the new story ---
    await g(() => localStorage.setItem('emberwild-save', JSON.stringify({ version: 5, level: 8, xp: 0, gold: 10, inventory: {}, quests: { troll_king: { status: 'done', progress: 1 } }, killedUniques: ['grukk'], name: 'Old', race: 'human', cls: 'warrior', attrs: { str: 0, dex: 0, int: 0, vit: 0 }, attrPoints: 0, equipped: { weapon: 'iron_sword' }, spells: ['fireball'], spellBar: ['fireball', null, null, null] })));
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(500);
    check(await quest('road_to_fernhold') === 'active' && await g(() => window.__game.state.discovered.join()) === 'village,ruins', 'v5 save after Grukk continues with the road to Fernhold');


    // --- A v6 save gets an empty treasure list ---
    await g(() => localStorage.setItem('emberwild-save', JSON.stringify({ version: 6, level: 5, xp: 0, gold: 10, inventory: {}, quests: { call_for_aid: { status: 'done', progress: 0 } }, killedUniques: [], name: 'Six', race: 'human', cls: 'warrior', attrs: { str: 0, dex: 0, int: 0, vit: 0 }, attrPoints: 0, equipped: { weapon: 'iron_sword' }, spells: ['fireball'], spellBar: ['fireball', null, null, null], discovered: ['village'] })));
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(500);
    check(await g(() => Array.isArray(window.__game.state.found) && window.__game.state.found.length === 0 && window.__game.treasureAt({ x: 49, z: -15 })?.id === 'ashvale_mill'), 'v6 save loads with every chest still closed');
    check(await g(() => Array.isArray(window.__game.state.builds) && window.__game.state.builds.length === 0), 'an older save loads with nothing built');

    // --- A save that had finished the story carries on into Act 2 ---
    await g(() => localStorage.setItem('emberwild-save', JSON.stringify({ version: 9, level: 12, xp: 0, gold: 10, inventory: {}, quests: { call_for_aid: { status: 'done', progress: 0 }, hollow_flame: { status: 'done', progress: 1 } }, killedUniques: [], name: 'Done', race: 'human', cls: 'warrior', attrs: { str: 0, dex: 0, int: 0, vit: 0 }, attrPoints: 0, equipped: { weapon: 'iron_sword' }, spells: ['fireball'], spellBar: ['fireball', null, null, null], discovered: ['village'], found: [], builds: [], horses: [], horse: null })));
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(500);
    check(await quest('chill_from_the_north') === 'active', 'a finished story picks up with Act 2 after loading');

    // --- A boss beaten before the story asked for it never blocks the story ---
    await g(s => localStorage.setItem('emberwild-save', s), JSON.stringify({ version: 9, level: 12, xp: 0, gold: 10, inventory: {}, quests: { call_for_aid: { status: 'done', progress: 0 }, hollow_flame: { status: 'active', progress: 0 } }, killedUniques: ['hollow'], name: 'Early', race: 'human', cls: 'warrior', attrs: { str: 0, dex: 0, int: 0, vit: 0 }, attrPoints: 0, equipped: { weapon: 'iron_sword' }, spells: ['fireball'], spellBar: ['fireball', null, null, null], discovered: ['village'], found: [], builds: [], horses: [], horse: null }));
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(500);
    check(await quest('hollow_flame') === 'ready', 'a waiting boss quest whose boss is already dead can be handed in after loading');
    await g(s => localStorage.setItem('emberwild-save', s), JSON.stringify({ version: 9, level: 12, xp: 0, gold: 10, inventory: {}, quests: { call_for_aid: { status: 'done', progress: 0 }, hungry_wood: { status: 'done', progress: 5 } }, killedUniques: ['grukk'], name: 'Early', race: 'human', cls: 'warrior', attrs: { str: 0, dex: 0, int: 0, vit: 0 }, attrPoints: 0, equipped: { weapon: 'iron_sword' }, spells: ['fireball'], spellBar: ['fireball', null, null, null], discovered: ['village'], found: [], builds: [], horses: [], horse: null }));
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(500);
    check(await quest('troll_king') === 'ready', 'killing Grukk early: his quest is ready the moment it starts');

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
    await g(() => { window.__game.state.inventory.hand_axe = 1; window.__game.state.inventory.potion = 2; window.__game.renderBag(); });
    check(await g(() => window.__game.lightSources()) >= 20, "the world's lamps and fires share a small pool of real lights");
    await page.click('#tab_weapons'); await page.waitForTimeout(150);
    check(await page.isVisible('#item_hand_axe') && !(await page.isVisible('#item_potion')), 'the Weapons tab shows only weapons');
    await page.keyboard.press('ArrowRight'); await page.waitForTimeout(150);
    check(await page.isVisible('#tab_clothes.on') && !(await page.isVisible('#item_hand_axe')), 'the arrow keys switch bag tabs');
    await g(() => window.__game.setBagTab('all'));
    check(await page.isVisible('#item_hand_axe') && await page.isVisible('#item_potion'), 'the All tab shows everything');
    await page.click('#item_hand_axe'); await page.click('#itemAct');
    check(await g(() => window.__game.state.equipped.weapon === 'hand_axe' && window.__game.state.inventory.iron_sword === 1), 'equipping swaps the weapon into the hand and the old one into the bag');
    await shot('5-bag');
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    await page.keyboard.press('KeyP'); await page.waitForTimeout(2600);
    check(await page.isVisible('#perf') && /fps/.test(await page.textContent('#perf')), 'P shows the frame counter');
    await page.keyboard.press('KeyP'); await page.waitForTimeout(100);
    await page.keyboard.press('KeyI'); await page.waitForTimeout(300);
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

    // --- A mage casts frost and lightning, then learns a spell from a tome ---
    await page.reload(); await waitReady();
    await page.click('#btnNew'); await page.click('#choice_mage'); await page.waitForTimeout(300);
    await page.click('#cBegin'); await page.waitForTimeout(500);
    check(await g(() => window.__game.state.spellBar.slice(0, 3).join()) === 'fireball,frost_bolt,chain_lightning', 'mage starts with fire, frost and lightning on keys 1-3');
    await g(() => { const G = window.__game; G.state.hp = 9999; G.player.pos.set(-86, 3, 74); G.cam.yaw = Math.PI; });
    await page.waitForTimeout(500);
    // aim straight at the nearest camp goblin (they wander)
    await g(() => { const G = window.__game, p = G.player.pos; G.enemies.filter(e => e.type === 'goblin' && Math.hypot(e.home.x + 86, e.home.z - 82) < 8).forEach(e => e.reset()); const gob = G.enemies.filter(e => e.type === 'goblin' && !e.dead).sort((a, b) => a.pos.distanceTo(p) - b.pos.distanceTo(p))[0]; G.cam.yaw = Math.atan2(-(gob.pos.x - p.x), -(gob.pos.z - p.z)); });
    // goblins wander, so re-aim and try again a couple of times if the bolt misses
    for (let tries = 0; tries < 3 && !(await g(() => window.__game.enemies.some(e => e.type === 'goblin' && e.slowT > 0))); tries++) {
      await g(() => { const G = window.__game, p = G.player.pos; G.state.mp = 999; for (const k in G.cooldowns) G.cooldowns[k] = 0;
        const gob = G.enemies.filter(e => e.type === 'goblin' && !e.dead).sort((a, b) => a.pos.distanceTo(p) - b.pos.distanceTo(p))[0]; G.cam.yaw = Math.atan2(-(gob.pos.x - p.x), -(gob.pos.z - p.z)); });
      await page.keyboard.press('Digit2');
      await page.waitForFunction(() => window.__game.enemies.some(e => e.type === 'goblin' && e.slowT > 0), null, { timeout: 6000 }).catch(() => {});
    }
    check(await g(() => window.__game.enemies.some(e => e.type === 'goblin' && e.slowT > 0)), 'frost bolt slows a goblin');
    await g(() => { const G = window.__game; G.state.mp = 999; });
    await page.waitForTimeout(1000); // let the angry goblins bunch up
    await page.keyboard.press('Digit3'); await page.waitForTimeout(2000);
    const hurt = await g(() => window.__game.enemies.filter(e => e.type === 'goblin' && Math.hypot(e.home.x + 86, e.home.z - 82) < 8 && e.hp < e.def.hp).length);
    check(hurt >= 2, `chain lightning hits several goblins (${hurt})`);
    await g(() => { window.__game.state.inventory.tome_frost_nova = 1; });
    await page.keyboard.press('KeyI'); await page.waitForTimeout(300);
    await page.click('#item_tome_frost_nova'); await page.click('#itemAct'); await page.waitForTimeout(200);
    check(await g(() => window.__game.state.spells.includes('frost_nova') && window.__game.state.spellBar[3] === 'frost_nova' && !window.__game.state.inventory.tome_frost_nova), 'reading a tome teaches its spell and puts it on key 4');
    await page.keyboard.press('Escape');
    await g(() => { const G = window.__game; G.state.mp = 999; G.state.hp = 9999; G.cooldowns.frost_nova = 0; const near = G.enemies.filter(e => e.type === 'goblin' && Math.hypot(e.home.x + 86, e.home.z - 82) < 8); near.forEach(e => e.reset()); const gob = near[0]; if (gob) G.player.pos.set(gob.pos.x + 2, gob.pos.y, gob.pos.z + 2); });
    await page.waitForTimeout(300);
    await page.keyboard.press('Digit4'); await page.waitForTimeout(400);
    check(await g(() => window.__game.enemies.some(e => e.type === 'goblin' && !e.dead && e.freezeT > 0)), 'frost nova freezes nearby goblins');
    await shot('7-frozen');

    // --- A v3 save learns its class's spells ---
    await g(() => localStorage.setItem('emberwild-save', JSON.stringify({ version: 3, level: 2, xp: 0, gold: 0, inventory: {}, quests: { call_for_aid: { status: 'active', progress: 0 } }, killedUniques: [], name: 'Tester', race: 'dwarf', cls: 'ranger', attrs: { str: 0, dex: 0, int: 0, vit: 0 }, attrPoints: 3, equipped: { weapon: 'light_crossbow' } })));
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(400);
    check(await g(() => window.__game.state.spells.join()) === 'fireball,mend' && await g(() => window.__game.state.name) === 'Tester', 'v3 save upgraded with the ranger spells');

    // --- A v4 warrior save gets its helmet back; armour and helmets show on the body ---
    await g(() => localStorage.setItem('emberwild-save', JSON.stringify({ version: 4, level: 2, xp: 0, gold: 0, inventory: { chainmail: 1, bone_helm: 1 }, quests: { call_for_aid: { status: 'active', progress: 0 } }, killedUniques: [], name: 'Helm', race: 'human', cls: 'warrior', attrs: { str: 0, dex: 0, int: 0, vit: 0 }, attrPoints: 0, equipped: { weapon: 'iron_sword', offhand: 'round_shield', armor: 'padded_tunic' }, spells: ['fireball'], spellBar: ['fireball', null, null, null] })));
    await page.reload(); await waitReady();
    await page.click('#btnContinue'); await page.waitForTimeout(400);
    const headMesh = () => g(() => { const h = window.__game.player.char.model.getObjectByName('head'); return h.children.filter(o => o.userData.held).map(o => o.name).join(); });
    check(await g(() => window.__game.state.equipped.head) === 'iron_helm' && await headMesh() === 'Knight_Helmet', 'v4 warrior save wears its iron helm');
    await page.keyboard.press('KeyI'); await page.waitForTimeout(200);
    await page.click('#item_chainmail'); await page.click('#itemAct'); await page.waitForTimeout(100);
    await page.click('#item_bone_helm'); await page.click('#itemAct'); await page.waitForTimeout(100);
    check(await headMesh() === 'Skeleton_Warrior_Helmet', 'bone helm replaces the iron helm on the head');
    check(await g(() => { const m = window.__game.player.char.model; let worn = 0, own = 0; m.traverse(o => { if (o.userData.armour) worn++; else if (o.isSkinnedMesh && o.name.endsWith('_Body') && o.visible) own++; }); return worn === 3 && own === 0; }), 'plate armour replaces the body and arms');
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    await shot('8-armour');

    // --- Ashvale: walk into the tavern and out again ---
    const tavernDoor = await g(() => { const r = window.__game.doorAt; for (let z = -8; z > -20; z -= 0.25) if (r({ x: 0, z })) return z; return null; });
    check(tavernDoor !== null, 'the tavern has a street door');
    await g(z => { const G = window.__game; G.state.hp = G.state.hp || 100; G.player.pos.set(0, G.heightAt(0, z), z); }, tavernDoor);
    await page.waitForTimeout(200);
    check(await page.textContent('#prompt') === 'Press E to enter The Ember Tankard', 'prompt offers to enter the tavern');
    await page.keyboard.press('KeyE'); await page.waitForTimeout(900);
    check(await g(() => window.__game.state.indoors) === 'tavern' && await g(() => window.__game.player.pos.x > 1000), 'E at the door goes inside the tavern');
    await shot('9-tavern');
    await page.keyboard.press('KeyS'); // cannot walk through walls
    await page.keyboard.down('KeyS'); await page.waitForTimeout(1500); await page.keyboard.up('KeyS');
    check(await g(() => window.__game.player.pos.z < 1500 + 6), 'the tavern walls hold the player in');
    await g(() => { const G = window.__game; for (let x = 1494; x < 1506; x += 0.5) for (let z = 1494; z < 1506; z += 0.5) if (G.doorAt({ x, z })) { G.player.pos.x = x; G.player.pos.z = z; return; } });
    await page.waitForTimeout(150);
    await page.keyboard.press('KeyE'); await page.waitForTimeout(900);
    check(await g(() => window.__game.state.indoors) === null && await g(() => Math.abs(window.__game.player.pos.z - 0) < 30), 'E at the inside door goes back out');

    // --- The inn: rest for gold ---
    await g(() => { const G = window.__game; G.state.gold = 50; G.state.hp = 5; });
    await g(() => window.__game.talkTo('tilda'));
    check(await g(() => window.__game.state.dialog.choices.length) >= 3, 'Tilda offers dialogue choices');
    await page.keyboard.press('Digit1'); await page.waitForTimeout(100);
    check(await g(() => window.__game.state.gold) === 40 && await g(() => window.__game.state.hp > 5), 'resting at the inn costs 10 gold and heals');

    // --- Brann's shop: buy and sell ---
    await g(() => { window.__game.state.gold = 100; window.__game.talkTo('brann'); });
    await page.click('#choice_0'); await page.waitForTimeout(150);
    check(await page.isVisible('#shop'), "Brann's wares open the shop");
    await page.dblclick('#buy_iron_helm');
    check(await g(() => window.__game.state.gold) === 80 && await g(() => window.__game.state.inventory.iron_helm) >= 1, 'buying an iron helm costs 20 gold');
    await page.dblclick('#sell_iron_helm');
    check(await g(() => window.__game.state.gold) === 88, 'selling it back returns 8 gold');
    await shot('10-shop');
    await page.keyboard.press('Escape');
    check(!(await page.isVisible('#shop')) && await g(() => !window.__game.state.paused), 'Esc leaves the shop');

    // --- Side quest: Brann's wolf pelts ---
    await g(() => window.__game.talkTo('brann'));
    await pick('Need any help'); await pick('I will do it'); await closeDialogs();
    check(await quest('pelts_for_the_forge') === 'active', 'Brann gives the wolf pelt side quest');
    await g(() => { window.__realRandom = Math.random; Math.random = () => 0.01; });
    await kill('wolf', 4);
    await g(() => { Math.random = window.__realRandom; });
    check(await g(() => window.__game.state.inventory.wolf_pelt) === 4 && await quest('pelts_for_the_forge') === 'ready', 'wolves drop pelts until there are four');
    await g(() => window.__game.talkTo('brann'));
    for (let i = 0; i < 5 && await g(() => !!window.__game.state.dialog); i++) await page.keyboard.press('KeyE');
    check(await quest('pelts_for_the_forge') === 'done' && !(await g(() => window.__game.state.inventory.wolf_pelt)) && await g(() => window.__game.state.inventory.wolfhide_coat) >= 1, 'handing in the pelts gives a wolfhide coat');

    // --- Quest journal ---
    await page.keyboard.press('KeyL'); await page.waitForTimeout(100);
    check(await page.isVisible('#journal') && await page.isVisible('#jq_pelts_for_the_forge'), 'L opens the journal with the finished side quest');
    await shot('11-journal');
    await page.keyboard.press('Escape');
    check(!(await page.isVisible('#journal')), 'Esc closes the journal');

    // --- After the festival: the game still loads, with no festival left and unfinished festival quests dropped ---
    await g(() => { const G = window.__game; G.state.quests.lost_gifts = { status: 'active', progress: 1 }; G.state.quests.the_stolen_star = { status: 'done', progress: 1 }; G.state.inventory.icicle_blade = 1; G.writeSave(); });
    await page.goto(url.replace('festival=on', 'festival=off')); await waitReady();
    check(await g(() => { const G = window.__game; return !G.eventOn('winter2026') && !G.PLACES.frostfair && !G.enemies.some(e => e.type === 'gift_goblin' || e.type === 'grumblesnow'); }), 'once the festival is over, the fair and its monsters are gone');
    await g(() => window.__game.closeUpdates()); await page.click('#btnContinue'); await page.waitForTimeout(1000);
    check(await g(() => { const G = window.__game; return !G.state.quests.lost_gifts && G.state.quests.the_stolen_star?.status === 'done' && G.state.inventory.icicle_blade === 1; }), 'an unfinished festival quest is dropped; finished ones and festival gear are kept');
  } catch (e) {
    check(false, 'unexpected exception: ' + e.message);
  }
  check(errors.length === 0, 'no page errors' + (errors.length ? ':\n  ' + errors.join('\n  ') : ''));
  await browser.close(); srv.close();
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
})();
