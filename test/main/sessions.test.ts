import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CodexIndex } from '../../src/main/codexIndex.js';
import { createSessions } from '../../src/main/sessions.js';
import { SessionIndex } from '../../src/main/sessionIndex.js';
import type { SessionMeta } from '../../src/shared/types.js';

const NAMED = '01a26f68-f584-77e0-8c73-cdf48fcf4d3c';
const tmp = () => fsp.mkdtemp(path.join(os.tmpdir(), 'hub-sessions-'));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const meta = (sessionId: string, agent: SessionMeta['agent']): SessionMeta => ({ sessionId, agent, file: 'f', cwd: 'C:\\r', title: null, entrypoint: null, lastActivity: 0, apiError: false });

describe('createSessions', () => {
  it('meta routes by agent and gives null for an unknown one', async () => {
    const claude = { meta: vi.fn(async () => meta('c', 'claude')) };
    const codex = { meta: vi.fn(async () => meta('x', 'codex')) };
    const s = createSessions(claude as unknown as SessionIndex, codex as unknown as CodexIndex);
    expect(await s.meta('c', 'C:\\r', 'claude')).toMatchObject({ sessionId: 'c', agent: 'claude' });
    expect(await s.meta('x', 'C:\\r', 'codex')).toMatchObject({ sessionId: 'x', agent: 'codex' });
    expect(await s.meta('g', 'C:\\r', 'gemini')).toBeNull();
    expect(claude.meta).toHaveBeenCalledTimes(1);
    expect(codex.meta).toHaveBeenCalledTimes(1);
  });

  it('recentWorkspaces merges both agents by folder, newest wins', async () => {
    const claude = { recentWorkspaces: async () => [{ cwd: 'C:\\Repos\\Demo', lastActivity: 100 }, { cwd: 'C:\\Repos\\old', lastActivity: 50 }] };
    const codex = { recentWorkspaces: async () => [{ cwd: 'c:/repos/demo', lastActivity: 200 }, { cwd: 'C:\\Repos\\other', lastActivity: 150 }] };
    const s = createSessions(claude as unknown as SessionIndex, codex as unknown as CodexIndex);
    // one row per folder, the first spelling (Claude's), the newest time, newest first
    expect(await s.recentWorkspaces()).toEqual([
      { cwd: 'C:\\Repos\\Demo', lastActivity: 200 },
      { cwd: 'C:\\Repos\\other', lastActivity: 150 },
      { cwd: 'C:\\Repos\\old', lastActivity: 50 },
    ]);
  });

  // fs.watch reports a write once or several times (a create, then changes after the 300 ms debounce): assert "at least once", never a count.
  it.each([
    ['Claude', async (claudeDir: string) => fsp.writeFile(path.join(claudeDir, 'projects', 'p', 'a.jsonl'), '{}\n')],
    ['Codex', async (_c: string, codexDir: string) => {
      await fsp.mkdir(path.join(codexDir, 'sessions', '2026', '12', '13'), { recursive: true });
      await fsp.writeFile(path.join(codexDir, 'sessions', '2026', '12', '13', `rollout-x-${NAMED}.jsonl`), '{}\n');
    }],
  ])('watch fires for a change under the %s home', async (_name, change) => {
    const claudeDir = await tmp();
    const codexDir = await tmp();
    await fsp.mkdir(path.join(claudeDir, 'projects', 'p'), { recursive: true });
    const s = createSessions(new SessionIndex(claudeDir), new CodexIndex(codexDir));
    let n = 0;
    const stop = s.watch(() => n++);
    await change(claudeDir, codexDir); // only this home changes, so the callback is its
    await vi.waitFor(() => expect(n).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    stop();
  });

  it('watch stops for both homes once unsubscribed', async () => {
    const claudeDir = await tmp();
    const codexDir = await tmp();
    await fsp.mkdir(path.join(claudeDir, 'projects', 'p'), { recursive: true });
    const s = createSessions(new SessionIndex(claudeDir), new CodexIndex(codexDir));
    let n = 0;
    const stop = s.watch(() => n++);
    stop();
    await fsp.writeFile(path.join(claudeDir, 'projects', 'p', 'b.jsonl'), '{}\n');
    await fsp.writeFile(path.join(codexDir, 'session_index.jsonl'), '{}\n');
    await wait(700); // longer than the 300 ms debounce
    expect(n).toBe(0);
  });

  it('a Codex index that throws never breaks Claude: workspaces, meta and watch still answer', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const claudeDir = await tmp();
    await fsp.mkdir(path.join(claudeDir, 'projects', 'p'), { recursive: true });
    const claude = new SessionIndex(claudeDir);
    vi.spyOn(claude, 'recentWorkspaces').mockResolvedValue([{ cwd: 'C:\\Repos\\demo', lastActivity: 100 }]);
    vi.spyOn(claude, 'meta').mockResolvedValue(meta('c', 'claude'));
    const boom = () => { throw new Error('EACCES'); };
    const codex = { recentWorkspaces: vi.fn(async () => boom()), meta: vi.fn(async () => boom()), watch: vi.fn(boom) } as unknown as CodexIndex;
    const s = createSessions(claude, codex);
    expect(await s.recentWorkspaces()).toEqual([{ cwd: 'C:\\Repos\\demo', lastActivity: 100 }]);
    expect(await s.meta('c', 'C:\\r', 'claude')).toMatchObject({ sessionId: 'c' });
    expect(await s.meta('x', 'C:\\r', 'codex')).toBeNull();
    let n = 0;
    const stop = s.watch(() => n++);
    await fsp.writeFile(path.join(claudeDir, 'projects', 'p', 'a.jsonl'), '{}\n');
    await vi.waitFor(() => expect(n).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    stop();
    expect(err.mock.calls.every((c) => String(c[0]).includes('codex'))).toBe(true);
    expect(err.mock.calls.length).toBeGreaterThan(0);
  });

  it('a missing Codex home watches only Claude', async () => {
    const claudeDir = await tmp();
    await fsp.mkdir(path.join(claudeDir, 'projects', 'p'), { recursive: true });
    const missing = path.join(await tmp(), 'no-codex');
    const s = createSessions(new SessionIndex(claudeDir), new CodexIndex(missing));
    let n = 0;
    const stop = s.watch(() => n++);
    await fsp.writeFile(path.join(claudeDir, 'projects', 'p', 'a.jsonl'), '{}\n');
    await vi.waitFor(() => expect(n).toBeGreaterThanOrEqual(1), { timeout: 5000 });
    stop();
    expect(fs.existsSync(missing)).toBe(false); // watching never creates the home
  });
});
