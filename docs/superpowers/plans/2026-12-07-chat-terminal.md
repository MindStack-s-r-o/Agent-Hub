# Chat Terminal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One VSCodium terminal per chat, opened by the hub through the helper in the chat's folder or worktree, shown
only while its chat is on screen, ended with the chat, and counted by the "still running" warnings.

**Architecture:** The helper extension owns the terminals (`helper/src/terminals.ts`, pure logic with `vscode` injected)
and answers new hub→helper commands. The hub (`src/main/hub.ts`) decides when to create, show, hide, close and restart
them, remembers per chat whether the panel was hidden, and folds terminal busy state into Stop/Archive/Detach/Reload/Quit.
Editor settings, the command filter and a little workbench CSS keep the panel to "this chat's terminal only".

**Tech Stack:** TypeScript, Electron (main process), VS Code extension API 1.94 typings against the bundled VSCodium
1.143 server, vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-chat-terminal-design.md` (read it first; this plan does not repeat its why).

## Global Constraints

- Run vitest from the **PowerShell** tool with cwd `C:\Repos\Agent-Hub` (uppercase `C:`); from Git Bash every test file
  fails with "failed to find the runner". Single file: `npx vitest run test/<path>`. Before the PR: `npm run build`, then
  `npm test`.
- Work on branch `feat/chat-terminal` (already created). Commit messages `type: summary`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; each says why and what state the repo is left in.
- The helper builds against `@types/vscode` 1.94: use only stable API (`onDidChangeTerminalShellIntegration`,
  `onDidStartTerminalShellExecution`, `onDidEndTerminalShellExecution`, `Terminal.shellIntegration`, `createTerminal`,
  `Terminal.show/dispose`, `window.terminals/activeTerminal`, `onDidCloseTerminal`). No proposed API.
- Helper → hub terminal calls never use `Hub.inEmbedded()`/`embedded()` (they reveal the editor and wait up to 45 s). Use
  `helpers.get()`; no connection = no terminals; timeout 2000 ms.
- A failed `showTerminal` is logged (`console.warn`) and never fails the open or stop it follows.
- Shortcut and action share one name: `openTerminal`. Key: `code === 'Backquote'`, Ctrl, no Shift.
- No-integration rule: a terminal whose shell integration has not activated 5000 ms after creation counts as busy while
  it exists; the helper logs that once per terminal.
- The helper-token leak is deferred by the owner: do **not** add `terminal.integrated.env.windows` or `env` nulls.

## Review Focus

1. **Stop of a chat that is not on screen while another chat's terminal shows.** The on-screen chat's terminal must
   still be showing afterwards (Stop opens the stopped chat to close it). Test in Task 5.
2. **The shown terminal ends (kill button, `exit`, Stop) while other chats have terminals.** The panel must close, not
   show another chat's terminal. Test in Task 1.
3. **`/clear` in a chat that is not on screen.** Its new terminal must not appear. Test in Task 6.
4. **Helper not connected (editor still booting, or crashed) when Stop/Archive/Quit/Reload run.** They must behave as
   today, without a "couldn't check" question and without waiting. Tests in Tasks 5 and 6.
5. **Ctrl+` pressed before the hub is ready, with nothing on screen, or on a pending new chat.** Nothing happens, no
   error toast. Tests in Tasks 4 and 5.

---

### Task 1: Helper terminal module

**Files:**
- Create: `helper/src/terminals.ts`
- Test: `test/helper/terminals.test.ts`
- Modify: `src/shared/types.ts` (add `TerminalInfo`)

