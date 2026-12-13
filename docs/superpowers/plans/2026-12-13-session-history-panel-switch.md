# Session history in the chat, with the hub following panel switches — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the chat's Session history button (cloud resume) and make the hub follow a panel that switches chats, keeping one live chat per panel.

**Architecture:** Build-time patches to the pinned Claude extension report "panel now shows B, left A" and let the hub end one chat inside a panel; the webview ends a left chat once it is idle. The helper forwards the report to the hub, which moves the screen to B, marks A as *left* (no attention, not restored) and routes Stop/Archive/Detach of a left chat to the new `endChat` command.

**Tech Stack:** TypeScript (Electron main, VS Code helper extension), Node ESM build scripts, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-session-history-panel-switch-design.md`

## Global Constraints

- Pinned extension: Claude Code **2.1.345** (`vendor.json`). Patches apply to the ORIGINAL text in `vendor/downloads/Anthropic.claude-code-2.1.345@win32-x64.vsix`; every anchor must match exactly once; `patchExtensionJs` must stay idempotent (`patchExtensionJs(out)` returns `{ ok: true, out }`).
- Run vitest **from PowerShell only**, in the worktree root: `powershell -NoProfile -ExecutionPolicy Bypass -Command "Set-Location '<worktree>'; npm.cmd test -- <file>"` (Git Bash fails; `npm.ps1` is blocked by the execution policy). Judge every run by its exit code, then read the log.
- From Task 1 on, every run of `test/scripts/patches.test.ts` must show the `pinned extension` block **passed, not skipped** (Task 0 makes the VSIX available).
- Every hook the extension calls into the helper must never throw into extension code (try/catch on both sides).
- The hub validates every helper message field at the boundary (`isUuid`, `typeof … === 'boolean'`); an unknown or malformed message closes the socket (`helperServer.ts` `kill()`), as today.
- New exports from `scripts/patches.mjs` get a line in `scripts/patches.d.mts`.
- Typecheck gate (no npm script exists): `node_modules/.bin/tsc --noEmit -p .` and `node_modules/.bin/tsc --noEmit -p helper` both exit 0 (they do on `main`).
- New decision number: **D46** (D43–D45 are reserved by the Codex spec).
- Commit messages say why and what state the repo is left in; end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. See each new test fail once before making it pass.
- Leave the existing `[DEBUG-st0p]` lines in `helper/src/extension.ts` alone.

## Review Focus

1. A left chat that never goes idle by the webview's rules (draft in its prompt box, Claude in Chrome or Remote Control connected): Stop/Archive/Detach from the hub must still end it, and its terminal (Task 7 "a left chat that never went idle can still be stopped").
2. The user switches back to A while A's end is in flight: the webview predicate and `__agentHubEndChat` must refuse to end the chat on screen (Task 3 "refuses the panel's current chat"; Task 4 "does not end a chat that became active again").
3. New session, then a history pick before typing: the blank chat is already bound to its own id, and the hub must still put the picked chat on screen (Task 6 "a history pick from a fresh New session shows the picked chat").
4. A cancelled teleport: B never starts, so "show B when it arrives" must expire and must never fire for another chat (Task 6 "show-when-arrives is keyed by id" and "… expires").
5. `/clear` in a chat whose panel holds a left chat: Stop of the cleared chat must still ask about the working left chat (Task 6 "/clear carries the left chain", Task 7 confirm tests).

---

### Task 0: Make the pinned bundle available in the worktree

- [ ] **Step 1:** Copy `C:\Repos\Agent-Hub\vendor\downloads\*` into `<worktree>\vendor\downloads\` (`vendor/` is gitignored; `scripts/vendor.mjs` only re-checks the sha256, so no download happens later).
- [ ] **Step 2: Run** `npm.cmd test -- test/scripts/patches.test.ts` → exit 0 and the `pinned extension` block reports passed tests (not skipped).
- [ ] No commit (nothing tracked changes).

### Task 1: Show the Session history button

**Files:**
- Modify: `scripts/patches.mjs:48-49` (CHAT_SELECTORS), comments at `:131` and `:219`, `patchClaudeExtension` (`:224-225`); `scripts/patches.d.mts`
- Test: `test/scripts/patches.test.ts:223-235`, `:287-305`

**Interfaces:**
- Produces: `export const CHAT_SELECTORS = ['button[aria-label="New session"]']`; `export const REQUIRED_LABELS = ['Session history']` — labels whose absence from `webview/index.js` fails the build.

- [ ] **Step 1: Write the failing tests** — `it('hides only the New session button; the history button stays')`: `expect(CHAT_SELECTORS).toEqual(['button[aria-label="New session"]'])`, `expect(chatCss(CHAT_SELECTORS)).not.toContain('Session history')`. Rewrite the case at `:232` to use New session. Pinned block: `expect(checkSelectors(web, REQUIRED_LABELS.map((l) => \`button[aria-label="${l}"]\`))).toEqual([])`. Temp-dir test: `patchClaudeExtension` rejects with `/Session history/` when the label is missing from the webview.
- [ ] **Step 2: Run** → the new tests FAIL.
- [ ] **Step 3: Implement** the constants (+ `.d.mts`), the throw in `patchClaudeExtension` (`Required chat labels not found in webview/index.js: …`), the two comments.
- [ ] **Step 4: Run** → PASS (pinned block passed).
- [ ] **Step 5: Commit** `feat: show the chat's Session history button`.

### Task 2: Panel-session hook and file links naming the panel's chat

**Files:**
- Modify: `scripts/patches.mjs` (new constants beside `PANELS`, `patchExtensionJs`, `OPEN_FILE_SID` at `:28`, precondition at `:70`, comment `:26-27`)
- Modify: `test/fixtures/claude-min-snippet.js` (one provider line)
- Test: `test/scripts/patches.test.ts` (ALL_MISSING `:11`, `:87-117`, `:89`)

**Interfaces:**
- Produces (patched extension): `globalThis.__agentHubPanelLast: WeakMap<WebviewPanel, string>`; calls `globalThis.__agentHubPanelSession?.(sessionId: string, left: string | undefined, leftAlive: boolean)` once per change; the 5th argument of `__agentHubOpenFile` becomes `globalThis.__agentHubPanelLast?.get(this.panelTab)`. Missing-name `'panel-session'`, pushed after `'diff-scheme'`.

Anchor regex `/this\.panelLastReportedSession\.set\((\w+),(\w+)\);/g` (once: `this.panelLastReportedSession.set(e,y);`), done marker `globalThis.__agentHubPanelSession?.(`. Insert after the match:

```js
{let __ahM=globalThis.__agentHubPanelLast??=new WeakMap,__ahL=__ahM.get(${panel});if(__ahL!==${sid}){__ahM.set(${panel},${sid});try{globalThis.__agentHubPanelSession?.(${sid},__ahL,__ahL!==void 0&&this.panelComms.get(${panel})?.hasChannelOnSession(__ahL)===!0)}catch(x){console.error("Agent Hub: panel report failed",x)}}}
```

`OPEN_FILE_SID = 'globalThis.__agentHubPanelLast?.get(this.panelTab)'`; drop the `src.includes('channels=new Map')` precondition.

- [ ] **Step 1: Fixture** — add: `class Q{panelComms=new Map;panelLastReportedSession=new WeakMap;farewell(e){this.panelLastReportedSession.delete(e)}report(e,y){let D=0;this.panelLastReportedSession.set(e,y);let I=0}}` (`sessionPanels=new Map;`, `channels=new Map`, `resolveTeleportedCopy(e){` and `panelComms=new Map;` each stay once in the file).
- [ ] **Step 2: Write the failing tests** — ALL_MISSING gains `'panel-session'`; `it('panel-session anchor missing or twice')`; `it('fires once per change and keeps the left id across a farewell')`: vm with `g.__agentHubPanelSession = (...a) => calls.push(a)`, object panels (`const p = {}`), `q.panelComms.set(p, { hasChannelOnSession: (id) => alive.has(id) })`; sequence `report(p,A)`, `report(p,A)`, `farewell(p)`, `report(p,B)` (A alive), `report(p,B)`, `report(p,C)` (B not alive) → exactly `[[A, undefined, false], [B, A, true], [C, B, false]]`; a throwing hook does not throw out of `report`. openFile cases: `ctx.globalThis.__agentHubPanelLast = new WeakMap([[panelTab, S2]])` with the same `panelTab` on `self` → 5th arg `S2`; no map / another panel → `undefined`.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement** the patch, the new `OPEN_FILE_SID`, the dropped precondition, the comment.
- [ ] **Step 5: Run** → PASS (idempotent; pinned block passed: anchor fits the real bundle).
- [ ] **Step 6: Commit** `feat: the extension reports which chat each panel shows`.

### Task 3: End one chat in a panel, chats open elsewhere, folder dialogs

**Files:**
- Modify: `scripts/patches.mjs` (`HANDLERS` at `:18` becomes `['new_conversation_tab']`; new `END_CHAT`, `OPEN_CHAT`, `FOLDER_DIALOGS`)
- Modify: `test/fixtures/claude-min-snippet.js`
- Test: `test/scripts/patches.test.ts` (`:11`, `:79-81`)

**Interfaces:**
- Produces: `globalThis.__agentHubEndChat(sessionId: string): Promise<'ended' | 'current' | 'none'>`; `globalThis.__agentHubHeldElsewhere(sessionId: string): boolean` (the panel registered for the id holds no channel on it while another panel does: the extension refused to switch back and opened a "held elsewhere" panel); `globalThis.__agentHubCopy(id: string): string`; the extension calls `globalThis.__agentHubOpenChat?.(sessionId: string)`.
- Missing-names after `'panel-session'`, in order: `'end-chat'`, `'open-chat'`, `'folder-dialog:open_folder'`, `'folder-dialog:open_folder_in_new_window'`; `'handler:open_in_editor'` leaves ALL_MISSING.

End chat — anchor `panelComms=new Map;` (once), replaced by:

```js
panelComms=(globalThis.__agentHubEndChat=async(s)=>{for(let[p,c]of this.panelComms){if(!c.hasChannelOnSession(s))continue;if(this.sessionPanels.get(s)===p||this.panelLastReportedSession.get(p)===s)return"current";for(let[h,x]of[...c.channels,...c.pendingChannels])if(x.sessionId===s)await c.closeChannel(h,!0);return c.hasChannelOnSession(s)?"current":"ended"}return"none"},globalThis.__agentHubHeldElsewhere=(s)=>{let p=this.sessionPanels.get(s);return p!==void 0&&this.panelComms.get(p)?.hasChannelOnSession(s)!==!0&&[...this.panelComms.values()].some((c)=>c.hasChannelOnSession(s))},globalThis.__agentHubCopy=(s)=>this.resolveTeleportedCopy(s),new Map);
```

Open chat — regex `/(\w+)\.request\.type==="open_in_editor"\)\{/g` (once; not the no-id branch), insert after it: `if(${r}.request.sessionId!==void 0)try{globalThis.__agentHubOpenChat?.(globalThis.__agentHubCopy?.(${r}.request.sessionId)??${r}.request.sessionId)}catch(x){console.error(x)}return{type:"open_in_editor_response"};` (done marker `globalThis.__agentHubOpenChat?.(`). Folder dialogs — literal replacements:
- `case"open_folder":return{type:"open_folder_response",opened:await this.openFolderPicker(e.request.reopenWith)};` → `case"open_folder":return{type:"open_folder_response",opened:!1};`
- `case"open_folder_in_new_window":return await this.openFolderInNewWindow(e.request.folderPath),{type:"open_folder_in_new_window_response"};` → `case"open_folder_in_new_window":return{type:"open_folder_in_new_window_response"};`

- [ ] **Step 1: Fixture** — Task 2's `Q` line holds `panelComms=new Map;`; vm tests assign `q.sessionPanels` and `q.resolveTeleportedCopy` after `new Q()`. Replace the 2.1.337 `open_in_editor` line with the 2.1.345 shape (the no-id branch `else if(e.request.type==="open_in_editor"&&e.request.sessionId===void 0&&!e.request.newSessionGroupId)return await Zo("claude-vscode.sessionsView.newSession"),{type:"open_in_editor_response"};` then the id branch); add both folder case lines.
- [ ] **Step 2: Write the failing tests** — new ALL_MISSING; missing-or-twice for each name; vm tests on the patched `Q` with a fake comms (`channels`/`pendingChannels` Maps of `{ sessionId }`, `hasChannelOnSession`, `closeChannel = async (h, tell) => { closed.push([h, tell]); channels.delete(h) }`): `it('ends a left chat and tells the page')` → `'ended'`, `closed` `[[ch, true]]`; `it("refuses the panel's current chat")` (via `sessionPanels`, and via `panelLastReportedSession`) → `'current'`, nothing closed; `it('answers none for a chat no panel holds')`; `it('says when a chat is held in another panel')` (`__agentHubHeldElsewhere` true when `sessionPanels` maps the id to a panel whose comms lacks it and another comms has it; false otherwise); `it('hands a chat open elsewhere to the hub')` (resolved id handed over, response returned, no-id branch text unchanged); folder stubs present, originals gone.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement.** **Step 5: Run** → PASS (pinned block passed).
- [ ] **Step 6: Commit** `feat: the extension can end one chat in a panel and hands chats open elsewhere to the hub`.

### Task 4: The webview ends a left chat once it is idle

**Files:**
- Modify: `scripts/patches.mjs` (`patchWebviewJs`); `scripts/patches.d.mts` if `END_LEFT_INS` is exported for tests
- Test: `test/scripts/patches.test.ts` (`WEB` `:189-194`, missing lists `:216-218`)

**Interfaces:** missing-name `'end-left-chat'` (pushed after the existing drops); done check `out.includes(END_LEFT_INS)`.

Anchor (literal, once): `let s;Ze(()=>{let h=this.activeSession.value,g=s;`. Insert BEFORE it:

```js
Ze(()=>{let h=this.activeSession.value;for(let k of this.sessions.value)if(k!==h&&k.claudeChannelIdSignal.value!==void 0&&!k.holdsWorkInProcess())hn(()=>{if(k.ahEnding)return;k.ahEnding=!0;let t=0,go=()=>k.endIdleProcess(()=>k!==this.activeSession.peek()).catch((x)=>console.error("Agent Hub: could not end a left session:",x)).then(()=>{if(++t<5&&k.claudeChannelIdSignal.peek()!==void 0&&k!==this.activeSession.peek()&&!k.holdsWorkInProcess())setTimeout(go,3000);else k.ahEnding=!1});go()})});
```

- [ ] **Step 1: Write the failing tests** — add the anchor to `WEB`; missing lists name `'end-left-chat'`; `it('inserts the left-chat effect once, before the activeSession effect')`. vm test of the inserted text run as `(function(){<snippet>}).call(ctx)` with `Ze = (f) => f()`, `hn = (f) => f()`, `setTimeout: (f, ms) => timers.push([f, ms])`, sessions whose `claudeChannelIdSignal` has `value`/`peek()` over one field and whose `endIdleProcess = vi.fn(async (pred) => { if (pred()) { ended.push(k); k.channel = undefined } })` (clears the channel like the real end): `it('ends an idle left chat')`, `it('leaves a working left chat alone')`, `it('does not end a chat that became active again')`, `it('retries a left chat the host still sees busy at most 5 times, then lets a later change try again')` (stub never ends; run `timers` one by one; 5 calls, 4 timers of 3000 ms, `k.ahEnding === false` after).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; the pinned block's patched webview passes `node --check` as ESM.
- [ ] **Step 5: Commit** `feat: the chat ends a chat its panel left once that chat is idle`.

### Task 5: Helper protocol: panelSession, openChat, endChat, held-elsewhere opens

**Files:**
- Modify: `src/shared/protocol.ts:6-7`, `:11-19`; `helper/src/client.ts:19-21`, `:99`, beside `:125-139`; `helper/src/extension.ts` (after `:104`; handlers `:119-146`); `src/main/helperServer.ts` (before `kill()` at `:176`)
- Test: `test/helper/handshake.test.ts` (`handlers()` `:23-36`), `test/main/helperServer.test.ts` (`:110-134`, after `:368`)

**Interfaces:**
- `HelperToHub` gains `{ type: 'panelSession'; sessionId: string; left?: string; leftAlive: boolean }` and `{ type: 'openChat'; sessionId: string }`.
- `Command` gains `'endChat'` (args `{ sessionId }`); `export type EndChatResult = 'ended' | 'current' | 'none'`; `export interface OpenResult { held: boolean }`.
- Client: `panelSession(sessionId: unknown, left: unknown, leftAlive: unknown): void` sends only when `isUuid(sessionId)`, `left === undefined || isUuid(left)`, `typeof leftAlive === 'boolean'` (never drop a bad `left` to undefined: that reads as a new panel), else `console.warn('agent-hub-helper: panel report not sent', …)`; `openChat(sessionId: unknown): void`. Neither throws.
- HelperServer emits `'panelSession', sessionId, left, leftAlive` and `'openChat', sessionId`.
- Helper `endChat` handler: `'current'` when `globalThis.__agentHubEndChat` is missing, else its answer (the client adds `'endChat'` to the UUID list at `:99`; it stays in the serial queue).
- Helper `open` handler now returns `{ held: boolean }`: after `openClaude`, `held = globalThis.__agentHubHeldElsewhere?.(sessionId) === true`.

- [ ] **Step 1: Write the failing tests** — handshake: `endChat: vi.fn(async () => 'ended')` in `handlers()`; `it('endChat requires a UUID')`; in the openFile style (`:255-280`: bad calls, then a good one, the next event is the good one): `it('forwards panel reports, refusing a bad id, a bad left or a non-boolean')` (bad: `('x', undefined, false)`, `(UUID, 'nope', true)`, `(UUID, undefined, 'yes')`; good: `(UUID, UUID2, true)` arrives as `[UUID, UUID2, true]`), `it('forwards openChat, refusing a non-UUID')`. helperServer: `it('emits panelSession and openChat')` (exact args `[sid, undefined, false]`, `[sid, sid2, true]`, `[sid]`); `it.each` over `{leftAlive:'yes'}`, `{left:'nope'}`, `{sessionId:'x'}`, `{type:'openChat',sessionId:'nope'}` with a fresh `connect()`/`onceHello()` each, awaiting `closed(ws)`; add both types to the replaced-connection test.
- [ ] **Step 2: Run** `npm.cmd test -- test/helper/handshake.test.ts test/main/helperServer.test.ts` → FAIL.
- [ ] **Step 3: Implement** types, client, server branches, the two globals in `extension.ts` (`__agentHubPanelSession`, `__agentHubOpenChat`, each wrapped in try/catch), the `endChat` handler, the `open` handler's `{ held }`.
- [ ] **Step 4: Run** → PASS; `npm.cmd run build:helper` succeeds; both `tsc --noEmit` runs exit 0 (they catch a missing `endChat` handler through `Record<Command, …>`).
- [ ] **Step 5: Commit** `feat: helper forwards panel reports and can end one chat`.

### Task 6: The hub follows a panel switch

**Files:**
- Modify: `src/main/hub.ts` (fields `:95-115`; `selectSession` `:223-255`; `newSession` `:258-283`; `reopenAll` `:169-180`; `reopen` `:182-208`; `capture` `:565-604`; `cleared` `:610-622`; `track` `:631-642`; `promote` `:646-648`; `reloadEditor` `:677-691`); `src/main/main.ts:610-613`
- Test: `test/main/hub.test.ts` — new `describe('panel switch')` inside `describe('chat terminal')` (reuses `sent`/`onScreen`), with `d.hubPids = async () => new Set([10, 11, 12])` in its `beforeEach`; module-level `let endChatAnswer: string | undefined` (reset to `'ended'` in `beforeEach`) returned by `conn()` for `'endChat'`, and `openAnswer: unknown` (reset to `undefined`) returned for `'open'`.

**Interfaces:**
- `Hub.panelSession(sessionId: string, left: string | undefined, leftAlive: boolean): Promise<void>`; `Hub.openChat(sessionId: string): Promise<void>`.
- Private: `left: Map<string, string>` (left chat → the chat now in its panel); `showWhenArrives: { sessionId: string; from: Showing; at: number } | null`; `ownOpens: Set<string>`; `promoted: string | null` (the id `promote()` last put on screen, cleared by any other screen move); `openInPanel(c: HelperConn, args: CmdArgs): Promise<OpenResult | undefined>` — wraps every `c.call('open', …)` (`reopenAll`, `reopen`, `selectSession`) adding the id to `ownOpens` for the call; `showHeld(id: string, from: Showing): Promise<void>` — queued in `serial(EMBEDDED)`: returns unless `showing` still equals `from`; else `rememberPanel()`, unarchive `id` if archived, `setShowing(id)`, `state.update(id, { attention: false })`, `showTerminalFor(id)`, `commit()`, emit `'changed'`.
- `cleared(...)` returns `boolean` (true when it handled a /clear); on success it also deletes `left[old]` and re-points every entry whose value is `old` to the new id.
- main.ts: `helperServer.on('panelSession', (id: string, left: string | undefined, alive: boolean) => void h.panelSession(id, left, alive).catch(fail));` and `helperServer.on('openChat', (id: string) => void h.openChat(id).catch(fail));`

`panelSession(B, A, alive)`, in order:
1. `left.delete(B)` (B is in a panel again).
2. If `ownOpens.has(B)`: if `A` is held and `alive`, `left.set(A, B)`; stop (the hub's own open moves the screen itself).
3. **Switch from a chat on screen.** Let `from = showing`. The report is a switch from the chat on screen when `A` is held and `showing.sessionId === A`, or when `A` is undefined and (`showing.pendingId` is set, or `showing.sessionId === promoted` and `B !== promoted`). Otherwise, if `A` is held and `alive`, `left.set(A, B)`; `detached.delete(B)` when `A` is held; stop.
4. For a switch: if `A` is held and `alive`, `left.set(A, B)`. If `showing.pendingId` is set, drop that pending row. `detached.delete(B)`. B held → `showHeld(B, from)`. B unknown → `showWhenArrives = { sessionId: B, from, at: d.now() }`.

`capture`: drop `showWhenArrives` when `now - at >= PENDING_TTL_MS`; in the matches loop `else if (!this.cleared(...) && this.showWhenArrives?.sessionId === m.sessionId) { const w = this.showWhenArrives; this.showWhenArrives = null; void this.showHeld(m.sessionId, w.from) }`; `promote()` also sets `promoted` and drops `showWhenArrives` for the same id. `selectSession` and `newSession` set `showWhenArrives = null` and `promoted = null` synchronously, before entering the queue.

`selectSession(A)` of a left chat: `openInPanel` answers `{ held: true }` when the extension refused to switch back. Then: close that extra panel (`c.call('close', { agent, sessionId: A, folder })`, which disposes only the held-elsewhere panel registered for A), keep the screen on `left.get(A)` (`showHeld`), `ui.notify('info', 'That chat is still finishing its turn in its panel. Select it again when it is done.')`, return `'refused'`.

`track`: the attention rule also skips `this.left.has(id)`; for a left id `s.open = false` (not restored); prune `left` entries absent from `next` after the loop, beside the `stopping` prune. `reloadEditor`: `afterReload` excludes left ids. `openChat(id)`: held → `await this.selectSession(id)`; else nothing.

- [ ] **Step 1: Write the failing tests:**
  - `it('moves the screen to a known chat the panel switched to, and marks the left chat')` — `onScreen(S)` with `panelShown = false`; S2 held, live on pid 11; `panelSession(S2, S, true)` → showing `{ sessionId: S2 }`, `panelHidden` contains S, last `showTerminal` is `{ sessionId: S2, visible: true }`; S busy→gone across captures → no attention, `open` false.
  - `it('shows a new chat once capture adopts it')` — `(S3, S, true)`; then pid 11 S3 → showing S3.
  - `it('show-when-arrives is keyed by id')` — `(S3, S, true)`; pid 12 S4 arrives → showing S; then pid 11 S3 → showing S3.
  - `it('show-when-arrives expires')` — `(S3, S, true)`; `nowMs += 10 * 60_000`; pid 11 S3 → showing S.
  - `it('leaves /clear to cleared(): the terminal is still handed over')` — for `leftAlive` true and false: `(S3, S, alive)` then pid 10 S3 → `sent('restartTerminal')` `[{ from: S, sessionId: S3, visible: true }]`, S not left.
  - `it('/clear carries the left chain')` — `(S2, S, true)`, then pid 11 now runs S3 → `left` maps S → S3.
  - `it('a new session row still binds')` — `newSession(CWD)`, `(S3, undefined, false)`, pid 11 S3 → bound and shown.
  - `it('a history pick from a fresh New session shows the picked chat')` — `newSession`; pid 11 S3 binds (promoted); `(S2, S3, false)` (S2 held) → showing S2; same with `(S2, undefined, false)`; same with unknown S4 → shown once pid 12 S4 is captured.
  - `it('Clear session to a new process shows the new chat')` — `onScreen(S)`; `(S3, S, false)`; pid 11 S3 → showing S3.
  - `it('ignores a report whose left chat the hub does not hold')`.
  - `it('brings back an archived or detached chat the panel switched to')` — including a detached B whose panel is not on screen (un-detached, adopted).
  - `it('switching back clears the left mark')` — `(S2, S, true)`, `(S, S2, true)` → S not left, S2 left; and `(S, S2, false)` → S not left.
  - `it('a report during the hub\'s own open leaves the screen to selectSession')` — gate `'open'` with `embedded!.call.mockImplementationOnce`, call `panelSession(S, S2, true)` inside the gate → after `selectSession(S)`: showing S, S not left, S2 left, no `endChat`/`close` sent.
  - `it('a left chat the extension will not switch back stays left and the screen stays')` — `openAnswer = { held: true }` → `selectSession(S)` returns `'refused'`, a `close` for S is sent, showing stays S2, the notice is shown.
  - `it('restore and Reload do not reopen a left chat')`.
  - `it('openChat selects a held chat and ignores an unknown one')`.
- [ ] **Step 2: Run** `npm.cmd test -- test/main/hub.test.ts` → FAIL.
- [ ] **Step 3: Implement** everything above and the main.ts wiring.
- [ ] **Step 4: Run** the whole file → PASS (existing /clear, New session, attention, restore tests still pass); both `tsc --noEmit` runs exit 0.
- [ ] **Step 5: Commit** `feat: the hub follows a chat panel that switched to another chat`.

### Task 7: Stop, Archive and Detach of a left chat

**Files:**
- Modify: `src/main/hub.ts` (`STOP_ASK`/`ARCHIVE_ASK` `:52-64`, `stop` `:430-448`)
- Test: `test/main/hub.test.ts` (inside `describe('panel switch')`)

**Interfaces:**
- `StopAsk` gains `alsoLeft: string`; private `leftIn(sessionId: string): string[]` — left chats whose chain in `left` ends at `sessionId` (A→B→C: `leftIn(C)` is `[B, A]`).

Copy (exact; tests assert these literals):
- `STOP_ASK.alsoLeft`: `'A chat this panel showed before is still working. Stopping this chat ends it too.'`
- `ARCHIVE_ASK.alsoLeft`: `'A chat this panel showed before is still working. Archiving this chat stops it too.'`

Behaviour in `stop(id)`:
- `leftBusy` = some `leftIn(id)` is busy in the registry (hub pids). Ask when `chatBusy || termBusy || leftBusy`; the text is today's base text (chat / terminal / both) followed by `' ' + ask.alsoLeft` when `leftBusy`, or `ask.alsoLeft` alone.
- For a **left** id, `endChat` replaces only the `stopLive(...)` call: `const r = await this.inEmbedded((c) => c.call('endChat', { sessionId: id }))`; `'ended'` / `'none'` → `stopping.add(id)`, `refreshSoon()`; `'current'` or anything else → `stopLive(...)` as today. `rememberPanel`, `if (term) await this.endTerminal(id)` and the final `showTerminalFor(this.showing.sessionId)` still run.
- For a non-left id that is disposed, add `leftIn(id)` to `stopping` (their end raises no attention).

- [ ] **Step 1: Write the failing tests** — `it('stops a left chat through endChat, leaving the panel, the screen and nothing else')` (`termList = [{ sessionId: S, busy: false }]`; `editorCalls()` is `[['endChat', { sessionId: S }]]`, `sent('closeTerminal')` is `[{ sessionId: S }]`, showing stays S2); `it('falls back to close when the chat became current again')` (`endChatAnswer = 'current'`); `it('archive and detach of a left chat use endChat too')`; `it('stopping the chat on screen names a working left chat')` — three cases: S2 idle + S busy → confirm text is exactly the `alsoLeft` copy; S2 busy + S busy → text contains the chat copy and the `alsoLeft` copy; S2's terminal busy + S busy → terminal copy + `alsoLeft`; Cancel → nothing sent; `it('a left chat that never went idle can still be stopped')`; `it('after /clear, stopping the cleared chat still names the working left chat')`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** the whole file → PASS.
- [ ] **Step 5: Commit** `feat: stopping a chat its panel left ends only that chat`.

### Task 8: Docs and the full check

**Files:** `docs/decisions.md`, `docs/lockdown.md`, `docs/verification.md`, `docs/overview.md`

- [ ] **Step 1: D46** — `### D46. Session history in the chat; the hub follows panel switches — owner` beside D24, with **Why:** (cloud resume), **Rejected:** (several live chats per panel; inferring switches from the registry), **Cost:** (patches into extension internals; a bump may need them re-fitted). D24: drop the Session history button from its list and reword "the handlers for `new_conversation_tab` and `open_in_editor` do nothing" to "the handler for `new_conversation_tab` does nothing; `open_in_editor` hands a chat open in another panel to the hub (D46)".
- [ ] **Step 2: lockdown.md** — the history-button row (`:125`); the `HANDLERS` row (`:128`) covers `new_conversation_tab` only; new rows for `OPEN_CHAT`, the two `open_folder` stubs, `END_CHAT`/`__agentHubHeldElsewhere`, the panel hook and the webview left-chat effect (what, where, why, undo, D46).
- [ ] **Step 3: verification.md** — reword check 10; add the spec's manual checks 1–8, plus: a cloud session with a branch runs `git checkout` in the chat's folder, which other hub chats in that folder share; "Clear session" moves the screen to the new chat. **overview.md:79** — the hub's list is still not a history browser; the chat's own history list is.
- [ ] **Step 4: Rebuild and check** — stop any development hub running from `vendor/`; `npm.cmd run vendor` → exit 0 (uses the Task 0 downloads, no network); check no leftover `electron.exe` runs (`tasklist`); `npm.cmd run build` → exit 0; `npm.cmd test` → exit 0; both `tsc --noEmit` runs → exit 0. If an e2e spec fails, stop and report; do not rerun it blindly.
- [ ] **Step 5: Commit** `docs: D46, Session history and panel switches`.

Manual checks are run by the owner in the app after the PR builds; the PR's test plan lists them.
