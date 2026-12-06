import type { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type { UpdateState } from '../shared/menus.js';

/** The part of electron-updater's AppUpdater this module uses; tests pass a fake EventEmitter. */
export interface UpdaterBackend extends EventEmitter {
  checkForUpdates(): Promise<unknown>;
  quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void;
  logger: unknown;
}
export interface UpdaterHooks { onState(s: UpdateState): void; onManualResult(level: 'info' | 'error', text: string): void }

/** VS Code-style updates: check and download by themselves; the Help menu shows the state and restarts into the update. */
export class Updater {
  private current: UpdateState = 'idle';
  private manual = false; // the running check was asked for from the menu: its outcome is shown

  constructor(private readonly backend: UpdaterBackend, private readonly hooks: UpdaterHooks) {
    backend.on('checking-for-update', () => this.set('checking'));
    backend.on('update-available', () => this.set('downloading'));
    backend.on('update-not-available', () => {
      this.set('idle');
      this.report('info', "You're on the latest version.");
    });
    backend.on('update-downloaded', () => this.set('ready'));
    backend.on('error', (e: unknown) => this.fail(e));
  }

  state(): UpdateState { return this.current; }

  check(manual: boolean): void {
    if (this.current !== 'idle') return;
    this.manual = manual;
    this.set('checking');
    // electron-updater both emits 'error' and rejects; fail() ignores the second one.
    this.backend.checkForUpdates().catch((e: unknown) => this.fail(e));
  }

  /** Checks now and every intervalMs; returns stop(). */
  start(intervalMs: number): () => void {
    this.check(false);
    const timer = setInterval(() => this.check(false), intervalMs);
    return () => clearInterval(timer);
  }

  install(): void {
    // Not silent: the install takes minutes with the old app already removed, and a silent one looked like an uninstall.
    if (this.current === 'ready') this.backend.quitAndInstall(false, true);
  }

  private fail(e: unknown): void {
    if (this.current === 'idle' || this.current === 'ready') return; // already reported, or a downloaded update stays usable
    this.set('idle');
    this.report('error', e instanceof Error ? e.message : String(e));
  }

  private report(level: 'info' | 'error', text: string): void {
    if (this.manual) this.hooks.onManualResult(level, text);
    this.manual = false;
  }

  private set(s: UpdateState): void {
    if (s === this.current) return;
    this.current = s;
    this.hooks.onState(s);
  }
}

/** electron-updater's logger, to a file: console output goes nowhere in a packaged GUI app. Never throws. */
export function fileLogger(file: string) {
  const write = (level: string) => (m: unknown) => {
    try { fs.appendFileSync(file, `${new Date().toISOString()} [${level}] ${String(m)}\n`); } catch { /* logging must not break updates */ }
  };
  return { info: write('info'), warn: write('warn'), error: write('error'), debug: write('debug') };
}