**Interfaces:**
- Produces:
  ```ts
  // src/shared/types.ts
  export interface TerminalInfo { sessionId: string; busy: boolean }

  // helper/src/terminals.ts — no `vscode` import, so vitest can load it
  export const NO_INTEGRATION_MS = 5000;
  export interface TermLike { show(preserveFocus?: boolean): void; dispose(): void }
  export interface TerminalDeps<T extends TermLike> {
    create(o: { cwd: string; name: string }): T;
    all(): readonly T[];            // vscode.window.terminals
    closePanel(): Promise<void>;    // executeCommand('workbench.action.closePanel')
    now(): number;
    log(msg: string): void;
  }
  export function createTerminals<T extends TermLike>(d: TerminalDeps<T>): {
    open(sessionId: string, folder: string): void;                 // create if missing, then show(false) (focus)
    show(sessionId: string | undefined, visible: boolean): Promise<void>; // has terminal && visible: show(true); else closePanel
    close(sessionId: string): void;                                // dispose that chat's terminal, if any
    closeAll(): void;                                              // dispose every terminal in d.all(), tracked or not
    restart(from: string, to: string, visible: boolean): void;     // see Step 3
    list(): TerminalInfo[];
    closed(t: T): Promise<void>;     // onDidCloseTerminal
    integrated(t: T): void;          // onDidChangeTerminalShellIntegration
    started(t: T): void;             // onDidStartTerminalShellExecution
    ended(t: T): void;               // onDidEndTerminalShellExecution
  };
  ```
  Terminal name: `'Terminal'`. `shown`: the session id last passed to `open`, or to `show` with `visible: true` and a
  terminal; cleared by `show(…, false)` and `show(undefined, …)`.

- [ ] **Step 1: Write the failing tests** in `test/helper/terminals.test.ts` with a fake `T` (`{ shown: boolean[], disposed: boolean }`)
  and fake deps (array of created terminals, `closePanel` counter, settable `now`):
  - `open creates one terminal per chat in the folder and focuses it`: `open(S,'C:\\A')` twice → one `create({cwd:'C:\\A',name:'Terminal'})`, `show` called with `false` both times.
  - `show with visible shows without focus; without a terminal or visible=false it closes the panel`: `show(S,true)` after open → last `show(true)`; `show(S2,true)` → closePanel+1; `show(S,false)` → closePanel+1; `show(undefined,true)` → closePanel+1.
  - `closing the shown terminal closes the panel; closing another does not`: open S then S2 (S2 shown); `closed(termS)` → closePanel unchanged, `list()` has only S2; `closed(termS2)` → closePanel+1, `list()` empty.
  - `close and closeAll dispose`: `close(S)` disposes S's terminal only; `closeAll()` disposes everything in `d.all()` including an untracked terminal.
  - `busy follows executions`: open S, `integrated(t)`, `started(t)` → `list()` `[{sessionId:S,busy:true}]`; `ended(t)` → busy false.
  - `no integration after 5 s counts as busy and is logged once`: open S at now=0; at now=4999 `busy:false`; at now=5000 `busy:true`; `list()` twice → `log` called once.
  - `restart moves the chat's terminal to the new id in the same folder`: open S at `C:\\A`; `restart(S,S2,false)` → new terminal created with cwd `C:\\A`, old disposed, `list()` = `[{sessionId:S2,busy:false}]` (busy false at now=0), no `show` on the new one; then `closed(oldTerm)` → closePanel unchanged. With `visible:true` the new one gets `show(true)`. `restart(S3,S4,true)` with no S3 terminal → nothing created.

- [ ] **Step 2: Run** `npx vitest run test/helper/terminals.test.ts` (PowerShell). Expected: FAIL, cannot resolve `../../helper/src/terminals.js`.

- [ ] **Step 3: Implement `createTerminals`** in `helper/src/terminals.ts`. Per chat keep `{ t, folder, createdAt, integrated, running, logged }` in a `Map<string, Entry>`; a terminal → session lookup by scanning the map. `running` counts start/end events (never below 0). `restart`: if `from` has no entry return; create the new terminal at the old folder, put it under `to`, **delete `from` from the map before** disposing the old terminal (so the later `closed(old)` finds no entry and leaves the panel alone), set `shown = to` and `show(true)` only when `visible`.

- [ ] **Step 4: Run** the same command. Expected: PASS.

- [ ] **Step 5: Commit** `feat: helper terminal registry, one terminal per chat` (`helper/src/terminals.ts`, `src/shared/types.ts`, the test).

### Task 2: Helper commands and wiring

**Files:**
- Modify: `src/shared/protocol.ts:5-6`, `helper/src/client.ts:86-100`, `helper/src/extension.ts`
- Test: `test/helper/handshake.test.ts` (it drives `createHelperClient` against a fake hub; add cases there)

