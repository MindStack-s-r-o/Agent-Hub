import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import nodeFs, { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hub, listItem, stillRunning, type HubDeps } from '../../src/main/hub.js';
import { StateStore } from '../../src/main/state.js';
import { SessionIndex } from '../../src/main/sessionIndex.js';
import { CodexIndex } from '../../src/main/codexIndex.js';
import { createSessions } from '../../src/main/sessions.js';
import type { HelperConn } from '../../src/main/helperServer.js';
import type { MessageAction } from '../../src/main/messages.js';
import type { AgentStatus, LiveStatus, LiveThread } from '../../src/shared/protocol.js';
import { addWorktree, makeRepo } from './repoFixture.js';
import type { MessageLevel, RunningSession, SessionMeta, TerminalInfo } from '../../src/shared/types.js';

const S = '11111111-1111-4111-8111-111111111111';
const S2 = '22222222-2222-4222-8222-222222222222';
const CWD = 'C:\\Repos\\Demo';

type Call = [string, unknown];
let termList: TerminalInfo[]; // what the helper answers to `terminals`
let failCmd: string | undefined; // a helper command that throws
let endChatAnswer: string | undefined; // what the helper answers to `endChat`
let openAnswer: unknown; // what the helper answers to `open`
const conn = () => {
  const c = { windowId: 'w', calls: [] as Call[],
    call: vi.fn(async (cmd: string, args?: unknown, _timeout?: number) => {
      c.calls.push([cmd, args]);
      if (failCmd === cmd) throw new Error(`${cmd} failed`);
      return cmd === 'terminals' ? termList : cmd === 'endChat' ? endChatAnswer : cmd === 'open' ? openAnswer : undefined;
    }), close() {} };
  return c;
};
// The editor commands only: the chat terminal's own helper calls have their tests in 'chat terminal'.
const TERMINAL_CMDS = new Set(['terminal', 'showTerminal', 'closeTerminal', 'closeAllTerminals', 'restartTerminal', 'terminals']);
const editorCalls = () => embedded!.calls.filter((c) => !TERMINAL_CMDS.has(c[0]));
const openedIds = () => editorCalls().filter((c) => c[0] === 'open').map((c) => (c[1] as { sessionId: string }).sessionId);
const run = (pid: number, sessionId: string, cwd: string, status = 'idle', entrypoint: string | null = 'claude-vscode'): RunningSession =>
  ({ pid, sessionId, cwd, entrypoint, status, updatedAt: 0 });

let dir: string;
let state: StateStore;
let embedded: ReturnType<typeof conn> | undefined;
let registry: RunningSession[];
let d: HubDeps & { opened: string[]; notes: string[]; levels: MessageLevel[]; acts: (MessageAction[] | undefined)[]; shown: number; revealed: number; hidden: number; reloaded: number };
let hub: Hub;
let statuses: Record<'claude' | 'codex', AgentStatus>; // what the helper last said; both ready unless a test changes one
let nowMs: number;
let focusedFlag: boolean;
let fileOpens: [string, string, number | undefined][];
let panelShown: boolean | null; // what views.panelVisible answers
let editorFocused: number;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-hub-'));
  state = await StateStore.load(path.join(dir, 'state.json'));
  state.addSession({ sessionId: S, cwd: CWD, origin: 'attached', agent: 'claude' });
  statuses = { claude: { id: 'claude', version: '2.1.0', state: 'ready' }, codex: { id: 'codex', version: '0.1.0', state: 'ready' } };
  embedded = conn();
  termList = []; failCmd = undefined; panelShown = null; editorFocused = 0; endChatAnswer = 'ended'; openAnswer = undefined;
  nowMs = 1000; registry = []; focusedFlag = true;
  const opened: string[] = [], notes: string[] = [], levels: MessageLevel[] = [], acts: (MessageAction[] | undefined)[] = [];
  fileOpens = [];
  d = {
    state,
    index: { meta: async () => null, scanAll: async () => [], running: async () => registry },
    agentStatus: (a) => statuses[a],
    helpers: {
      waitFor: async () => (embedded ?? null) as unknown as HelperConn | null,
      get: () => embedded as unknown as HelperConn | undefined,
    },
    views: {
      show: () => { d.shown++; }, reveal: () => { d.revealed++; }, hide: () => { d.hidden++; }, reload: () => { d.reloaded++; },
      panelVisible: async () => panelShown, focus: () => { editorFocused++; },
    },
    openFolder: async (f) => { opened.push(f); },
    openFile: async (f, file, line) => { fileOpens.push([f, file, line]); },
    hubPids: async () => new Set([10]),
    codexHolder: async () => null, codexLock: () => 'absent',
    ui: { notify: (level, text, actions) => { notes.push(text); levels.push(level); acts.push(actions); }, confirm: async () => 0 },
    now: () => nowMs, embeddedHelperTimeoutMs: 50, focused: () => focusedFlag,
    opened, notes, levels, acts, shown: 0, revealed: 0, hidden: 0, reloaded: 0,
  };
  hub = new Hub(d);
});

const BOTH = 'This chat is open both here and elsewhere. Close it in one of them to avoid conflicting edits.';

describe('chat open in both the hub and VS Code', () => {
  const hubRun = (id = S) => run(10, id, CWD);
  const codeRun = (id = S) => run(99, id, CWD);

  it('warns once while it stays dual-open', async () => {
    registry = [hubRun(), codeRun()];
    await hub.refresh();
    await hub.refresh();
    expect(d.notes).toEqual([BOTH]);
  });

  it('warns again when it becomes dual-open again', async () => {
    registry = [hubRun(), codeRun()];
    await hub.refresh();
    registry = [hubRun()];
    await hub.refresh();
    registry = [hubRun(), codeRun()];
    await hub.refresh();
    expect(d.notes).toEqual([BOTH, BOTH]);
  });

  it('does not warn for a VS Code entry alone or a hub entry with a terminal chat', async () => {
    registry = [codeRun()];
    await hub.refresh();
    registry = [hubRun(), run(98, S, CWD, 'idle', 'cli')];
    await hub.refresh();
    expect(d.notes).toEqual([]);
  });

  it('ignores sessions that are not in the hub state', async () => {
    await hub.detach(S); // detached chats are not adopted again, so S is no longer in the state
    registry = [hubRun(), codeRun()];
    await hub.refresh();
    expect(d.notes).toEqual([]);
  });
});

describe('openInVsCode', () => {
  it('only opens the folder', async () => {
    const before = JSON.stringify(state.state);
    await hub.openInVsCode(S);
    expect(d.opened).toEqual([CWD]);
    expect(editorCalls()).toEqual([]);
    expect(JSON.stringify(state.state)).toBe(before);
  });

  it('throws when VS Code was not found', async () => {
    d.openFolder = null;
    await expect(hub.openInVsCode(S)).rejects.toThrow('VS Code was not found');
  });
});

describe('openFile', () => {
  const isFile = () => true;
  const NO_CODE = 'Opening files needs VS Code. Install it, then restart MindStack Agent Hub.';

  it("opens the file in the chat's folder, spelled as the hub holds it", async () => {
    await hub.openFile(CWD.toLowerCase(), CWD + '\\a.ts', 4, isFile);
    expect(fileOpens).toEqual([[CWD, CWD + '\\a.ts', 4]]);
    expect(d.notes).toEqual([]);
  });

  it('opens links of a chat that is still pending', async () => {
    d.helpers.waitFor = () => new Promise(() => {}); // the new chat never gets past pending
    void hub.newSession('C:\\New');
    await vi.waitFor(async () => expect((await hub.list()).some((i) => i.pendingId)).toBe(true));
    await hub.openFile('C:\\New', 'C:\\New\\a.ts', undefined, isFile);
    expect(fileOpens).toEqual([['C:\\New', 'C:\\New\\a.ts', undefined]]);
  });

  it('refuses a folder the hub holds no chat for', async () => {
    await hub.openFile('C:\\Other', 'C:\\Other\\a.ts', 1, isFile);
    expect(fileOpens).toEqual([]);
    expect(d.notes).toEqual(["Couldn't open a.ts."]);
  });

  it('refuses a missing file and a workspace file', async () => {
    await hub.openFile(CWD, CWD + '\\a.ts', 1, () => false);
    await hub.openFile(CWD, CWD + '\\x.code-workspace', 1, isFile);
    expect(fileOpens).toEqual([]);
    expect(d.notes).toEqual(["Couldn't open a.ts.", "Couldn't open x.code-workspace."]);
  });

  it('says VS Code is needed when it was not found', async () => {
    d.openFile = null;
    await hub.openFile(CWD, CWD + '\\a.ts', 1, isFile);
    expect(d.notes).toEqual([NO_CODE]);
  });

  it('shows the CLI error when VS Code fails', async () => {
    d.openFile = async () => { throw new Error('VS Code CLI -g exited with 1: boom'); };
    await hub.openFile(CWD, CWD + '\\a.ts', 1, isFile);
    expect(d.notes).toEqual(['VS Code CLI -g exited with 1: boom']);
  });

  it('rejects ids that are not UUIDs or not in the hub', async () => {
    await expect(hub.openInVsCode('x')).rejects.toThrow();
    await expect(hub.openInVsCode(S2)).rejects.toThrow();
  });
});

describe('a chat in a worktree', () => {
  const S3 = '33333333-3333-4333-8333-333333333333';
  let r: Awaited<ReturnType<typeof makeRepo>>;
  beforeEach(async () => {
    r = await makeRepo(realpathSync.native(dir)); // long names: the hub opens worktrees by their real path
    await fs.mkdir(path.join(r.repo, 'pkg'));
    state.addSession({ sessionId: S2, cwd: r.repo, origin: 'attached', agent: 'claude' });
    state.addSession({ sessionId: S3, cwd: path.join(r.repo, 'pkg'), origin: 'attached', agent: 'claude' });
    const file = path.join(dir, 'in-worktree.jsonl');
    await fs.writeFile(file, JSON.stringify({ type: 'worktree-state', worktreeSession: { worktreePath: r.wt } }) + '\n');
    d.index.meta = async (id) => (id === S2 || id === S3 ? { file } as SessionMeta : null);
  });
  const main = () => path.join(r.repo, 'src', 'a.ts'), inWt = () => path.join(r.wt, 'src', 'a.ts');
  const only = (p: string) => (q: string) => q === p;

  it('Open in VS Code opens the worktree, and the folder again once the worktree is removed', async () => {
    await hub.openInVsCode(S2);
    await fs.rm(r.entry, { recursive: true });
    await hub.openInVsCode(S2);
    expect(d.opened).toEqual([r.wt, r.repo]);
  });

  it('a relative link resolves in the worktree, even for a file that exists only there', async () => {
    await hub.openFile(r.repo, main(), 3, only(inWt()), { raw: 'src/a.ts', sessionId: S2 });
    expect(fileOpens).toEqual([[r.wt, inWt(), 3]]);
    expect(d.notes).toEqual([]);
  });

  it('finds an older Codex file link in a worktree used by its turn', async () => {
    const codexId = '44444444-4444-4444-8444-444444444444';
    state.addSession({ sessionId: codexId, cwd: r.repo, origin: 'attached', agent: 'codex' });
    const file = path.join(dir, 'codex-rollout.jsonl');
    const relative = 'src/a.ts';
    const turn = 'turn-with-link';
    for (const folder of [r.wt, path.join(r.wt, 'frontend')]) {
      const cwd = `file:///${folder.replaceAll('\\', '/')}`;
      await fs.writeFile(file, [
        { type: 'turn_context', payload: { turn_id: turn, cwd: r.repo } },
        { type: 'event_msg', payload: { type: 'item_completed', turn_id: turn, item: { type: 'CommandExecution', cwd, status: 'completed', exit_code: 0 } } },
        { type: 'event_msg', payload: { type: 'item_completed', turn_id: turn, item: { type: 'AgentMessage', content: '[a.ts](src/a.ts:28)' } } },
        { type: 'turn_context', payload: { turn_id: 'later-turn', cwd: r.repo } },
      ].map((record) => JSON.stringify(record)).join('\n'));
      d.index.meta = async (id) => id === codexId ? { file } as SessionMeta : null;
      const target = path.join(folder, 'src', 'a.ts');

      await hub.openFile(r.repo, main(), 28, only(target), { raw: relative, sessionId: codexId });

      expect(fileOpens.pop()).toEqual([r.wt, target, 28]);
      expect(d.notes).toEqual([]);
    }
  });

  it.each([
    { scenario: 'opens a missing relative link in the worktree on the reply branch', mainExists: false, ambiguous: false },
    { scenario: 'keeps a valid relative link in the main checkout', mainExists: true, ambiguous: false },
    { scenario: 'refuses a missing relative link when two worktrees share the reply branch', mainExists: false, ambiguous: true },
  ])('$scenario when Claude created a worktree from the shell', async ({ mainExists, ambiguous }) => {
    await fs.writeFile(path.join(r.repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await fs.writeFile(path.join(r.entry, 'HEAD'), 'ref: refs/heads/shell-worktree\n');
    if (ambiguous) {
      const other = await addWorktree(r.repo, path.join(dir, 'other-wt'));
      await fs.writeFile(path.join(other, 'HEAD'), 'ref: refs/heads/shell-worktree\n');
    }
    await fs.writeFile(path.join(dir, 'in-worktree.jsonl'), [
      { type: 'user', cwd: r.repo, gitBranch: 'main' },
      { type: 'user', cwd: r.wt, gitBranch: 'shell-worktree' },
      { type: 'assistant', cwd: r.repo, gitBranch: 'shell-worktree', message: { content: [{ type: 'text', text: '[a.ts](src/a.ts#L28-L29)' }] } },
      { type: 'assistant', cwd: r.repo, gitBranch: 'main', message: { content: [{ type: 'text', text: '[a.ts](src/a.ts#L59)' }] } },
    ].map((record) => JSON.stringify(record)).join('\n'));

    await hub.openFile(r.repo, main(), 28, (file) => file === inWt() || (mainExists && file === main()), { raw: 'src/a.ts', sessionId: S2 });

    expect(fileOpens).toEqual(ambiguous ? [] : [[mainExists ? r.repo : r.wt, mainExists ? main() : inWt(), 28]]);
    expect(d.notes).toEqual(ambiguous ? ["Couldn't open a.ts."] : []);
  });

  it('a relative link missing from the worktree is refused, not opened from the main folder', async () => {
    await hub.openFile(r.repo, main(), 3, only(main()), { raw: 'src/a.ts', sessionId: S2 });
    expect(fileOpens).toEqual([]);
    expect(d.notes).toEqual(["Couldn't open a.ts."]);
  });

  it("a relative link written from the main folder into the chat's worktree (.claude/worktrees/<name>/...) opens there", async () => {
    await hub.openFile(r.repo, inWt(), 5, only(inWt()), { raw: '.claude/worktrees/wt/src/a.ts', sessionId: S2 });
    expect(fileOpens).toEqual([[r.wt, inWt(), 5]]);
    expect(d.notes).toEqual([]);
  });

  it("a relative link from the main folder into another worktree is refused", async () => {
    const wt2 = path.join(r.repo, '.claude', 'worktrees', 'wt2');
    await addWorktree(r.repo, wt2);
    const in2 = path.join(wt2, 'src', 'a.ts');
    await hub.openFile(r.repo, in2, 5, only(in2), { raw: '.claude/worktrees/wt2/src/a.ts', sessionId: S2 });
    expect(fileOpens).toEqual([]);
    expect(d.notes).toEqual(["Couldn't open a.ts."]);
  });

  it("a chat in a repository subfolder also finds the link in the worktree's same subfolder", async () => {
    const inSub = path.join(r.wt, 'pkg', 'src', 'a.ts');
    await hub.openFile(path.join(r.repo, 'pkg'), path.join(r.repo, 'pkg', 'src', 'a.ts'), 1, only(inSub), { raw: 'src/a.ts', sessionId: S3 });
    expect(fileOpens).toEqual([[r.wt, inSub, 1]]);
  });

  it('an absolute link opens as written, in the window of the worktree it lies in or else the folder', async () => {
    await hub.openFile(r.repo, main(), 1, () => true, { raw: main().replaceAll('\\', '/'), sessionId: S2 });
    await hub.openFile(r.repo, inWt(), 2, () => true, { raw: inWt() }); // no session needed
    expect(fileOpens).toEqual([[r.repo, main(), 1], [r.wt, inWt(), 2]]);
  });

  it("takes the chat from the patch's session id, else the chat on screen; another repository's worktree is not used", async () => {
    const other = await makeRepo(path.join(realpathSync.native(dir), 'other'));
    const otherFile = path.join(dir, 'other.jsonl');
    await fs.writeFile(otherFile, JSON.stringify({ type: 'worktree-state', worktreeSession: { worktreePath: other.wt } }) + '\n');
    d.index.meta = async (id) => (id === S ? { file: otherFile } as SessionMeta : id === S2 ? { file: path.join(dir, 'in-worktree.jsonl') } as SessionMeta : null);
    await hub.selectSession(S); // on screen: a chat in a worktree of another repository
    await hub.openFile(r.repo, main(), 1, () => true, { raw: 'src/a.ts' });
    await hub.openFile(r.repo, main(), 2, () => true, { raw: 'src/a.ts', sessionId: S2 });
    await hub.openFile(r.repo, main(), 3, () => true, { raw: 'src/a.ts', sessionId: S });
    await hub.selectSession(S2);
    await hub.openFile(r.repo, main(), 4, () => true, { raw: 'src/a.ts' });
    expect(fileOpens).toEqual([[r.repo, main(), 1], [r.wt, inWt(), 2], [r.repo, main(), 3], [r.wt, inWt(), 4]]);
  });

  it('follows a chat that /clear gave a new id, captured with the worktree as its folder', async () => {
    const S4 = '44444444-4444-4444-8444-444444444444';
    state.addSession({ sessionId: S4, cwd: r.wt, origin: 'created', agent: 'claude' });
    d.index.meta = async () => ({ file: path.join(dir, 'in-worktree.jsonl') }) as SessionMeta;
    await hub.openFile(r.repo, main(), 1, () => true, { raw: 'src/a.ts', sessionId: S4 });
    expect(fileOpens).toEqual([[r.wt, inWt(), 1]]);
  });

  it('a folder link that exists only in the worktree does nothing', async () => {
    await fs.mkdir(path.join(r.wt, 'newdir'));
    await hub.openFile(r.repo, path.join(r.repo, 'newdir'), undefined, () => false, { raw: 'newdir/', sessionId: S2 });
    expect(fileOpens).toEqual([]);
    expect(d.notes).toEqual([]);
  });

  it("keeps the extension's resolution without a raw path (older patch) or for a rooted one", async () => {
    await hub.openFile(r.repo, main(), 1, () => true);
    await hub.openFile(r.repo, main(), 2, () => true, { raw: '/home/user/repo/src/a.ts', sessionId: S2 });
    expect(fileOpens).toEqual([[r.repo, main(), 1], [r.repo, main(), 2]]);
  });
});

describe('selectSession', () => {
  it('opens the chat in the embedded view', async () => {
    await hub.selectSession(S);
    expect(d.shown).toBe(1);
    expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S, folder: CWD }]]);
  });

  it('reveals the view only after the chat is open, and also when the open fails', async () => {
    embedded!.call.mockImplementationOnce(async () => { expect(d.revealed).toBe(0); });
    await hub.selectSession(S);
    expect(d.revealed).toBe(1);
    embedded = undefined;
    await expect(hub.newSession(CWD)).rejects.toThrow(/did not connect/);
    expect(d.revealed).toBe(2);
  });

  it('refuses to open a chat running in VS Code, as a warning', async () => {
    registry = [run(99, S, CWD)];
    expect(await hub.selectSession(S)).toBe('refused');
    expect(editorCalls()).toEqual([]);
    expect(d.notes).toEqual(['This chat is open elsewhere. Close it there, then select it again.']);
    expect(d.levels).toEqual(['warning']);
  });

  it('warns for a chat running outside an editor and still opens it', async () => {
    registry = [run(99, S, CWD, 'idle', 'cli')];
    expect(await hub.selectSession(S)).toBe('opened');
    expect(d.notes).toEqual(['This chat is also running elsewhere; opening it here too may conflict.']);
    expect(d.levels).toEqual(['warning']);
    expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S, folder: CWD }]]);
  });

  it('does not warn for a chat running in the hub', async () => {
    registry = [run(10, S, CWD)];
    await hub.selectSession(S);
    expect(d.notes).toEqual([]);
    expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S, folder: CWD }]]);
  });

  it('skips the slow process listing for a chat that is not running, and asks about the registry it read', async () => {
    const asked: RunningSession[][] = [];
    d.hubPids = async (r) => { asked.push(r); return new Set([10]); };
    registry = [run(10, S2, CWD)];
    await hub.selectSession(S);
    expect(asked).toEqual([]);
    registry = [run(10, S, CWD)];
    await hub.selectSession(S);
    expect(asked).toEqual([registry]);
  });

  it('unarchives an archived chat before opening it', async () => {
    await hub.setArchived(S, true);
    let archivedAtOpen: boolean | undefined;
    embedded!.call.mockImplementationOnce(async () => { archivedAtOpen = state.state.sessions[0]!.archived; });
    await hub.selectSession(S);
    expect(archivedAtOpen).toBe(false);
    expect((await hub.list())[0]).toMatchObject({ sessionId: S, archived: false });
  });

  it('leaves an archived chat archived when the open is refused (open in VS Code)', async () => {
    await hub.setArchived(S, true);
    registry = [run(99, S, CWD)];
    await hub.selectSession(S);
    expect(state.state.sessions[0]!.archived).toBe(true);
    expect(editorCalls()).toEqual([]);
  });

  it('uses the cwd from state, and fails when the embedded helper never connects', async () => {
    embedded = undefined;
    await expect(hub.selectSession(S)).rejects.toThrow(/did not connect/);
    expect(d.shown).toBe(1);
  });
});

