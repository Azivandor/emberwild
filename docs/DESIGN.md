# Emberwild: design and roadmap

## Vision

A large open-world fantasy RPG that runs in the browser. The long-term goal includes:

- Character creation with races and classes
- Inventory and equipment
- Main quests and side quests, with a journal
- Multiple towns with NPCs
- Treasure, collectibles, hidden areas and secrets
- Side activities
- Many weapon types, items and collectibles
- A magic system
- Crafting
- Building
- Good-looking stylized graphics (polished indie quality, not photorealism)

## Current state (v0.24.1)

One region with a village (Ashvale), two goblin camps, a wolf den and ruins with a boss (Grukk, the Troll King).
A four-step main quest from Elder Maren. Sword attack, fireball, potions, XP and levels, gold, death and respawn,
a minimap and saves in localStorage.

Phase 2 (the look) is partly done. Characters and creatures are animated CC0 models: the player is a KayKit knight,
Elder Maren a KayKit mage, goblins are Quaternius orcs, wolves Quaternius wolves, Grukk a tinted Quaternius yeti with
a crown, and skeleton warriors guard the ruins. Goblins are built in code (`goblin` body plan in `src/models/creatures.ts`, v0.12). Ashvale is built from KayKit buildings (houses, tavern, blacksmith,
market, well, windmill); camps, the den and the ruins use KayKit props; forests use KayKit pines and rocks, and wind-swayed
instanced grass covers the hills. A 12-minute day/night cycle colours the sky, light and water; time of day is not saved.

Phase 3 part A is done: character creation (race and class), attributes, a bag with equipment, loot tables and seven
weapon kinds. Races differ by stats, perk, body proportions and small added features (elf ears, dwarf beards), since the
free art has one human body shape. Weapons are the meshes from the KayKit hero models, moved into the player's hand. Models are compressed by `scripts/build-assets.mjs` into `public/models/` (about 6 MB).

Phase 3 part B is done: eight spells in four schools (fire, frost, storm, nature) with slows, freezes, stuns, chain
lightning, healing and a defensive buff. Every class starts with fireball plus class spells; the rest are learned from
spell tomes that drop as loot or come as quest rewards. A four-slot spell bar (keys 1-4) can be rearranged in the bag.

Phase 3 is complete: helmets have their own slot and show on the head, and better body armour swaps the character's
torso and arms for another KayKit outfit (plate, fur harness, leathers, robes), sometimes tinted. All KayKit characters
share one skeleton, so the borrowed meshes follow the player's animations.

