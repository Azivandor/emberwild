// Shapes of the JSON content files. Keep these in sync with the files in this folder.

export interface Flat {
  r: number; R: number; h: number;
  /** The flat area is a sheet of ice (a frozen lake you can walk on) instead of trodden earth. */
  ice?: boolean;
}
export interface PlaceDef {
  name: string; kind: string; x: number; z: number; flat?: Flat;
  /** Named on the minimap and world map. */
  mapLabel?: boolean;
  /** A town you can fast-travel to from the world map once you have been there. */
  travel?: boolean;
  /** A region: an area of radius r with its own look (kind "gloom": dark woods and fog). */
  region?: { r: number };
  /** Shown on the world map once the player has come within this many metres (default 40). */
  discover?: number;
  /** Kind "bridge": a wider deck (a road bridge), built of `style` stone or wood, dressed as a monster `camp`. */
  wide?: boolean;
  style?: 'stone' | 'wood';
  camp?: 'tollmen' | 'trolls' | 'goblins';
  /** Only while this festival is on (data/events.ts); otherwise the place is not there at all. */
  event?: string;
}

/** A river (rivers.json): a chain of [x, z] points carved into the terrain, `width` metres of deep water each side of the line. */
export interface RiverDef { name: string; points: [number, number][]; width?: number }

/** A dirt road: a chain of [x, z] points. from/to name the places it joins. */
export interface RoadDef { from: string; to: string; points: [number, number][] }

export interface EnemyDef {
  name: string;
  model: string;
  hp: number;
  damage: [number, number];
  speed: number;
  xp: number;
  gold: [number, number];
  range: number;
  aggro: number;
  leash: number;
  windup: number;
  cooldown: number;
  radius: number;
  height: number;
  callRadius: number;
  /** Key in loot.json. */
  loot?: string;
  respawn?: number;
  boss?: boolean;
  /**
   * slam: a telegraphed ground strike, jump to avoid (`slamText` is the warning). bolt: throws frost bolts from range
   * (`bolt` damage; a hit also chills you). blink: steps away in a flash when you crowd it. summon: calls `summon` helpers
   * at two thirds and one third of its health.
   */
  abilities?: ('slam' | 'bolt' | 'blink' | 'summon')[];
  slamText?: string;
  bolt?: [number, number];
  /** What a bolt looks like: frost (the default; it also chills you), arrow (a crossbow bolt) or fire. */
  boltLook?: 'frost' | 'arrow' | 'fire' | 'water' | 'venom';
  /** Its bites (and venom bolts) poison you: [seconds, damage per second] (game/poison.ts). */
  venom?: [number, number];
  /** Casters stay about this far from the player while they throw bolts, instead of closing to melee. */
  kite?: number;
  summon?: { enemy: string; count: number };
  /**
   * Wild game rather than a monster: it never starts a fight. "flee": bolts when you come within aggro range or hit it.
   * "defend": grazes calmly, but fights back once hit.
   */
  passive?: 'flee' | 'defend';
}

export interface SpawnDef {
  enemy: string;
  place?: string;
  /** An interior (dungeon); x and z are then relative to its centre. */
  room?: string;
  x?: number;
  z?: number;
  dx?: number;
  dz?: number;
  count?: number;
  radius?: number;
  unique?: string;
  /** Only while this festival is on (data/events.ts). */
  event?: string;
}

export interface NpcDef {
  name: string; model: string;
  /** Position: in the world, or (with room) in an interior, relative to the room's centre. */
  x: number; z: number; facing: number;
  room?: string;
  idle: string[];
  /** Dialogue choices after the greeting. */
  menu?: MenuOption[];
  /** Only while this festival is on (data/events.ts). */
  event?: string;
}

/** One dialogue choice: say more lines, open a shop, rest at the inn (cost in gold), offer a side quest, or open a crafting station. */
/** Building (building.json): pieces snap to a 4 m grid: a whole cell (floor, roof), a cell's edge (walls, fences) or a 1 m spot (furniture). */
export interface PieceDef { name: string; icon: string; slot: 'cell' | 'edge' | 'roof' | 'free'; cost: Record<string, number>; desc?: string }

export interface MenuOption { label: string; say?: string[]; shop?: string; rest?: number; quest?: string; craft?: string; stable?: boolean; race?: boolean; snowball?: boolean }

export interface ShopDef { name: string; greeting: string; stock: string[] }

export type Attr = 'str' | 'dex' | 'int' | 'vit';
export type Attrs = Record<Attr, number>;

/** How a weapon fights. See WEAPON_KINDS in src/game/weapons.ts. */
export type WeaponKind = 'blade' | 'heavy' | 'dagger' | 'staff' | 'wand' | 'crossbow' | 'handbow';
export type EquipSlot = 'weapon' | 'offhand' | 'head' | 'armor' | 'trinket';
export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic';