describe('after Reload editor', () => {
  const S3 = '33333333-3333-4333-8333-333333333333';

  it('reopens every chat that was running, the one on screen last, without flags', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    state.addSession({ sessionId: S3, cwd: CWD, origin: 'attached', agent: 'claude' }); // not running: stays stopped
    registry = [run(10, S, CWD, 'busy'), run(10, S2, CWD)]; await hub.refresh();
    await hub.selectSession(S);
    await hub.reloadEditor();
    registry = []; await hub.refresh(); // the reload killed them
    embedded!.calls.length = 0;
    await hub.reopenShowing(); // the editor's helper reconnected
    expect(openedIds()).toEqual([S2, S]);
    expect(state.state.lastShown).toBe(S);
    expect(state.state.sessions.some((s) => s.attention)).toBe(false);
  });

  it('a later helper restart without a reload reopens only the shown chat again', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    registry = [run(10, S, CWD), run(10, S2, CWD)]; await hub.refresh();
    await hub.selectSession(S);
    await hub.reloadEditor();
    await hub.reopenShowing();
    embedded!.calls.length = 0;
    await hub.reopenShowing();
    expect(openedIds()).toEqual([S]);
  });
});

describe('the one embedded view', () => {
  it('re-opens the showing chat only when a hello replaces an earlier one', async () => {
    const helpers = new EventEmitter(); // wired as main.ts wires the HelperServer
    helpers.on('hello', (_c, replaced: boolean) => { if (replaced) void hub.reopenShowing(); });
    await hub.selectSession(S);
    embedded!.calls.length = 0;
    helpers.emit('hello', embedded, false);
    await new Promise((r) => setTimeout(r, 10));
    expect(editorCalls()).toEqual([]);
    helpers.emit('hello', embedded, true);
    await new Promise((r) => setTimeout(r, 10));
    expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S, folder: CWD }]]);
  });

  it('re-opens nothing when no chat was ever selected', async () => {
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([]);
  });

  it('does nothing when the showing chat was detached meanwhile', async () => {
    await hub.selectSession(S);
    await hub.detach(S);
    embedded!.calls.length = 0;
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([]);
  });

  it('does nothing when the showing chat was archived meanwhile', async () => {
    await hub.selectSession(S);
    await hub.setArchived(S, true);
    embedded!.calls.length = 0;
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([]);
    expect(state.state.sessions[0]!.archived).toBe(true);
  });

  it('shows the notice on strayPanel, as info', () => {
    hub.strayPanel();
    expect(d.notes).toEqual(["Start new chats from the hub's New session; this one has no project folder."]);
    expect(d.levels).toEqual(['info']);
  });
});

describe('newSession and refresh', () => {
  it('binds the new hub chat from the registry and drops the pending item', async () => {
    const id = await hub.newSession('C:\\Repos\\Demo');
    expect(editorCalls()).toEqual([['new', { agent: 'claude', folder: CWD, pendingId: expect.any(String) }]]);
    expect((await hub.list()).filter((i) => i.pendingId === id)).toHaveLength(1);
    registry = [run(10, S2, 'c:\\repos\\demo')];
    const changed = vi.fn(); hub.on('changed', changed);
    await hub.refresh();
    expect(state.state.sessions).toContainEqual(expect.objectContaining({ sessionId: S2, origin: 'created', agent: 'claude' }));
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
    expect(changed).toHaveBeenCalled();
  });

  it('drops the pending item when the helper does not connect', async () => {
    embedded = undefined;
    await expect(hub.newSession(CWD)).rejects.toThrow();
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
  });

  it('adopts a hub chat that has no pending item', async () => {
    registry = [run(10, S2, CWD)];
    await hub.refresh();
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S, S2]);
  });

  it('neither adopts nor binds a `claude -p` run in a hub terminal (entrypoint sdk-cli)', async () => {
    await hub.newSession(CWD);
    registry = [run(10, S2, CWD, 'busy', 'sdk-cli')];
    await hub.refresh();
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S]);
    expect((await hub.list()).some((i) => i.pendingId)).toBe(true);
  });

  it('falls back to the newest claude-vscode jsonl when the registry misses', async () => {
    await hub.newSession(CWD);
    nowMs += 31_000;
    d.index.scanAll = async () => [{ sessionId: S2, file: '', cwd: CWD, title: null, entrypoint: 'claude-vscode', lastActivity: 2000, apiError: false, agent: 'claude' }];
    await hub.refresh();
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S, S2]);
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
  });

  it('does not scan all sessions when nothing is pending', async () => {
    const scan = vi.spyOn(d.index, 'scanAll');
    await hub.refresh();
    expect(scan).not.toHaveBeenCalled();
  });
});

describe('Codex while the helper says it cannot start', () => {
  it('newSession and attach refuse Codex while it is missing or failed', async () => {
    const reasons = { missing: 'Codex is not part of this build', failed: 'Codex could not start: spawn EPERM' } as const;
    for (const state of ['missing', 'failed'] as const) {
      statuses.codex = { id: 'codex', version: null, state, ...(state === 'failed' ? { error: 'spawn EPERM' } : {}) };
      await expect(hub.newSession(CWD, 'codex')).rejects.toThrow(reasons[state]);
      await expect(hub.attach([{ sessionId: S2, cwd: CWD, agent: 'codex' }])).rejects.toThrow(reasons[state]);
    }
    expect(editorCalls()).toEqual([]);
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S]);
  });

  it('starts a Codex chat while Codex is starting, and a Claude chat is unaffected by Codex failing', async () => {
    statuses.codex = { id: 'codex', version: null, state: 'starting' };
    await hub.newSession(CWD, 'codex');
    statuses.codex = { id: 'codex', version: null, state: 'failed', error: 'x' };
    await hub.newSession(CWD, 'claude');
    expect(editorCalls().map((c) => (c[1] as { agent: string }).agent)).toEqual(['codex', 'claude']);
  });
});

describe('attach, archive, detach, list, busy', () => {
  it('attaches validated sessions', async () => {
    await hub.attach([{ sessionId: S2, cwd: CWD, agent: 'claude' }]);
    expect(state.state.sessions[1]).toMatchObject({ sessionId: S2, origin: 'attached', agent: 'claude' });
    await expect(hub.attach([{ sessionId: 'nope', cwd: CWD, agent: 'claude' }])).rejects.toThrow();
    statuses.codex = { id: 'codex', version: null, state: 'missing' };
    await expect(hub.attach([{ sessionId: S2, cwd: CWD, agent: 'codex' }])).rejects.toThrow('Codex is not part of this build');
  });

  it('archives (keeping the item) and detaches', async () => {
    await hub.setArchived(S, true);
    expect((await hub.list())[0]).toMatchObject({ sessionId: S, archived: true, workspaceName: 'Demo' });
    await hub.detach(S);
    expect(await hub.list()).toEqual([]);
  });

  it('reports busy chats from the registry, hub pids only for busySessions', async () => {
    registry = [run(10, S, CWD, 'busy'), run(99, S2, CWD, 'busy')];
    await hub.refresh();
    expect((await hub.list())[0]!.state).toBe('working');
    expect(await hub.busySessions()).toEqual([S]);
  });

  it('leaves a busy `claude` or `claude -p` run in a hub terminal (entrypoint cli, sdk-cli) out of busySessions', async () => {
    registry = [run(10, S, CWD, 'busy', 'cli'), run(11, S2, CWD, 'busy'), run(12, '33333333-3333-4333-8333-333333333333', CWD, 'busy', 'sdk-cli')];
    d.hubPids = async () => new Set([10, 11, 12]);
    expect(await hub.busySessions()).toEqual([S2]);
  });

  it('counts a busy hub chat that is no longer listed (detached), so Quit still asks', async () => {
    registry = [run(10, S, CWD, 'busy')];
    state.remove(S);
    expect(await hub.busySessions()).toEqual([S]);
  });
});

describe('chat state', () => {
  const st = async () => Object.fromEntries((await hub.list()).map((i) => [i.sessionId, i.state]));

  it('derives the state from hub registry entries and the transcript', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    await hub.selectSession(S); // shown and focused: its end of work raises no attention flag here
    registry = [run(10, S, CWD, 'busy'), run(99, S2, CWD, 'busy')]; // S2 runs outside the hub
    await hub.refresh();
    expect(await st()).toEqual({ [S]: 'working', [S2]: 'stopped' });
    registry = [run(10, S, CWD, 'waiting')]; await hub.refresh();
    expect((await st())[S]).toBe('interaction');
    registry = [run(10, S, CWD, 'idle')]; await hub.refresh();
    expect((await st())[S]).toBe('idle');
    d.index.meta = async (id) => (id === S2 ? { apiError: true } as SessionMeta : null);
    expect((await st())[S2]).toBe('error');
  });

  it('lets WORKING and waiting win over ERROR', async () => {
    d.index.meta = async () => ({ apiError: true }) as SessionMeta;
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    expect((await st())[S]).toBe('working');
    registry = [run(10, S, CWD, 'waiting')]; await hub.refresh();
    expect((await st())[S]).toBe('interaction');
    registry = [run(10, S, CWD, 'idle')]; await hub.refresh();
    expect((await st())[S]).toBe('error');
  });

  it('isLive follows the last capture only', async () => {
    registry = [run(10, S, CWD)];
    expect(hub.isLive(S)).toBe(false);
    await hub.refresh();
    expect(hub.isLive(S)).toBe(true);
    registry = []; await hub.refresh();
    expect(hub.isLive(S)).toBe(false);
  });
});

describe('attention', () => {
  const s0 = () => state.state.sessions[0]!;
  const workThenIdle = async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    registry = [run(10, S, CWD, 'idle')]; await hub.refresh();
  };

  it('flags a chat that stops working while another chat is shown', async () => {
    await workThenIdle();
    expect(s0().attention).toBe(true);
    expect((await hub.list())[0]!.state).toBe('interaction');
  });

  it('lets ERROR win over the flag', async () => {
    await workThenIdle();
    d.index.meta = async () => ({ apiError: true }) as SessionMeta;
    expect((await hub.list())[0]!.state).toBe('error');
  });

  it('does not flag the shown chat while the window is focused, but does when it is not', async () => {
    await hub.selectSession(S);
    await workThenIdle();
    expect(s0().attention).toBeFalsy();
    focusedFlag = false;
    await workThenIdle();
    expect(s0().attention).toBe(true);
    focusedFlag = true;
    await hub.onWindowFocus();
    expect(s0().attention).toBe(false);
  });

  it('selecting a chat clears its flag and records lastShown', async () => {
    state.update(S, { attention: true });
    await hub.selectSession(S);
    expect(s0().attention).toBe(false);
    expect(state.state.lastShown).toBe(S);
  });

  it('does not flag a busy chat the user stops', async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    await hub.close(S);
    registry = []; await hub.refresh();
    expect(s0().attention).toBeFalsy();
  });

  it('does not flag busy chats a reload stops', async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    await hub.reloadEditor();
    registry = []; await hub.refresh();
    expect(s0().attention).toBeFalsy();
  });

  it('a chat reopened after a reload is flagged again when it later finishes unseen', async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    await hub.reloadEditor(); // its refresh still sees the old process: S stays in the stopping set
    await hub.refresh();
    await hub.selectSession(S); // e.g. reopenShowing after the reload: a new process, never seen absent
    focusedFlag = false;
    await workThenIdle();
    expect(s0().attention).toBe(true);
  });

  it('persists open and working from each capture', async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    expect(s0()).toMatchObject({ open: true, working: true });
    registry = []; await hub.refresh();
    expect(s0()).toMatchObject({ open: false, working: false });
  });
});