Phase 4 has started. Ashvale is about three times bigger: an outer ring with a church, barracks, watchtower, lumber
mill, windmill and grain field, more homes and gated roads. Three buildings can be entered (press E at the door):
the Ember Tankard (Tilda the innkeeper sells a night's rest; Old Fenn tells stories), Brann's Forge and Hollis's Goods,
each with a shop window to buy and sell. Rooms are built far outside the map from KayKit Dungeon and Furniture pieces
(`src/world/interiors.ts`), so the world keeps running unseen while you are inside. NPCs have dialogue menus (talk
topics, shops, rest, side quests), there are three side quests (one gathers quest items dropped by enemies), and a
quest journal (L). Villagers Corin the guard and Ada the farmer stand outdoors.

Phase 4 is complete (v0.8). The world is twice as wide (840 m) with dirt roads between places. Fernhold, a green-roofed
town to the southwest, has an enterable inn (the Green Lantern: Iselde the scholar, Moss the innkeeper) and keep
(Captain Rowan, two side quests), Wren's shop in the square and Pell at the gate. South of it lies the Gloomwood, a
region with its own look (`src/world/regions.ts`: dim light, violet fog, drifting wisps, darker trees and moss) and
new monsters: gloom shades (Quaternius ghost), sporelings (mushroom king) and cinder imps (demon), with the boss Vael,
the Hollow Flame (blue demon) at the Hollow Shrine, whose cold fires turn gold when it dies. The main story continues
after Grukk for four more quests and ends there. Also new: an old watchtower to the east, more camps and dens, new
tinted gear (Hollowsteel, Gloomweave, Fernhold kit) and the world map (M, or click the minimap): places appear once
discovered, and known towns can be travelled to with a click. The minimap now follows the player. You wake in the
nearest known town when you die. Trees and walls between the camera and the player dissolve.

Phase 5 is complete (v0.9). Fifteen treasure chests (common, rare and gold epic ones; three hidden far from any road)
and eight pages of the Ember Chronicle on stone lecterns are spread across the world (`src/data/treasure.json`,
`src/game/treasure.ts`); press E to open or read. Iselde's side quest asks for all eight pages, and the journal keeps
the pages read and counts the chests. The Old Barrow, in the hills south-east of the watchtower, is the first dungeon: a dark, torch-lit
interior with four chambers where fighting is allowed (rooms with `combat`), skeletons, barrow guards and Odric, the
Barrow King, behind them (Old Fenn's side quest). The Whispering Stones in the far south-east are a secret place.
Saves are version 7 (adds `found`).

Original monsters built in code (`src/models/creatures.ts`): body plans made of simple shapes with code-written
animations, so new monsters need no outside art. The first are the Shardback Golem (at Shardfall, a crystal clearing
north-east), the Hornback Beetle, and bog and ember slimes. Colour parameters make variants of one body plan.

Phase 6 part A, gathering and crafting, is done (v0.10). Herbs (redcap, moonpetal), iron ore veins and Shardfall
crystals grow in the wild (`src/data/gathering.json`, `src/game/gathering.ts`): they are placed with each world chunk,
seeded so they are always in the same spots, picked with E, and grow back after four minutes (not saved). Code-built
monsters drop parts (chitin, slime gel, ember gel, the golem heartstone). Recipes (`src/data/recipes.json`) are made at
crafting stations opened from NPC menus (`src/ui/craft.ts`): alchemy with Ada in Ashvale and Iselde in Fernhold
(potions, including three new ones), smithing with Brann (iron, chitin and crystal gear). Ada's side quest teaches
herb picking. Materials are ordinary bag items (type `material`), so saves did not change.

Phase 6 part B, a first version of building, is done (v0.11). Press B outdoors (not in towns) for build mode: a
see-through ghost of the chosen piece snaps to a 4 m world grid in front of the player (green if it fits, red with the
reason if not); click to build, R to turn, X to take a piece down (materials come back). Pieces (`src/data/building.json`,
`src/game/building.ts`): floors on a stone footing (you walk on them), stone walls, doorways, window walls, gabled roofs
(need a wall or roof beside them; hidden while you stand under them), fences, campfires and torches (two shared lights
follow the nearest fires), a bed (sleep to heal; you wake beside it after a fall; "Your camp" on the world map, which you
can travel to) and a workbench (makes every recipe, without fees). Timber comes from fallen logs and stone from boulders
in the wild, or from Hollis. Built pieces are saved as a list (`state.builds`, save version 8) and rebuilt from it.

A graphics pass (v0.12): `src/engine/postfx.ts` draws the scene into a multisampled off-screen picture, adds a
half-resolution bloom (bright things glow, stronger at night), then tone mapping, a colour grade and a vignette.
A Low setting on the title screen (saved as `emberwild-gfx` in localStorage) renders straight to the screen at pixel
ratio 1 with smaller, harder shadows. The ground gets world-space colour blotches in its shader (`chunks.ts`); the
water has swells, wave lines and sky reflection; `src/engine/motes.ts` shows fireflies at night (daytime pollen was removed in v0.13).

Side activities started with fishing (v0.13, `src/game/fishing.ts`, `src/data/fishing.json`). With a fishing rod (an item
of type `tool`) the player faces a lake from the shore and presses E: the float lands in the water, a fish bites after a
few seconds (press E within the window to hook it), then a marker slides along a reel bar and E must land it in the green
zone, whose width and speed depend on the fish. Which fish can bite depends on deep water, night and the Gloomwood.
Fish are materials; they are cooked into food (consumables with `food: true`) at the `cooking` station: a built campfire,
Tilda's kitchen, or Tamsin the Angler on the lake north of Ashvale, who sells rods and gives the side quest "A Line in
the Water". Nothing new is saved beyond bag items.

Horses came in v0.14 (`src/game/horses.ts`, `src/data/horses.json`). Wild herds graze in open meadows; walk up and press
E to climb on, then hold on through three timed presses to tame one. Each horse has a coat (colours for each part of the
Quaternius horse model; rare coats such as the glowing emberhide roll better stats) and 1-5 stars of speed, stamina and
jump, plus a temper that makes taming harder. H mounts, dismounts or whistles your horse over; Shift gallops until the
stamina bar runs out. Stables outside Ashvale and Fernhold (Odo and Brenna) keep up to four horses for good, graze them in
a paddock, and sell ordinary ones. Saves are version 9 (adds `horses` and `horse`).

Horse races came in v0.15 (`src/game/races.ts`, `src/data/courses.json`). Each stablemaster runs a course: a loop of
gates through the meadows (trees, rocks and herbs keep clear of it, and the ground is trampled). Pay the entry, line
up beside rival riders, and after a 3-2-1 countdown ride through the gates in order; the next gate glows gold (green for
the finish) under a beam of light, and the minimap arrow points at it. Rivals ride at the course's pace in surges, with
no stamina limit; the Meadow Run (Ashvale, one lap) suits a 2-3 star horse, the Fernhold Chase (two laps) needs a fast
one. The first three win gold, the first win on a course gives a rosette (a trinket), and best times and wins are
saved per course (`state.courses`, save version 10). Getting off, straying far from the course or running out of time
ends the race.

Phase 8 started in v0.16 with the Frozen Highlands. `frostAt()` in `terrain.ts` is 0 in the south and 1 north of a
ridge (about z -215, wandering with x); `highlandLift()` raises the ridge (lower at the pass, x 104) and a plateau behind
it. In the highlands the ground is snow (town squares and roads show as trodden earth), pines use snow-dusted copies of
their materials, there is no grass, lakes are cold slate with drifting ice floes (a second channel in the water depth
texture), and `regions.ts` adds pale fog, colder light and falling snow around the player. Hearthold (kind `hold`, blue
KayKit buildings, the Last Hearth lodge interior) sits just past the pass, joined to the ruins by a road. New monsters:
frost wolves (tinted Quaternius wolf), snowmaws (white yeti, slam), rime slimes, frost raiders (goblin body plan, spear)
at two camps, plus Frostfang Den. The main story continues from the Hollow Flame: `catchUpQuests()` starts a finished
quest's new `next` when an older save is loaded, and the journal's "free roam" text uses the latest finale. Act 2 so
far ends after Wolves of the Ridge. Nothing new is saved, so the save version stays 10.

v0.17 made the world a rectangle, 280 m deeper in the north (chunk rows there have negative j so the old chunks keep
their numbers, trees and gathering spots), and filled the far north with landmarks, wild game and Keeper Halden's
diary, which foreshadows the Rimecaller. The owner wants each region fleshed out before moving on.

v0.21 starts the Ashvale depth pass. The Ashwater (`rivers.json`, carved into `heightAt()` by `carveRiver()`) runs
across the whole map along the foot of the highland ridge, too deep to wade, so the north is reached only over three
bridges (places of kind `bridge`: `BRIDGES` in `terrain.ts` works out each span from the banks, `bridgeDeck()` gives
the deck height, and `outdoorGround()` in `interiors.ts` lets the player, horses and monsters walk on it). Each bridge
has a camp on its north end (`camp`: tollmen with archers and their boss Brack on the stone Tollgate Bridge on the
north road, river trolls on Mossback Bridge, goblin raiders, firecallers and a warchief on Shardwater Bridge). Enemy
bolts now come in three looks (`boltLook`: frost, arrow, fire). Side quests from Corin and Ada, river fish (`river`
in `fishing.json`) and troll-hide armour. Nothing new is saved, so the save version is unchanged.

v0.26 is the first time-limited event, the Frostfair (winter 2026, through New Year's Day). Events are listed in
`src/data/events.ts` (`FESTIVALS`, start and end as local dates, inclusive) and judged once at start-up from the
player's clock (`?festival=on|off` overrides it, for tests). Any place, spawn, NPC or quest can carry `event`: while
the event is off, its places and spawns are dropped at data load, its NPCs are not made, and its quests are not offered
(`syncFestivalQuests()` drops unfinished ones and starts the event's invite quest when it is on). The look is in
`src/world/festive.ts`: light strings (all bulbs one instanced mesh that twinkles), a festival tree in Ashvale and one
at the fair (stars hidden until The Stolen Star is done), snowmen, falling snow over Ashvale and the fair. The fair
(kind `frostfair`, west of Ashvale): Merriwen's stall (station `frostfair`, festival gear for Frostfair tokens) and
Jory's Snowball Toss range (`src/game/snowball.ts`: a 40 s round from a fixed mark, A/D or mouse to aim, snowmen
targets, gold ones worth 3; tokens for 8/15/22 points, the champion's ribbon at 20). Gift-snatcher goblins (a `hat` on
the goblin body plan) and the boss Old Grumblesnow in his hollow (kind `snowden`). Quests: The Frostfair (invite),
Gift-snatchers, Lost Gifts, Snowball Champion, The Stolen Star. Nothing new is saved, so the save version is unchanged;
tokens and gear stay in the bag after the event.

v0.22 fills the north bank: Weirford (kind `hamlet`, a fast-travel fishing hamlet west of Mossback Bridge, with Nell the
Ferrywoman's shop and cooking fire and Old Hob), the Old Mill (kind `watermill`, a ruin with a turning water wheel:
`spinners` in `structures.ts`) and the Sunken Chapel (kind `chapel`) in the eastern hills, whose crypt is the dungeon
`chapel` (flooded nave, crypt hall, sanctum). New monsters: the drowned (green-tinted skeletons that also walk the river
bank), drowned sisters who throw water (`boltLook: water`) and the boss Mother Ilsabet. A fifth lore page set (Bram's
ferry log, `ferry`), side quests Bram's Log, The Sunken Chapel and Things in the Shallows, river pearls and a pearl
circlet. Nothing new is saved, so the save version is unchanged.

v0.23 starts the Gloomwood depth pass: Grisel's Hut (kind `witchhut`, in the marsh east of the Hollow Shrine; inside is
the room `hut`, where Grisel the Hedge-witch sells potions, brews at the `alchemy` station and weaves at her own
`witchcraft` station), the Hollow Oak (kind `deadoak`, a giant dead tree west of the lake, built from simple shapes,
with webs and cocoons) whose split trunk leads into the dungeon `rootdeep` (root tunnel, egg hall, brood chamber), and
Wisplight Glade (kind `glade`, hidden, no road: giant glowing mushrooms, a pool and drifting wisps). Spiders are a new
code-built body plan (`spider` in `creatures.ts`): gloom spiders, venom spitters (`boltLook: venom`) and the boss
Skathra. Venom (`src/game/poison.ts`): enemies with `venom` poison you (health lost each second, never below 1);
consumables with `cure` are antidotes. Gloomcaps grow only deep in the gloom (`mushroom` look in `gathering.ts`).
A sixth lore page set (Hesper's leaf-book, `hesper`), six side quests (The Marsh Witch from Iselde, then Grisel's), spider
silk and venom sacs, silkweave gear and two daggers. Nothing new is saved, so the save version is unchanged.

v0.24 continues the Gloomwood: Thornfield (kind `thornfield`, the abandoned woodcutters' camp east of Fernhold, on a
track off the shrine road: a ring of cut stumps round a giant stump, weeping amber sap, a wrecked cabin, a felled trunk).
Rotwoods are a new code-built body plan (`treant` in `creatures.ts`, walking dead trees with a two-arm slam); the boss
Old Gnarlbark is a bigger one. Osric the Woodcutter has a woodyard behind Fernhold's west houses (`woodyard()` in
`structures.ts`), three side quests (Thornfield, Heartwood, The Old One) and a `woodwork` station for heartwood gear.
The Pilgrims' Way: six lantern posts along the Gloomwood roads (treasure.json `lanterns`, `src/game/lanterns.ts`), lit
with E and saved in `state.found`; a lit lantern mends health and mana fast and burns off venom. A new quest objective,
`light`, counts them (Iselde's side quest after the Hollow Flame). The bag has category tabs (`BAG_TABS` in
`src/ui/bag.ts`; arrow keys switch them). Nothing new is saved, so the save version is unchanged.

v0.24.1 is a speed pass after the owner reported one-second freezes and slowness on a Chromebook (High graphics).
Shaders are built behind the loading bar (`prewarmShaders()`, measured: 9 mid-game shader builds down to none), chunks
stream in four steps over four frames (`stepChunkBuild()`), the 27 point lights share a pool of 8 (`lightpool.ts`), and
High lowers its sharpness, then its edge smoothing, while frames are slow (`adaptResolution()`). P shows the frame rate.

v0.25 finishes the Gloomwood depth pass. The Cinder camp (kind `cindercamp`) is rebuilt as the imps' warren: scorched
ground with glowing cracks, an ember pit with smoke, hide huts, burnt trees, horned totems and the hoard (stolen
shrine bowls, a bell, coins, a throne of charred logs). New monsters: cinder flingers (small imps that kite and throw
fire) and the boss Smoulder, Hoard-King of the Imps (Demon model; slam, fire bolts, summons imps). The Pilgrims' Rest
(kind `pilgrimrest`, east of the Hollow Shrine, a track from the shrine): the ruined hostel, a graveyard, a bell-frame
and stepping stones; Brother Wendel camps there (shop `wendel`). Side quests: The Shrine Keeper (Iselde, after the
Hollow Flame), then Wendel's The Ember Hoard (kill the boss; rewards the green-gold ember), Fire in the Trees, Brother
Cedd's Roll (a seventh lore page set, `cedd`), and The Heart of the Wood (a `visit` to the shrine taking the ember).
When The Heart of the Wood is done the wood heals: `regions.ts` eases the gloom's fog and dimming to about 40% with a
greener haze and gold wisps (`healLevel()`), and `structures.ts` shows the Hollow Oak's leaves, hides its webs and
cocoons and lights the ember bowl at the graves (`woodShowsHealed()`). Nothing new is saved (it follows the quest), so
the save version is unchanged.

Phase 1 (foundation) is done: TypeScript modules, content in JSON data files, chunk streaming, versioned saves,
and an automated smoke test.

## Art direction

Cartoony and colourful: chunky, toy-like characters with big heads (KayKit style), matching cartoon monsters
(Quaternius) and chunky low-poly buildings and nature. The owner chose this over normal-proportioned humans (Dec 2026).
In December 2026 the owner tried the Quaternius Universal Base Characters (realistic proportions) in the village and
chose instead to keep KayKit characters with calmer faces: `src/models/faces.ts` levels and thins the stock eyebrows
and shrinks the eyes at load time. New art must fit this style. For new races and classes, look first at KayKit character packs, which share one rig and
animation set with the current player.

## Technology decisions

| Decision | Choice | Why |
| --- | --- | --- |
| Engine | Three.js (web) rather than Godot or Unity | All of it is code that can be built, run and screenshot-tested headlessly; static hosting on Hugging Face; fast load times |
| Language | TypeScript (from Phase 1) | Type safety for a large codebase |
| Build | Vite (from Phase 1) | Simple dev server and production build; Hugging Face serves the built output |
| Content | Data files (JSON) for items, enemies, NPCs, quests, dialogue | Add content without touching game logic |
| Art | CC0 glTF packs (KayKit, Quaternius) | Free with no attribution required; animated, shared rigs |
| Saves | Versioned save format, IndexedDB once saves grow | Old saves keep loading as the game changes |
| Hosting | Hugging Face Static Space `Azivandor/emberwild` | Free, static, already set up |

## Roadmap

Each phase should leave the game playable.

### Phase 1: Foundation (done)

- [x] Move to TypeScript and Vite; split the game into modules (world, player, enemies, combat, quests, UI, audio, saves)
- [x] Move content into data files (places, enemies, spawns, NPCs, items, quests), validated at start-up
- [x] Chunked world that streams in as the player moves (70 m chunks), with a spatial collision grid
- [x] Versioned save format with migrations (prototype saves upgrade automatically)
- [x] Automated smoke test (Playwright) run before each deploy
- [ ] glTF asset loader: moved to Phase 2, where the first models arrive

### Phase 2: The look

- [x] glTF asset loader with caching and animation mixer (`src/engine/assets.ts`, `src/models/characters.ts`)
- [x] Animated CC0 models for the player, NPCs and every enemy (KayKit, Quaternius)
- [x] KayKit buildings, props, pines and rocks; instanced grass with wind
- [x] Stylised water (depth colour, shore foam, glints), cartoon sky with clouds and stars, 12-minute day/night cycle (`src/engine/sky.ts`, `src/world/water.ts`)
- [x] Scenery dissolves near the camera (`nearFade` in `src/engine/materials.ts`)
- [ ] Textured terrain
- [x] Post-processing: bloom, colour grade, vignette, with a High/Low switch (v0.12; ambient occlusion not yet)

### Phase 3: Core RPG systems

- [x] Character creation: name, race (human, elf, dwarf), class (warrior, barbarian, mage, ranger) with a live preview
- [x] Attributes (strength, dexterity, intellect, vitality); 3 points to spend per level
- [x] Bag and character panel (I / C), equipment slots (weapon, off hand, armour, trinket), rarities
- [x] Loot tables per enemy; drops show as sacks with a rarity-coloured beam
- [x] Weapon kinds: one-handed, two-handed, knife, staff, wand (magic bolts), crossbow, hand crossbow
- [x] Part B: eight spells in four magic schools, spell tomes, four-slot spell bar
- [x] Helmet slot and visible helmets; body armour that changes the character's outfit

### Phase 4: World and story

- [x] Bigger Ashvale with enterable tavern, forge and general store; shops to buy and sell; resting at the inn
- [x] NPCs with dialogue choices (topics, shops, side quest offers)
- [x] Side quests (kill and collect objectives) and a quest journal (L)
- [x] Several towns and regions: Fernhold and the Gloomwood, a world twice as wide, roads
- [x] A longer main quest line: four more quests after Grukk, ending at the Hollow Shrine
- [x] World map (M) with discovered places and fast travel between towns

### Phase 5: Exploration

- [x] Treasure chests (15, three hidden) and collectible lore pages (the Ember Chronicle, with a side quest)
- [x] Hidden places: the Whispering Stones, chests on the far peaks
- [x] A first dungeon, the Old Barrow, with enemies indoors and a boss

### Phase 6: Crafting, then building

- [x] Resource gathering and crafting recipes (herbs, ore, crystals, monster parts; alchemy and smithing)
- [x] Building, scoped first to a player camp or house with snapping pieces (v0.11; later: storage chests, more piece styles, stairs and upper floors)

### Phase 7: Side activities

- [x] Fishing and cooking (v0.13)
- [x] Horses: wild herds, taming, riding, coats and star stats, stables near Ashvale and Fernhold (v0.14)
- [x] Horse races at both stables, with rival riders, prizes, rosettes and best times (v0.15)
- [ ] More activities (ideas: a fish collection log, card or dice game at the tavern, archery contest; done: Snowball Toss, v0.26, festival only)

### Phase 8: Act 2, the Frozen Highlands

A new region across the north of the map (z below about -215), behind a ridge of hills crossed by a pass north of the
old ruins. Snow on the ground, pines only, pale fog, falling snow, colder light. Built in three releases so each one is
playable:

- [x] v0.16 The land: raised snowy plateau and ridge, the pass road from the ruins, the region look (fog, snowfall),
  Hearthold (a blue-roofed mining town with an inn, a fast-travel stop), new monsters in the wild (frost wolves, snowmaws,
  rime slimes, frost raiders), and the first two quests of Act 2
- [x] v0.17 Space and landmarks: the world grows 280 m north (a rectangle now, z -700..420) with rolling fells and a
  mountain wall; the Temple of the North Fire (the second Ember temple, cold), Glassmere (a frozen lake you walk on),
  Steamwell Springs, Rimefall (a frozen waterfall with an ice cave dungeon behind it), the Hunters' Lodge (Ansel,
  cooking) and Ridge Watch; deer and stags (wild game: `passive` enemies), a Snowcoat horse herd, six chests and
  Keeper Halden's diary (a second lore page set)
