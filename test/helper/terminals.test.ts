import { describe, it, expect, vi } from 'vitest';
import { createTerminals, NO_INTEGRATION_MS, type TermLike } from '../../helper/src/terminals.js';

const S = 'sess-1';
const S2 = 'sess-2';
const A = String.raw`C:\A`;

class Fake implements TermLike {
  shown: boolean[] = [];
  disposed = false;
  show(preserveFocus?: boolean) { this.shown.push(preserveFocus as boolean); }
  dispose() { this.disposed = true; }
}

function setup() {
  const created: Fake[] = [];
  const opts: { cwd: string; name: string }[] = [];
  const state = { now: 0, closePanel: 0 };
  const log = vi.fn();
  const t = createTerminals<Fake>({
    create: (o) => { opts.push(o); const f = new Fake(); created.push(f); return f; },
    all: () => created.filter((f) => !f.disposed),
    closePanel: async () => { state.closePanel++; },
    now: () => state.now,
    log,
  });
  return { t, created, opts, state, log };
}

describe('createTerminals', () => {
  it('open creates one terminal per chat in the folder and focuses it', () => {
    const { t, created, opts } = setup();
    t.open(S, A);
    t.open(S, A);
    expect(opts).toEqual([{ cwd: A, name: 'Terminal' }]);
    expect(created[0].shown).toEqual([false, false]);
  });

  it('show with visible shows without focus; without a terminal or visible=false it closes the panel', async () => {
    const { t, created, state } = setup();
    t.open(S, A);
    await t.show(S, true);
    expect(created[0].shown.at(-1)).toBe(true);
    expect(state.closePanel).toBe(0);
    await t.show(S2, true);
    expect(state.closePanel).toBe(1);
    await t.show(S, false);
    expect(state.closePanel).toBe(2);
    await t.show(undefined, true);
    expect(state.closePanel).toBe(3);
  });

  it('closing the shown terminal closes the panel; closing another does not', async () => {
    const { t, created, state } = setup();
    t.open(S, A);
    t.open(S2, A);
    await t.closed(created[0]);
    expect(state.closePanel).toBe(0);
    expect(t.list().map((i) => i.sessionId)).toEqual([S2]);
    await t.closed(created[1]);
    expect(state.closePanel).toBe(1);
    expect(t.list()).toEqual([]);
  });

  it("a terminal it did not create closing closes the panel only when another chat's terminal could take its place", async () => {
    const { t, state } = setup();
    await t.closed(new Fake()); // no chat terminals
    t.open(S, A);
    await t.closed(new Fake()); // only the shown chat's terminal: it is the one VS Code could show
    expect(state.closePanel).toBe(0);
    t.open(S2, A); // S2 shown, S's terminal also exists
    await t.closed(new Fake()); // e.g. Claude's auto-mode setup terminal
    expect(state.closePanel).toBe(1);
  });

  it('terminals it disposes itself never close the panel', async () => {
    const { t, created, state } = setup();
    t.open(S, A);
    t.open(S2, A);
    const [a, b] = created;
    const stray = new Fake();
    created.push(stray);
    t.closeAll();
    await t.closed(stray); // first, while both chat terminals are still tracked
    expect(state.closePanel).toBe(0);
    for (const f of [a, b]) await t.closed(f);
    expect(state.closePanel).toBe(1); // only for S2, the chat terminal that was shown
  });

  it('close and closeAll dispose', () => {
    const { t, created } = setup();
    t.open(S, A);
    t.open(S2, A);
    t.close(S);
    expect(created.map((f) => f.disposed)).toEqual([true, false]);
    const stray = new Fake();
    created.push(stray);
    t.closeAll();
    expect(created.every((f) => f.disposed)).toBe(true);
  });

  it('busy follows executions', () => {
    const { t, created } = setup();
    t.open(S, A);
    t.integrated(created[0]);
    t.started(created[0]);
    expect(t.list()).toEqual([{ sessionId: S, busy: true }]);
    t.ended(created[0]);
    expect(t.list()).toEqual([{ sessionId: S, busy: false }]);
  });

  it('no integration after 5 s counts as busy and is logged once', () => {
    const { t, state, log } = setup();
    t.open(S, A);
    state.now = NO_INTEGRATION_MS - 1;
    expect(t.list()[0].busy).toBe(false);
    state.now = NO_INTEGRATION_MS;
    expect(t.list()[0].busy).toBe(true);
    t.list();
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('restart moves the chat\'s terminal to the new id in the same folder', async () => {
    const { t, created, opts, state } = setup();
    t.open(S, A);
    await t.restart(S, S2, false);
    expect(opts[1]).toEqual({ cwd: A, name: 'Terminal' });
    expect(created[0].disposed).toBe(true);
    expect(t.list()).toEqual([{ sessionId: S2, busy: false }]);
    expect(created[1].shown).toEqual([]);
    expect(state.closePanel).toBe(1); // S's terminal was on show and the new one stays hidden
    await t.closed(created[0]);
    expect(state.closePanel).toBe(1); // the disposed terminal's own close adds nothing

    await t.restart(S2, S, true);
    expect(created[2].shown).toEqual([true]);

    await t.restart('S3', 'S4', true);
    expect(created).toHaveLength(3);
  });

  it('restart keeps a terminal the new id already has instead of creating a second, untracked one', async () => {
    const { t, created } = setup();
    t.open(S, A);
    t.open(S2, A); // Ctrl+` ran on the new id before the queued restart
    await t.restart(S, S2, true);
    expect(created).toHaveLength(2);
    expect(created.map((f) => f.disposed)).toEqual([true, false]);
    expect(created[1].shown.at(-1)).toBe(true);
    expect(t.list()).toEqual([{ sessionId: S2, busy: false }]);
  });

  it('restart without showing closes the panel when the terminal it disposes is the one on show', async () => {
    const { t, state } = setup();
    t.open(S2, A); // another chat's terminal VS Code could fall back to
    t.open(S, A); // shown
    await t.restart(S, 'S3', false); // a second /clear already moved the chat on: this restart must not show
    expect(state.closePanel).toBe(1);
    t.open(S2, A);
    await t.restart(S2, 'S4', false);
    await t.restart('S4', 'S5', false); // S4 is no longer shown
    expect(state.closePanel).toBe(2);
  });

  it('restart to the same id does nothing', async () => {
    const { t, created } = setup();
    t.open(S, A);
    await t.restart(S, S, true);
    expect(created).toHaveLength(1);
    expect(created[0].disposed).toBe(false);
    expect(t.list()).toEqual([{ sessionId: S, busy: false }]);
  });
});