describe('quit and restore', () => {
  const sess = (id: string) => state.state.sessions.find((s) => s.sessionId === id)!;

  it('restores open chats, lastShown last, flags the ones that were working, and leaves archived ones archived and stopped', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    state.update(S2, { open: true });
    state.update(S, { open: true, working: true, archived: true });
    state.state.lastShown = S2;
    state.state.sessions.reverse(); // S2 first in state: lastShown must still open last
    const p = hub.restore();
    registry = []; await hub.refresh(); // the first capture sees nothing live yet
    expect(sess(S2).open).toBe(true);
    await p;
    expect(openedIds()).toEqual([S2]);
    expect(sess(S)).toMatchObject({ attention: true, archived: true, open: false });
    expect(sess(S2).attention).toBeFalsy();
  });

  it('restore leaves a Codex chat stopped, silently, when the helper connects and reports Codex failed; Claude chats still reopen', async () => {
    const S3 = '33333333-3333-4333-8333-333333333333';
    state.addSession({ sessionId: S3, cwd: CWD, origin: 'created', agent: 'codex' });
    state.update(S, { open: true });
    state.update(S3, { open: true });
    state.state.lastShown = S; // so the Codex chat reopens first, before any connection
    statuses.codex = { id: 'codex', version: null, state: 'starting' }; // restore runs before the first hello
    d.helpers.waitFor = async () => { statuses.codex = { id: 'codex', version: null, state: 'failed', error: 'x' }; return embedded as unknown as HelperConn; };
    await hub.restore();
    expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S, folder: CWD }]]);
    expect(state.state.sessions.find((s) => s.sessionId === S3)).toMatchObject({ open: false });
    expect(d.notes).toEqual([]);
  });

  it('restores nothing when no chat was open', async () => {
    await hub.restore();
    expect(editorCalls()).toEqual([]);
  });

  it('skips a chat that is now open in VS Code', async () => {
    state.update(S, { open: true });
    registry = [run(99, S, CWD, 'idle', 'claude-vscode')];
    await hub.restore();
    expect(editorCalls()).toEqual([]);
    expect(sess(S).open).toBe(false);
  });

  it('a chat that fails to reopen loses open and the error is shown', async () => {
    state.update(S, { open: true });
    embedded!.call.mockRejectedValueOnce(new Error('boom'));
    await hub.restore();
    expect(sess(S).open).toBe(false);
    expect(d.notes).toContain('boom');
    expect(d.levels.at(-1)).toBe('error');
  });

  it('freeze also stops a capture already in flight from saving', async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    d.index.running = async () => { await gate; return []; }; // the editor tree dies while this capture waits
    const inFlight = hub.refresh();
    await hub.freeze([S]);
    release(); await inFlight;
    const onDisk = (await StateStore.load(path.join(dir, 'state.json'))).state.sessions[0]!;
    expect(onDisk).toMatchObject({ open: true, attention: true });
  });

  it('a user click during restore wins: the editor ends on the clicked chat', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    state.update(S, { open: true });
    state.update(S2, { open: true });
    state.state.lastShown = S2;
    const p = hub.restore(); // reopens S, then S2
    const click = hub.selectSession(S); // queued behind reopen(S), before reopen(S2)
    await Promise.all([p, click]);
    expect(openedIds().at(-1)).toBe(S);
    expect(state.state.lastShown).toBe(S);
  });

  it('a new chat started during restore is not covered: the remaining chats stay stopped', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    state.update(S, { open: true });
    state.update(S2, { open: true });
    const p = hub.restore(); // reopens S, then S2
    const created = hub.newSession(CWD); // queued behind reopen(S), before reopen(S2)
    await Promise.all([p, created]);
    expect(openedIds()).toEqual([S]);
    expect(editorCalls().at(-1)![0]).toBe('new');
    expect(sess(S2).open).toBe(false);
  });

  it('freeze flags the busy chats and stops captures from writing', async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    await hub.freeze([S]);
    registry = []; await hub.refresh();
    expect(sess(S)).toMatchObject({ open: true, working: true, attention: true });
  });
});

describe('close', () => {
  it('reveals the chat it runs in the hub editor, then closes the active panel', async () => {
    registry = [run(10, S, CWD)];
    expect(await hub.close(S)).toBe('closed');
    expect(editorCalls()).toEqual([['close', { agent: 'claude', sessionId: S, folder: CWD }]]);
    expect(d.revealed).toBe(1);
  });

  it('hides the editor when nothing is on screen after the stop, not when another chat still is', async () => {
    registry = [run(10, S, CWD), run(10, S2, CWD)];
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    await hub.selectSession(S);
    await hub.close(S2); // a chat in the background: S stays on screen
    expect(d.hidden).toBe(0);
    await hub.close(S); // the chat on screen: VS Code would put S2 forward, the hub shows its own panel instead
    expect(d.hidden).toBe(1);
    expect(hub.view().showing).toEqual({});
  });

  it('does nothing for a chat that does not run in the hub', async () => {
    expect(await hub.close(S)).toBe('none');
    registry = [run(99, S, CWD)];
    expect(await hub.close(S)).toBe('none');
    expect(editorCalls()).toEqual([]);
    await expect(hub.close(S2)).rejects.toThrow('Unknown session');
  });

  it('asks before closing a busy chat, and Cancel leaves it open', async () => {
    registry = [run(10, S, CWD, 'busy')];
    const confirm = vi.fn(async () => 1);
    d.ui.confirm = confirm;
    expect(await hub.close(S)).toBe('cancelled');
    expect(confirm).toHaveBeenCalledWith('This chat is still working. Stopping it ends what it is doing.', ['Stop', 'Cancel']);
    expect(editorCalls()).toEqual([]);
    confirm.mockResolvedValueOnce(0);
    expect(await hub.close(S)).toBe('closed');
    expect(editorCalls().map((c) => c[0])).toEqual(['close']);
  });

  it('does not ask for an idle chat', async () => {
    registry = [run(10, S, CWD)];
    const confirm = vi.fn(async () => 1);
    d.ui.confirm = confirm;
    await hub.close(S);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('forgets the showing chat so a reload does not reopen it, but keeps another one', async () => {
    registry = [run(10, S, CWD), run(10, S2, CWD)];
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    await hub.selectSession(S);
    await hub.close(S);
    embedded!.calls.length = 0;
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([]);
    await hub.selectSession(S2);
    await hub.close(S);
    embedded!.calls.length = 0;
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S2, folder: CWD }]]);
  });

  it('queues behind other editor commands', async () => {
    registry = [run(10, S, CWD)];
    embedded!.call.mockImplementation(async (c: string, a?: unknown) => { await new Promise((r) => setTimeout(r, 10)); embedded!.calls.push([c, a]); });
    await Promise.all([hub.newSession('E:/Third'), hub.close(S)]);
    expect(editorCalls().map((c) => c[0])).toEqual(['new', 'close']);
  });

  it('detach closes a chat running in the hub first; Cancel aborts the detach', async () => {
    registry = [run(10, S, CWD, 'busy')];
    d.ui.confirm = async () => 1;
    await hub.detach(S);
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S]);
    expect(editorCalls()).toEqual([]);
    d.ui.confirm = async () => 0;
    await hub.detach(S);
    expect(state.state.sessions).toEqual([]);
    expect(editorCalls().map((c) => c[0])).toEqual(['close']);
  });

  it('detach that the user already confirmed stops a busy chat without a second question', async () => {
    registry = [run(10, S, CWD, 'busy')];
    const confirm = vi.fn(async () => 1);
    d.ui.confirm = confirm;
    await hub.detach(S, true);
    expect(confirm).not.toHaveBeenCalled();
    expect(state.state.sessions).toEqual([]);
    expect(editorCalls().map((c) => c[0])).toEqual(['close']);
  });

  it('detach of a chat that is not running only detaches', async () => {
    await hub.detach(S);
    expect(state.state.sessions).toEqual([]);
    expect(editorCalls()).toEqual([]);
  });
});

it('opening and starting chats run in click order across folders', async () => {
  state.addSession({ sessionId: S2, cwd: 'D:/Other', origin: 'attached', agent: 'claude' });
  let n = 0;
  embedded!.call.mockImplementation(async (c: string, a?: unknown) => {
    await new Promise((r) => setTimeout(r, n++ === 0 ? 30 : 1)); embedded!.calls.push([c, a]);
  });
  const first = hub.selectSession(S);
  await vi.waitFor(() => expect(embedded!.call).toHaveBeenCalled()); // S is already opening when the next clicks come
  await Promise.all([first, hub.selectSession(S2), hub.newSession('E:/Third')]);
  expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S, folder: CWD }], ['new', { agent: 'claude', folder: 'E:/Third', pendingId: expect.any(String) }]]);
});

describe('a click that a later click replaced', () => {
  it('is refused without opening anything (the last click wins, the earlier chat does not flash)', async () => {
    state.addSession({ sessionId: S2, cwd: 'D:/Other', origin: 'attached', agent: 'claude' });
    const [a, b] = await Promise.all([hub.selectSession(S), hub.selectSession(S2)]);
    expect([a, b]).toEqual(['refused', 'opened']);
    expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S2, folder: 'D:/Other' }]]);
    expect(hub.view().opening).toBeNull();
  });
});

describe('New Session feedback', () => {
  it('shows the pending row and the opening mark at once, while the editor queue is busy', async () => {
    let release!: () => void;
    embedded!.call.mockImplementationOnce(async () => { await new Promise<void>((r) => { release = r; }); });
    const busy = hub.selectSession(S); // holds the editor queue
    await vi.waitFor(() => expect(embedded!.call).toHaveBeenCalled());
    const changed = vi.fn(); hub.on('changed', changed);
    const created = hub.newSession('E:/Third');
    const pending = (await hub.list()).find((i) => i.pendingId);
    expect(pending).toMatchObject({ cwd: 'E:/Third', title: 'New chat' });
    expect(hub.view().opening).toBe(pending!.pendingId);
    expect(changed).toHaveBeenCalled();
    expect(editorCalls()).toEqual([]); // the editor has not been asked yet
    release(); await busy;
    expect(await created).toBe(pending!.pendingId);
    expect(hub.view().opening).toBeNull();
  });

  it('a failed start takes the row away again', async () => {
    embedded = undefined;
    const created = hub.newSession('E:/Third');
    expect((await hub.list()).some((i) => i.pendingId)).toBe(true);
    await expect(created).rejects.toThrow(/did not connect/);
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
    expect(hub.view().opening).toBeNull();
  });

  it('lists the folders of pending chats', async () => {
    void hub.newSession('E:/Third');
    expect(hub.pendingChats()).toEqual([{ folder: 'E:/Third', requestedAt: expect.any(Number) }]);
  });

  it('a new chat is a Claude chat: its pending row says so', async () => {
    void hub.newSession('E:/Third', 'claude');
    expect((await hub.list()).find((i) => i.pendingId)).toMatchObject({ agent: 'claude' });
  });

  it('refuses an agent that cannot start, without a row or an editor call', async () => {
    statuses.codex = { id: 'codex', version: null, state: 'missing' };
    await expect(hub.newSession('E:/Third', 'codex')).rejects.toThrow('Codex is not part of this build');
    await expect(hub.newSession('E:/Third', 'gpt' as never)).rejects.toThrow('Unknown agent');
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
    expect(hub.view().opening).toBeNull();
    expect(editorCalls()).toEqual([]);
  });
});

describe('closeFiles', () => {
  it('asks the helper to close the editors beside the chats', async () => {
    await hub.closeFiles();
    expect(editorCalls()).toEqual([['closeFiles', undefined]]);
  });

  it('does nothing without a helper connection', async () => {
    embedded = undefined;
    await expect(hub.closeFiles()).resolves.toBeUndefined();
  });
});

describe('reloadEditor', () => {
  it('reloads the editor at once when no chat is busy', async () => {
    registry = [run(10, S, CWD)];
    const confirm = vi.fn(async () => 1);
    d.ui.confirm = confirm;
    expect(await hub.reloadEditor()).toBe('reloaded');
    expect(d.reloaded).toBe(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('asks before reloading over busy chats, and Cancel keeps the editor', async () => {
    registry = [run(10, S, CWD, 'busy'), run(10, S2, CWD, 'busy')];
    const confirm = vi.fn(async () => 1);
    d.ui.confirm = confirm;
    expect(await hub.reloadEditor()).toBe('cancelled');
    expect(confirm).toHaveBeenCalledWith('2 chats are still working. Reloading the editor stops them.', ['Reload', 'Cancel']);
    expect(d.reloaded).toBe(0);
    confirm.mockResolvedValueOnce(0);
    expect(await hub.reloadEditor()).toBe('reloaded');
    expect(d.reloaded).toBe(1);
  });

  it('uses the singular for one busy chat', async () => {
    registry = [run(10, S, CWD, 'busy')];
    const confirm = vi.fn(async () => 1);
    d.ui.confirm = confirm;
    await hub.reloadEditor();
    expect(confirm).toHaveBeenCalledWith('1 chat is still working. Reloading the editor stops it.', ['Reload', 'Cancel']);
  });

  describe('with terminals', () => {
    const TEXT = '1 chat is still working and 1 terminal is running a command. Reloading the editor stops them.';

    it('asks with chats and terminals, then closes every terminal before reloading', async () => {
      registry = [run(10, S, CWD, 'busy')];
      termList = [{ sessionId: S, busy: true }, { sessionId: S2, busy: false }];
      const confirm = vi.fn(async () => 0);
      d.ui.confirm = confirm;
      const order: string[] = [];
      embedded!.call.mockImplementation(async (cmd: string) => { if (cmd === 'closeAllTerminals') order.push(cmd); return cmd === 'terminals' ? termList : undefined; });
      d.views.reload = () => { order.push('reload'); };
      expect(await hub.reloadEditor()).toBe('reloaded');
      expect(confirm).toHaveBeenCalledWith(TEXT, ['Reload', 'Cancel']);
      expect(order).toEqual(['closeAllTerminals', 'reload']);
    });

    it('asks about terminals alone, and Cancel closes nothing', async () => {
      termList = [{ sessionId: S, busy: true }];
      const confirm = vi.fn(async () => 1);
      d.ui.confirm = confirm;
      expect(await hub.reloadEditor()).toBe('cancelled');
      expect(confirm).toHaveBeenCalledWith('1 terminal is running a command. Reloading the editor stops it.', ['Reload', 'Cancel']);
      expect(embedded!.calls.map((c) => c[0])).toEqual(['terminals']);
    });

    it('forgets the hidden panels, and goes ahead when the terminals cannot be asked or closed', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      (hub as unknown as { panelHidden: Set<string> }).panelHidden.add(S);
      registry = [run(10, S, CWD, 'busy')];
      const confirm = vi.fn(async () => 0);
      d.ui.confirm = confirm;
      failCmd = 'terminals';
      expect(await hub.reloadEditor()).toBe('reloaded');
      expect(confirm).toHaveBeenCalledWith('1 chat is still working. Reloading the editor stops it.', ['Reload', 'Cancel']);
      failCmd = 'closeAllTerminals';
      expect(await hub.reloadEditor()).toBe('reloaded');
      expect(d.reloaded).toBe(2);
      expect(warn).toHaveBeenCalled();
      expect((hub as unknown as { panelHidden: Set<string> }).panelHidden.size).toBe(0);
      warn.mockRestore();
    });
  });

  it('waits for an open in flight before reloading', async () => {
    let release!: () => void;
    embedded!.call.mockImplementationOnce(async () => { await new Promise<void>((r) => { release = r; }); });
    const opening = hub.selectSession(S);
    await vi.waitFor(() => expect(embedded!.call).toHaveBeenCalled());
    const reloading = hub.reloadEditor();
    await new Promise((r) => setTimeout(r, 10));
    expect(d.reloaded).toBe(0);
    release();
    await Promise.all([opening, reloading]);
    expect(d.reloaded).toBe(1);
  });
});

describe('what reopenShowing re-opens', () => {
  it('is not set by an open that was refused or failed', async () => {
    registry = [run(99, S, CWD)];
    await hub.selectSession(S); // refused: the chat is open in VS Code
    registry = [];
    embedded = undefined;
    await expect(hub.selectSession(S)).rejects.toThrow();
    embedded = conn();
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([]);
  });

  it('follows a new chat once the registry gives it an id; nothing while it is only pending', async () => {
    await hub.newSession(CWD);
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([['new', { agent: 'claude', folder: CWD, pendingId: expect.any(String) }]]);
    registry = [run(10, S2, CWD)];
    await hub.refresh();
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([['new', { agent: 'claude', folder: CWD, pendingId: expect.any(String) }], ['open', { agent: 'claude', sessionId: S2, folder: CWD }]]);
  });

  it('a new chat replaces the previously selected one as the showing chat', async () => {
    await hub.selectSession(S);
    await hub.newSession(CWD);
    embedded!.calls.length = 0;
    await hub.reopenShowing();
    expect(editorCalls()).toEqual([]);
  });
});

describe('refresh capture limits', () => {
  it('scans jsonl only after the grace, at most once per 30 s', async () => {
    await hub.newSession(CWD);
    const scan = vi.spyOn(d.index, 'scanAll');
    nowMs += 10_000; await hub.refresh();
    expect(scan).not.toHaveBeenCalled();
    nowMs += 21_000; await hub.refresh();
    expect(scan).toHaveBeenCalledTimes(1);
    nowMs += 5_000; await hub.refresh();
    expect(scan).toHaveBeenCalledTimes(1);
    nowMs += 30_000; await hub.refresh();
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('never runs two refreshes at once', async () => {
    let active = 0, max = 0, runs = 0;
    d.index.running = async () => { runs++; max = Math.max(max, ++active); await new Promise((r) => setTimeout(r, 10)); active--; return []; };
    await Promise.all([hub.refresh(), hub.refresh(), hub.refresh()]);
    expect(max).toBe(1);
    expect(runs).toBe(2); // the in-flight run plus one trailing run for the later events
  });

  it('does not adopt a chat the registry shows in a normal VS Code', async () => {
    await hub.newSession(CWD);
    registry = [run(99, S2, CWD)];
    nowMs += 31_000;
    d.index.scanAll = async () => [{ sessionId: S2, file: '', cwd: CWD, title: null, entrypoint: 'claude-vscode', lastActivity: 5000, apiError: false, agent: 'claude' }];
    await hub.refresh();
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S]);
  });

  it('expires a pending chat that never got a session', async () => {
    await hub.newSession(CWD);
    nowMs += 11 * 60_000;
    await hub.refresh();
    expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
  });

  it('a detached chat that is still running is not re-adopted until attached again', async () => {
    registry = [run(10, S, CWD)];
    await hub.detach(S);
    await hub.refresh();
    expect(state.state.sessions).toEqual([]);
    await hub.attach([{ sessionId: S, cwd: CWD, agent: 'claude' }]);
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S]);
  });
});

async function hashDir(root: string): Promise<string> {
  const h = createHash('sha256');
  for (const e of (await fs.readdir(root, { recursive: true, withFileTypes: true })).sort((a, b) => (a.parentPath + a.name).localeCompare(b.parentPath + b.name))) {
    h.update(path.join(e.parentPath, e.name));
    if (e.isFile()) h.update(await fs.readFile(path.join(e.parentPath, e.name)));
  }
  return h.digest('hex');
}

