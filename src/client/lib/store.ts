import { useSyncExternalStore } from "react";
import { ApiError } from "../api";

/**
 * Minimal observable state holder. Each update replaces the state object, so
 * React (via useStore) re-renders exactly when something changed.
 */
export class Store<S extends object> {
  private readonly listeners = new Set<() => void>();

  constructor(protected state: S) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): S => this.state;

  protected set(patch: Partial<S>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}

export function useStore<S extends object>(store: Store<S>): S {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

/** State shared by both apps for "one request at a time" actions. */
export interface ActionState {
  busy: boolean;
  error: string | null;
  notice: string | null;
}

/**
 * Store whose actions run one at a time, with errors shown as a message. A 401
 * means the session is gone (or the PIN was wrong), which each app handles.
 */
export abstract class ActionStore<S extends ActionState> extends Store<S> {
  private running = false;

  protected abstract onUnauthorized(err: ApiError, silent: boolean): void;

  protected handleError(err: unknown, silentAuth = false): void {
    if (err instanceof ApiError && err.status === 401) return this.onUnauthorized(err, silentAuth);
    this.set({ error: err instanceof Error ? err.message : "Something went wrong" } as Partial<S>);
  }

  /** Runs an action unless one is already running. Resolves to whether it succeeded. */
  protected async run(action: () => Promise<void>): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    this.set({ busy: true, error: null, notice: null } as Partial<S>);
    try {
      await action();
      return true;
    } catch (err) {
      this.handleError(err);
      return false;
    } finally {
      this.running = false;
      this.set({ busy: false } as Partial<S>);
    }
  }

  /** Shows a validation message without calling the server. */
  showError(message: string): void {
    this.set({ error: message, notice: null } as Partial<S>);
  }
}

export const formatTime = (iso: string) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