- [x] v0.18 Living in the cold: a cold meter in the highlands (`src/game/cold.ts`: exposure from night and blizzards,
  warmth from gear and hot drinks, campfires, the springs, Hearthold and indoors warm you; freezing slows you and
  drains health down to 20%), blizzards, ice fishing through holes on Glassmere (icefin, glass pike), frostbloom and
  silver ore, Ragna the Hearthold smith (fur and silver gear), Holt's hot drinks, Greyhorn the old stag, and six side
  quests
- [x] v0.19 The Frozen Mine: Hearthold's old silver mine up a road from the north-west gate, with Dagny at the mouth;
  two dungeon levels joined by a shaft (rooms can open into lower rooms: `under` in `interiors.ts`), cold underground
  with braziers to warm up by, frostbound miners, rime crawlers, a rimestone golem and the boss Rimeheart; main quests
  The Sealed Mine, Cold Iron and The Deep Mine; Foreman Brisk's ledger (a third lore page set) and Dagny's side quest;
  cold iron gear at Ragna's forge. Morwen's mark in the deep cavern leads on to v0.20
- [x] v0.20 The Rime Spire: Morwen's four marks on the fells (rings of standing stones with her notes, a fourth lore
  page set, guarded by rime acolytes who keep their distance and throw frost bolts), the Rime Spire in the far north
  (three dungeon floors climbing upward: `up` rooms in `interiors.ts`), rimeguards and frost wisps, and the boss Morwen
  the Rimecaller (frost bolts, blinking away, summoning wisps, a ground slam: enemy `abilities` bolt, blink, summon,
  slam). Main quests The Hunter's Eye, The Rimecaller's Trail, The Rime Spire and The North Fire (a `visit` objective;
  quests with a `speaker` complete where the player is); carrying the fire home relights the temple and ends Act 2.
  Fix: a kill quest whose unique boss was already beaten becomes ready to hand in, also when an older save loads
