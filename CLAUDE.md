# Emberwild

A browser-based 3D fantasy RPG built with Three.js and TypeScript (Vite). The long-term plan and roadmap are in `docs/DESIGN.md`. Read it before starting a new phase, and update its "Current state" and roadmap checkboxes when a phase or feature lands.

The owner is not a programmer: explain changes in plain language, and keep the game playable after every change.

## Layout

- `index.html`: page, HUD and menu markup. `src/style.css`: styles.
- `src/main.ts`: start-up order and the game loop. Exposes `window.__game` for tests.
- `src/data/*.json`: all game content. `src/data/types.ts` describes each file; `validateData()` in `src/data/index.ts` checks references at start-up.
- `src/core/`: math and noise helpers, typed event bus (`events.emit('enemyKilled', ...)`).
- `src/engine/`: renderer, scene, camera, lights, shared materials, post-processing and the High/Low graphics setting (`postfx.ts`; draw frames with `renderFrame()`), fireflies at night (`motes.ts`).
- `src/world/`: terrain height function (the world is a rectangle: x -420..420, z -700..420, see `X_MIN`... in `terrain.ts`, with `inBounds()` for the playable area; roads from `roads.json`, `gloomAt()` for the Gloomwood and `frostAt()` for the Frozen Highlands in the north), chunk streaming (terrain, trees, rocks per 70 m chunk), collision grid, hand-built structures per place `kind`, `regions.ts` (the Gloomwood's light, fog and wisps; the highlands' fog and snowfall), and `interiors.ts`: rooms you can enter, built far outside the map. `state.indoors` is the current room; use `groundAt()` and `mapPos()` instead of `heightAt()` / `player.pos` where the code must also work indoors.
- `src/engine/assets.ts`: loads `public/models/*.glb` once at start-up (behind the loading bar) and hands out copies: `cloneModel`, `prop`, `propParts` (for instancing), `propSize`.
- `src/models/characters.ts`: `Character`, an animated model with `play('walk' | 'attack' | ...)`. Animation names per model family are in `PROFILES`. KayKit hero faces are softened at load time by `src/models/faces.ts`. `src/data/models.json` lists each model: file, scale, tint, glow, see-through `opacity` (ghosts), hidden parts, things attached to bones. Profiles: `kaykit`, `quaternius`, `animal`, `deer` (deer and stags), `flyer` (Quaternius flying monsters), `creature` (monsters built in code by `src/models/creatures.ts`).
- `src/game/`: player, enemies, combat, items and pickups, treasure (chests and lore pages), gathering (herbs, ore, crystals, logs, boulders), fishing, horses, horse races, building (player-built pieces and build mode), quests, NPCs, dialogue, progression, camera, input, state, saves.
- `src/ui/`: DOM helpers, HUD, floating labels, character creation (`create.ts`), bag and character panel (`bag.ts`), shop window (`shop.ts`), crafting window (`craft.ts`), update log (`updates.ts`), quest journal (`journal.ts`), the minimap around the player (`minimap.ts`) and the world map with discovery and fast travel (`worldmap.ts`); both draw from one picture of the world made at start-up (`mapimage.ts`).
- `scripts/smoke.cjs`: automated playthrough. `scripts/deploy.py`: uploads `dist/` to Hugging Face.

## Adding content

