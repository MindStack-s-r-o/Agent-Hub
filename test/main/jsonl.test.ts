import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readSessionMeta, readWorktree } from '../../src/main/jsonl.js';

const FIX = path.resolve('test/fixtures');
const ID = '11111111-1111-4111-8111-111111111111';

async function tmpFile(name: string, content: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-jsonl-'));
  const f = path.join(dir, name);
  await fs.writeFile(f, content);
  return f;
}

describe('readSessionMeta', () => {
  it('reads fixture meta, skipping unknown and half-written lines', async () => {
    const m = await readSessionMeta(path.join(FIX, 'projects', 'c--Repos-demo', `${ID}.jsonl`));
    expect(m).toMatchObject({ sessionId: ID, cwd: 'c:\\Repos\\demo', entrypoint: 'claude-vscode', title: 'New title', apiError: false });
    expect(m!.lastActivity).toBeGreaterThan(0);
  });

  it('finds an ai-title that is only near the end of a 3 MB file quickly', async () => {
    const filler = JSON.stringify({ type: 'assistant', text: 'x'.repeat(1000) }) + '\n';
    const f = await tmpFile(`${ID}.jsonl`, filler.repeat(3000) + '{"type":"ai-title","aiTitle":"Tail title"}\n');
    const t = performance.now();
    const m = await readSessionMeta(f);
    expect(performance.now() - t).toBeLessThan(200);
    expect(m?.title).toBe('Tail title');
  });

  it('prefers a /rename custom-title over ai-titles written after it', async () => {
    const f = await tmpFile(`${ID}.jsonl`, [
      '{"type":"ai-title","aiTitle":"Auto"}', '{"type":"custom-title","customTitle":"Mine"}', '{"type":"ai-title","aiTitle":"Auto again"}',
    ].join('\n') + '\n');
    expect((await readSessionMeta(f))?.title).toBe('Mine');
  });

  it('uses the VS Code title over ai-title and last-prompt', async () => {
    const f = await tmpFile(`${ID}.jsonl`, '{"type":"ai-title","aiTitle":"Auto"}\n{"type":"last-prompt","lastPrompt":"continue"}\n');
    expect((await readSessionMeta(f, { titleFor: (id) => (id === ID ? 'Coach access flags' : undefined) }))?.title).toBe('Coach access flags');
  });

  it('keeps a /rename custom-title over the VS Code title', async () => {
    const f = await tmpFile(`${ID}.jsonl`, '{"type":"custom-title","customTitle":"Mine"}\n');
    expect((await readSessionMeta(f, { titleFor: () => 'Coach access flags' }))?.title).toBe('Mine');
  });

  it('falls back to the head ai-title, then to last-prompt (80 chars)', async () => {
    const f1 = await tmpFile(`${ID}.jsonl`, '{"type":"ai-title","aiTitle":"Head"}\n');
    expect((await readSessionMeta(f1))?.title).toBe('Head');
    const f2 = await tmpFile(`${ID}.jsonl`, `{"type":"last-prompt","lastPrompt":"Fix the build"}\n`);
    expect((await readSessionMeta(f2))?.title).toBe('Fix the build');
    const f3 = await tmpFile(`${ID}.jsonl`, JSON.stringify({ type: 'last-prompt', lastPrompt: 'y'.repeat(200) }) + '\n');
    expect((await readSessionMeta(f3))?.title).toBe('y'.repeat(80));
  });

  const lines = (recs: object[]) => recs.map((r) => JSON.stringify(r)).join('\n') + '\n';

  it('flags an API error that is the last user/assistant record, ignoring later bookkeeping records', async () => {
    const f = await tmpFile(`${ID}.jsonl`, lines([
      { type: 'user', message: { content: 'hi' } },
      { type: 'assistant', isApiErrorMessage: true, error: 'rate_limit' },
      { type: 'last-prompt', lastPrompt: 'hi' },
      { type: 'cost-state' },
    ]));
    expect((await readSessionMeta(f))!.apiError).toBe(true);
  });

  it('clears the API error once a newer user record follows it', async () => {
    const f = await tmpFile(`${ID}.jsonl`, lines([
      { type: 'assistant', isApiErrorMessage: true, error: 'server_error' },
      { type: 'user', message: { content: 'again' } },
    ]));
    expect((await readSessionMeta(f))!.apiError).toBe(false);
  });

  it('dates activity by the newest turn, not by bookkeeping records Claude appends when it leaves the chat', async () => {
    const f = await tmpFile(`${ID}.jsonl`, lines([
      { type: 'user', timestamp: '2026-12-06T13:50:00.000Z' },
      { type: 'assistant', timestamp: '2026-12-06T13:53:17.000Z' },
      { type: 'attachment', timestamp: '2026-12-06T13:52:00.000Z' },
      { type: 'last-prompt', lastPrompt: 'hi' },
      { type: 'cost-state' },
    ]));
    expect((await readSessionMeta(f))!.lastActivity).toBe(Date.parse('2026-12-06T13:53:17.000Z'));
    const g = await tmpFile(`${ID}.jsonl`, lines([{ type: 'last-prompt', lastPrompt: 'hi' }]));
    expect((await readSessionMeta(g))!.lastActivity).toBe((await fs.stat(g)).mtimeMs); // no turn yet: the file time
  });

  it('dates a file larger than the head by its tail, never by an old head turn', async () => {
    const filler = JSON.stringify({ type: 'progress', text: 'x'.repeat(1000) }) + '\n';
    const f = await tmpFile(`${ID}.jsonl`, lines([{ type: 'user', timestamp: '2020-01-01T00:00:00.000Z' }]) + filler.repeat(100)
      + lines([{ type: 'assistant', timestamp: '2026-12-06T13:53:17.000Z' }]));
    expect((await readSessionMeta(f))!.lastActivity).toBe(Date.parse('2026-12-06T13:53:17.000Z'));
  });

  it('finds an API error at the end of a file larger than the head', async () => {
    const filler = JSON.stringify({ type: 'assistant', text: 'x'.repeat(1000) }) + '\n';
    const f = await tmpFile(`${ID}.jsonl`, filler.repeat(200) + JSON.stringify({ type: 'assistant', isApiErrorMessage: true }) + '\n');
    expect((await readSessionMeta(f))!.apiError).toBe(true);
  });

  describe('readWorktree', () => {
    const enter = (p: string) => ({ type: 'worktree-state', worktreeSession: { originalCwd: 'C:\\R', worktreePath: p } });
    const exit = { type: 'worktree-state', worktreeSession: null };
    const filler = (n: number) => JSON.stringify({ type: 'assistant', text: 'x'.repeat(1000) }).concat('\n').repeat(n);

    it('gives the newest worktree, or null after it exited', async () => {
      expect(await readWorktree(await tmpFile(`${ID}.jsonl`, lines([exit, enter('C:\\R\\wt')])))).toBe('C:\\R\\wt');
      expect(await readWorktree(await tmpFile(`${ID}.jsonl`, lines([enter('C:\\R\\wt'), exit])))).toBeNull();
      expect(await readWorktree(await tmpFile(`${ID}.jsonl`, lines([{ type: 'user' }])))).toBeNull();
    });

    it('reads further back than the first chunk, and never mistakes an old head record for the current one', async () => {
      const f = await tmpFile(`${ID}.jsonl`, lines([enter('C:\\R\\old')]) + filler(50) + lines([exit]) + filler(400));
      expect(await readWorktree(f, { startBytes: 64 * 1024 })).toBeNull();
      const g = await tmpFile(`${ID}.jsonl`, filler(50) + lines([enter('C:\\R\\wt')]) + filler(400));
      expect(await readWorktree(g, { startBytes: 64 * 1024 })).toBe('C:\\R\\wt');
    });

    it('gives up past maxBytes', async () => {
      const f = await tmpFile(`${ID}.jsonl`, lines([enter('C:\\R\\wt')]) + filler(400));
      expect(await readWorktree(f, { startBytes: 64 * 1024, maxBytes: 128 * 1024 })).toBeNull();
    });
  });

  it('returns null for a missing file', async () => {
    expect(await readSessionMeta(path.join(FIX, 'missing.jsonl'))).toBeNull();
  });
});