- [ ] After Act 2: a depth pass on Ashvale and its surroundings (the owner asked for this), then the Gloomwood
  - [x] v0.21 The Ashwater: a river across the map, three bridges with monster camps, two side quests, river fishing
  - [x] v0.22 Beyond the Ashwater: Weirford, the Old Mill, the Sunken Chapel dungeon, Bram's ferry log, three side quests
  - [x] v0.23 Into the Gloom: Grisel's hut, the Hollow Oak and the Rootdeep dungeon, Wisplight Glade, spiders and venom,
    Hesper's leaf-book, six side quests
  - [x] v0.24 The Walking Wood: Thornfield, rotwoods and their elder, Osric's woodwork, the Pilgrims' Way lanterns,
    bag category tabs
  - [x] v0.25 Embers in the Gloom: the Cinder camp warren and its boss, cinder flingers, the Pilgrims' Rest and Brother
    Wendel, Brother Cedd's roll, healing the Gloomwood
  - [x] v0.26 The Frostfair: the first limited-time event (winter 2026), see above
  - [ ] Next: the south side of the river, a new region, or a polish pass from the owner's playtest notes

Act 2 story (draft): after Vael falls, snow starts falling in summer. Iselde suspects Vael did not wake on its own: someone
wanted the Ember shrines cold. The trail leads to Hearthold, a mining town cut off by wolves and storms. Its warden asks
for help clearing the pass, then reopening the mine, where the miners dug into something frozen. Morwen the Rimecaller,
a frost sorceress, woke Vael to put out the last warm fire, so that the cold under the mountains could spread south.
Quests (main): A Chill from the North (talk), Wolves of the Ridge (kill), The Sealed Mine (talk to Dagny), Cold Iron
(collect from the mine's creatures), The Deep Mine (mine boss), The Hunter's Eye (talk to Ansel), The Rimecaller's
Trail (find her notes), The Rime Spire (final boss), The North Fire (carry it home to the temple).

## Known risks

- **Building** is the hardest feature: snapping, collision, saving many placed objects and performance in a browser. Start small.
- **Races** depend on available art. Classes are well covered by free packs; distinct race models on a shared rig are not.
  Fallback: races differ by stats, colours and accessories.
- **Browser performance** limits world density; chunk streaming and instancing are required, and mobile needs its own controls.
