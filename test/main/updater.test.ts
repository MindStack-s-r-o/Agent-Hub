import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Updater, fileLogger, type UpdaterBackend } from '../../src/main/updater.js';

function setup() {
  const backend = Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn(async () => undefined as unknown),
    quitAndInstall: vi.fn(),
    logger: null as unknown,
  }) satisfies UpdaterBackend;
  const states: string[] = [];
  const results: [string, string][] = [];
  const u = new Updater(backend, { onState: (s) => states.push(s), onManualResult: (l, t) => results.push([l, t]) });
  return { backend, u, states, results };
}

afterEach(() => { vi.useRealTimers(); });

describe('Updater', () => {
  it('manual check with nothing new: checking → idle, one info result', async () => {
    const { backend, u, states, results } = setup();
    u.check(true);
    backend.emit('checking-for-update');
    backend.emit('update-not-available');
    expect(states).toEqual(['checking', 'idle']);
    expect(results).toEqual([['info', "You're on the latest version."]]);
  });

  it('automatic check that fails (offline): back to idle, no result shown', async () => {
    const { backend, u, results } = setup();
    backend.checkForUpdates.mockImplementation(async () => { backend.emit('error', new Error('net::ERR_INTERNET_DISCONNECTED')); throw new Error('net::ERR_INTERNET_DISCONNECTED'); });
    u.check(false);
    await vi.waitFor(() => expect(u.state()).toBe('idle'));
    await Promise.resolve();
    expect(results).toEqual([]);
  });

  it('manual check that fails: one error result with the message (error event and rejection are one failure)', async () => {
    const { backend, u, results } = setup();
    backend.checkForUpdates.mockImplementation(async () => { backend.emit('error', new Error('HttpError: 404')); throw new Error('HttpError: 404'); });
    u.check(true);
    await vi.waitFor(() => expect(results).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(results).toEqual([['error', 'HttpError: 404']]);
    expect(u.state()).toBe('idle');
  });

  it('available → downloading → ready; install() then quits and runs the installer with its progress window, restarting after', () => {
    const { backend, u, states } = setup();
    u.check(false);
    backend.emit('update-available');
    backend.emit('update-downloaded');
    expect(states).toEqual(['checking', 'downloading', 'ready']);
    u.install();
    expect(backend.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it('check() while downloading does nothing', () => {
    const { backend, u } = setup();
    u.check(false);
    backend.emit('update-available');
    u.check(true);
    expect(backend.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(u.state()).toBe('downloading');
  });

  it('an error after the update is ready keeps it ready', () => {
    const { backend, u } = setup();
    u.check(false);
    backend.emit('update-available');
    backend.emit('update-downloaded');
    backend.emit('error', new Error('later failure'));
    expect(u.state()).toBe('ready');
  });

  it('start(): checks at once and on each tick, but no more once ready; stop() ends the ticks', () => {
    vi.useFakeTimers();
    const { backend, u } = setup();
    const stop = u.start(1000);
    expect(backend.checkForUpdates).toHaveBeenCalledTimes(1);
    backend.emit('update-not-available');
    vi.advanceTimersByTime(1000);
    expect(backend.checkForUpdates).toHaveBeenCalledTimes(2);
    backend.emit('update-available');
    backend.emit('update-downloaded');
    vi.advanceTimersByTime(2000);
    expect(backend.checkForUpdates).toHaveBeenCalledTimes(2);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('install() before an update is ready does nothing', () => {
    const { backend, u } = setup();
    u.install();
    expect(backend.quitAndInstall).not.toHaveBeenCalled();
  });

  it('onState fires only on a change', () => {
    const { backend, u, states } = setup();
    u.check(false);
    backend.emit('checking-for-update');
    expect(states).toEqual(['checking']);
  });
});

describe('fileLogger', () => {
  it('appends one timestamped line per call, with the level', () => {
    fs.mkdirSync('.temp', { recursive: true });
    const dir = fs.mkdtempSync(path.join('.temp', 'updater-log-'));
    const file = path.join(dir, 'update.log');
    const log = fileLogger(file);
    log.info('Checking for update');
    log.error(new Error('boom'));
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z \[info\] Checking for update$/);
    expect(lines[1]).toMatch(/\[error\] Error: boom$/);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('never throws when the file cannot be written', () => {
    expect(() => fileLogger(path.join('.temp', 'no-such-dir', 'x', 'update.log')).warn('x')).not.toThrow();
  });
});