**Interfaces:**
- Consumes: `createTerminals`, `TerminalInfo` (Task 1).
- Produces (protocol, used by Tasks 5–6):
  ```ts
  export type Command = 'open' | 'new' | 'closeAllClaude' | 'closeActive' | 'listTabs'
    | 'terminal' | 'showTerminal' | 'closeTerminal' | 'closeAllTerminals' | 'restartTerminal' | 'terminals';
  export interface CmdArgs { sessionId?: string; folder?: string; visible?: boolean; from?: string }
  ```
  | Command | Args | Helper does | Returns |
  |---|---|---|---|
  | `terminal` | `sessionId`, `folder` | `open` | – |
  | `showTerminal` | `sessionId?`, `visible` | `show` | – |
  | `closeTerminal` | `sessionId` | `close` | – |
  | `closeAllTerminals` | – | `closeAll` | – |
  | `restartTerminal` | `from`, `sessionId` (the new id), `visible` | `restart(from, sessionId, visible)` | – |
  | `terminals` | – | `list` | `TerminalInfo[]` |

- [ ] **Step 1: Write the failing tests** in `test/helper/handshake.test.ts`, following its existing command tests:
  - `terminal requires a UUID and an existing folder` (bad id → `ok:false`, missing folder → `Folder not found: …`).
  - `showTerminal, closeTerminal and restartTerminal validate their ids` (`showTerminal` without `sessionId` is accepted; `visible` must be boolean for `showTerminal`/`restartTerminal`; `restartTerminal` needs UUID `from` and `sessionId`).
  - `terminals answers while another command is still running`: a handler for `open` that never settles, then `terminals` → its result arrives.