export interface ItemDef {
  name: string;
  type: 'consumable' | 'tome' | 'quest' | 'material' | 'tool' | EquipSlot;
  /** Consumables that are meals rather than potions. */
  food?: boolean;
  /** Tomes: the spell they teach. */
  spell?: string;
  icon: string;
  value: number;
  desc?: string;
  rarity?: Rarity;
  /** Consumables */
  heal?: number;
  mana?: number;
  /** Weapons */
  kind?: WeaponKind;
  damage?: [number, number];
  /** Consumables: a hot drink, warm against the highland cold for this many seconds. */
  warm?: number;
  /** Consumables: an antidote. Cures poison and keeps venom out for this many seconds. */
  cure?: number;
  /** Equipment */
  armor?: number;
  /** Keeps out the highland cold (game/cold.ts): fur clothes 1-2. */
  warmth?: number;
  bonus?: Partial<Attrs>;
  /** Extra spell damage, 0.25 = +25%. */
  spellPower?: number;
  /** Mesh shown in the hand (weapons, off hands) or on the head (helmets): a node inside a KayKit model. */
  model?: { file: string; node: string; tint?: string };
  /** Body armour: wear the torso and arms of another KayKit model (same skeleton), optionally tinted. */
  look?: { file: string; tint?: string };
}

export interface RaceDef {
  name: string;
  desc: string;
  stats: Attrs;
  xpBonus?: number;
  manaRegen?: number;
  armor?: number;
  /** Model scale [width, height, depth]. */
  scale: [number, number, number];
  features?: ('ears' | 'beard')[];
}

export interface ClassDef {
  name: string;
  desc: string;
  model: string;
  bonus: Partial<Attrs>;
  equip: Partial<Record<EquipSlot, string>>;
  items: Record<string, number>;
  /** Spells known from the start, in spell-bar order. */
  spells: string[];
}

/** Crafting (recipes.json): stations are opened from NPC menus; each recipe makes one of an item. */
export interface RecipeDef { station: string; needs: Record<string, number>; gold?: number; count?: number }
export interface RecipeFile { stations: Record<string, { name: string; greeting: string }>; recipes: Record<string, RecipeDef> }

/** Fishing (fishing.json): how long bites take, and which fish bite where. */
export interface FishDef {
  /** Chance relative to the other fish that can bite here. */
  weight: number;
  /** Width of the green zone on the reel bar (0–1) and how fast the marker moves. */
  zone: number;
  speed: number;
  /** Only in deep water, only at night, only in the Gloomwood. */
  deep?: boolean;
  night?: boolean;
  gloom?: boolean;
  /** Bites only in a river (rivers.json). */
  river?: boolean;
  /** Only through a hole in the ice (Glassmere), and those holes give nothing else. */
  ice?: boolean;
}
export interface FishingFile {
  /** Seconds before a bite: [min, max]. */
  wait: [number, number];
  /** Seconds to press E once the float dips. */
  window: number;
  /** Keyed by the item caught. */
  fish: Record<string, FishDef>;
}

/** Gathering nodes in the wild (gathering.json): herbs, ore veins and crystals. */
export interface NodeDef { item: string; verb: string; look: 'herb' | 'ore' | 'crystal' | 'log' | 'boulder' | 'mushroom'; color: string; count: [number, number] }
export interface GatheringFile { respawn: number; nodes: Record<string, NodeDef> }

export interface LootTable {
  rolls: number;
  /** Chance that each roll drops anything. */
  chance: number;
  guaranteed?: string[];
  entries: { item: string; weight: number }[];
}

export type Objective =
  | { type: 'talk'; npc: string }
  | { type: 'kill'; enemy: string; count: number }
  /** Gather quest items: each kill of `enemy` has `chance` to yield one, while the quest is active. Handed in on completion. */
  /** With `enemy`, kills of it sometimes drop the item; without, the items are found in the world (lore pages). */
  | { type: 'collect'; item: string; count: number; enemy?: string; chance?: number }
  /** Reach a place outdoors (within `r` metres, default 20). The quest needs a `speaker`; `take` is an item handed over there. */
  | { type: 'visit'; place: string; r?: number; take?: string }
  /** Light `count` of the Pilgrims' Way lanterns (treasure.json `lanterns`, src/game/lanterns.ts). */
  | { type: 'light'; count: number };

export interface QuestDef {
  title: string;
  giver: string;
  main?: boolean;
  /** Side quests are offered from the giver's dialogue menu; `after` names a quest that must be done first. */
  side?: boolean;
  after?: string;
  objective: Objective;
  text: string;
  marker?: { places: string[]; enemy?: string };
  offer?: string[];
  progress?: string[];
  complete: string[];
  reward?: { xp?: number; gold?: number; items?: Record<string, number> };
  next?: string;
  /** No hand-in: once the objective is met, the quest completes where the player is, its `complete` lines said by `speaker`. */
  speaker?: string;
  finale?: { toast: string; subtitle: string; title: string; text: string };
  /** A festival quest: offered only while the festival is on (data/events.ts); unfinished ones are dropped once it ends. */
  event?: string;
}