it('never writes under the Claude dir', async () => {
  const fix = path.resolve('test/fixtures');
  const before = await hashDir(fix);
  const real = new Hub({ ...d, index: createSessions(new SessionIndex(fix), new CodexIndex(path.join(fix, 'codex'))) });
  registry = [];
  await real.attach([{ sessionId: S2, cwd: 'c:\\Repos\\demo', agent: 'claude' }]);
  await real.newSession(CWD);
  await real.refresh();
  await real.list();
  await real.selectSession(S);
  await real.openInVsCode(S);
  await real.setArchived(S, true);
  await real.detach(S);
  expect(await hashDir(fix)).toBe(before);
});

describe('waiting for the editor', () => {
  it('a click before the editor is up says nothing (progress is the row and the panel now)', async () => {
    let up!: () => void; const gate = new Promise<void>((r) => { up = r; });
    d.helpers.waitFor = async () => { await gate; return embedded as unknown as HelperConn; };
    const p = hub.selectSession(S);
    await new Promise((r) => setTimeout(r, 10));
    expect(d.notes).toEqual([]);
    expect(hub.view().opening).toBe(S);
    up(); await p;
    expect(d.notes).toEqual([]);
  });

  it('says nothing when the editor is already connected', async () => {
    await hub.selectSession(S);
    expect(d.notes).toEqual([]);
  });
});

describe('what is on screen and what is opening', () => {
  it('opening follows the last click and ends when it settles', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    embedded!.call.mockImplementationOnce(async () => { await gate; });
    const a = hub.selectSession(S); const b = hub.selectSession(S2);
    expect(hub.view().opening).toBe(S2);
    release(); await a; await b;
    expect(hub.view()).toEqual({ showing: { sessionId: S2 }, opening: null, stopping: [] });
  });

  it('opening stays set until the last of several clicks settles, even the same chat twice', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    embedded!.call.mockImplementationOnce(async () => { await gate; });
    const a = hub.selectSession(S); const b = hub.selectSession(S2); const c = hub.selectSession(S);
    release(); await a;
    expect(hub.view().opening).toBe(S);
    await Promise.all([b, c]);
    expect(hub.view()).toEqual({ showing: { sessionId: S }, opening: null, stopping: [] });
  });

  it('opening ends when the open fails', async () => {
    embedded = undefined;
    const p = hub.selectSession(S);
    expect(hub.view().opening).toBe(S);
    await expect(p).rejects.toThrow(/did not connect/);
    expect(hub.view().opening).toBeNull();
  });
});

describe('live, a new chat opening and a stop running', () => {
  it('a chat is live when it runs in the hub; a saved attention flag alone is not live', async () => {
    registry = [run(10, S, CWD)];
    await hub.refresh();
    expect((await hub.list())[0]).toMatchObject({ sessionId: S, live: true });
    registry = [];
    await hub.refresh();
    state.update(S, { attention: true });
    expect((await hub.list())[0]).toMatchObject({ sessionId: S, state: 'interaction', live: false });
  });

  it('opening is the pending id of a new chat while newSession runs, and ends when it settles', async () => {
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    embedded!.call.mockImplementationOnce(async () => { await gate; });
    const p = hub.newSession('C:/New');
    await vi.waitFor(() => expect(hub.view().opening).not.toBeNull());
    expect((await hub.list()).find((i) => i.pendingId)!.pendingId).toBe(hub.view().opening);
    release(); const id = await p;
    expect(hub.view()).toEqual({ showing: { pendingId: id }, opening: null, stopping: [] });
    await hub.selectSession(S); // another chat on screen: the pending row is not opening
    expect(hub.view().opening).toBeNull();
  });

  it('opening ends when newSession fails', async () => {
    embedded!.call.mockImplementationOnce(async () => { throw new Error('boom'); });
    await expect(hub.newSession(CWD)).rejects.toThrow('boom');
    expect(hub.view().opening).toBeNull();
  });

  it('stopping starts after the confirm and ends when the stop settles', async () => {
    registry = [run(10, S, CWD, 'busy')];
    let answer!: (n: number) => void; d.ui.confirm = () => new Promise<number>((r) => { answer = r; });
    let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
    const p = hub.close(S);
    await vi.waitFor(() => expect(answer).toBeDefined());
    expect(hub.view().stopping).toEqual([]);
    embedded!.call.mockImplementation(async (c: string) => { if (c === 'close') await gate; });
    const changed = vi.fn(); hub.on('changed', changed);
    answer(0);
    await vi.waitFor(() => expect(hub.view().stopping).toEqual([S]));
    expect(changed).toHaveBeenCalled();
    release(); await p;
    expect(hub.view().stopping).toEqual([]);
  });

  it('a cancelled confirm and a chat that is not running never show stopping', async () => {
    registry = [run(10, S, CWD, 'busy')];
    d.ui.confirm = async () => 1;
    const seen: string[][] = []; hub.on('changed', () => seen.push(hub.view().stopping));
    await hub.close(S);
    registry = [];
    await hub.close(S);
    expect(seen.flat()).toEqual([]);
  });
});

describe('archive', () => {
  it('of a stopped chat archives at once, opens nothing', async () => {
    expect(await hub.archive(S)).toBe('archived');
    expect(state.state.sessions[0]!.archived).toBe(true);
    expect(editorCalls()).toEqual([]);
  });

  it('of a working chat asks with the archive text, then stops and archives', async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    const asked: string[] = []; d.ui.confirm = async (m) => { asked.push(m); return 0; };
    expect(await hub.archive(S)).toBe('archived');
    expect(asked).toEqual(['This chat is still working. Archiving stops it.']);
    expect(editorCalls().map((c) => c[0])).toEqual(['close']);
    expect(state.state.sessions[0]!.archived).toBe(true);
  });

  it('cancelled leaves the chat as it was', async () => {
    registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
    d.ui.confirm = async () => 1;
    expect(await hub.archive(S)).toBe('cancelled');
    expect(state.state.sessions[0]!.archived).toBe(false);
    expect(editorCalls()).toEqual([]);
  });

  it('of the chat on screen leaves nothing on screen', async () => {
    registry = [run(10, S, CWD)]; await hub.refresh();
    await hub.selectSession(S);
    expect(hub.view().showing).toEqual({ sessionId: S });
    await hub.archive(S);
    expect(hub.view().showing).toEqual({});
  });

  it('archiving a chat restore has queued but not reopened yet keeps it from being reopened', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    state.update(S, { open: true }); state.update(S2, { open: true });
    const p = hub.restore(); // reopens S, then S2
    expect(await hub.archive(S2)).toBe('archived');
    await p;
    expect(editorCalls().filter((c) => c[0] === 'open').map((c) => (c[1] as { sessionId: string }).sessionId)).toEqual([S]);
    expect(state.state.sessions[1]).toMatchObject({ archived: true, open: false });
  });

  it('archiveStopped does not count a chat restore has yet to reopen as stopped', async () => {
    state.update(S, { open: true });
    const p = hub.restore();
    expect(await hub.archiveStopped(CWD)).toBe(0);
    await p;
    expect(state.state.sessions[0]!.archived).toBe(false);
  });

  it('archiveStopped archives only the stopped ones of that folder', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    registry = [run(10, S2, CWD)]; await hub.refresh();
    expect(await hub.archiveStopped(CWD)).toBe(1);
    expect(state.state.sessions.map((s) => s.archived)).toEqual([true, false]);
  });

  it('archiveStopped leaves other folders and archived chats alone and matches the folder case-insensitively', async () => {
    state.addSession({ sessionId: S2, cwd: 'D:\\Other', origin: 'attached', agent: 'claude' });
    expect(await hub.archiveStopped(CWD.toLowerCase())).toBe(1);
    expect(state.state.sessions.map((s) => s.archived)).toEqual([true, false]);
    expect(await hub.archiveStopped(CWD)).toBe(0);
  });
});

describe('close with its own question', () => {
  it('asks the given text and buttons', async () => {
    registry = [run(10, S, CWD, 'busy')];
    const confirm = vi.fn(async () => 1);
    d.ui.confirm = confirm;
    expect(await hub.close(S, { chat: 'Custom?', terminal: 'T?', both: 'B?', alsoLeft: 'L?', buttons: ['Yes', 'No'] })).toBe('cancelled');
    expect(confirm).toHaveBeenCalledWith('Custom?', ['Yes', 'No']);
  });
});

