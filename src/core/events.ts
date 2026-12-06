/** Typed event bus so systems can react to each other without importing each other. */
export interface GameEvents {
  enemyKilled: { enemy: string; unique?: string };
  questChanged: { id: string };
}

type Handler<T> = (payload: T) => void;

class EventBus<E> {
  private handlers: { [K in keyof E]?: Handler<E[K]>[] } = {};
  on<K extends keyof E>(name: K, fn: Handler<E[K]>): void {
    (this.handlers[name] ??= []).push(fn);
  }
  emit<K extends keyof E>(name: K, payload: E[K]): void {
    for (const fn of this.handlers[name] ?? []) fn(payload);
  }
}

export const events = new EventBus<GameEvents>();
