// Shapes of the JSON content files. Keep these in sync with the files in this folder.

export interface Flat { r: number; R: number; h: number }
export interface PlaceDef { name: string; kind: string; x: number; z: number; flat?: Flat; mapLabel?: boolean }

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
  drop?: { item: string; chance: number };
  respawn?: number;
  boss?: boolean;
  abilities?: string[];
}

export interface SpawnDef {
  enemy: string;
  place?: string;
  x?: number;
  z?: number;
  dx?: number;
  dz?: number;
  count?: number;
  radius?: number;
  unique?: string;
}

export interface NpcDef { name: string; model: string; x: number; z: number; facing: number; idle: string[] }

export interface ItemDef { name: string; type: 'consumable'; heal?: number }

export type Objective =
  | { type: 'talk'; npc: string }
  | { type: 'kill'; enemy: string; count: number };

export interface QuestDef {
  title: string;
  giver: string;
  main?: boolean;
  objective: Objective;
  text: string;
  marker?: { places: string[]; enemy?: string };
  offer?: string[];
  progress?: string[];
  complete: string[];
  reward?: { xp?: number; gold?: number; items?: Record<string, number> };
  next?: string;
  finale?: { toast: string; subtitle: string; title: string; text: string };
}

export interface QuestFile { start: string[]; newGameItems: Record<string, number>; quests: Record<string, QuestDef> }

export interface ModelDef {
  file: string;
  /** File whose animations this model plays (shared rigs). Defaults to its own file. */
  clips?: string;
  /** Which clip-name mapping to use: kaykit, quaternius, animal. */
  profile: string;
  scale: number;
  hide?: string[];
  tint?: string;
  crown?: boolean;
  animSpeed?: number;
  /** Bone name -> prop name from props.glb to hold there. */
  attach?: Record<string, string>;
  /** Per-model overrides of the profile's clip names. */
  anims?: Record<string, string>;
}