describe('chat terminal', () => {
  const sent = (cmd: string) => embedded!.calls.filter((c) => c[0] === cmd).map((c) => c[1]);
  const onScreen = async (id = S) => { registry = [run(10, id, CWD)]; await hub.refresh(); await hub.selectSession(id); embedded!.calls.length = 0; editorFocused = 0; };
  const names = () => embedded!.calls.map((c) => c[0]);

  it('Ctrl+backtick opens a terminal for the chat on screen in its folder and focuses the editor', async () => {
    await onScreen();
    await hub.openTerminal();
    expect(sent('terminal')).toEqual([{ sessionId: S, folder: CWD }]);
    expect(embedded!.call).toHaveBeenCalledWith('terminals', undefined, 2000);
    expect(embedded!.call).toHaveBeenCalledWith('terminal', { sessionId: S, folder: CWD }, 2000);
    expect(editorFocused).toBe(1);
  });

  it('with the panel showing and a terminal, Ctrl+backtick hides the panel', async () => {
    await onScreen();
    termList = [{ sessionId: S, busy: false }]; panelShown = true;
    await hub.openTerminal();
    expect(sent('showTerminal')).toEqual([{ sessionId: S, visible: false }]);
    expect(sent('terminal')).toEqual([]);
    panelShown = false; embedded!.calls.length = 0;
    await hub.openTerminal(); // the panel is hidden: show the terminal again
    expect(sent('terminal')).toEqual([{ sessionId: S, folder: CWD }]);
  });

  it('nothing on screen, a stopped chat, a pending chat or no helper: nothing happens and no notify', async () => {
    await hub.openTerminal();
    expect(embedded!.calls).toEqual([]);
    await hub.selectSession(S); // opened, but the registry never showed it running: stopped
    embedded!.calls.length = 0;
    await hub.openTerminal();
    void hub.newSession(CWD);
    await hub.openTerminal();
    expect(sent('terminal')).toEqual([]);
    registry = [run(10, S, CWD)]; await hub.refresh(); await hub.selectSession(S); embedded!.calls.length = 0;
    const gone = embedded; embedded = undefined;
    await hub.openTerminal();
    embedded = gone;
    expect(embedded!.calls).toEqual([]);
    expect(editorFocused).toBe(0);
    expect(d.notes).toEqual([]);
  });

  it('the menu item selects the chat first; a refused select opens no terminal', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    registry = [run(10, S, CWD), run(10, S2, CWD)]; await hub.refresh();
    await hub.selectSession(S); embedded!.calls.length = 0;
    await hub.openTerminal(S2);
    expect(names().filter((n) => n === 'open' || n === 'terminal')).toEqual(['open', 'terminal']);
    expect(sent('terminal')).toEqual([{ sessionId: S2, folder: CWD }]);
    embedded!.calls.length = 0;
    await hub.openTerminal(S2); // already on screen: no select
    expect(sent('open')).toEqual([]);
    expect(sent('terminal')).toHaveLength(1);
    state.addSession({ sessionId: '33333333-3333-4333-8333-333333333333', cwd: CWD, origin: 'attached', agent: 'claude' });
    registry = [run(10, S, CWD), run(10, S2, CWD), run(99, '33333333-3333-4333-8333-333333333333', CWD)]; await hub.refresh();
    embedded!.calls.length = 0;
    await hub.openTerminal('33333333-3333-4333-8333-333333333333'); // open in VS Code: refused
    expect(sent('terminal')).toEqual([]);
  });

  it('switching remembers a hidden panel per chat', async () => {
    state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
    await onScreen();
    panelShown = false;
    await hub.selectSession(S2);
    expect(names().slice(-2)).toEqual(['open', 'showTerminal']);
    expect(sent('showTerminal')).toEqual([{ sessionId: S2, visible: true }]);
    panelShown = true; embedded!.calls.length = 0;
    await hub.selectSession(S);
    expect(sent('showTerminal')).toEqual([{ sessionId: S, visible: false }]);
    embedded!.calls.length = 0;
    await hub.selectSession(S2); // S2 was left with its panel showing
    expect(sent('showTerminal')).toEqual([{ sessionId: S2, visible: true }]);
  });

  it('a failed showTerminal is logged and never fails the open', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    failCmd = 'showTerminal';
    expect(await hub.selectSession(S)).toBe('opened');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('a new chat hides the panel', async () => {
    await hub.newSession(CWD);
    expect(names()).toEqual(['new', 'showTerminal']);
    expect(sent('showTerminal')).toEqual([{ visible: false }]);
  });

  it('a new chat remembers the panel state of the chat it leaves', async () => {
    await onScreen();
    panelShown = false; // the user hid the panel with its own close button
    await hub.newSession(CWD);
    panelShown = true; embedded!.calls.length = 0;
    await hub.selectSession(S);
    expect(sent('showTerminal')).toEqual([{ sessionId: S, visible: false }]);
  });

  it('a restore ends with the chat on screen showing its terminal', async () => {
    state.update(S, { open: true });
    await hub.restore();
    expect(names()).toEqual(['open', 'showTerminal']);
    expect(sent('showTerminal')).toEqual([{ sessionId: S, visible: true }]);
  });

  describe('stillRunning and busyTerminals', () => {
    it('words the counts', () => {
      expect(stillRunning(1, 0)).toBe('1 chat is still working');
      expect(stillRunning(2, 1)).toBe('2 chats are still working and 1 terminal is running a command');
      expect(stillRunning(0, 3)).toBe('3 terminals are running a command');
    });

    it('busyTerminals counts the busy ones, 0 without a connection, rejects on a helper error', async () => {
      termList = [{ sessionId: S, busy: true }, { sessionId: S2, busy: false }];
      expect(await hub.busyTerminals()).toBe(1);
      failCmd = 'terminals';
      await expect(hub.busyTerminals()).rejects.toThrow('terminals failed');
      embedded = undefined;
      expect(await hub.busyTerminals()).toBe(0);
    });
  });

  describe('/clear', () => {
    const S3 = '33333333-3333-4333-8333-333333333333';

    it('restarts the terminal for the new id and moves the screen to it', async () => {
      await onScreen(); // pid 10 runs S
      registry = [run(10, S3, CWD)]; await hub.refresh(); // /clear: the same process, a new id
      await vi.waitFor(() => expect(sent('restartTerminal')).toEqual([{ from: S, sessionId: S3, visible: true }]));
      embedded!.calls.length = 0;
      await hub.openTerminal();
      expect(sent('terminal')).toEqual([{ sessionId: S3, folder: CWD }]);
    });

    it('keeps a hidden panel hidden under the new id, also when the user closed it with its own button', async () => {
      await onScreen();
      panelShown = false; // hidden with the panel's x: the hub has not been told
      registry = [run(10, S3, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(sent('restartTerminal')).toEqual([{ from: S, sessionId: S3, visible: false }]));
      const hidden = (hub as unknown as { panelHidden: Set<string> }).panelHidden;
      expect([...hidden]).toEqual([S3]);
    });

    it('the restart runs in the editor queue, not inside the capture', async () => {
      await onScreen();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      embedded!.call.mockImplementation(async (cmd: string) => { if (cmd === 'restartTerminal') await gate; return undefined; });
      registry = [run(10, S3, CWD)];
      await expect(hub.refresh()).resolves.toBeUndefined(); // does not wait for the helper
      expect(hub.view().showing).toEqual({ sessionId: S3 });
      release();
    });

    it('reads the panel only when the editor queue gets to it, never during a switch in progress', async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      d.hubPids = async () => new Set([10, 11]);
      registry = [run(10, S, CWD), run(11, S2, CWD)]; await hub.refresh();
      await hub.selectSession(S);
      panelShown = true;
      const reads = vi.fn(async () => panelShown);
      d.views.panelVisible = reads;
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const real = embedded!.call.getMockImplementation()!;
      embedded!.call.mockImplementation(async (cmd: string, args?: unknown, t?: number) => { if (cmd === 'open') await gate; return real(cmd, args, t); });
      const switching = hub.selectSession(S2); // reads S's panel, then waits for the editor
      await vi.waitFor(() => expect(embedded!.call.mock.calls.some((c) => c[0] === 'open' && (c[1] as { sessionId: string }).sessionId === S2)).toBe(true));
      reads.mockClear();
      panelShown = false; // what a read during the switch would wrongly record for S
      registry = [run(10, S3, CWD), run(11, S2, CWD)]; await hub.refresh(); // /clear in S meanwhile
      expect(reads).not.toHaveBeenCalled(); // what the panel shows now belongs to the switch, not to S
      release();
      await switching;
      await vi.waitFor(() => expect(sent('restartTerminal')).toEqual([{ from: S, sessionId: S3, visible: false }]));
      const hidden = (hub as unknown as { panelHidden: Set<string> }).panelHidden;
      expect(hidden.has(S3)).toBe(false); // S had its panel showing: so does S3 when it comes back
    });

    it('a panel read that a /clear overtakes is recorded for the new id', async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      d.hubPids = async () => new Set([10, 11]);
      registry = [run(10, S, CWD), run(11, S2, CWD)]; await hub.refresh();
      await hub.selectSession(S);
      let answer!: (v: boolean) => void;
      d.views.panelVisible = () => new Promise<boolean | null>((r) => { answer = r; });
      const switching = hub.selectSession(S2); // its read of S's panel is still out
      await vi.waitFor(() => expect(answer).toBeDefined());
      registry = [run(10, S3, CWD), run(11, S2, CWD)]; await hub.refresh(); // /clear moves S to S3 meanwhile
      answer(false); // the user had S's panel hidden
      await switching;
      const hidden = (hub as unknown as { panelHidden: Set<string> }).panelHidden;
      expect([...hidden]).toEqual([S3]);
    });

    it('for a chat that is not on screen shows nothing and leaves the screen alone', async () => {
      d.hubPids = async () => new Set([10, 11]);
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      registry = [run(10, S, CWD), run(11, S2, CWD)]; await hub.refresh();
      await hub.selectSession(S2); embedded!.calls.length = 0;
      registry = [run(10, S3, CWD), run(11, S2, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(sent('restartTerminal')).toEqual([{ from: S, sessionId: S3, visible: false }]));
      embedded!.calls.length = 0;
      await hub.openTerminal();
      expect(sent('terminal')).toEqual([{ sessionId: S2, folder: CWD }]);
    });

    it('a brand-new process is a new chat, not a /clear, and a failed restart never fails the capture', async () => {
      await onScreen();
      registry = [run(10, S, CWD), run(11, S3, CWD)]; d.hubPids = async () => new Set([10, 11]);
      await hub.refresh();
      expect(sent('restartTerminal')).toEqual([]);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      failCmd = 'restartTerminal';
      const S4 = '44444444-4444-4444-8444-444444444444';
      registry = [run(10, S4, CWD), run(11, S3, CWD)];
      await expect(hub.refresh()).resolves.toBeUndefined();
      await vi.waitFor(() => expect(warn).toHaveBeenCalled());
      warn.mockRestore();
    });
  });

  describe('panel switch', () => {
    const S3 = '33333333-3333-4333-8333-333333333333', S4 = '44444444-4444-4444-8444-444444444444';
    const NOTICE = 'That chat is still finishing its turn in its panel. Select it again when it is done.';
    const leftOf = () => (hub as unknown as { left: Map<string, string> }).left;
    const showing = () => hub.view().showing;
    const saved = (id: string) => state.state.sessions.find((s) => s.sessionId === id);
    // Waits for whatever the editor queue holds now (a show queued by a capture).
    const settle = () => (hub as unknown as { serial(k: string, f: () => Promise<void>): Promise<void> }).serial('embedded', async () => {});
    // S on screen on pid 10, S2 live on pid 11 (adopted by the capture).
    const twoLive = async () => { await onScreen(); registry = [run(10, S, CWD), run(11, S2, CWD)]; await hub.refresh(); embedded!.calls.length = 0; };
    beforeEach(() => { d.hubPids = async () => new Set([10, 11, 12]); });

    it('moves the screen to a known chat the panel switched to, and marks the left chat', async () => {
      await onScreen();
      panelShown = false;
      registry = [run(10, S, CWD), run(11, S2, CWD)]; await hub.refresh();
      embedded!.calls.length = 0;
      await hub.panelSession(S2, S, true);
      expect(showing()).toEqual({ sessionId: S2 });
      expect((hub as unknown as { panelHidden: Set<string> }).panelHidden.has(S)).toBe(true);
      expect(sent('showTerminal').at(-1)).toEqual({ sessionId: S2, visible: true });
      expect(sent('open')).toEqual([]); // the panel already shows it
      registry = [run(10, S, CWD, 'busy'), run(11, S2, CWD)]; await hub.refresh();
      expect(saved(S)!.open).toBe(false);
      registry = [run(11, S2, CWD)]; await hub.refresh(); // it finished its turn and ended
      expect(saved(S)!.attention).not.toBe(true);
      expect(saved(S)!.open).toBe(false);
      expect(leftOf().has(S)).toBe(false); // forgotten once gone
    });

    it('shows a new chat once capture adopts it', async () => {
      await onScreen();
      await hub.panelSession(S3, S, true);
      expect(showing()).toEqual({ sessionId: S });
      registry = [run(10, S, CWD), run(11, S3, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S3 }));
      expect(leftOf().get(S)).toBe(S3);
    });

    it('show-when-arrives is keyed by id', async () => {
      await onScreen();
      await hub.panelSession(S3, S, true);
      registry = [run(10, S, CWD), run(12, S4, CWD)]; await hub.refresh(); await settle();
      expect(showing()).toEqual({ sessionId: S });
      registry = [run(10, S, CWD), run(12, S4, CWD), run(11, S3, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S3 }));
    });

    it('a panel that moves back before its new chat registered keeps the screen', async () => {
      await onScreen();
      await hub.panelSession(S3, S, true);
      await hub.panelSession(S, S3, true); // S picked again before S3 registered
      registry = [run(10, S, CWD), run(11, S3, CWD)]; await hub.refresh(); await settle();
      expect(showing()).toEqual({ sessionId: S });
    });

    it('a panel that moves on before its new chat registered shows the chat it moved on to', async () => {
      await onScreen();
      await hub.panelSession(S3, S, true);
      await hub.panelSession(S4, S3, true);
      registry = [run(10, S, CWD), run(11, S3, CWD), run(12, S4, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S4 }));
    });

    it('selecting a chat cancels a show still waiting for its chat', async () => {
      await onScreen();
      await hub.panelSession(S3, S, true);
      await hub.selectSession(S);
      registry = [run(10, S, CWD), run(11, S3, CWD)]; await hub.refresh(); await settle();
      expect(showing()).toEqual({ sessionId: S });
    });

    it('a show queued behind an open that switched the panel back does not fire', async () => {
      await twoLive();
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const real = embedded!.call.getMockImplementation()!;
      embedded!.call.mockImplementation(async (cmd: string, args?: unknown, t?: number) => { if (cmd === 'open') await gate; return real(cmd, args, t); });
      const selecting = hub.selectSession(S);
      await vi.waitFor(() => expect(embedded!.call.mock.calls.some((c) => c[0] === 'open')).toBe(true));
      const switching = hub.panelSession(S2, S, true); // its show waits behind the open
      await hub.panelSession(S, S2, true); // the open switches the panel back: its own report
      release();
      await selecting; await switching;
      expect(showing()).toEqual({ sessionId: S });
    });

    it('a left chat is saved as not open at once, before any capture', async () => {
      await twoLive();
      await hub.panelSession(S2, S, true);
      const disk = await StateStore.load(path.join(dir, 'state.json'));
      expect(disk.state.sessions.find((s) => s.sessionId === S)!.open).toBe(false);
    });

    it('a pick from a New session chat whose id capture has not bound yet shows the pick and drops the row', async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.newSession(CWD);
      await hub.panelSession(S2, S3, false); // S3: the blank chat's id, not captured yet
      expect(showing()).toEqual({ sessionId: S2 });
      expect((await hub.list()).filter((i) => i.pendingId)).toEqual([]);
      registry = [run(11, S3, CWD)]; await hub.refresh(); await settle();
      expect(showing()).toEqual({ sessionId: S2 });
    });

    it('a pick of a new chat from a New session chat whose id capture has not bound yet: the row never binds the blank chat', async () => {
      await hub.newSession(CWD);
      await hub.panelSession(S4, S3, false); // S3: the blank chat's id; S4: a chat the hub does not hold yet
      expect((await hub.list()).filter((i) => i.pendingId)).toEqual([]);
      registry = [run(11, S3, CWD), run(12, S4, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S4 }));
    });

    it("a new panel's first report after the hub's own open returned leaves a New session row on screen", async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.selectSession(S2); // a new panel: its webview reports S2 only once it has booted
      await hub.newSession(CWD);
      await hub.panelSession(S2, undefined, false);
      expect(showing().pendingId).toBeDefined();
      expect((await hub.list()).filter((i) => i.pendingId)).toHaveLength(1);
    });

    it("after a while the hub's own open no longer explains a new panel's report", async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.selectSession(S2);
      await hub.newSession(CWD);
      nowMs += 30_000;
      await hub.panelSession(S2, undefined, false); // a history pick of S2 from the blank chat
      expect(showing()).toEqual({ sessionId: S2 });
      expect((await hub.list()).filter((i) => i.pendingId)).toEqual([]);
    });

    it('switching back saves the chat as open again, before any capture', async () => {
      await twoLive();
      await hub.panelSession(S2, S, true);
      await hub.panelSession(S, S2, true);
      const disk = await StateStore.load(path.join(dir, 'state.json'));
      expect(disk.state.sessions.find((s) => s.sessionId === S)!.open).toBe(true);
      expect(disk.state.sessions.find((s) => s.sessionId === S2)!.open).toBe(false);
    });

    it('show-when-arrives expires', async () => {
      await onScreen();
      await hub.panelSession(S3, S, true);
      nowMs += 10 * 60_000;
      registry = [run(10, S, CWD), run(11, S3, CWD)]; await hub.refresh(); await settle();
      expect(showing()).toEqual({ sessionId: S });
    });

    it.each([true, false])('leaves /clear to cleared(): the terminal is still handed over (leftAlive %s)', async (alive) => {
      await onScreen();
      await hub.panelSession(S3, S, alive);
      registry = [run(10, S3, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(sent('restartTerminal')).toEqual([{ from: S, sessionId: S3, visible: true }]));
      expect(showing()).toEqual({ sessionId: S3 });
      expect(leftOf().has(S)).toBe(false);
    });

    it('a history pick right after /clear moves the screen', async () => {
      await onScreen();
      await hub.panelSession(S3, S, false); // /clear reports before the capture sees the same process
      registry = [run(10, S3, CWD)]; await hub.refresh();
      expect(showing()).toEqual({ sessionId: S3 });
      state.addSession({ sessionId: S4, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.panelSession(S4, S3, true);
      await settle();
      expect(showing()).toEqual({ sessionId: S4 });
    });

    it('/clear carries the left chain', async () => {
      await twoLive();
      await hub.panelSession(S2, S, true);
      registry = [run(10, S, CWD), run(11, S3, CWD)]; await hub.refresh(); // /clear in S2
      expect([...leftOf()]).toEqual([[S, S3]]);
    });

    it('a new session row still binds', async () => {
      await hub.newSession(CWD);
      await hub.panelSession(S3, undefined, false);
      expect((await hub.list()).filter((i) => i.pendingId)).toHaveLength(1); // the row stays until capture binds it
      registry = [run(11, S3, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S3 }));
      expect((await hub.list()).filter((i) => i.sessionId === S3)).toHaveLength(1);
      expect((hub as unknown as { showWhenArrives: unknown }).showWhenArrives).toBeNull();
      expect(saved(S3)!.origin).toBe('created');
      expect((await hub.list()).some((i) => i.pendingId)).toBe(false);
    });

    it('a new session row on screen goes at once when the panel picks a chat the hub holds', async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.newSession(CWD);
      await hub.panelSession(S2, undefined, false);
      expect(showing()).toEqual({ sessionId: S2 });
      expect((await hub.list()).filter((i) => i.pendingId)).toEqual([]);
    });

    it('a new session row that does not bind the picked chat goes once that chat is shown', async () => {
      await hub.newSession(CWD);
      await hub.panelSession(S4, undefined, false);
      expect((await hub.list()).filter((i) => i.pendingId)).toHaveLength(1);
      registry = [run(12, S4, 'D:\\Other')]; await hub.refresh(); // another folder: the row cannot bind it
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S4 }));
      expect((await hub.list()).filter((i) => i.pendingId)).toEqual([]);
    });

    it.each([[S3], [undefined]])('a history pick from a fresh New session shows the picked chat (left %s)', async (left) => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.newSession(CWD);
      registry = [run(11, S3, CWD)]; await hub.refresh(); // bound: New session put S3 on screen
      expect(showing()).toEqual({ sessionId: S3 });
      await hub.panelSession(S3, undefined, false); // the new panel's own first report moves nothing
      expect(showing()).toEqual({ sessionId: S3 });
      await hub.panelSession(S2, left, false);
      expect(showing()).toEqual({ sessionId: S2 });
    });

    it('a history pick of a chat the hub does not hold yet, from a fresh New session, shows it once captured', async () => {
      await hub.newSession(CWD);
      registry = [run(11, S3, CWD)]; await hub.refresh();
      await hub.panelSession(S4, S3, false);
      registry = [run(11, S3, CWD), run(12, S4, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S4 }));
    });

    it('Clear session to a new process shows the new chat', async () => {
      await onScreen();
      await hub.panelSession(S3, S, false);
      expect(leftOf().size).toBe(0);
      registry = [run(11, S3, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S3 }));
    });

    it('ignores a report whose left chat the hub does not hold', async () => {
      await twoLive();
      await hub.panelSession(S2, S4, true); // S4: never in the hub
      await hub.panelSession(S3, S4, true);
      expect(leftOf().size).toBe(0);
      registry =[run(10, S, CWD), run(11, S2, CWD), run(12, S3, CWD)]; await hub.refresh(); await settle();
      expect(showing()).toEqual({ sessionId: S });
      expect(leftOf().size).toBe(0);
    });

    it('brings back an archived or detached chat the panel switched to', async () => {
      d.hubPids = async () => new Set([10, 11, 12, 13]);
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      state.update(S2, { archived: true });
      await twoLive();
      await hub.panelSession(S2, S, true);
      expect(showing()).toEqual({ sessionId: S2 });
      expect(saved(S2)!.archived).toBe(false);
      // Detached, its panel on screen: shown once captured.
      state.addSession({ sessionId: S3, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.detach(S3);
      await hub.panelSession(S3, S2, true);
      registry = [run(10, S, CWD), run(11, S2, CWD), run(12, S3, CWD)]; await hub.refresh();
      await vi.waitFor(() => expect(showing()).toEqual({ sessionId: S3 }));
      expect(saved(S3)).toBeDefined();
      // Detached, its panel not on screen: un-detached and adopted, the screen stays.
      state.addSession({ sessionId: S4, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.detach(S4);
      await hub.panelSession(S4, S, true);
      registry = [run(10, S, CWD), run(11, S2, CWD), run(12, S3, CWD), run(13, S4, CWD)]; await hub.refresh(); await settle();
      expect(saved(S4)).toBeDefined();
      expect(showing()).toEqual({ sessionId: S3 });
    });

    it('switching back clears the left mark', async () => {
      await twoLive();
      await hub.panelSession(S2, S, true);
      await hub.panelSession(S, S2, true);
      expect(showing()).toEqual({ sessionId: S });
      expect(leftOf().has(S)).toBe(false);
      expect(leftOf().get(S2)).toBe(S);
      await hub.panelSession(S2, S, true);
      await hub.panelSession(S, S2, false);
      expect(leftOf().has(S)).toBe(false);
      expect(leftOf().has(S2)).toBe(false);
    });

    it("a report during the hub's own open leaves the screen to selectSession", async () => {
      await twoLive();
      await hub.panelSession(S2, S, true);
      const real = embedded!.call.getMockImplementation()!;
      embedded!.call.mockImplementationOnce(async (cmd: string, args?: unknown, t?: number) => {
        if (cmd === 'open') await hub.panelSession(S, S2, true); // the panel switched back while the open runs
        return real(cmd, args, t);
      });
      embedded!.calls.length = 0;
      expect(await hub.selectSession(S)).toBe('opened');
      expect(showing()).toEqual({ sessionId: S });
      expect(leftOf().has(S)).toBe(false);
      expect(leftOf().get(S2)).toBe(S);
      expect(sent('endChat')).toEqual([]);
      expect(sent('close')).toEqual([]);
    });

    it('a left chat the extension will not switch back stays left and the panel that left it comes forward', async () => {
      await twoLive();
      await hub.panelSession(S2, S, true);
      state.addSession({ sessionId: S3, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.selectSession(S3); // another chat on screen
      embedded!.calls.length = 0;
      openAnswer = { held: true };
      expect(await hub.selectSession(S)).toBe('refused');
      const moves = editorCalls().filter((c) => c[0] === 'open' || c[0] === 'close').map((c) => [c[0], (c[1] as { sessionId: string }).sessionId]);
      expect(moves).toEqual([['open', S], ['close', S], ['open', S2]]); // the held-elsewhere panel closed, then S2's panel to the front
      expect(sent('close')).toEqual([{ agent: 'claude', sessionId: S, folder: CWD }]);
      await settle();
      expect(showing()).toEqual({ sessionId: S2 });
      expect(sent('showTerminal').at(-1)).toEqual({ sessionId: S2, visible: true });
      expect(leftOf().get(S)).toBe(S2);
      expect(d.notes).toContain(NOTICE);
    });

    it('a refused switch-back brings forward the chat the panel shows now, at the end of its chain', async () => {
      await twoLive();
      await hub.panelSession(S2, S, true);
      state.addSession({ sessionId: S3, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.panelSession(S3, S2, true); // S2 stays alive in the panel (a draft keeps it)
      await settle();
      embedded!.calls.length = 0;
      openAnswer = { held: true };
      expect(await hub.selectSession(S)).toBe('refused');
      expect(openedIds()).toEqual([S, S3]);
      await settle();
      expect(showing()).toEqual({ sessionId: S3 });
    });

    it('restore and Reload do not reopen a left chat', async () => {
      await twoLive();
      await hub.panelSession(S2, S, true);
      await hub.refresh();
      expect(saved(S)!.open).toBe(false);
      embedded!.calls.length = 0;
      expect(await hub.reloadEditor()).toBe('reloaded');
      await hub.reopenShowing();
      expect(openedIds()).toEqual([S2]);
      embedded!.calls.length = 0;
      await new Hub(d).restore();
      expect(openedIds()).toEqual([S2]);
    });

    it('openChat selects a held chat and ignores an unknown one', async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.openChat(S2);
      expect(openedIds()).toEqual([S2]);
      expect(showing()).toEqual({ sessionId: S2 });
      embedded!.calls.length = 0;
      await hub.openChat(S4);
      expect(embedded!.calls).toEqual([]);
    });

    describe('stopping', () => {
      const ALSO = 'A chat this panel showed before is still working. Stopping this chat ends it too.';
      const CHAT = 'This chat is still working. Stopping it ends what it is doing.';
      const TERM = "This chat's terminal is still running a command. Stopping the chat ends it.";
      const stoppingSet = () => (hub as unknown as { stopping: Set<string> }).stopping;
      let asked: string[]; let answer: number;
      beforeEach(() => { asked = []; answer = 0; d.ui.confirm = async (m) => { asked.push(m); return answer; }; });
      // S left running in the panel that now shows S2 (on screen).
      const leftS = async () => { await twoLive(); await hub.panelSession(S2, S, true); embedded!.calls.length = 0; };

      it('stops a left chat through endChat, leaving the panel, the screen and nothing else', async () => {
        await leftS();
        termList = [{ sessionId: S, busy: false }];
        expect(await hub.close(S)).toBe('closed');
        expect(editorCalls()).toEqual([['endChat', { sessionId: S }]]);
        expect(sent('closeTerminal')).toEqual([{ sessionId: S }]);
        expect(showing()).toEqual({ sessionId: S2 });
        expect(sent('showTerminal').at(-1)).toEqual({ sessionId: S2, visible: true }); // the chat on screen keeps its terminal
        expect(d.hidden).toBe(0);
        expect(asked).toEqual([]);
      });

      it('a left chat reads Stopping… while endChat runs', async () => {
        await leftS();
        let release!: () => void;
        const gate = new Promise<void>((r) => { release = r; });
        const real = embedded!.call.getMockImplementation()!;
        embedded!.call.mockImplementation(async (cmd: string, args?: unknown, t?: number) => { if (cmd === 'endChat') await gate; return real(cmd, args, t); });
        const closing = hub.close(S);
        await vi.waitFor(() => expect(hub.view().stopping).toEqual([S]));
        release();
        expect(await closing).toBe('closed');
        expect(hub.view().stopping).toEqual([]);
      });

      it('stopping a left chat with nothing on screen hides the editor again', async () => {
        await leftS();
        registry = [run(10, S, CWD), run(11, S2, CWD), run(12, S3, CWD)]; await hub.refresh();
        await hub.selectSession(S3); // a panel of its own
        expect(await hub.close(S3)).toBe('closed');
        expect(showing()).toEqual({});
        const hidden = d.hidden;
        expect(await hub.close(S)).toBe('closed');
        expect(sent('endChat')).toEqual([{ sessionId: S }]);
        expect(d.hidden).toBe(hidden + 1);
      });

      it('falls back to close when the chat became current again', async () => {
        await leftS();
        endChatAnswer = 'current';
        expect(await hub.close(S)).toBe('closed');
        expect(editorCalls()).toEqual([['endChat', { sessionId: S }], ['close', { agent: 'claude', sessionId: S, folder: CWD }]]);
      });

      it('archive and detach of a left chat use endChat too', async () => {
        await leftS();
        expect(await hub.archive(S)).toBe('archived');
        expect(saved(S)!.archived).toBe(true);
        expect(sent('endChat')).toEqual([{ sessionId: S }]);
        expect(sent('close')).toEqual([]);
        embedded!.calls.length = 0;
        await hub.detach(S);
        expect(saved(S)).toBeUndefined();
        expect(sent('endChat')).toEqual([{ sessionId: S }]);
        expect(sent('close')).toEqual([]);
        expect(showing()).toEqual({ sessionId: S2 });
      });

      it.each([
        ['S2 idle', 'idle', false, ALSO],
        ['S2 busy', 'busy', false, `${CHAT} ${ALSO}`],
        ["S2's terminal busy", 'idle', true, `${TERM} ${ALSO}`],
      ])('stopping the chat on screen names a working left chat (%s)', async (_name, status, termBusy, text) => {
        await leftS();
        registry = [run(10, S, CWD, 'busy'), run(11, S2, CWD, status)]; await hub.refresh();
        termList = [{ sessionId: S2, busy: termBusy }];
        embedded!.calls.length = 0;
        answer = 1;
        expect(await hub.close(S2)).toBe('cancelled');
        expect(asked).toEqual([text]);
        expect(embedded!.calls.filter((c) => c[0] !== 'terminals')).toEqual([]);
        answer = 0;
        expect(await hub.close(S2)).toBe('closed');
        expect(sent('close')).toEqual([{ agent: 'claude', sessionId: S2, folder: CWD }]); // the panel goes, with S in it
        expect(stoppingSet().has(S)).toBe(true); // its end is no news
      });

      it('archiving the chat on screen names a working left chat', async () => {
        await leftS();
        registry = [run(10, S, CWD, 'busy'), run(11, S2, CWD)]; await hub.refresh();
        answer = 1;
        expect(await hub.archive(S2)).toBe('cancelled');
        expect(asked).toEqual(['A chat this panel showed before is still working. Archiving this chat stops it too.']);
      });

      it('names a working chat further back in the panel', async () => {
        await leftS();
        registry = [run(10, S, CWD), run(11, S2, CWD), run(12, S3, CWD)]; await hub.refresh();
        await hub.panelSession(S3, S2, true); // S -> S2 -> S3
        registry = [run(10, S, CWD, 'busy'), run(11, S2, CWD), run(12, S3, CWD)]; await hub.refresh();
        embedded!.calls.length = 0;
        answer = 1;
        expect(await hub.close(S3)).toBe('cancelled');
        expect(asked).toEqual([ALSO]);
        // S2, in the middle, ends by itself: S is still in S3's panel.
        registry = [run(10, S, CWD, 'busy'), run(12, S3, CWD)]; await hub.refresh();
        asked.length = 0; answer = 0;
        expect(await hub.close(S3)).toBe('closed');
        expect(asked).toEqual([ALSO]);
        expect(sent('close')).toEqual([{ agent: 'claude', sessionId: S3, folder: CWD }]);
        expect(stoppingSet().has(S)).toBe(true);
      });

      it('a left chat that never went idle can still be stopped', async () => {
        await leftS();
        registry = [run(10, S, CWD, 'busy'), run(11, S2, CWD)]; await hub.refresh();
        embedded!.calls.length = 0;
        expect(await hub.close(S)).toBe('closed');
        expect(asked).toEqual([CHAT]);
        expect(editorCalls()).toEqual([['endChat', { sessionId: S }]]);
        expect(showing()).toEqual({ sessionId: S2 });
      });

      it('after /clear, stopping the cleared chat still names the working left chat', async () => {
        await leftS();
        registry = [run(10, S, CWD, 'busy'), run(11, S3, CWD)]; await hub.refresh(); // /clear in S2
        await settle();
        embedded!.calls.length = 0;
        expect(await hub.close(S3)).toBe('closed');
        expect(asked).toEqual([ALSO]);
        expect(sent('close')).toEqual([{ agent: 'claude', sessionId: S3, folder: CWD }]);
      });
    });
  });

  describe('a chat in a worktree', () => {
    it("opens the worktree, and for a repository subfolder that subfolder of it when it exists", async () => {
      const S3 = '33333333-3333-4333-8333-333333333333';
      const r = await makeRepo(realpathSync.native(dir));
      await fs.mkdir(path.join(r.repo, 'pkg'));
      state.addSession({ sessionId: S2, cwd: r.repo, origin: 'attached', agent: 'claude' });
      state.addSession({ sessionId: S3, cwd: path.join(r.repo, 'pkg'), origin: 'attached', agent: 'claude' });
      const file = path.join(dir, 'in-worktree.jsonl');
      await fs.writeFile(file, JSON.stringify({ type: 'worktree-state', worktreeSession: { worktreePath: r.wt } }) + '\n');
      d.index.meta = async (id) => (id === S2 || id === S3 ? { file } as SessionMeta : null);
      registry = [run(10, S2, r.repo), run(10, S3, path.join(r.repo, 'pkg'))]; await hub.refresh();
      await hub.selectSession(S2); embedded!.calls.length = 0;
      await hub.openTerminal();
      expect(sent('terminal')).toEqual([{ sessionId: S2, folder: r.wt }]);
      await hub.selectSession(S3); embedded!.calls.length = 0;
      await hub.openTerminal(); // no pkg in the worktree yet
      expect(sent('terminal')).toEqual([{ sessionId: S3, folder: r.wt }]);
      await fs.mkdir(path.join(r.wt, 'pkg')); embedded!.calls.length = 0;
      await hub.openTerminal();
      expect(sent('terminal')).toEqual([{ sessionId: S3, folder: path.join(r.wt, 'pkg') }]);
    });
  });

  describe('ending with the chat', () => {
    const TERM_ONLY = "This chat's terminal is still running a command. Stopping the chat ends it.";
    const BOTH_BUSY = 'This chat is still working and its terminal is running a command. Stopping it ends both.';
    let asked: string[]; let answer: number;
    beforeEach(() => { asked = []; answer = 0; d.ui.confirm = async (m) => { asked.push(m); return answer; }; });

    it('stopping a chat that is not on screen leaves the on-screen chat terminal showing', async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      registry = [run(10, S, CWD), run(10, S2, CWD)]; await hub.refresh();
      await hub.selectSession(S); embedded!.calls.length = 0;
      termList = [{ sessionId: S2, busy: false }];
      expect(await hub.close(S2)).toBe('closed');
      expect(embedded!.calls.slice(-2)).toEqual([['closeTerminal', { sessionId: S2 }], ['showTerminal', { sessionId: S, visible: true }]]);
      expect(asked).toEqual([]);
    });

    it('stopping another chat after the user closed the on-screen panel with x keeps it closed', async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      registry = [run(10, S, CWD), run(10, S2, CWD)]; await hub.refresh();
      await hub.selectSession(S); embedded!.calls.length = 0;
      termList = [{ sessionId: S2, busy: false }];
      panelShown = false; // x on the panel: the hub has not been told
      expect(await hub.close(S2)).toBe('closed');
      expect(sent('showTerminal')).toEqual([{ sessionId: S, visible: false }]);
      embedded!.calls.length = 0;
      expect(await hub.archive(S2)).toBe('archived'); // archive goes the same way
      expect(sent('showTerminal')).toEqual([{ sessionId: S, visible: false }]);
    });

    it('stop asks about a busy terminal, closes it, and also handles a chat that is no longer running', async () => {
      registry = [run(10, S, CWD)]; await hub.refresh();
      termList = [{ sessionId: S, busy: true }];
      answer = 1;
      expect(await hub.close(S)).toBe('cancelled');
      expect(asked).toEqual([TERM_ONLY]);
      expect(sent('closeTerminal')).toEqual([]);
      answer = 0;
      expect(await hub.close(S)).toBe('closed');
      expect(sent('closeTerminal')).toEqual([{ sessionId: S }]);
      registry = [run(10, S, CWD, 'busy')]; await hub.refresh(); asked.length = 0;
      await hub.close(S);
      expect(asked).toEqual([BOTH_BUSY]);
      registry = []; await hub.refresh(); asked.length = 0; embedded!.calls.length = 0;
      expect(await hub.close(S)).toBe('none'); // not running, terminal still there
      expect(asked).toEqual([TERM_ONLY]);
      expect(sent('closeTerminal')).toEqual([{ sessionId: S }]);
    });

    it('a not running chat with no terminal asks nothing and closes nothing', async () => {
      expect(await hub.close(S)).toBe('none');
      expect(asked).toEqual([]);
      expect(sent('closeTerminal')).toEqual([]);
    });

    it('archive and detach use their own texts', async () => {
      termList = [{ sessionId: S, busy: true }];
      answer = 1;
      expect(await hub.archive(S)).toBe('cancelled'); // a chat that is not running, cancelled at the terminal question
      expect(state.state.sessions[0]!.archived).toBe(false);
      expect(asked).toEqual(["This chat's terminal is still running a command. Archiving the chat ends it."]);
      registry = [run(10, S, CWD, 'busy')]; await hub.refresh(); asked.length = 0; answer = 0;
      expect(await hub.archive(S)).toBe('archived');
      expect(asked).toEqual(['This chat is still working and its terminal is running a command. Archiving stops both.']);
      expect(sent('closeTerminal')).toEqual([{ sessionId: S }]);
    });

    it('Archive Stopped Sessions closes idle terminals and skips a chat whose terminal is busy', async () => {
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      termList = [{ sessionId: S, busy: false }, { sessionId: S2, busy: true }];
      expect(await hub.archiveStopped(CWD)).toBe(1);
      expect(state.state.sessions.map((x) => x.archived)).toEqual([true, false]);
      expect(sent('closeTerminal')).toEqual([{ sessionId: S }]);
    });

    it('a helper that does not answer does not hold back stop and archive', async () => {
      registry = [run(10, S, CWD)]; await hub.refresh();
      failCmd = 'terminals';
      expect(await hub.close(S)).toBe('closed');
      expect(asked).toEqual([]);
      expect(await hub.terminalBusy(S)).toBe(false);
    });

    it('a terminal that cannot be closed does not hold back archive, detach or archive stopped', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      state.addSession({ sessionId: S2, cwd: 'D:\Other', origin: 'attached', agent: 'claude' });
      const S3 = '33333333-3333-4333-8333-333333333333', S4 = '44444444-4444-4444-8444-444444444444';
      state.addSession({ sessionId: S3, cwd: CWD, origin: 'attached', agent: 'claude' });
      state.addSession({ sessionId: S4, cwd: CWD, origin: 'attached', agent: 'claude' });
      failCmd = 'closeTerminal';
      registry = [run(10, S, CWD), run(10, S2, 'D:\Other')]; await hub.refresh();
      await hub.selectSession(S2); embedded!.calls.length = 0;
      termList = [{ sessionId: S, busy: false }, { sessionId: S2, busy: false }, { sessionId: S3, busy: false }, { sessionId: S4, busy: false }];
      expect(await hub.archive(S)).toBe('archived'); // the chat is stopped: it must end archived
      expect(state.state.sessions[0]!.archived).toBe(true);
      expect(sent('showTerminal')).toEqual([{ sessionId: S2, visible: true }]); // the chat on screen got its terminal back
      await hub.detach(S2);
      expect(state.state.sessions.some((x) => x.sessionId === S2)).toBe(false);
      embedded!.calls.length = 0;
      expect(await hub.archiveStopped(CWD)).toBe(2);
      expect(sent('closeTerminal')).toEqual([{ sessionId: S3 }, { sessionId: S4 }]); // each one tried
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('no helper connection: stop, archive and detach behave as before', async () => {
      registry = [run(10, S, CWD)]; await hub.refresh();
      const gone = embedded; embedded = undefined; d.helpers.waitFor = async () => gone as unknown as HelperConn;
      expect(await hub.close(S)).toBe('closed'); // waitFor serves the live chat's own close, terminals use get() only
      expect(asked).toEqual([]);
      expect(gone!.calls.map((c) => c[0])).toEqual(['close']);
      expect(await hub.archive(S)).toBe('archived');
      await hub.detach(S);
      expect(asked).toEqual([]);
      expect(await hub.terminalBusy(S)).toBe(false);
    });
  });
});

describe("capture never binds another agent's new chat", () => {
  const claudeMeta = (sessionId: string, lastActivity: number): SessionMeta =>
    ({ sessionId, file: '', cwd: CWD, title: null, entrypoint: 'claude-vscode', lastActivity, apiError: false, agent: 'claude' });
  const pendingRows = async () => (await hub.list()).filter((i) => i.pendingId).map((i) => i.agent);

  it('a pending Codex chat past the scan grace is not bound to a Claude transcript in its folder, and costs no scan', async () => {
    await hub.newSession(CWD, 'codex');
    expect(editorCalls()).toEqual([['new', { agent: 'codex', folder: CWD, pendingId: expect.any(String) }]]);
    const scan = vi.fn(async () => [claudeMeta(S2, 5000)]);
    d.index.scanAll = scan;
    nowMs += 31_000;
    await hub.refresh();
    expect(scan).not.toHaveBeenCalled();
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S]);
    expect(await pendingRows()).toEqual(['codex']);
  });

  it('a new Claude chat in the registry binds the pending Claude chat, not an older pending Codex chat in the same folder', async () => {
    await hub.newSession(CWD, 'codex');
    nowMs += 1000;
    const claude = await hub.newSession(CWD);
    registry = [run(10, S2, CWD)];
    await hub.refresh();
    expect(state.state.sessions.find((s) => s.sessionId === S2)).toMatchObject({ origin: 'created', agent: 'claude' });
    expect(hub.view().showing).toEqual({ sessionId: S2 }); // the Claude chat on screen was promoted
    expect((await hub.list()).some((i) => i.pendingId === claude)).toBe(false);
    expect(await pendingRows()).toEqual(['codex']);
  });

  it('the jsonl fallback still binds a pending Claude chat beside a pending Codex chat, and only that one', async () => {
    await hub.newSession(CWD, 'codex');
    await hub.newSession(CWD);
    nowMs += 31_000;
    d.index.scanAll = async () => [claudeMeta(S2, 2000), claudeMeta('33333333-3333-4333-8333-333333333333', 1500)];
    await hub.refresh();
    expect(state.state.sessions.map((s) => [s.sessionId, s.agent])).toEqual([[S, 'claude'], [S2, 'claude']]);
    expect(await pendingRows()).toEqual(['codex']);
  });
});

