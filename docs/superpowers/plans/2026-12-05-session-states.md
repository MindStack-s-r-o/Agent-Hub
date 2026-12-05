# Session States, Stop, and Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every chat row shows STOPPED / IDLE / WORKING / INTERACTION / ERROR; the context menu has Stop (only while
running); a hub restart reopens the chats that were open and keeps the attention marks.

**Architecture:** `Hub.capture` (inside `refresh`) becomes the one place that knows which chats are live in the hub's
editor and their registry status; `list()` and the context menu read that. Three optional per-chat fields plus
`lastShown` persist in `state.json`. ERROR is read from the transcript by `readSessionMeta`.

**Tech Stack:** Electron 45, TypeScript, vitest 5 (run from the PowerShell tool), plain DOM renderer.

**Spec:** `docs/superpowers/specs/2026-12-05-session-states-design.md`

## Global Constraints

- Windows only. No new dependencies.
- Run tests with the PowerShell tool: `npx vitest run <file>` (from Git Bash every file fails with "Vitest failed to find
  the runner"). Typecheck: `npx tsc --noEmit -p tsconfig.json`.
- Another session (theme-and-lockdown) works in the same tree and leaves uncommitted changes in shared files. Work from
  the files as they are; never revert or reformat its hunks. **Commit steps: stage only the files the task lists. The
  user decided (2026-12-05) that these commits go on top and may include the other session's hunks in those files.**
- State priority (highest wins): WORKING > INTERACTION (`waiting`) > ERROR > INTERACTION (attention flag) > IDLE > STOPPED.
- Live states (IDLE, WORKING, `waiting`) come only from registry entries whose pid is a hub pid. ERROR comes from the
  transcript wherever the chat ran.
- Labels: menu item `Stop`; confirm text `This chat is still working. Stopping it ends what it is doing.`, buttons
  `['Stop', 'Cancel']`. Mark accessible labels: `Idle`, `Working`, `Needs you`, `Error`.

## Review Focus

1. A chat the user stops (Stop, Detach, Reload editor) while it works and is not shown must not get the `!`. Task 3 tests
   it.
2. Restart after a crash (no quit path): chats with `open: true` reopen, chats with `working: true` get `!`, and the first
   refresh (which sees no live chats yet) must not set `open: false` on chats still waiting to be restored. Task 4 tests
   it.
3. Restore of an archived chat keeps it archived and keeps its `!`. Task 4 tests it.
4. A small transcript (under 64 KB, head only) whose last user/assistant record is an API error shows ERROR, and one
   where a later user record follows the error does not. Task 1 tests it.
5. Quit while a chat works: the shutdown's last capture must not overwrite `open`, and the chat gets `!`. Task 4 tests
   it.

---

### Task 1: Crash regression test and ERROR detection in transcripts

**Files:**
- Add (already written, uncommitted): `test/e2e/crash.test.ts`
- Modify: `src/shared/types.ts` (`SessionMeta`)
- Modify: `src/main/jsonl.ts` (`readSessionMeta`)
- Test: `test/main/jsonl.test.ts`

**Interfaces:**
- Produces: `SessionMeta.apiError: boolean`: the last record of the file whose `type` is `user` or `assistant` has
  `isApiErrorMessage === true`. "Last" spans head then tail (a file of 64 KB or less is read only as head).

- [ ] **Step 1: Run the crash e2e test**

Run: `npx vitest run test/e2e/crash.test.ts --silent=false`
Expected: PASS; the `[crash]` log lists a `claude.exe` before the kill and `survivors: none`.

- [ ] **Step 2: Write the failing tests in `test/main/jsonl.test.ts`**

```ts
it('flags an API error that is the last user/assistant record, ignoring later bookkeeping records', async () => {
  const f = await tmpFile(`${ID}.jsonl`, [
    { type: 'user', message: { content: 'hi' } },
    { type: 'assistant', isApiErrorMessage: true, error: 'rate_limit' },
    { type: 'last-prompt', lastPrompt: 'hi' },
    { type: 'cost-state' },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
  expect((await readSessionMeta(f))!.apiError).toBe(true);
});

it('clears the API error once a newer user record follows it', async () => {
  const f = await tmpFile(`${ID}.jsonl`, [
    { type: 'assistant', isApiErrorMessage: true, error: 'server_error' },
    { type: 'user', message: { content: 'again' } },
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
  expect((await readSessionMeta(f))!.apiError).toBe(false);
});

it('finds an API error at the end of a file larger than the head', async () => {
  const filler = JSON.stringify({ type: 'assistant', text: 'x'.repeat(1000) }) + '\n';
  const f = await tmpFile(`${ID}.jsonl`, filler.repeat(200) + JSON.stringify({ type: 'assistant', isApiErrorMessage: true }) + '\n');
  expect((await readSessionMeta(f))!.apiError).toBe(true);
});
```

Also add `apiError: false` to the existing fixture test's `toMatchObject`.

- [ ] **Step 3: Run them to verify they fail**

Run: `npx vitest run test/main/jsonl.test.ts`
Expected: FAIL (`apiError` is `undefined`).

- [ ] **Step 4: Implement `apiError` in `readSessionMeta`**

Find the last record with `type` `user`/`assistant` in `[...head, ...tail]` (when the tail overlaps the head, the tail
wins because it comes later). Add `apiError: boolean` to `SessionMeta`, and fix every object literal of that type that
`npx tsc --noEmit -p tsconfig.json` reports (tests included).

- [ ] **Step 5: Run tests and typecheck**

Run: `npx vitest run test/main/jsonl.test.ts` then `npx tsc --noEmit -p tsconfig.json`
Expected: PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add test/e2e/crash.test.ts test/main/jsonl.test.ts src/main/jsonl.ts src/shared/types.ts
git commit -m "feat: read API errors from transcripts; guard that a hub crash kills its chats"
```

---

### Task 2: Live map in the hub and the `state` of each row

**Files:**
- Modify: `src/shared/types.ts` (`HubListItem`)
- Modify: `src/main/hub.ts` (`capture`, `list`, new `isLive`)
- Modify: `src/renderer/left.ts` (`itemRow`: keep the current dot for `state === 'working'` until Task 5)
- Test: `test/main/hub.test.ts`

**Interfaces:**
- Consumes: `SessionMeta.apiError` (Task 1).
- Produces:
  - `type ChatState = 'stopped' | 'idle' | 'working' | 'interaction' | 'error'`, exported from `src/shared/types.ts`.
  - `HubListItem.state: ChatState`, which replaces `busy`. Pending (new chat) items are `'idle'`.
  - `private live: Map<string, string>` on `Hub`: sessionId → registry status, for entries whose pid is a hub pid. It is
    rebuilt by every `capture`, and only by `capture`.
  - `isLive(sessionId: string): boolean` on `Hub`.

- [ ] **Step 1: Write the failing tests** (new `describe('chat state')` in `test/main/hub.test.ts`; `d.index.meta` stubbed
  per test)

```ts
it('derives the state from hub registry entries and the transcript', async () => {
  state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached' });
  registry = [run(10, S, CWD, 'busy'), run(99, S2, CWD, 'busy')]; // S2 runs outside the hub
  await hub.refresh();
  const st = async () => Object.fromEntries((await hub.list()).map((i) => [i.sessionId, i.state]));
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
  expect((await hub.list())[0]!.state).toBe('working');
});

it('isLive follows the last capture only', async () => {
  registry = [run(10, S, CWD)];
  expect(hub.isLive(S)).toBe(false);
  await hub.refresh();
  expect(hub.isLive(S)).toBe(true);
});
```

Update the existing `reports busy chats from the registry` test to assert `state` instead of `busy`.

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/main/hub.test.ts`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

`capture` fills `this.live` from `running` filtered by the `hubPids` it already computes. `list()` stops reading the
registry and maps each session with the priority from Global Constraints. The attention flag is added in Task 3, so for
now the order is working > waiting > error > idle > stopped. In `left.ts`, replace `i.busy` with `i.state === 'working'`.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run test/main/hub.test.ts` then `npx tsc --noEmit -p tsconfig.json`
Expected: PASS.

- [ ] **Step 5: Commit** (see the commit rule in Global Constraints)

```bash
git add src/shared/types.ts src/main/hub.ts src/renderer/left.ts test/main/hub.test.ts
git commit -m "feat: hub computes each chat's live state in one place"
```

---

### Task 3: Attention flag, persisted open/working, lastShown

**Files:**
- Modify: `src/shared/types.ts` (`HubSession`, `HubState`)
- Modify: `src/main/hub.ts`
- Test: `test/main/hub.test.ts`, `test/main/state.test.ts`

**Interfaces:**
- Consumes: `live`, `isLive`, `ChatState` (Task 2).
- Produces:
  - `HubSession.open?: boolean`, `HubSession.working?: boolean`, `HubSession.attention?: boolean`, `HubState.lastShown?: string`.
  - `HubDeps.focused(): boolean`: whether the hub window has OS focus.
  - `Hub.onWindowFocus(): Promise<void>`: clears `attention` of the shown chat and commits.
  - `private stopping: Set<string>`: chats the hub itself is stopping.
- Rules:
  - **Attention.** In `capture`, for each listed chat whose previous `live` status was `busy` and whose new status is not
    `busy` (idle, waiting, or gone), set `attention: true` unless (a) it is the shown chat and `focused()`, or (b) it is
    in `stopping` (then remove it from `stopping` once it is no longer live).
  - **Persisted facts.** `capture` writes `open = live.has(id)` and `working = live.get(id) === 'busy'` for every listed
    chat before its existing `commit()`.
  - **Selecting.** `selectSession` (after a successful open) sets `attention: false` and `lastShown`, then commits.
    `promote` sets `lastShown` too.
  - **Stopping.** `close` adds the id to `stopping` before `closeActive` and calls `void this.refresh()` after.
    `reloadEditor` adds every live id before `views.reload()` and refreshes after. `detach` goes through `close`.
  - **List state.** `list()` puts `attention` between ERROR and IDLE.

- [ ] **Step 1: Write the failing tests** (`describe('attention')`; add `focused: () => focusedFlag` to the test deps,
  default `true`)

```ts
it('flags a chat that stops working while another chat is shown', async () => {
  registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
  registry = [run(10, S, CWD, 'idle')]; await hub.refresh();
  expect(state.state.sessions[0]!.attention).toBe(true);
  expect((await hub.list())[0]!.state).toBe('interaction');
});

it('does not flag the shown chat while the window is focused, but does when it is not', async () => {
  await hub.selectSession(S);
  registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
  registry = [run(10, S, CWD, 'idle')]; await hub.refresh();
  expect(state.state.sessions[0]!.attention).toBeFalsy();
  focusedFlag = false;
  registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
  registry = [run(10, S, CWD, 'idle')]; await hub.refresh();
  expect(state.state.sessions[0]!.attention).toBe(true);
  await hub.onWindowFocus();
  expect(state.state.sessions[0]!.attention).toBe(false);
});

it('selecting a chat clears its flag and records lastShown', async () => {
  state.update(S, { attention: true });
  await hub.selectSession(S);
  expect(state.state.sessions[0]!.attention).toBe(false);
  expect(state.state.lastShown).toBe(S);
});

it('does not flag a busy chat the user stops, detaches, or reloads away', async () => {
  registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
  await hub.close(S);
  registry = []; await hub.refresh();
  expect(state.state.sessions[0]!.attention).toBeFalsy();
  // same pattern for reloadEditor()
});

it('persists open and working from each capture', async () => {
  registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
  expect(state.state.sessions[0]).toMatchObject({ open: true, working: true });
  registry = []; await hub.refresh();
  expect(state.state.sessions[0]).toMatchObject({ open: false, working: false });
});
```

In `test/main/state.test.ts`: a `state.json` without the new fields loads; one with
`open/working/attention/lastShown` round-trips through `save()` and `load()`.

Update the existing close-confirm test to the new text and buttons (Global Constraints).

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/main/hub.test.ts test/main/state.test.ts`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement the rules above.** Change the `close` confirm text and buttons as in Global Constraints.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run test/main/hub.test.ts test/main/state.test.ts` then `npx tsc --noEmit -p tsconfig.json`
Expected: PASS. (`main.ts` fails to typecheck until Task 4 passes `focused`. If so, add
`focused: () => window?.isFocused() ?? false` to the `new Hub({...})` call here.)

- [ ] **Step 5: Commit** (commit rule applies)

```bash
git add src/shared/types.ts src/main/hub.ts src/main/main.ts test/main/hub.test.ts test/main/state.test.ts
git commit -m "feat: flag chats that finish unseen; persist which chats are open and working"
```

---

### Task 4: Quit freeze and restore on start

**Files:**
- Modify: `src/main/hub.ts` (new `freeze`, `restore`)
- Modify: `src/main/main.ts` (`before-quit`, `start`, window focus)
- Test: `test/main/hub.test.ts`

**Interfaces:**
- Consumes: persisted fields and `onWindowFocus` (Task 3).
- Produces:
  - `Hub.freeze(busyIds: string[]): Promise<void>`: sets `attention: true` on listed chats in `busyIds`, saves, and from
    then on `capture` returns before it writes anything.
  - `Hub.restore(): Promise<void>`: **synchronously, before its first await**, snapshots the listed chats with
    `open: true`, sets `attention: true` on those with `working: true`, and puts the snapshot in `private restoring:
    Set<string>`. Then, for each one (the one equal to `lastShown` last), it runs one `serial(EMBEDDED)` step:
    - skip it, with `open: false`, if the registry shows it in a non-hub `claude-vscode` process;
    - otherwise `inEmbedded((c) => c.call('open', { sessionId, folder: cwd }))`, then `showing = { sessionId }`;
    - on failure, `open: false` and `ui.notify(<error text>)`;
    - remove the id from `restoring` and commit.

    Never calls `selectSession`, so it neither clears `attention` nor unarchives.
  - While an id is in `restoring`, `capture` leaves its `open` as it is.
- main.ts wiring:
  - `before-quit`: keep the `busySessions()` result. After the user confirms (or when nothing is busy), set
    `quitting = true` and `await hub?.freeze(busy)` before `unwatch`.
  - `start`: `const restored = h.restore()` **before** `await refresh()`; after `refresh`, attach
    `restored.catch((e) => status(errText(e)))`.
  - `window.on('focus', () => void hub?.onWindowFocus())`.

- [ ] **Step 1: Write the failing tests** (`describe('quit and restore')`)

```ts
it('restores open chats, lastShown last, flags the ones that were working, and keeps archived ones archived', async () => {
  state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached' });
  state.update(S, { open: true, working: true, archived: true });
  state.update(S2, { open: true });
  state.state.lastShown = S2;
  const p = hub.restore();
  registry = []; await hub.refresh(); // first capture sees nothing live yet
  expect(state.state.sessions.find((s) => s.sessionId === S2)!.open).toBe(true);
  await p;
  expect(embedded!.calls.map((c) => (c[1] as { sessionId: string }).sessionId)).toEqual([S, S2]);
  expect(state.state.sessions.find((s) => s.sessionId === S)).toMatchObject({ attention: true, archived: true });
});

it('skips a chat that is now open in VS Code', async () => {
  state.update(S, { open: true });
  registry = [run(99, S, CWD, 'idle', 'claude-vscode')];
  await hub.restore();
  expect(embedded!.calls).toEqual([]);
  expect(state.state.sessions[0]!.open).toBe(false);
});

it('freeze flags the busy chats and stops captures from writing', async () => {
  registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
  await hub.freeze([S]);
  registry = []; await hub.refresh();
  expect(state.state.sessions[0]).toMatchObject({ open: true, attention: true });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run test/main/hub.test.ts`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement `freeze`, `restore` and the main.ts wiring**

- [ ] **Step 4: Run all unit tests and typecheck**

Run: `npx vitest run test/main test/helper` then `npx tsc --noEmit -p tsconfig.json`
Expected: PASS.

- [ ] **Step 5: Commit** (commit rule applies)

```bash
git add src/main/hub.ts src/main/main.ts test/main/hub.test.ts
git commit -m "feat: reopen the chats that were open when the hub quit or crashed"
```

---

### Task 5: Row marks and the Stop menu item

**Files:**
- Modify: `src/renderer/left.ts` (`itemRow`)
- Modify: `src/renderer/left.css` (replace `.dot`)
- Modify: `src/main/main.ts` (`hub:contextMenu`)

**Interfaces:**
- Consumes: `HubListItem.state`, `Hub.isLive` (Task 2).

- [ ] **Step 1: Implement the marks**

`itemRow` appends `<span class="mark mark-<state>" role="img" aria-label=... title=...>` for every state except
`stopped`, with the labels from Global Constraints. CSS, using theme variables so both themes work:

- `.mark-idle`: 7 px blue dot, `var(--vscode-charts-blue)`.
- `.mark-working`: 9 px ring in the same blue with a transparent top border, rotating via `@keyframes`. Under
  `@media (prefers-reduced-motion: reduce)` it doesn't rotate.
- `.mark-interaction`: bold `!` text in `var(--vscode-charts-orange)`.
- `.mark-error`: `✕` text in `var(--vscode-charts-red)`.

All of them `flex: none` with a fixed 10 px box, so titles line up.

- [ ] **Step 2: Implement Stop in the context menu**

Replace the `Close` item with
`...(h.isLive(id) ? [{ label: 'Stop', click: act(() => h.close(id)) }] : [])` and update its comment.

- [ ] **Step 3: Typecheck and build**

Run: `npx tsc --noEmit -p tsconfig.json` then `npm run build`
Expected: no errors.

- [ ] **Step 4: Check it in the running app** (the user's hub, or `npm start`)

Open two chats. Send one a long task and select the other. The first row shows the spinner, then `!` when it finishes;
selecting it clears the `!`. Right-click: `Stop` is listed while the chat runs and not after stopping. Quit while one
chat works, then start again: both chats reopen, and the working one shows `!`. Switch to another app while the shown
chat finishes: it gets `!`, and bringing the hub back to the front clears it. This also confirms that `BaseWindow` focus
events fire whichever view has focus.
Expected: as described; take a screenshot of the list with at least three different marks.

- [ ] **Step 5: Commit** (commit rule applies)

```bash
git add src/renderer/left.ts src/renderer/left.css src/main/main.ts
git commit -m "feat: show each chat's state in the list and offer Stop only while it runs"
```
