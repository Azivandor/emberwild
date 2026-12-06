export interface QuestProgress { status: 'active' | 'ready' | 'done'; progress: number }
export interface DialogState { speaker: string; lines: string[]; i: number; onEnd?: () => void }

/** Everything about the current playthrough. What gets saved is chosen in save.ts. */
export const state = {
  started: false,
  time: 0,
  level: 1,
  xp: 0,
  gold: 0,
  hp: 100,
  mp: 50,
  inventory: {} as Record<string, number>,
  quests: {} as Record<string, QuestProgress>,
  /** Unique enemies (bosses) that stay dead once killed. */
  killedUniques: [] as string[],
  dialog: null as DialogState | null,
  shake: 0,
};

export const maxHp = () => 100 + (state.level - 1) * 18;
export const maxMp = () => 50 + (state.level - 1) * 8;
export const xpNeed = () => Math.round(60 * Math.pow(state.level, 1.45));

export const itemCount = (id: string) => state.inventory[id] ?? 0;
export function addItem(id: string, n = 1): void { state.inventory[id] = itemCount(id) + n; }
export function removeItem(id: string, n = 1): boolean {
  if (itemCount(id) < n) return false;
  state.inventory[id] -= n;
  if (!state.inventory[id]) delete state.inventory[id];
  return true;
}