describe('a chat of an agent this version does not know', () => {
  const S3 = '33333333-3333-4333-8333-333333333333';
  const UNSUPPORTED = "This chat's agent is not supported by this version of the hub.";
  beforeEach(() => { state.addSession({ sessionId: S2, cwd: CWD, origin: 'created', agent: 'gemini' }); });

  it('lists as saved, not as Claude', async () => {
    expect((await hub.list()).find((i) => i.sessionId === S2)).toMatchObject({ agent: 'gemini', state: 'stopped', live: false });
  });

  it('cannot be opened: selecting it warns and sends no helper command', async () => {
    expect(await hub.selectSession(S2)).toBe('refused');
    expect(d.notes).toEqual([UNSUPPORTED]);
    expect(d.levels).toEqual(['warning']);
    expect(embedded!.calls).toEqual([]);
    expect(d.shown).toBe(0);
    expect(hub.view()).toEqual({ showing: {}, opening: null, stopping: [] });
  });

  it('selecting a saved Codex chat while Codex failed refuses with the reason and sends no helper command', async () => {
    statuses.codex = { id: 'codex', version: null, state: 'failed', error: 'spawn EPERM' };
    state.addSession({ sessionId: S3, cwd: CWD, origin: 'created', agent: 'codex' });
    expect(await hub.selectSession(S3)).toBe('refused');
    expect(d.notes).toEqual(['Codex could not start: spawn EPERM']);
    expect(embedded!.calls).toEqual([]);
  });

  it('is not reopened by restore, and the others still are', async () => {
    state.update(S, { open: true });
    state.update(S2, { open: true });
    await hub.restore();
    expect(editorCalls()).toEqual([['open', { agent: 'claude', sessionId: S, folder: CWD }]]);
    expect(state.state.sessions.find((s) => s.sessionId === S2)!.open).toBe(false);
    expect(d.notes).toEqual([]);
  });

  it('a Codex chat shows its attention flag only while Codex can start (main refreshes the list on every status change)', async () => {
    const S3 = '33333333-3333-4333-8333-333333333333';
    state.addSession({ sessionId: S3, cwd: CWD, origin: 'created', agent: 'codex' });
    state.update(S3, { attention: true });
    const stateOf = async () => (await hub.list()).find((i) => i.sessionId === S3)!.state;
    expect(await stateOf()).toBe('interaction');
    statuses.codex = { id: 'codex', version: null, state: 'failed', error: 'x' };
    expect(await stateOf()).toBe('stopped');
    statuses.codex = { id: 'codex', version: null, state: 'starting' };
    expect(await stateOf()).toBe('interaction');
  });

  it('never shows the attention flag, which nothing could clear: not after a restore of it working, nor one saved by a newer hub', async () => {
    statuses.codex = { id: 'codex', version: null, state: 'failed', error: 'x' };
    state.addSession({ sessionId: S3, cwd: CWD, origin: 'created', agent: 'codex' });
    state.update(S2, { open: true, working: true });
    state.update(S3, { attention: true });
    await hub.restore();
    expect(state.state.sessions.find((s) => s.sessionId === S2)!.attention).not.toBe(true);
    const rows = await hub.list();
    expect(rows.find((i) => i.sessionId === S2)!.state).toBe('stopped');
    expect(rows.find((i) => i.sessionId === S3)!.state).toBe('stopped');
  });

  it('a Claude registry entry with its id is not stopped as its chat, and it can still be archived and detached', async () => {
    registry = [run(10, S2, CWD, 'busy')];
    expect(await hub.close(S2)).toBe('none');
    expect(editorCalls()).toEqual([]);
    await hub.archive(S2);
    expect(state.state.sessions.find((s) => s.sessionId === S2)!.archived).toBe(true);
    await hub.detach(S2);
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S]);
  });

  it('attach refuses its id under another agent and adds nothing of that batch', async () => {
    await expect(hub.attach([{ sessionId: S3, cwd: CWD, agent: 'claude' }, { sessionId: S2, cwd: CWD, agent: 'claude' }]))
      .rejects.toThrow('already in the hub under another agent');
    expect(state.state.sessions.map((s) => [s.sessionId, s.agent])).toEqual([[S, 'claude'], [S2, 'gemini']]);
  });
});