export interface QuestFile { start: string[]; newGameItems: Record<string, number>; quests: Record<string, QuestDef> }

/** Chests and lore pages placed in the world (treasure.json). */
export interface TreasureSpot {
  /** World position, or relative to a room's centre with `room`. */
  x: number; z: number; room?: string;
  /** Turn, radians. */
  rot?: number;
  /** Not near any marked place: a secret. */
  hidden?: boolean;
}
export interface ChestDef extends TreasureSpot { tier: 'common' | 'rare' | 'epic'; gold: [number, number]; loot: string }
/** A lore page; set is a key in pageSets (default "chronicle"). */
export interface PageDef extends TreasureSpot { title: string; text: string[]; set?: string }
/** A set of lore pages: its name in the journal, and the quest item each page found gives. */
export interface PageSet { name: string; item: string }
export interface TreasureFile {
  chests: Record<string, ChestDef>; pages: Record<string, PageDef>; pageSets: Record<string, PageSet>;
  /** Lantern posts along the Gloomwood roads, lit with E (lanterns.ts); lit ids are saved in state.found. */
  lanterns?: Record<string, { x: number; z: number; rot?: number }>;
}

export interface ModelDef {
  /** A .glb in public/models/. Or, instead, `proc`: */
  file?: string;
  /** A monster built in code: body plan in src/models/creatures.ts (golem, beetle, slime), with `params` (colours...). Use profile "creature". */
  proc?: string;
  params?: Record<string, string | number>;
  /** File whose animations this model plays (shared rigs). Defaults to its own file. */
  clips?: string;
  /** Which clip-name mapping to use: kaykit, quaternius, animal, flyer. */
  profile: string;
  scale: number;
  hide?: string[];
  tint?: string;
  /** Glow colour (emissive), and how strongly it glows (default 0.6). */
  glow?: string;
  glowStrength?: number;
  /** See-through, 0 to 1 (ghosts). */
  opacity?: number;
  crown?: boolean;
  animSpeed?: number;
  /** Bone name -> prop name from props.glb to hold there. */
  attach?: Record<string, string>;
  /** Per-model overrides of the profile's clip names. */
  anims?: Record<string, string>;
}

export type School = 'fire' | 'frost' | 'storm' | 'nature';

export interface SpellDef {
  name: string;
  school: School;
  icon: string;
  desc: string;
  mana: number;
  cooldown: number;
  /** projectile: flies and hits; cone: in front of you; nova: around you; chain: jumps between enemies; heal; buff. */
  effect: 'projectile' | 'cone' | 'nova' | 'chain' | 'heal' | 'buff';
  shot?: 'fireball' | 'frost';
  /** [base, per level], before spell power. */
  damage?: [number, number];
  heal?: [number, number];
  radius?: number;
  arc?: number;
  range?: number;
  jumps?: number;
  /** Seconds of each status effect on enemies hit. */
  slow?: number;
  freeze?: number;
  stun?: number;
  push?: number;
  /** Buffs */
  armor?: number;
  duration?: number;
}

/** Horses (horses.json): coats are colours for each part of the horse model, picked by weight; rarer coats (luck) roll better stats. */
export interface CoatDef {
  name: string; weight: number; luck?: number; minStars?: number;
  main: string; dark: string; light: string; hair: string; muzzle: string; hooves: string;
  /** Glowing mane and tail. */
  glow?: string;
  /** Only found in herds that list it (herds[].coats), never rolled anywhere else. */
  herdOnly?: boolean;
}
export interface HorsesFile {
  price: number; maxKept: number;
  /** Chance weights of 1 to 5 stars for each stat. */
  starWeights: number[];
  coats: Record<string, CoatDef>;
  /** Coats a stable sells. */
  bought: string[];
  /** Where wild horses graze; coats limits which coats the herd can have (default: every coat that is not herdOnly). */
  herds: { x: number; z: number; n: number; coats?: string[] }[];
  names: string[];
}

/** Horse races (courses.json): a loop of gates near a stable, raced against rival riders. */
export interface CourseDef {
  name: string;
  /** The stable (places.json, kind stable) whose stablemaster runs it. */
  stable: string;
  laps: number;
  rivals: number;
  /** Rivals' average speed in m/s (a horse trots at 8.5 and gallops at 12.6 to 19). */
  pace: number;
  fee: number;
  /** Gold for 1st, 2nd, 3rd. */
  prizes: number[];
  /** Item given for the first win. */
  trophy: string;
  /** Gates in order, as [x, z]; the first is the start and finish line. */
  points: [number, number][];
}
export interface CoursesFile { rivalModels: string[]; rivalNames: string[]; courses: Record<string, CourseDef> }