- New enemy type: add to `enemies.json` (its `model` must be a key in `models.json`), then place it in `spawns.json`. Special `abilities`: `slam` (a jumpable ground strike, text in `slamText`), `bolt` (throws frost bolts for `bolt` damage; with `kite` it keeps that far away), `blink` (teleports away when you get close), `summon` (calls `summon.count` of `summon.enemy` at 2/3 and 1/3 health). Set `height` to the model's height in metres. Wild game (deer, stags) are enemies with `passive`: `flee` runs from the player, `defend` fights back only once hit.
- New monster built in code (no model file): add an entry to `models.json` with `"proc"` (a body plan in `src/models/creatures.ts`: `golem`, `beetle`, `slime`, `goblin`), `"profile": "creature"`, `"scale": 1` and `"params"` (colours; see each plan). A new body plan is a function there that builds named parts from simple shapes and writes its clips (idle, walk, run, attack, attack2, hit, death, optionally slam) as functions of time. Check them in the viewer: `/viewer.html?set=creatures&anim=walk` (add `&t=0.4` to freeze a moment).
- New model: put the source pack outside the repo, add it to `scripts/build-assets.mjs`, run `node scripts/build-assets.mjs`, then add it to `models.json`. Check scale and animations in the dev-only viewer: `npm run dev`, then `/viewer.html?set=chars` or `?set=props`. Record the source in `docs/CREDITS.md`.
- New building or prop: add its name to the props list in `scripts/build-assets.mjs`, rebuild, and place it with `place()` / `building()` in `src/world/structures.ts`. KayKit props are tiny: buildings use scale 8, small props about 4.
- New quest: add to `quests.json` with a `giver` NPC; chain it with `next`, or add it to `start`. A `next` added to an already finished quest starts by itself when an older save loads (`catchUpQuests()`). Objectives: `talk`, `kill`, `collect`, or `visit` (reach a `place` outdoors, optionally handing over a `take` item) (kills of an enemy type sometimes yield a `quest`-type item; with no `enemy`, the items are found in the world, like lore pages). A side quest sets `side: true` (and optionally `after`) and is offered from a `menu` option `{ "label", "quest" }` of its giver in `npcs.json`. A `kill` quest for a boss (a `unique` spawn) the player already beat is ready to hand in as soon as it starts (or when a save loads). A quest with a `speaker` needs no hand-in: once its objective is met it completes where the player is, its `complete` lines said by that speaker (`visit` quests need one).
- New NPC: `npcs.json`. Outdoors, `x`/`z` are world positions; with `room` they are relative to that room's centre. `menu` options can `say` lines, open a `shop` (from `shops.json`), open a crafting station (`craft`), offer `rest` for gold, or offer a side `quest`.
- New interior: add a room to `DEFS` in `src/world/interiors.ts` with a builder, and call `setDoor()` for it from the place builder in `structures.ts` (`house(..., room)` does it in `village` and `town`).
- New place: add to `places.json` with a `kind` that has a builder in `src/world/structures.ts` (`village`, `town` and `hold` share `townKit()`). `mapLabel` names it on the maps once discovered (within `discover` metres, default 40); `travel` makes it a fast-travel town; `flat.ice` makes the flattened area a frozen lake you can walk on; `region: { r }` makes an area with the Gloomwood look (kind `region`). Join places with dirt roads in `roads.json`; towns' gates face the angles in `EXITS`.
- Directions in dialogue: north is -z (up on the maps), east is +x.
- New item: add to `items.json` (type consumable, material, weapon, offhand, head, armor or trinket). Potions are handled in `useItem()` in `src/game/items.ts`. A weapon needs a `kind` from `WEAPON_KINDS` in `src/game/weapons.ts`; a held mesh (or a helmet, on the head bone) comes from a node in a KayKit model (`model: { file, node, tint? }`); body armour can borrow another KayKit model's torso and arms with `look: { file, tint }`. These files are preloaded automatically. Add it to a loot table in `loot.json` so it can drop.
- New gathering node: a kind in `gathering.json` (`item`, `verb` for the prompt, `look`: herb, ore, crystal, log or boulder, `color`, `count` range). Where each kind grows is decided in `kindAt()` in `src/game/gathering.ts`.
- New recipe: `recipes.json`, keyed by the item it makes, with a `station` (`alchemy`, `smithing`, or a new one under `stations`), the materials it `needs` and an optional `gold` fee. A station is opened from an NPC `menu` option `{ "label", "craft": "<station>" }`. Crafting materials are items with type `material`; give monsters a loot table that drops them.
- New horse coat or herd: `horses.json` (`coats`: a colour for each part of the horse model, `weight`, optional `luck` for better stars and `glow` for the mane; `herds`: where wild horses graze, optionally limited to some `coats`; a coat with `herdOnly` appears only in herds that list it; `bought`: coats a stable sells). Logic is in `src/game/horses.ts`: taming, riding (`rideStep`, called by the player), whistling, and the stablemaster's choices (an NPC `menu` option `{ "label", "stable": true }` serves the nearest place of kind `stable`). Kept horses are saved in `state.horses`; the one out with you is `state.horse`.
- New horse race course: `courses.json` (`stable` whose stablemaster runs it, gate `points` as a loop whose first point is the start and finish, `laps`, `rivals` and their `pace` in m/s, `fee`, `prizes` for 1st-3rd, a trinket `trophy` for the first win). The stablemaster needs a `menu` option `{ "label", "race": true }`. Trees, rocks and herbs keep clear of the track (`trackDist()` in `terrain.ts`); check it stays dry and away from other places. Logic is in `src/game/races.ts`; best times and wins are saved in `state.courses`.
- New fish: `fishing.json` (keyed by its item; `weight`, reel `zone` width and `speed`, and optional `deep`, `night` or `gloom` to say where it bites, or `ice` for fish caught only through the ice holes on Glassmere, `ICE_HOLES` in `structures.ts`; logic in `src/game/fishing.ts`). Cook it with a `cooking` recipe in `recipes.json` into a consumable with `food: true`.
- New building piece: `building.json` (`slot`: `cell` for floors, `edge` for walls and fences, `roof`, or `free` for furniture on a 1 m grid; `cost` in items). Its look and colliders are made in `make()` in `src/game/building.ts`. Built pieces are saved in `state.builds` and rebuilt from that list after every change; floors raise the ground through `setBuiltGround()` in `interiors.ts`.
- New chest or lore page: `treasure.json` (`chests` with `tier`, `gold` range and a `loot` table; `pages` with `title`, `text` and a `set` from `pageSets`, default `chronicle`; each set has its own quest item and journal section). Outdoors `x`/`z` are world positions; with `room` they are relative to that room's centre. Found ids are saved in `state.found`. Check the spot is dry and level.
- New dungeon: a room in `interiors.ts` with `combat: true` (attacks and spells allowed) and `dark: true` (lit by the torch the player carries), plus a place builder that calls `setDoor()`. Add every new room id to `ROOM_IDS` in `src/data/index.ts`. A lower level sets `under: { room, x, z }` instead of a street door: it is entered from that spot in the room above (a shaft, see the mine), and its own door climbs back up. With `up: true` the linked room is a floor above instead (the Rime Spire's stairs). `cold` (exposure, 1 is a highland day) makes a room chill the player; `brazier()` there warms them. Enemies are placed inside with `room` in `spawns.json` (x/z relative to the room's centre); they stay inside its walls and do not respawn while you are in there.
- New spell: add to `spells.json` with an `effect` (projectile, nova, cone, chain, heal or buff) handled in `cast()` in `src/game/spells.ts`. To make it learnable, add a `tome_<id>` item (type `tome`, `spell`) to `items.json` and a loot table, or list it in a class's `spells` in `classes.json`.
- Cold (`src/game/cold.ts`): in the Frozen Highlands a cold meter rises with exposure (night and blizzards add to it) minus warmth. Gear warms with `warmth` on its item; a consumable with `warm` (seconds) is a hot drink worth 2 warmth. Campfires (`FIRES`, filled by `campfire()` in `structures.ts`), player-built campfires, the hot springs (`SPRING_POOLS`), being indoors and the streets of a `hold` warm you. Blizzards come and go by themselves (`updateWeather`).
- New race or class: `races.json` / `classes.json`. A class names a hero model from `models.json` and its starting kit. Derived stats (health, mana, armour, crit, spell power) are in `src/game/state.ts`.