describe('Codex chats', () => {
  const cid = (n: number) => `c000000${n}-0000-4000-8000-000000000000`;
  const [C1, C2, C3, C4, C5] = [1, 2, 3, 4, 5].map(cid);
  const codexLive = (id: string, status: LiveStatus = 'idle', cwd = CWD): LiveThread => ({ id, cwd, status, hubPlaced: true });
  const addCodex = (id: string, cwd = CWD) => state.addSession({ sessionId: id, cwd, origin: 'created', agent: 'codex' });
  const sess = (id: string) => state.state.sessions.find((s) => s.sessionId === id);
  const rows = async () => Object.fromEntries((await hub.list()).map((i) => [i.sessionId ?? 'pending', i.state]));
  const pendingIds = async () => (await hub.list()).filter((i) => i.pendingId).map((i) => i.pendingId);
  const live = async (...ts: LiveThread[]) => { hub.onAgentLive(ts, []); await hub.refresh(); };

  it('chatStarted with a pendingId binds that pending chat out of two in one folder', async () => {
    const a = await hub.newSession(CWD, 'codex');
    const b = await hub.newSession(CWD, 'codex');
    await hub.onChatStarted({ sessionId: C1, folder: CWD, pendingId: b });
    expect(sess(C1)).toMatchObject({ cwd: CWD, origin: 'created', agent: 'codex' });
    expect(await pendingIds()).toEqual([a]);
    expect(hub.view().showing).toEqual({ sessionId: C1 }); // b was the chat on screen
    await hub.onChatStarted({ sessionId: C2, folder: CWD, pendingId: a });
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S, C1, C2]);
    expect(await pendingIds()).toEqual([]);
  });

  it('an agentLive before new resolved keeps the pending chat; after it, a pending missing from openPending goes', async () => {
    let release!: () => void;
    d.helpers.waitFor = () => new Promise((res) => { release = () => res(embedded as unknown as HelperConn); });
    const starting = hub.newSession(CWD, 'codex');
    await vi.waitFor(() => expect(release).toBeDefined());
    const [id] = await pendingIds();
    hub.onAgentLive([], []); // the tab is not there yet: new has not answered
    expect(await pendingIds()).toEqual([id]);
    release();
    await starting;
    hub.onAgentLive([], [id!]);
    expect(await pendingIds()).toEqual([id]);
    hub.onAgentLive([], []); // the tab closed unused
    expect(await pendingIds()).toEqual([]);
    expect(hub.view().showing).toEqual({});
  });

  it('helperGone drops the placed Codex pending chats and the screen that showed one, not an unplaced one', async () => {
    const placed = await hub.newSession(CWD, 'codex');
    expect(hub.view().showing).toEqual({ pendingId: placed });
    let release!: () => void;
    d.helpers.waitFor = () => new Promise((res) => { release = () => res(embedded as unknown as HelperConn); });
    const starting = hub.newSession(CWD, 'codex'); // new has not answered: no tab yet
    await vi.waitFor(() => expect(release).toBeDefined());
    hub.helperGone(); // every hello closes all Codex tabs
    const [unplaced] = await pendingIds();
    expect(unplaced).not.toBe(placed);
    expect(await pendingIds()).toHaveLength(1);
    expect(hub.view().showing).toEqual({});
    release();
    await starting;
  });

  it('a Codex pending chat outlives PENDING_TTL_MS while its tab is open', async () => {
    const codex = await hub.newSession(CWD, 'codex');
    await hub.newSession(CWD);
    nowMs += 11 * 60_000;
    hub.onAgentLive([], [codex]);
    await hub.refresh();
    expect(await pendingIds()).toEqual([codex]); // Claude's expired, Codex's did not
  });

  describe('an unused new chat behind another one', () => {
    let blank: string;
    beforeEach(async () => {
      blank = await hub.newSession(CWD, 'codex');
      hub.onAgentLive([], [blank]);
      await hub.selectSession(S);
      embedded!.calls.length = 0;
    });
    const onCall = (cmd: string, then: () => unknown) => embedded!.call.mockImplementation(async (c: string, args?: unknown) => {
      embedded!.calls.push([c, args]);
      return c === cmd ? then() : c === 'terminals' ? [] : undefined;
    });

    it('showPending brings its tab back with the same pending id', async () => {
      expect(await hub.showPending(blank)).toBe('opened');
      expect(editorCalls()).toEqual([['new', { agent: 'codex', folder: CWD, pendingId: blank }]]);
      expect(hub.view()).toEqual({ showing: { pendingId: blank }, opening: null, stopping: [] });
      expect(await pendingIds()).toEqual([blank]);
    });

    it('a failed showPending keeps the row and the chat that was on screen', async () => {
      failCmd = 'new';
      await expect(hub.showPending(blank)).rejects.toThrow('new failed');
      expect(await pendingIds()).toEqual([blank]);
      expect(hub.view()).toEqual({ showing: { sessionId: S }, opening: null, stopping: [] });
    });

    it('a chat that gets its id while showPending runs is the one on screen', async () => {
      onCall('new', () => hub.onChatStarted({ sessionId: C1, folder: CWD, pendingId: blank }));
      await hub.showPending(blank);
      expect(hub.view().showing).toEqual({ sessionId: C1 });
      expect(await pendingIds()).toEqual([]);
    });

    it('a showPending replaced by a later click sends nothing', async () => {
      const first = hub.showPending(blank);
      const second = hub.selectSession(S);
      expect(await first).toBe('refused');
      await second;
      expect(editorCalls().map((c) => c[0])).toEqual(['open']);
    });

    it('closePending behind another chat closes its tab and leaves that chat on screen', async () => {
      await hub.closePending(blank);
      expect(editorCalls()).toEqual([['close', { agent: 'codex', pendingId: blank }]]);
      expect(await pendingIds()).toEqual([]);
      expect(hub.view()).toEqual({ showing: { sessionId: S }, opening: null, stopping: [] });
      expect(d.hidden).toBe(0);
    });

    it('closePending of the chat on screen hides the editor, also when the snapshot dropped the row first', async () => {
      await hub.showPending(blank);
      onCall('close', () => hub.onAgentLive([], []));
      await hub.closePending(blank);
      expect(await pendingIds()).toEqual([]);
      expect(hub.view().showing).toEqual({});
      expect(d.hidden).toBe(1);
    });

    it('a failed closePending keeps the row', async () => {
      failCmd = 'close';
      await expect(hub.closePending(blank)).rejects.toThrow('close failed');
      expect(await pendingIds()).toEqual([blank]);
      expect(hub.view().stopping).toEqual([]);
    });

    it('neither touches a chat that got its id before its turn in the queue', async () => {
      const acts = [hub.showPending(blank), hub.closePending(blank)];
      await hub.onChatStarted({ sessionId: C1, folder: CWD, pendingId: blank });
      await Promise.all(acts);
      expect(editorCalls()).toEqual([]);
      expect(sess(C1)).toBeDefined();
      expect(hub.view().showing).toEqual({ sessionId: S });
    });
  });

  it('chatStarted with replaces moves the chat and restarts its terminal', async () => {
    addCodex(C1, 'C:\\Repos\\Other');
    await live(codexLive(C1, 'idle', 'C:\\Repos\\Other'));
    expect(await hub.selectSession(C1)).toBe('opened');
    embedded!.calls.length = 0;
    await hub.onChatStarted({ sessionId: C2, folder: CWD, replaces: C1 });
    expect(sess(C2)).toMatchObject({ cwd: 'C:\\Repos\\Other', origin: 'created', agent: 'codex' }); // the old chat's folder
    expect(sess(C1)).toBeDefined();
    expect(hub.view().showing).toEqual({ sessionId: C2 });
    await vi.waitFor(() => expect(embedded!.calls.filter((c) => c[0] === 'restartTerminal')).toEqual([['restartTerminal', { from: C1, sessionId: C2, visible: true }]]));
  });

  it('chatStarted with branchOf adds the branch in its folder and puts it on screen when the chat it left was there', async () => {
    addCodex(C1, 'C:\\Repos\\Other');
    await live(codexLive(C1, 'idle', 'C:\\Repos\\Other'));
    expect(await hub.selectSession(C1)).toBe('opened');
    embedded!.calls.length = 0;
    await hub.onChatStarted({ sessionId: C2, folder: 'C:\\Repos\\Other', branchOf: C1 });
    expect(sess(C2)).toMatchObject({ cwd: 'C:\\Repos\\Other', origin: 'created', agent: 'codex' });
    expect(sess(C1)).toBeDefined();
    await vi.waitFor(() => expect(hub.view().showing).toEqual({ sessionId: C2 }));
    expect(state.state.lastShown).toBe(C2); // a restart brings the branch back on screen, not the chat it left
    expect(embedded!.calls.filter((c) => c[0] === 'showTerminal')).toEqual([['showTerminal', { sessionId: C2, visible: true }]]);
    await hub.onChatStarted({ sessionId: C3, folder: CWD, branchOf: C1 }); // its tab is not on screen: the screen stays
    expect(sess(C3)).toMatchObject({ cwd: CWD });
    expect(hub.view().showing).toEqual({ sessionId: C2 });
  });

  it('chatStarted adopts an unknown id as created, and leaves a known one alone', async () => {
    await hub.onChatStarted({ sessionId: C1, folder: CWD });
    expect(sess(C1)).toMatchObject({ cwd: CWD, origin: 'created', agent: 'codex' });
    state.update(C1, { archived: true });
    await hub.onChatStarted({ sessionId: C1, folder: 'C:\\Elsewhere' });
    expect(sess(C1)).toMatchObject({ cwd: CWD, archived: true });
    expect(state.state.sessions).toHaveLength(2);
  });

  it('chatStarted for a detached id adopts nothing', async () => {
    addCodex(C1);
    await hub.detach(C1);
    const p = await hub.newSession(CWD, 'codex');
    await hub.onChatStarted({ sessionId: C1, folder: CWD, pendingId: p });
    await hub.onChatStarted({ sessionId: C1, folder: CWD });
    await hub.onChatStarted({ sessionId: C1, folder: CWD, replaces: S });
    expect(state.state.sessions.map((s) => s.sessionId)).toEqual([S]);
    expect(await pendingIds()).toEqual([p]);
  });

  it('maps the Codex snapshot to rows: busy Working, waiting Needs you, error Error, idle Idle, absent Stopped', async () => {
    for (const id of [C1, C2, C3, C4, C5]) addCodex(id);
    await live(codexLive(C1, 'busy'), codexLive(C2, 'waiting'), codexLive(C3, 'error'), codexLive(C4, 'idle'));
    expect(await rows()).toMatchObject({ [C1]: 'working', [C2]: 'interaction', [C3]: 'error', [C4]: 'idle', [C5]: 'stopped' });
    expect((await hub.list()).filter((i) => i.live).map((i) => i.sessionId)).toEqual([C1, C2, C3, C4]);
    expect(sess(C1)).toMatchObject({ open: true, working: true });
    expect(sess(C5)).toMatchObject({ open: false });
  });

  it('flags a Codex chat that finished unseen', async () => {
    addCodex(C1);
    await live(codexLive(C1, 'busy'));
    await live(codexLive(C1, 'idle'));
    expect(sess(C1)!.attention).toBe(true);
    expect((await rows())[C1]).toBe('interaction');
  });

  it('every Codex row reads Stopped once the helper is gone', async () => {
    for (const id of [C1, C2, C3]) addCodex(id);
    await live(codexLive(C1, 'idle'), codexLive(C2, 'waiting'), codexLive(C3, 'error'));
    expect(await rows()).toMatchObject({ [C1]: 'idle', [C2]: 'interaction', [C3]: 'error' });
    hub.helperGone();
    await hub.refresh();
    expect(await rows()).toMatchObject({ [C1]: 'stopped', [C2]: 'stopped', [C3]: 'stopped' });
    expect(hub.isLive(C1)).toBe(false);
  });

  it('Stop on a busy Codex chat asks, then sends close with agent codex', async () => {
    addCodex(C1);
    await live(codexLive(C1, 'busy'));
    d.ui.confirm = vi.fn(async () => 1);
    expect(await hub.close(C1)).toBe('cancelled');
    expect(editorCalls()).toEqual([]);
    d.ui.confirm = vi.fn(async () => 0);
    expect(await hub.close(C1)).toBe('closed');
    expect(d.ui.confirm).toHaveBeenCalledWith('This chat is still working. Stopping it ends what it is doing.', ['Stop', 'Cancel']);
    expect(editorCalls()).toEqual([['close', { agent: 'codex', sessionId: C1, folder: CWD }]]); // never endChat
  });

  it('Stop on an idle Codex chat sends close without asking', async () => {
    addCodex(C1);
    await live(codexLive(C1, 'idle'));
    d.ui.confirm = vi.fn(async () => 0);
    expect(await hub.close(C1)).toBe('closed');
    expect(d.ui.confirm).not.toHaveBeenCalled();
    expect(editorCalls()).toEqual([['close', { agent: 'codex', sessionId: C1, folder: CWD }]]);
  });

  it('a Codex chat the helper does not list is not stopped, and a Claude registry entry with its id does not stop it', async () => {
    addCodex(C1);
    registry = [run(10, C1, CWD, 'busy')];
    expect(await hub.close(C1)).toBe('none');
    expect(editorCalls()).toEqual([]);
  });

  it('busySessions counts busy Codex threads that are not listed', async () => {
    addCodex(C1);
    registry = [run(10, S, CWD, 'busy')];
    await live(codexLive(C1, 'idle'), codexLive(C2, 'busy'), codexLive(C3, 'waiting'));
    expect(await hub.busySessions()).toEqual([S, C2]);
    hub.helperGone();
    expect(await hub.busySessions()).toEqual([S]);
  });

  describe('handover', () => {
    const REFUSE = 'This chat is open elsewhere. Close it there, then select it again.';
    const WARN = 'This chat is also running elsewhere; opening it here too may conflict.';
    const holds = (h: 'editor' | 'other' | null) => { d.codexHolder = vi.fn(async () => h); };
    const lock = (l: 'held' | 'stale' | 'absent') => { d.codexLock = vi.fn(() => l); };
    // A rollout with a last turn state, written `ageMs` before the hub's clock.
    const rollout = async (lastTurn: string, ageMs: number) => {
      const file = path.join(dir, 'rollout.jsonl');
      await fs.writeFile(file, '{}\n');
      nowMs = (await fs.stat(file)).mtimeMs + ageMs;
      d.index = { ...d.index, meta: async () => ({ sessionId: C1, agent: 'codex', file, cwd: CWD, title: null, entrypoint: null, lastActivity: 0, apiError: false, lastTurn }) as unknown as SessionMeta };
    };

    it('reopens at start every Codex chat that was open at Quit, though their lock files remain', async () => {
      addCodex(C1); addCodex(C2);
      state.update(C1, { open: true }); state.update(C2, { open: true });
      lock('stale'); // the file a quit leaves behind for every loaded thread
      await hub.restore();
      expect(openedIds()).toEqual([C1, C2]);
      expect(d.notes).toEqual([]);
    });

    it('opens a chat stopped a moment ago without a lock check', async () => {
      addCodex(C1);
      await live(codexLive(C1));
      await hub.close(C1);
      await live(); // gone from the snapshot, but its app-server still holds the lock for a while
      lock('held');
      expect(await hub.selectSession(C1)).toBe('opened');
      expect(d.codexLock).not.toHaveBeenCalled();
      expect(d.notes).toEqual([]);
    });

    it('refuses a Codex chat whose lock is held by someone else', async () => {
      addCodex(C1);
      holds(null); lock('held');
      expect(await hub.selectSession(C1)).toBe('refused');
      expect(d.notes).toEqual([REFUSE]);
      expect(openedIds()).toEqual([]);
    });

    it('refuses a Codex chat open in an editor', async () => {
      addCodex(C1);
      holds('editor'); lock('absent');
      expect(await hub.selectSession(C1)).toBe('refused');
      expect(d.notes).toEqual([REFUSE]);
      expect(openedIds()).toEqual([]);
    });

    it('warns and opens a Codex chat held by a terminal', async () => {
      addCodex(C1);
      holds('other'); lock('held'); // a pid names it, so the held lock does not refuse
      expect(await hub.selectSession(C1)).toBe('opened');
      expect(d.notes).toEqual([WARN]);
      expect(openedIds()).toEqual([C1]);
    });

    it('warns for an open turn written in the last 2 minutes by someone else', async () => {
      addCodex(C1);
      await rollout('open', 60_000);
      expect(await hub.selectSession(C1)).toBe('opened');
      expect(d.notes).toEqual([WARN]);
      expect(openedIds()).toEqual([C1]);
    });

    it('does not warn when the turn is finished, the file is older than 2 minutes, or the hub had the chat open', async () => {
      addCodex(C1);
      await rollout('complete', 60_000);
      await hub.selectSession(C1);
      await rollout('open', 3 * 60_000);
      await hub.selectSession(C1);
      await rollout('open', 60_000);
      state.update(C1, { open: true });
      await hub.selectSession(C1);
      expect(d.notes).toEqual([]);
      expect(openedIds()).toEqual([C1, C1, C1]);
    });

    it('does not warn for an open turn written 30 s ago in a chat the hub itself just stopped', async () => {
      addCodex(C1);
      await rollout('open', 30_000);
      await live(codexLive(C1));
      await hub.close(C1);
      await live(); // out of the snapshot, but its own app-server may still be writing
      expect(await hub.selectSession(C1)).toBe('opened');
      expect(d.notes).toEqual([]);
    });

    it('restore skips a Codex chat held by an editor, silently', async () => {
      addCodex(C1); addCodex(C2);
      state.update(C1, { open: true }); state.update(C2, { open: true });
      d.codexHolder = async (id) => (id === C1 ? 'editor' : null);
      await hub.restore();
      expect(openedIds()).toEqual([C2]);
      expect(sess(C1)!.open).toBe(false);
      expect(d.notes).toEqual([]);
    });

    it('restore skips a Codex chat whose lock is held and names no process, and never takes the open-turn guess', async () => {
      addCodex(C1); addCodex(C2);
      state.update(C1, { open: true }); state.update(C2, { open: true });
      d.codexLock = (id) => (id === C1 ? 'held' : 'stale');
      await rollout('open', 1000);
      await hub.restore();
      expect(openedIds()).toEqual([C2]);
      expect(d.notes).toEqual([]);
    });

    it('restore reopens the Codex chat shown at Quit, though the editor locked it after the first reopen, and a select right after does not refuse', async () => {
      addCodex(C1);
      state.update(S, { open: true }); state.update(C1, { open: true });
      state.state.lastShown = C1;
      // The editor's own restored tab resumes the thread while the Claude chat reopens: its app-server then holds the lock.
      d.codexLock = vi.fn(() => (openedIds().length ? 'held' : 'absent'));
      await hub.restore();
      expect(openedIds()).toEqual([S, C1]);
      expect(sess(C1)!.open).toBe(true);
      expect(d.notes).toEqual([]);
      embedded!.calls.length = 0;
      expect(await hub.selectSession(C1)).toBe('opened'); // within the lock's ~60 s, before any snapshot names it
      expect(openedIds()).toEqual([C1]);
      expect(d.notes).toEqual([]);
    });

    it('a chat in the snapshot opens without a holder check', async () => {
      addCodex(C1);
      await live(codexLive(C1));
      holds('editor'); lock('held');
      expect(await hub.selectSession(C1)).toBe('opened');
      expect(d.codexHolder).not.toHaveBeenCalled();
      expect(d.codexLock).not.toHaveBeenCalled();
      expect(d.notes).toEqual([]);
    });

    it('a failed process listing does not stop the chat from opening', async () => {
      addCodex(C1);
      d.codexHolder = async () => { throw new Error('powershell timed out'); };
      expect(await hub.selectSession(C1)).toBe('opened');
    });
  });

  describe('openChat for Codex (D47)', () => {
    const REFUSE = 'This chat is open elsewhere. Close it there, then select it again.';
    const S4 = '44444444-4444-4444-8444-444444444444';
    const OTHER = 'D:\\Other';
    const meta = (over: object = {}): SessionMeta => ({ sessionId: C4, agent: 'codex', file: 'x', cwd: OTHER, title: null, entrypoint: 'vscode', lastActivity: 0, apiError: false, lastTurn: 'complete', fullAccess: false, ...over }) as unknown as SessionMeta;
    const metaIs = (m: SessionMeta | null) => { d.index = { ...d.index, meta: vi.fn(async () => m) }; };

    it('openChat for a held Codex chat selects it, so its open tab comes forward', async () => {
      addCodex(C1); addCodex(C2);
      await hub.selectSession(C1);
      embedded!.calls.length = 0;
      await hub.openChat(C2, 'codex', OTHER); // the folder on record, not the helper's, opens a held chat
      expect(editorCalls()).toEqual([['open', { agent: 'codex', sessionId: C2, folder: CWD }]]);
      expect(hub.view().showing).toEqual({ sessionId: C2 });
      expect(sess(C2)).toMatchObject({ cwd: CWD, origin: 'created' });
    });

    it('openChat brings a detached Codex chat back', async () => {
      addCodex(C1);
      await hub.detach(C1);
      expect(sess(C1)).toBeUndefined();
      metaIs(meta({ sessionId: C1, cwd: CWD }));
      await hub.openChat(C1, 'codex');
      expect(sess(C1)).toMatchObject({ cwd: CWD, origin: 'attached', agent: 'codex' });
      expect(openedIds()).toEqual([C1]);
    });

    it('openChat adds an attachable Codex chat from another folder and opens it there', async () => {
      metaIs(meta());
      await hub.openChat(C4, 'codex');
      expect(sess(C4)).toMatchObject({ cwd: OTHER, origin: 'attached', agent: 'codex', archived: false });
      expect(editorCalls()).toEqual([['open', { agent: 'codex', sessionId: C4, folder: OTHER }]]);
      expect(hub.view().showing).toEqual({ sessionId: C4 });
      expect(d.notes).toEqual([]);
    });

    it('openChat asks before a full-access Codex chat; Cancel adds nothing', async () => {
      metaIs(meta({ fullAccess: true }));
      const asked: [string, string[]][] = [];
      let answer = 1;
      d.ui.confirm = async (m, b) => { asked.push([m, b]); return answer; };
      await hub.openChat(C4, 'codex');
      expect(asked).toEqual([['This chat runs with full access and no approvals. Open it anyway?', ['Open', 'Cancel']]]);
      expect(sess(C4)).toBeUndefined();
      expect(editorCalls()).toEqual([]);
      answer = 0;
      await hub.openChat(C4, 'codex');
      expect(sess(C4)).toMatchObject({ cwd: OTHER, origin: 'attached', agent: 'codex' });
      expect(openedIds()).toEqual([C4]);
    });

    it.each(['subagent', 'exec', 'mcp', 'custom'])('openChat refuses a %s Codex chat with a notice', async (entrypoint) => {
      metaIs(meta({ entrypoint }));
      await hub.openChat(C4, 'codex');
      expect(d.notes).toEqual(['This Codex chat cannot be opened in the hub.']);
      expect(d.levels).toEqual(['info']);
      expect(sess(C4)).toBeUndefined();
      expect(editorCalls()).toEqual([]);
    });

    it('openChat with no folder and no rollout gives the folder notice', async () => {
      metaIs(null);
      await hub.openChat(C4, 'codex');
      expect(d.notes).toEqual(['That chat could not be opened: its folder is unknown.']);
      expect(d.levels).toEqual(['info']);
      metaIs(meta({ cwd: '/not/a/drive' }));
      await hub.openChat(C4, 'codex');
      expect(d.notes).toEqual(Array(2).fill('That chat could not be opened: its folder is unknown.'));
      expect(sess(C4)).toBeUndefined();
      expect(editorCalls()).toEqual([]);
    });

    it('Cancel on a detached full-access chat leaves it detached', async () => {
      addCodex(C4);
      await hub.detach(C4);
      metaIs(meta({ fullAccess: true }));
      d.ui.confirm = async () => 1;
      await hub.openChat(C4, 'codex');
      await hub.onChatStarted({ sessionId: C4, folder: OTHER }); // a detached id is adopted by nothing
      expect(sess(C4)).toBeUndefined();
    });

    it('openChat adds a branch with no rollout yet in the folder the helper gave', async () => {
      metaIs(null);
      await hub.openChat(C4, 'codex', OTHER);
      expect(d.index.meta).toHaveBeenCalledWith(C4, OTHER, 'codex');
      expect(sess(C4)).toMatchObject({ cwd: OTHER, origin: 'attached', agent: 'codex' });
      expect(editorCalls()).toEqual([['open', { agent: 'codex', sessionId: C4, folder: OTHER }]]);
      expect(d.notes).toEqual([]);
    });

    it('openChat for a Codex chat open in an editor is refused like a select', async () => {
      d.codexHolder = async () => 'editor';
      addCodex(C1);
      await hub.openChat(C1, 'codex');
      expect(d.notes).toEqual([REFUSE]);
      metaIs(meta());
      await hub.openChat(C4, 'codex');
      expect(d.notes).toEqual([REFUSE, REFUSE]);
      expect(editorCalls()).toEqual([]);
    });

    it('openChat without agent keeps the Claude behaviour', async () => {
      metaIs(meta());
      await hub.openChat(S4);
      expect(sess(S4)).toBeUndefined();
      expect(editorCalls()).toEqual([]);
      expect(d.index.meta).not.toHaveBeenCalled();
      state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached', agent: 'claude' });
      await hub.openChat(S2);
      expect(openedIds()).toEqual([S2]);
      expect(d.notes).toEqual([]);
    });
  });

  it('restore reopens an open Codex chat with open agent codex', async () => {
    addCodex(C1);
    state.update(C1, { open: true });
    await hub.restore();
    expect(editorCalls()).toEqual([['open', { agent: 'codex', sessionId: C1, folder: CWD }]]);
  });

  it('Archive and Detach stop a live Codex chat through close, not endChat', async () => {
    addCodex(C1); addCodex(C2);
    await live(codexLive(C1), codexLive(C2));
    await hub.archive(C1);
    await hub.detach(C2);
    expect(editorCalls().map((c) => c[0])).toEqual(['close', 'close']);
    expect(editorCalls().map((c) => (c[1] as { agent: string }).agent)).toEqual(['codex', 'codex']);
    expect(sess(C1)!.archived).toBe(true);
    expect(sess(C2)).toBeUndefined();
  });

  describe('Codex failing', () => {
    const failed = (canReload?: boolean): AgentStatus => ({ id: 'codex', version: null, state: 'failed', error: 'boom', ...(canReload === undefined ? {} : { canReload }) });

    it('after initialize offers Reload Editor once per hub session; a failed start offers none', async () => {
      hub.onCodexFailed(failed()); // a failed start
      expect(d.notes).toEqual(['Codex could not start: boom']);
      expect(d.acts).toEqual([undefined]);
      hub.onCodexFailed(failed(true));
      expect(d.notes.at(-1)).toBe('Codex stopped working: boom. Reload the editor to start it again.');
      expect(d.levels.at(-1)).toBe('error');
      expect(d.acts.at(-1)!.map((a) => a.label)).toEqual(['Reload Editor']);
      await d.acts.at(-1)![0]!.run();
      expect(d.reloaded).toBe(1);
      hub.onCodexFailed(failed(true)); // offered already in this hub session
      expect(d.notes.at(-1)).toBe('Codex could not start: boom');
      expect(d.acts.at(-1)).toBeUndefined();
    });
  });

  it('refusedOpen says Codex chats open from the hub', () => {
    hub.refusedOpen();
    expect(d.notes).toEqual(["Codex chats open from the hub's list, not from inside a chat."]);
    expect(d.levels).toEqual(['info']);
  });

  it('never writes under the Codex home', async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-codexhome-'));
    await fs.cp(path.resolve('test/fixtures/codex'), home, { recursive: true });
    const claudeHome = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-claudehome-'));
    const before = await hashDir(home);
    const inHome = (p: unknown) => typeof p === 'string' && path.resolve(p).toLowerCase().startsWith(home.toLowerCase());
    const WRITE = nodeFs.constants.O_WRONLY | nodeFs.constants.O_RDWR | nodeFs.constants.O_CREAT | nodeFs.constants.O_TRUNC | nodeFs.constants.O_APPEND;
    const writeFlag = (f: unknown) => (typeof f === 'number' ? (f & WRITE) !== 0 : typeof f === 'string' && /[wa+]/.test(f));
    const writes: string[] = [];
    const guard = (name: 'open' | 'writeFile' | 'mkdir' | 'rename' | 'rm') => {
      const real = (nodeFs.promises as any)[name];
      return vi.spyOn(nodeFs.promises as any, name).mockImplementation((...a: unknown[]) => {
        if (name === 'open' ? inHome(a[0]) && writeFlag(a[1]) : a.some(inHome)) { writes.push(name); throw new Error(`${name} under the Codex home`); }
        return real(...a);
      });
    };
    const realOpenSync = nodeFs.openSync;
    const spies = [guard('open'), guard('writeFile'), guard('mkdir'), guard('rename'), guard('rm'),
      vi.spyOn(nodeFs, 'openSync').mockImplementation(((p: unknown, f?: unknown, m?: unknown) => {
        if (inHome(p) && writeFlag(f)) { writes.push('openSync'); throw new Error('openSync under the Codex home'); }
        return (realOpenSync as any)(p, f, m);
      }) as typeof nodeFs.openSync)];
    try {
      const real = new Hub({ ...d, index: createSessions(new SessionIndex(claudeHome), new CodexIndex(home)) });
      const T = '01a26f68-d6ba-75b3-8dd3-0767901efaf9', T2 = '01a26f68-f584-77e0-8c73-cdf48fcf4d3c';
      const p = await real.newSession(CWD, 'codex');
      await real.onChatStarted({ sessionId: T, folder: CWD, pendingId: p });
      real.onAgentLive([codexLive(T, 'busy')], []);
      await real.refresh();
      await real.attach([{ sessionId: T2, cwd: CWD, agent: 'codex' }]);
      await real.list();
      await real.selectSession(T2);
      d.ui.confirm = async () => 0;
      await real.close(T);
      await real.detach(T2);
      real.onAgentLive([], []);
      await real.refresh();
      expect((await real.list()).map((i) => i.sessionId)).toEqual([S, T]);
    } finally { for (const s of spies) s.mockRestore(); }
    expect(writes).toEqual([]);
    expect(await hashDir(home)).toBe(before);
  });
});

describe('listItem', () => {
  it('builds the row from the session, its meta and state', () => {
    const s = state.state.sessions[0]!;
    expect(listItem(s, { title: 'T', lastActivity: 5 } as SessionMeta, 'idle', true)).toEqual({
      sessionId: S, pendingId: null, agent: 'claude', cwd: CWD, workspaceName: 'Demo', title: 'T', lastActivity: 5, addedAt: Date.parse(s.addedAt), archived: false, state: 'idle', live: true,
    });
    expect(listItem(s, null, 'stopped', false)).toMatchObject({ title: 'Untitled chat', lastActivity: Date.parse(s.addedAt) });
  });
});
it('a wait for the editor helper that fails (server exited) ends the open and clears opening', async () => {
  d.helpers.waitFor = () => Promise.reject(new Error('The editor server stopped (exit 1).'));
  await expect(hub.selectSession(S)).rejects.toThrow('The editor server stopped');
  expect(hub.view()).toEqual({ showing: {}, opening: null, stopping: [] });
});