- [ ] **Step 2: Run** `npx vitest run test/helper/handshake.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `client.ts` `run()`: the validation above (reuse `isUuid`, `isDriveDir`). In the message handler, a `terminals` command skips `enqueue` and `await setup` and calls the handler directly (it only reads memory). In `extension.ts`: build `createTerminals` with the real `vscode` calls, add the six handlers, subscribe `onDidCloseTerminal`, `onDidChangeTerminalShellIntegration`, `onDidStartTerminalShellExecution`, `onDidEndTerminalShellExecution` (push to `context.subscriptions`), and in `onHello`'s once-per-window cleanup call `terminals.closeAll()` (sweeps terminals revived after a reload or crash) next to `closePanel`.
- [ ] **Step 4: Run** the same command, then `npm run build`. Expected: PASS; build succeeds (the helper bundles).
- [ ] **Step 5: Commit** `feat: helper commands to open, show, close and list chat terminals`.

### Task 3: Editor lockdown for the terminal panel

**Files:**
- Modify: `src/main/embeddedSetup.ts` (`MACHINE_SETTINGS`, `COMMAND_FILTERS`), `src/main/views.ts` (`create()`),
  `docs/lockdown.md` (sections 3, 4, 7, "Left on purpose"), `docs/decisions.md` (new D40 after D39)
- Test: `test/main/embeddedSetup.test.ts`, `test/docs/lockdown.test.ts` and `test/main/commandFilters.test.ts` (existing, must stay green)

**Interfaces:** none consumed or produced in code; other tasks rely on the panel showing only the active terminal.

- [ ] **Step 1: Write the failing test** in `test/main/embeddedSetup.test.ts`: `MACHINE_SETTINGS` has
  `'terminal.integrated.tabs.enabled': false` and `'workbench.panel.defaultLocation': 'bottom'`; `COMMAND_FILTERS` has no
  `workbench.action.togglePanel` and has `workbench.action.terminal.switchTerminal` and `workbench.action.terminal.killAll`.
- [ ] **Step 2: Run** `npx vitest run test/main/embeddedSetup.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `MACHINE_SETTINGS`: the two keys above.
  - `COMMAND_FILTERS`: remove `W + 'togglePanel'` (it is the panel's × button). Add, with a one-line comment ("pick,
    move or kill another chat's terminal, or show another panel view"):
    `T+'switchTerminal'`, `T+'focusNext'`, `T+'focusPrevious'`, `T+'focusAtIndex1'`…`T+'focusAtIndex9'`, `T+'focusTabs'`,
    `T+'join'`, `T+'joinActiveTab'`, `T+'unsplit'`, `T+'splitActiveTab'`, `T+'moveToEditor'`, `T+'moveIntoNewWindow'`,
    `T+'attachToSession'`, `T+'detachSession'`, `T+'killAll'`, `W+'movePanelToSecondarySideBar'`,
    `W+'movePanelToSidePanel'`, `W+'positionPanelBottom'`, `W+'positionPanelLeft'`, `W+'positionPanelRight'`,
    `W+'positionPanelTop'`, `W+'output.toggleOutput'`, `W+'problems.focus'`, `'workbench.actions.view.problems'`,
    `'workbench.panel.markers.view.focus'`. Keep `T+'kill'`, `closePanel`, `toggleMaximizedPanel` allowed.
  - `views.ts` `create()`: next to the zoom `did-finish-load` handler, `wc.insertCSS(PANEL_CSS)` (catch and `console.warn`).
    `PANEL_CSS` (module constant, `display:none!important`):
    `.part.panel>.title>.title-actions .switch-terminal`, `.part.panel>.title>.title-actions .monaco-dropdown-with-primary`,
    `.part.panel>.title>.title-actions li.action-item:has(.codicon-split-horizontal)`,
    `.part.panel>.title>.composite-bar-container`.
  - `docs/lockdown.md`: section 3 terminal/panel row lists the new ids and says `togglePanel` is allowed (the ×); section 4
    Ctrl+` row: now a hub shortcut (Task 4); section 7: hello cleanup also disposes every terminal; "Left on purpose":
    Claude's auto-mode terminal shares the panel with chat terminals and is hidden by the next chat switch. Every id in
    `COMMAND_FILTERS` must appear in backticks (the lockdown test checks it).
  - `docs/decisions.md` **D40. A terminal per chat — owner**, amending D30: the hub (only through the helper) opens one
    terminal per chat in its folder or worktree; it shows only while its chat is on screen; Stop/Archive/Detach end it,
    `/clear` restarts it; the filter still blocks every command that opens, picks, moves or kills another terminal, and
    `togglePanel` is allowed; key filter unchanged (same keys as the chat). Link the spec.
- [ ] **Step 4: Run** `npx vitest run test/main/embeddedSetup.test.ts test/docs/lockdown.test.ts test/main/commandFilters.test.ts`. Expected: PASS (commandFilters checks each id exists in the bundle).
- [ ] **Step 5: Commit** `feat: keep the editor panel to one chat terminal (D40)`.

### Task 4: Ctrl+` and the Open Terminal menu item

**Files:**
- Modify: `src/main/shortcuts.ts`, `src/shared/menus.ts`
- Test: `test/main/shortcuts.test.ts`, `test/shared/menus.test.ts`

**Interfaces:**
- Produces: `Shortcut` and `ActionId` both gain `'openTerminal'`; `sessionMenu` gains
  `item('openTerminal', 'Open Terminal', { accel: 'Ctrl+`' })` when `c.ready && c.live`, in the first group after Open.

- [ ] **Step 1: Write the failing tests.**
  - shortcuts: `k({control:true, key:'`', code:'Backquote'})`, `key:';'` (Czech) and `key:'0'` (Hungarian, must not be `zoomReset`) → `'openTerminal'`; with `shift:true` → `null`; `alt:true` without control → `null`.
  - menus: `labels(sessionMenu(ctx))` → `['Open', 'Open Terminal', '|', 'Stop', 'Archive', '|', 'Open Folder in VS Code', 'Copy Session ID', '|', 'Detach']`; not present with `live:false` or `ready:false`; `archivedMenu` never has it; `entry(sessionMenu(ctx),'Open Terminal')` has `accel: 'Ctrl+`'`. Update the existing expectations in that file that list `sessionMenu(ctx)` labels.
- [ ] **Step 2: Run** `npx vitest run test/main/shortcuts.test.ts test/shared/menus.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `hubShortcut`, the Backquote check goes right after the `if (i.alt) …` line, before the zoom checks.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat: Ctrl+backtick and Open Terminal in the chat menu`.

### Task 5: Hub — open, follow, hide, and end with the chat

**Files:**
- Modify: `src/main/hub.ts`
- Test: `test/main/hub.test.ts` (extend the harness: `helpers.get: () => embedded`, `views.panelVisible`, `views.focus`)

**Interfaces:**
- Consumes: Task 2's commands; `TerminalInfo`.
- Produces:
  ```ts
  // HubDeps changes
  helpers: Pick<HelperServer, 'waitFor' | 'get'>;
  views: { show(): void; reveal(): void; hide(): void; reload(): void;
           panelVisible(): Promise<boolean | null>;  // null: no editor page or the check failed
           focus(): void };                          // keyboard focus to the editor page
  // Hub
  openTerminal(sessionId?: string): Promise<void>;
  terminalBusy(sessionId: string): Promise<boolean>; // false when no helper or no answer
  ```
  Private helpers (names fixed so Task 6 can use them): `term(cmd: Command, args?: CmdArgs): Promise<unknown>` (current
  connection, 2000 ms, `undefined` without one); `terminals(): Promise<TerminalInfo[]>` (throws on helper error/timeout, `[]`
  without connection); `showTerminalFor(id: string | undefined): Promise<void>` (best effort, sends
  `showTerminal {sessionId:id, visible: !panelHidden.has(id)}`); `panelHidden = new Set<string>()`.

- [ ] **Step 1: Write the failing tests** (`describe('chat terminal')`, helper calls read from `embedded.calls`):
  - `Ctrl+backtick opens a terminal for the chat on screen in its folder and focuses the editor`: select S (live via registry), `openTerminal()` → call `['terminal', {sessionId:S, folder:CWD}]`, `views.focus` called.
  - `a chat in a worktree opens the worktree's matching subfolder`: reuse the `describe('a chat in a worktree')` fixture (`makeRepo`) → folder is the worktree (top) and, for a chat in a repository subfolder, that subfolder of the worktree.
  - `the menu item selects the chat first; a refused select opens no terminal`: `openTerminal(S2)` with S on screen → `open` for S2 then `terminal` for S2; with S2 open in VS Code (refused) → no `terminal` call.
  - `with the panel showing and a terminal, Ctrl+backtick hides the panel`: `terminals` returns `[{sessionId:S,busy:false}]`, `panelVisible` → `true` → call `['showTerminal',{sessionId:S, visible:false}]`, no `terminal`.
  - `nothing on screen, a stopped chat, a pending chat or no helper: nothing happens and no notify`.
  - `switching remembers a hidden panel per chat`: on screen S with `panelVisible` → `false`, select S2 → after S2's `open`, `['showTerminal',{sessionId:S2, visible:true}]`; select S again → `visible:false`.
  - `a new chat hides the panel`: `newSession(CWD)` → `['showTerminal',{visible:false}]` after `new`.
  - `stopping a chat that is not on screen leaves the on-screen chat's terminal showing` (Review Focus 1): S on screen, stop S2 → calls end with `closeTerminal {S2}` then `showTerminal {S, visible:true}`.
  - `stop asks about a busy terminal, closes it, and also handles a chat that is no longer running`: `terminals` → S busy, chat idle → confirm text `This chat's terminal is still running a command. Stopping the chat ends it.`; both busy → `This chat is still working and its terminal is running a command. Stopping it ends both.`; cancel → no `closeTerminal`; chat not live with a busy terminal → asks, then `closeTerminal`, returns `'none'`; archive of that chat cancelled at the terminal question → `'cancelled'`, not archived.
  - `archive and detach use their own texts`: archive → `…Archiving the chat ends it.` / `…Archiving stops both.`
  - `Archive Stopped Sessions closes idle terminals and skips a chat whose terminal is busy`.
  - `no helper connection: stop, archive and detach behave as before` (Review Focus 4): `helpers.get` → `undefined`, no confirm about terminals, no waiting.
- [ ] **Step 2: Run** `npx vitest run test/main/hub.test.ts`. Expected: the new tests FAIL, the old ones still PASS.
- [ ] **Step 3: Implement.**
  - `openTerminal(sessionId?)`: if `sessionId` is given and not on screen, `await this.selectSession(sessionId)` and return unless `'opened'`. Then `serial(EMBEDDED, …)`: resolve `id = this.showing.sessionId` there; return if none or `!this.live.has(id)` or no helper connection. If `terminals()` has `id` and `panelVisible()` is `true`: `showTerminal {id, visible:false}`, `panelHidden.add(id)`. Else `terminal {id, folder}`, `panelHidden.delete(id)`, `views.focus()`.
  - Folder: `const w = await this.worktreeOf(s)`; none → `s.cwd`; else `path.win32.resolve(w.wt, path.win32.relative(w.top, s.cwd))` if that is a directory, else `w.wt`.
  - `selectSession`: before `open`, when another chat is on screen, record its panel state (`panelVisible()` `false` → add to `panelHidden`, `true` → delete, `null` → leave). After `setShowing`, `await this.showTerminalFor(sessionId)`.
  - `newSession`: after `new` succeeds, `showTerminalFor(undefined)`. `reopenAll`: after the loop, `showTerminalFor(this.showing.sessionId)`.
  - `stop(sessionId, ask)`: `ask` becomes `{ chat: string; terminal: string; both: string; buttons: [string, string] } | null`. Before the `'none'` return, read `termBusy` (`terminals()` with a catch → `false`) and whether the chat has a terminal. Ask when `ask && (chatBusy || termBusy)` with the matching text (a not-live chat can only be `termBusy`). After a yes (or no question): when live, the existing close; then `closeTerminal {sessionId}` if it had one, `panelHidden.delete`, and finally `showTerminalFor(this.showing.sessionId)`. Return `'none'` for a not-live chat. Texts — Stop: chat `This chat is still working. Stopping it ends what it is doing.` (unchanged), terminal `This chat's terminal is still running a command. Stopping the chat ends it.`, both `This chat is still working and its terminal is running a command. Stopping it ends both.` Archive: chat `This chat is still working. Archiving stops it.` (unchanged), terminal `This chat's terminal is still running a command. Archiving the chat ends it.`, both `This chat is still working and its terminal is running a command. Archiving stops both.`
  - `archiveStopped`: get `terminals()` (catch → `[]`), skip ids whose terminal is busy, `closeTerminal` for archived ids that have one.
  - `terminalBusy(id)`: `terminals()` with catch → `false`.
- [ ] **Step 4: Run** `npx vitest run test/main/hub.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: chat terminal follows the chat on screen and ends with it`.

### Task 6: Hub — Reload, Quit counts, `/clear`, and a `claude` typed in a terminal

**Files:**
- Modify: `src/main/hub.ts`, `src/main/newChatCapture.ts`
- Test: `test/main/hub.test.ts`, `test/main/newChatCapture.test.ts`

**Interfaces:**
- Consumes: Task 5's `term`, `terminals`, `panelHidden`.
- Produces:
  ```ts
  export function stillRunning(chats: number, terminals: number): string;
  // stillRunning(1,0) = '1 chat is still working'
  // stillRunning(2,1) = '2 chats are still working and 1 terminal is running a command'
  // stillRunning(0,3) = '3 terminals are running a command'
  Hub.busyTerminals(): Promise<number>; // 0 without a connection; throws on helper error/timeout
  ```

- [ ] **Step 1: Write the failing tests.**
  - `stillRunning` for the three examples above.
  - `reloadEditor asks with chats and terminals, then closes every terminal before reloading`: one busy chat + one busy terminal → confirm `1 chat is still working and 1 terminal is running a command. Reloading the editor stops them.`; after yes, `closeAllTerminals` is called before `views.reload` (record order), `panelHidden` cleared. Only chats → today's text unchanged. Helper error on `terminals` → asks about chats only.
  - `busyTerminals`: no connection → 0; helper error → rejects.
  - `/clear restarts the terminal for the new id` (capture): previous capture saw pid 10 → S with S on screen; registry now pid 10 → new id S3 (unknown, adopted) → call `['restartTerminal',{from:S, sessionId:S3, visible:true}]` and `showing` is now S3. S's panel hidden → `visible:false`. Chat not on screen (Review Focus 3) → `visible:false` and `showing` unchanged.
  - newChatCapture: a hub-owned running session with `entrypoint:'cli'` is not adopted.
- [ ] **Step 2: Run** `npx vitest run test/main/hub.test.ts test/main/newChatCapture.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `reloadEditor`: `m = await this.busyTerminals().catch(() => 0)`; ask when `n || m` with `` `${stillRunning(n, m)}. Reloading the editor stops ${n + m === 1 ? 'it' : 'them'}.` ``; then `await this.term('closeAllTerminals').catch(e => console.warn(…))`, `panelHidden.clear()`, then the existing reload.
  - `capture()`: keep `private chatOfPid = new Map<number, string>()` (hub-owned pids → session id, replaced each capture). For each match with `pendingId === null`, if the pid of `m.sessionId` mapped to another id `old` last time: if `showing.sessionId === old`, `setShowing(m.sessionId)`; move `panelHidden` from `old` to the new id; best effort `term('restartTerminal', { from: old, sessionId: m.sessionId, visible: <new id is on screen> && !panelHidden.has(new id) })`.
  - `matchNewChats`: `continue` for `r.entrypoint === 'cli'` (comment: a `claude` typed in a hub terminal is not a hub chat).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat: reload ends chat terminals, /clear restarts one, warnings count terminals`.

### Task 7: Main-process wiring

**Files:**
- Modify: `src/main/main.ts` (`runAction`, the Delete-key detach dialog ~L233, Quit ~L572, Hub construction), `src/main/views.ts` (`panelVisible`, `focus`)
- Test: none new (Electron wiring; covered by the manual checks in Task 8). `npm run build` type-checks it.

**Interfaces:**
- Consumes: `Hub.openTerminal`, `Hub.terminalBusy`, `Hub.busyTerminals`, `stillRunning`, `HubDeps.views.panelVisible/focus`.

- [ ] **Step 1: Implement `views.ts`:** `panelVisible(): Promise<boolean | null>` runs
  `executeJavaScript("!document.querySelector('.monaco-workbench')?.classList.contains('nopanel')")` on `contents()`;
  `null` without a page or on any error. `focus(): void` → `contents()?.focus()`.
- [ ] **Step 2: Implement `main.ts`:**
  - Pass `helperServer` (it has `get`) and the two new view methods into `HubDeps`.
  - `runAction` `case 'openTerminal'`: return silently unless `isReady()`; `await hub!.openTerminal(t.sessionId === undefined ? undefined : sid())`.
  - Delete-key detach dialog: also `await h.terminalBusy(s.sessionId)`; when true append ` Its terminal is running a command; detaching ends it.`
  - Quit: run `hub.busySessions()` and `hub.busyTerminals()` with `Promise.all`, each with its own catch (chat failure keeps today's message; terminal failure → `-1`). Ask: `` `${stillRunning(n, m)}. Quit anyway?` `` when `n || m > 0`; when terminals failed and `n === 0`: `Couldn't check for running terminals. Quit anyway?`; when both failed: today's `Couldn't check for running chats. Quit anyway?`. `freeze(busy)` unchanged.
- [ ] **Step 3: Run** `npm run build`, then `npm test` (PowerShell). Expected: build succeeds; all tests PASS.
- [ ] **Step 4: Commit** `feat: wire the chat terminal into actions, Delete and Quit`.

### Task 8: Docs and the check in the real app

**Files:**
- Modify: `docs/verification.md` (new numbered checks), `docs/planned/open-items.md`, `README.md` only if it lists features that now include a terminal (check; otherwise leave)
- Delete: `docs/planned/chat-terminal.md`

- [ ] **Step 1: Write the manual checks** into `docs/verification.md`, numbered after the last one, from the spec's "Testing → Manual" list (each a line saying what to do and what you should see).
- [ ] **Step 2: Update `docs/planned/open-items.md`:** remove the chat-terminal link; add under a fitting heading: "Integrated terminals inherit the helper token (`AGENT_HUB_HELPER_*` in the server env; Claude's auto-mode terminal and chat terminals). Deferred by the owner on 2026-12-07; proposed fix in `docs/superpowers/specs/2026-12-07-chat-terminal-design.md`, 'Helper token'." Add the new manual checks to "Not yet verified in the real app".
- [ ] **Step 3: Run the app** (`npm start`, the `run` skill) and walk the manual checks you can do without the owner: open a terminal, switch chats with `npm run dev` running, ×/Ctrl+` toggle, kill, Stop/Archive with a busy terminal, Reload Editor (the node process is gone in Task Manager), the "…" and right-click menus show nothing that switches or moves terminals, and confirm the `PANEL_CSS` selectors in devtools. Fix selectors or filter ids that turn out wrong, re-run `npm test`.
- [ ] **Step 4: Commit** `docs: chat terminal checks; record the deferred helper-token leak`.