## Saves

`src/game/save.ts` holds `SAVE_VERSION` and `MIGRATIONS`. Any change to what is saved must bump the version and add a migration, so existing players keep their progress. The smoke test checks that a prototype (v1) save still loads.

## Commands

    npm install
    npm run dev        # http://localhost:8123
    npm run build      # tsc + vite build to dist/
    npm run smoke      # needs a build first
    npm run deploy     # build + smoke + upload to the Space

## Testing

`npm run build && npm run smoke` must pass before committing gameplay changes. The smoke test uses the preinstalled Playwright and headless Chromium with SwiftShader. Headless WebGL runs at about 8 fps and game time is capped per frame, so in-game timers run about 2.5 times slower than real time there; frame rate there says nothing about real hardware. Set `SMOKE_SHOTS=<dir>` to save screenshots, then look at them.

## Update log

Players see what changed in an update log on the title screen (`src/ui/updates.ts`, styled as a wooden log). It opens by itself once per new update. Before deploying a release, add an entry at the top of `src/data/updates.json` (`version`, `title`, `intro`, `sections` with `heading` and `items`; `**bold**` works) written for players, in plain words, and bump `package.json` to match. Leave out developer details (branches, tests). No spoilers: tease new places, kinds of enemies and features, but never name bosses or story items, or give away twists, who is behind things, or how the story ends.

## Deploy

The game is hosted on the Hugging Face Static Space `Azivandor/emberwild` (https://huggingface.co/spaces/Azivandor/emberwild). In cloud sessions a Hugging Face token is saved as a network secret, so the proxy adds it to requests to huggingface.co. `scripts/deploy.py` uses a placeholder `HF_TOKEN` for that. The token is saved on the Default cloud environment, not on the "emberwild" one (which adds the asset download hosts), so a session on "emberwild" must switch to Default or ask for the credential again before deploying. Deploy only when the user asks.

## Conventions

- Original content only: no names, characters or art from existing games.
- Shaders: never write `smoothstep(a, b, x)` with `a > b` (undefined in GLSL; some GPUs draw nothing). Use `1.0 - smoothstep(b, a, x)`.
- Third-party assets must be CC0 or similarly permissive; record each source and license in `docs/CREDITS.md`.
- Work on a branch; merge to `main` when the user approves.
