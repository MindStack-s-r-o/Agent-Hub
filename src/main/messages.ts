import { EventEmitter } from 'node:events';
import type { MessageLevel, MessageView } from '../shared/types.js';

export interface MessageAction { label: string; run(): void | Promise<void> }

const INFO_MS = 10_000;

/** The one bottom-right notice. Emits 'changed' with the current MessageView, or null when it closes. */
export class Messages extends EventEmitter {
  private cur: { view: MessageView; actions: MessageAction[] } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private nextId = 1;
  private readonly setT: typeof setTimeout;
  private readonly clearT: typeof clearTimeout;

  constructor(o: { setTimeout?: typeof setTimeout; clearTimeout?: typeof clearTimeout } = {}) {
    super();
    // Looked up at call time so fake timers installed after construction still apply.
    this.setT = o.setTimeout ?? ((...a: Parameters<typeof setTimeout>) => setTimeout(...a)) as typeof setTimeout;
    this.clearT = o.clearTimeout ?? ((t) => clearTimeout(t)) as typeof clearTimeout;
  }

  show(level: MessageLevel, text: string, actions: MessageAction[] = []): void {
    const id = this.cur?.view.text === text ? this.cur.view.id : this.nextId++;
    this.cur = { view: { id, level, text, actions: actions.map((a) => a.label) }, actions };
    this.clearTimer();
    if (level === 'info') this.timer = this.setT(() => this.close(id), INFO_MS);
    this.emit('changed', this.current());
  }

  current(): MessageView | null { return this.cur ? { ...this.cur.view, actions: [...this.cur.view.actions] } : null; }

  act(id: number, index: number): void {
    if (this.cur?.view.id !== id) return;
    const action = this.cur.actions[index];
    try { void Promise.resolve(action?.run()).catch(() => undefined); } catch { /* a failing action must not stop the notice closing */ }
    this.close(id);
  }

  close(id: number): void {
    if (this.cur?.view.id !== id) return;
    this.cur = null;
    this.clearTimer();
    this.emit('changed', null);
  }

  private clearTimer(): void { if (this.timer !== undefined) { this.clearT(this.timer); this.timer = undefined; } }
}
