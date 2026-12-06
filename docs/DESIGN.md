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

## Current state (v0.1 prototype)

One region with a village (Ashvale), two goblin camps, a wolf den and ruins with a boss (Grukk, the Troll King).
A four-step quest chain from Elder Maren. Sword attack, fireball, potions, XP and levels, gold, death and respawn,
a minimap and progress saved in localStorage. All models are primitives built in code (boxes and cones).

Everything lives in a single `main.js`. That is fine for a prototype but will not scale; see Phase 1.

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

### Phase 1: Foundation

- Move to TypeScript and Vite; split `main.js` into modules (world, player, enemies, combat, quests, UI, audio, save)
- Move content into data files
- Chunked world that streams in as the player moves
- Versioned save format with migrations
- Asset loader for glTF models and animations
- Automated smoke test (Playwright) run before each deploy

### Phase 2: The look

- Replace primitives with animated CC0 models (KayKit adventurers map onto classes: knight, barbarian, mage, rogue)
- Textured terrain, instanced grass, better water, sky and day/night cycle
- Post-processing (bloom, ambient occlusion where affordable)

### Phase 3: Core RPG systems

- Character creation: race and class
- Stats and attributes
- Inventory, equipment and loot tables
- Weapon types: sword, axe, bow, staff, and more
- Spell list and magic schools

### Phase 4: World and story

- Several towns and regions
- NPCs with branching dialogue
- Main quest line and side quests, quest journal
- World map

### Phase 5: Exploration

- Treasure chests, collectibles, hidden areas and secrets
- Dungeons

### Phase 6: Crafting, then building

- Resource gathering and crafting recipes
- Building, scoped first to a player camp or house with snapping pieces

## Known risks

- **Building** is the hardest feature: snapping, collision, saving many placed objects and performance in a browser. Start small.
- **Races** depend on available art. Classes are well covered by free packs; distinct race models on a shared rig are not.
  Fallback: races differ by stats, colours and accessories.
- **Browser performance** limits world density; chunk streaming and instancing are required, and mobile needs its own controls.
