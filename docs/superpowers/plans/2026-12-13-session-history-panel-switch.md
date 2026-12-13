# Session history in the chat, with the hub following panel switches — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the chat's Session history button (cloud resume) and make the hub follow a panel that switches chats, keeping one live chat per panel.

**Architecture:** Build-time patches to the pinned Claude extension report "panel now shows B, left A" and let the hub end one chat inside a panel; the webview ends a left chat once it is idle. The helper forwards the report to the hub, which moves the screen to B, marks A as *left* (no attention, not restored) and routes Stop/Archive/Detach of a left chat to the new `endChat` command.

**Tech Stack:** TypeScript (Electron main, VS Code helper extension), Node ESM build scripts, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-session-history-panel-switch-design.md`

## Global Constraints

- Pinned extension: Claude Code **2.1.345** (`vendor.json`). Patches apply to the ORIGINAL text in `vendor/downloads/Anthropic.claude-code-2.1.345@win32-x64.vsix`; every anchor must match exactly once; `patchExtensionJs` must stay idempotent (`patchExtensionJs(out)` returns `{ ok: true, out }`).
- Run vitest **from PowerShell only**, in the worktree root, e.g. `powershell -NoProfile -ExecutionPolicy Bypass -Command "Set-Location '<worktree>'; npm.cmd test -- <file>"` (Git Bash fails; `npm.ps1` is blocked by the execution policy).
- Every hook the extension calls into the helper must never throw into extension code (try/catch on both sides).
- The hub validates every helper message field at the boundary (`isUuid`, `typeof … === 'boolean'`); an unknown or malformed message closes the socket (`helperServer.ts` `kill()`), as today.
- New decision number: **D46** (D43–D45 are reserved by the Codex spec).
- Commit messages say why and what state the repo is left in; end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. See each new test fail once before making it pass.
- Leave the existing `[DEBUG-st0p]` lines in `helper/src/extension.ts` alone.

## Review Focus

1. A left chat that never goes idle by the webview's rules (draft in its prompt box, Claude in Chrome or Remote Control connected): it stays alive, so Stop/Archive/Detach of it from the hub must still end it (Task 7 test "stops a left chat through endChat").
2. The user switches back to A while A's end is in flight: the webview predicate and `__agentHubEndChat` must refuse to end the chat on screen (Task 3 vm test "refuses the panel's current chat"; Task 4 vm test "does not end a chat that became active again").
3. A report about chats the hub does not hold (stray panel, a chat never in the hub): ignored, nothing on screen changes (Task 6 test "ignores a report whose left chat the hub does not hold").
4. A cancelled teleport: B never starts, so "show B when it arrives" must expire and never fire for another chat (Task 6 test "show-when-arrives expires and is keyed by id").
5. Repeated state reports for the same chat (every busy/title change re-reports): the hook fires once per change (Task 2 vm test "fires once per change, keeps the left id across a panelNoLongerHosts farewell").

---

### Task 1: Show the Session history button

**Files:**
- Modify: `scripts/patches.mjs:48-49` (CHAT_SELECTORS), comments at `:131` and `:219`, `patchClaudeExtension` (`:224-225`)
- Test: `test/scripts/patches.test.ts:223-235`, `:287-305`

**Interfaces:**
- Produces: `export const CHAT_SELECTORS = ['button[aria-label="New session"]']`; `export const REQUIRED_LABELS = ['Session history']` — labels whose absence from `webview/index.js` fails the build (checked with `checkSelectors(webJs, REQUIRED_LABELS.map((l) => \`button[aria-label="${l}"]\`))`).

- [ ] **Step 1: Write the failing tests** — `it('hides only the New session button; the history button stays')`: `expect(CHAT_SELECTORS).toEqual(['button[aria-label="New session"]'])` and `expect(chatCss(CHAT_SELECTORS)).not.toContain('Session history')`. Rewrite the case at `:232` to use New session. In the pinned-extension block add `expect(checkSelectors(web, REQUIRED_LABELS.map((l) => \`button[aria-label="${l}"]\`))).toEqual([])`, and a unit test that `patchClaudeExtension` throws `/Session history/` when the label is missing from the temp-dir webview.
- [ ] **Step 2: Run** `npm.cmd test -- test/scripts/patches.test.ts` → the new tests FAIL.
- [ ] **Step 3: Implement** the two constants and the throw in `patchClaudeExtension` (`Required chat labels not found in webview/index.js: …`); reword the two comments.
- [ ] **Step 4: Run** the same file → PASS.
- [ ] **Step 5: Commit** `feat: show the chat's Session history button`.

### Task 2: Panel-session hook and file links naming the panel's chat

**Files:**
- Modify: `scripts/patches.mjs` (new constants beside `PANELS`, `patchExtensionJs`, `OPEN_FILE_SID` at `:28`, the precondition at `:70`, comment `:26-27`)
- Modify: `test/fixtures/claude-min-snippet.js` (one provider line)
- Test: `test/scripts/patches.test.ts` (ALL_MISSING `:11`, openFile cases `:87-117`, `:89`)

**Interfaces:**
- Produces (in the patched extension): `globalThis.__agentHubPanelLast: WeakMap<WebviewPanel, string>` (panel → last non-farewell chat id); calls `globalThis.__agentHubPanelSession?.(sessionId: string, left: string | undefined, leftAlive: boolean)` once per change; the 5th argument of `__agentHubOpenFile` is now `globalThis.__agentHubPanelLast?.get(this.panelTab)`.
- Missing-name: `'panel-session'`.

Anchor regex `/this\.panelLastReportedSession\.set\((\w+),(\w+)\);/g` (matches once: `this.panelLastReportedSession.set(e,y);`), done marker `globalThis.__agentHubPanelSession?.(`. Insert right after the match (captures `panel`, `sid`):

```js
{let __ahM=globalThis.__agentHubPanelLast??=new WeakMap,__ahL=__ahM.get(${panel});if(__ahL!==${sid}){__ahM.set(${panel},${sid});try{globalThis.__agentHubPanelSession?.(${sid},__ahL,__ahL!==void 0&&this.panelComms.get(${panel})?.hasChannelOnSession(__ahL)===!0)}catch(x){console.error("Agent Hub: panel report failed",x)}}}
```

`OPEN_FILE_SID = 'globalThis.__agentHubPanelLast?.get(this.panelTab)'`; drop the `src.includes('channels=new Map')` precondition (no longer read).

- [ ] **Step 1: Fixture** — add one line: `class Q{panelComms=new Map;report(e,y){let D=0;this.panelLastReportedSession.set(e,y);let I=0}}` (keep `sessionPanels=new Map;`, `channels=new Map`, `resolveTeleportedCopy(e){` occurring once in the file; `panelComms=new Map;` is Task 3's anchor and must also occur once).
- [ ] **Step 2: Write the failing tests** — ALL_MISSING gains `'panel-session'` (after `'diff-scheme'`); `it('panel-session anchor missing or twice')` → `{ ok: false, missing: ['panel-session'] }`; `it('fires once per change, keeps the left id across a panelNoLongerHosts farewell')`: run the patched `Q` in `vm.runInNewContext` with `g.__agentHubPanelSession = (...a) => calls.push(a)` and `panelComms` holding `{ hasChannelOnSession: (id) => alive.has(id) }` for the panel; reports A, A, B (A alive), B, C (B not alive) give exactly `[[A, undefined, false], [B, A, true], [C, B, false]]`; a throwing hook does not throw out of `report`. Rewrite the openFile cases: `ctx.globalThis.__agentHubPanelLast = new WeakMap([[panelTab, S2]])` with the same `panelTab` on `self` → 5th arg `S2`; no map / another panel → `undefined`.
- [ ] **Step 3: Run** `npm.cmd test -- test/scripts/patches.test.ts` → FAIL.
- [ ] **Step 4: Implement** `PANEL_SESSION`, `PANEL_SESSION_DONE`, the insertion in `patchExtensionJs` (push `'panel-session'` when the regex does not match exactly once and the done marker is absent), the new `OPEN_FILE_SID`, the dropped precondition and the rewritten comment.
- [ ] **Step 5: Run** → PASS (including idempotency).
- [ ] **Step 6: Commit** `feat: the extension reports which chat each panel shows`.

### Task 3: End one chat in a panel, chats open elsewhere, folder dialogs

**Files:**
- Modify: `scripts/patches.mjs` (`HANDLERS` at `:18` becomes `['new_conversation_tab']`; new `END_CHAT`, `OPEN_CHAT`, `FOLDER_DIALOGS`)
- Modify: `test/fixtures/claude-min-snippet.js`
- Test: `test/scripts/patches.test.ts` (`:11`, `:79-81`)

**Interfaces:**
- Produces: `globalThis.__agentHubEndChat(sessionId: string): Promise<'ended' | 'current' | 'none'>`; `globalThis.__agentHubCopy(id: string): string` (resolves a `remote:` id to its local copy); the extension calls `globalThis.__agentHubOpenChat?.(sessionId: string)`.
- Missing-names, pushed after `'panel-session'` in this order: `'end-chat'`, `'open-chat'`, `'folder-dialog:open_folder'`, `'folder-dialog:open_folder_in_new_window'`. `'handler:open_in_editor'` disappears from ALL_MISSING.

End chat — anchor `panelComms=new Map;` (once, provider class), replaced by:

```js
panelComms=(globalThis.__agentHubEndChat=async(s)=>{for(let[p,c]of this.panelComms){if(!c.hasChannelOnSession(s))continue;if(this.sessionPanels.get(s)===p||this.panelLastReportedSession.get(p)===s)return"current";for(let[h,x]of[...c.channels,...c.pendingChannels])if(x.sessionId===s)await c.closeChannel(h,!0);return c.hasChannelOnSession(s)?"current":"ended"}return"none"},globalThis.__agentHubCopy=(s)=>this.resolveTeleportedCopy(s),new Map);
```

(done check: that text occurs once). Open chat — regex `/(\w+)\.request\.type==="open_in_editor"\)\{/g` (once; does not match the no-id branch), insert after it: `if(${r}.request.sessionId!==void 0)try{globalThis.__agentHubOpenChat?.(globalThis.__agentHubCopy?.(${r}.request.sessionId)??${r}.request.sessionId)}catch(x){console.error(x)}return{type:"open_in_editor_response"};` (done marker `globalThis.__agentHubOpenChat?.(`). Folder dialogs — literal replacements:
- `case"open_folder":return{type:"open_folder_response",opened:await this.openFolderPicker(e.request.reopenWith)};` → `case"open_folder":return{type:"open_folder_response",opened:!1};`
- `case"open_folder_in_new_window":return await this.openFolderInNewWindow(e.request.folderPath),{type:"open_folder_in_new_window_response"};` → `case"open_folder_in_new_window":return{type:"open_folder_in_new_window_response"};`

- [ ] **Step 1: Fixture** — the provider line from Task 2 already holds `panelComms=new Map;`; give `Q` a `resolveTeleportedCopy`-free shape and let the vm tests assign `q.sessionPanels`, `q.panelLastReportedSession` and `q.resolveTeleportedCopy` after `new Q()` (never a second `sessionPanels=new Map;` or `resolveTeleportedCopy(e){` in the file); replace the 2.1.337 `open_in_editor` line with the 2.1.345 shape (the no-id branch `else if(e.request.type==="open_in_editor"&&e.request.sessionId===void 0&&!e.request.newSessionGroupId)return await Zo("claude-vscode.sessionsView.newSession"),{type:"open_in_editor_response"};` followed by the id branch); add both folder case lines.
- [ ] **Step 2: Write the failing tests** — new ALL_MISSING; missing-or-twice for each of the four names; vm tests on the patched provider with a fake comms (`channels`/`pendingChannels` Maps of `{ sessionId }`, `hasChannelOnSession`, `closeChannel = async (h, tell) => { closed.push([h, tell]); channels.delete(h) }`): `it('ends a left chat and tells the page')` → `'ended'`, `closed` equals `[[ch, true]]`; `it('refuses the panel\'s current chat')` (via `sessionPanels` and via `panelLastReportedSession`) → `'current'`, nothing closed; `it('answers none for a chat no panel holds')`. `it('hands a chat open elsewhere to the hub')`: the id branch calls `__agentHubOpenChat` with the resolved id and returns the response; the no-id branch text is unchanged. Folder stubs: patched text contains both stubs and neither original.
- [ ] **Step 3: Run** → FAIL.
- [ ] **Step 4: Implement** the three patches.
- [ ] **Step 5: Run** → PASS (idempotent).
- [ ] **Step 6: Commit** `feat: the extension can end one chat in a panel and hands chats open elsewhere to the hub`.

### Task 4: The webview ends a left chat once it is idle

**Files:**
- Modify: `scripts/patches.mjs` (`WEBVIEW_DROPS` neighbour: a new insertion in `patchWebviewJs`)
- Test: `test/scripts/patches.test.ts` (`WEB` constant `:189-194`, missing lists `:216-218`)

**Interfaces:**
- Missing-name: `'end-left-chat'`. Done check: `out.includes(END_LEFT_INS)`.

Anchor (literal, once): `let s;Ze(()=>{let h=this.activeSession.value,g=s;`. Insert BEFORE it:

```js
Ze(()=>{let h=this.activeSession.value;for(let k of this.sessions.value)if(k!==h&&k.claudeChannelIdSignal.value!==void 0&&!k.holdsWorkInProcess())hn(()=>{if(k.ahEnding)return;k.ahEnding=!0;let t=0,go=()=>k.endIdleProcess(()=>k!==this.activeSession.peek()).catch((x)=>console.error("Agent Hub: could not end a left session:",x)).then(()=>{if(++t<5&&k.claudeChannelIdSignal.peek()!==void 0&&k!==this.activeSession.peek()&&!k.holdsWorkInProcess())setTimeout(go,3000);else k.ahEnding=!1});go()})});
```

(Re-runs on every active-session change and whenever a left chat's work signals change; `endIdleProcess` already refuses a working chat, a draft, or a chat that is active again; the retry covers the host still reporting busy right after a turn.)

- [ ] **Step 1: Write the failing tests** — add the anchor to `WEB`; the missing lists name `'end-left-chat'`; `it('inserts the left-chat effect once, before the activeSession effect')`; a vm test of the inserted effect with stub `Ze = (f) => f()`, `hn = (f) => f()`, sessions `{ claudeChannelIdSignal: { value, peek }, holdsWorkInProcess, endIdleProcess: vi.fn(async (pred) => { if (pred()) ended.push(k) }) }`: `it('ends an idle left chat')`, `it('leaves a working left chat alone')`, `it('does not end a chat that became active again')` (the predicate sees the new active session), `it('starts one attempt at a time per chat')`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the insertion in `patchWebviewJs`.
- [ ] **Step 4: Run** → PASS; also the pinned-extension block (VSIX present) → `patchWebviewJs(...).ok` and the output passes `node --check` as ESM (`vm.Script` cannot parse it).
- [ ] **Step 5: Commit** `feat: the chat ends a chat its panel left once that chat is idle`.

### Task 5: Helper protocol: panelSession, openChat, endChat

**Files:**
- Modify: `src/shared/protocol.ts:6-7`, `:11-19`; `helper/src/client.ts:19-21`, `:69-70`, `:99`, beside `:125-139`; `helper/src/extension.ts` (after `:104`, handlers `:119-146`); `src/main/helperServer.ts` (before `kill()` at `:176`)
- Test: `test/helper/handshake.test.ts` (`handlers()` `:23-36`), `test/main/helperServer.test.ts` (`:110-134`, after `:368`)

**Interfaces:**
- Produces: `HelperToHub` members `{ type: 'panelSession'; sessionId: string; left?: string; leftAlive: boolean }` and `{ type: 'openChat'; sessionId: string }`; `Command` gains `'endChat'` (args `{ sessionId }`, result `'ended' | 'current' | 'none'`); `export type EndChatResult = 'ended' | 'current' | 'none'` in `protocol.ts`.
- Client: `panelSession(sessionId: unknown, left: unknown, leftAlive: unknown): void` — sends only when `isUuid(sessionId)`, `left === undefined || isUuid(left)`, `typeof leftAlive === 'boolean'`, else `console.warn('agent-hub-helper: panel report not sent', …)` (never drop `left` alone: that would read as a new panel); `openChat(sessionId: unknown): void`. Neither throws.
- HelperServer emits `'panelSession', sessionId, left, leftAlive` and `'openChat', sessionId`.
- Helper handler `endChat`: calls `globalThis.__agentHubEndChat`; answers `'current'` when the global is missing (so the hub falls back to today's close) and whatever the global returns otherwise.

- [ ] **Step 1: Write the failing tests** — handshake: `endChat: vi.fn(async () => 'ended')` in `handlers()`; `it('endChat requires a UUID')` (rejects `/sessionId must be a UUID/`, handler not called; resolves `'ended'` with `{ sessionId: UUID }`); `it('forwards panel reports, refusing a bad id or a non-boolean')` and `it('forwards openChat, refusing a non-UUID')` in the strayPanel style. helperServer: `it('emits panelSession and openChat, closes on a malformed one')` (exact args `[sid, undefined, false]`, `[sid, sid2, true]`; closes on `leftAlive: 'yes'`, `left: 'nope'`); add both types to the replaced-connection test.
- [ ] **Step 2: Run** `npm.cmd test -- test/helper/handshake.test.ts test/main/helperServer.test.ts` → FAIL.
- [ ] **Step 3: Implement** protocol types, client functions (+ `'endChat'` in the UUID list at `:99`; it stays in the serial queue), HelperServer branches, the two globals in `extension.ts` (`__agentHubPanelSession`, `__agentHubOpenChat`, each wrapped in try/catch) and the `endChat` handler.
- [ ] **Step 4: Run** → PASS; `npm.cmd run build:helper` succeeds.
- [ ] **Step 5: Commit** `feat: helper forwards panel reports and can end one chat`.

### Task 6: The hub follows a panel switch

**Files:**
- Modify: `src/main/hub.ts` (fields near `:95-115`, `selectSession` `:223-255`, `newSession` `:258-283`, `reopen` `:182-208`, `capture` `:565-604`, `cleared` `:610-622`, `track` `:631-642`, `reloadEditor` `:677-691`); `src/main/main.ts:610-613`
- Test: `test/main/hub.test.ts` (new `describe('panel switch')` inside `describe('chat terminal')` to reuse `sent`/`onScreen`; add `'endChat'` to nothing yet)

**Interfaces:**
- Consumes: helper events from Task 5.
- Produces on `Hub`: `panelSession(sessionId: string, left: string | undefined, leftAlive: boolean): Promise<void>`; `openChat(sessionId: string): Promise<void>`; private `left: Map<string, string>` (left chat → the chat now in its panel); private `showWhenArrives: { sessionId: string; at: number } | null`; private `ownOpens: Set<string>` (ids with a hub `open` call in flight, added/removed around `c.call('open', …)` in `selectSession` and `reopen`); `cleared(...)` now returns `boolean` (true when it handled a /clear) and deletes `left` for the old id.
- main.ts: `helperServer.on('panelSession', (id: string, left: string | undefined, alive: boolean) => void h.panelSession(id, left, alive).catch(fail));` and `helperServer.on('openChat', (id: string) => void h.openChat(id).catch(fail));`

`panelSession(B, A, alive)` rules (spec "3. Hub"):
1. `A` held and `alive`: `left.delete(B)`; `left.set(A, B)`. If `!ownOpens.has(B)` and `showing.sessionId === A`: B held → in `serial(EMBEDDED)`: unarchive if archived (`setArchived(B, false)`), `setShowing(B)`, `showTerminalFor(B)`, clear B's attention, `commit()`; B not held → `detached.delete(B)`, `showWhenArrives = { sessionId: B, at: d.now() }`. Emit `'changed'`.
2. `A` held and `!alive`: nothing (capture and `cleared()` handle it).
3. No `A`, `showing.pendingId` set, B held, `!ownOpens.has(B)`: remove that pending row from `pending`, `setShowing(B)`, `showTerminalFor(B)`, commit.
4. Anything else: ignore.

`capture`: drop `showWhenArrives` when older than `PENDING_TTL_MS`; in the matches loop replace `else this.cleared(...)` with `else if (!this.cleared(...) && this.showWhenArrives?.sessionId === m.sessionId)` → `setShowing`, `showTerminalFor` in `serial(EMBEDDED)`, `showWhenArrives = null`. `selectSession` and `newSession` set `showWhenArrives = null`. `track`: for an id in `left`: `s.open = false` (not restored), `working` as usual, and no attention; delete `left` entries whose id is not in `next`. `reloadEditor`: `afterReload` excludes left ids. `openChat(id)`: if state holds `id`, `await this.selectSession(id)`; else nothing.

- [ ] **Step 1: Write the failing tests** (distinct pids, `d.hubPids = async () => new Set([10, 11])`):
  - `it('moves the screen to a known chat the panel switched to, and marks the left chat')` — `onScreen(S)`; S2 held and live on pid 11; `await hub.panelSession(S2, S, true)` → `view().showing` `{ sessionId: S2 }`, `sent('showTerminal')` ends with `{ sessionId: S2, visible: true }`; after S goes busy→idle in captures, S has no attention and `open` false.
  - `it('shows a new chat once capture adopts it')` — report `(S3, S, true)` before the registry has S3 → showing still S; then `registry` adds `run(11, S3, CWD)` + refresh → showing S3.
  - `it('show-when-arrives expires and is keyed by id')` — report `(S3, S, true)`; `nowMs += 10 * 60_000`; registry adds S4 and then S3 → showing stays S.
  - `it('leaves /clear to cleared(): the terminal is still handed over')` — report `(S3, S, true)` then registry `run(10, S3, CWD)` → `sent('restartTerminal')` equals `[{ from: S, sessionId: S3, visible: true }]` and S is not left (and the same with `leftAlive` false).
  - `it('a new session row still binds')` — `newSession(CWD)`, report `(S3, undefined, false)`, registry pid 11 S3 → bound and shown as today.
  - `it('a pending row on screen gives way to a known chat the panel switched to')` — rule 3; a report for a chat in `ownOpens` changes nothing.
  - `it('ignores a report whose left chat the hub does not hold')`.
  - `it('brings back an archived or detached chat the panel switched to')`.
  - `it('switching back clears the left mark of the chat on screen')` — `(S2, S, true)` then `(S, S2, true)` → S not left, S2 left.
  - `it('restore and Reload do not reopen a left chat')` — `restore()`'s opened ids and `reloadEditor`'s reopen exclude it.
  - `it('openChat selects a held chat and ignores an unknown one')`.
- [ ] **Step 2: Run** `npm.cmd test -- test/main/hub.test.ts` → FAIL.
- [ ] **Step 3: Implement** the fields, `panelSession`, `openChat`, the `capture`/`cleared`/`track`/`reloadEditor`/`selectSession`/`newSession`/`reopen` changes, and the main.ts wiring.
- [ ] **Step 4: Run** → PASS (the whole file, so the existing /clear, New session, attention and restore tests still pass).
- [ ] **Step 5: Commit** `feat: the hub follows a chat panel that switched to another chat`.

### Task 7: Stop, Archive and Detach of a left chat

**Files:**
- Modify: `src/main/hub.ts` (`STOP_ASK`/`ARCHIVE_ASK` `:52-64`, `stop` `:430-448`, `stopLive` `:450-467`)
- Test: `test/main/hub.test.ts` (`TERMINAL_CMDS` `:40` unchanged; `endChat` counts as an editor call)

**Interfaces:**
- Consumes: `left` from Task 6, `EndChatResult` from Task 5.
- Produces: `StopAsk` gains `alsoLeft: string`; private `leftIn(sessionId: string): string[]` — left chats whose chain in `left` ends at `sessionId` (A→B→C: `leftIn(C)` is `[B, A]`).

Copy (exact):
- `STOP_ASK.alsoLeft`: `'A chat this panel showed before is still working. Stopping this chat ends it too.'`
- `ARCHIVE_ASK.alsoLeft`: `'A chat this panel showed before is still working. Archiving this chat stops it too.'`

Behaviour: in `stop(id)`, a left id with a registry entry → the usual busy confirm, then `await this.inEmbedded((c) => c.call('endChat', { sessionId: id }))`: `'ended'` or `'none'` → add to `stopping`, `refreshSoon()`, return `'closed'` / `'none'` (panel untouched, `showing` untouched); `'current'` or anything else → today's `stopLive` path. For a non-left id: if any of `leftIn(id)` is busy in the registry (and the chat itself is not), confirm with `ask.alsoLeft`; when the chat itself is busy, keep today's wording. After the panel is disposed, add `leftIn(id)` to `stopping` so their end raises no attention.

- [ ] **Step 1: Write the failing tests** — `it('stops a left chat through endChat, leaving the panel and the screen alone')` (`editorCalls()` equals `[['endChat', { sessionId: S }]]`, showing stays S2, no `close`); `it('falls back to close when the chat became current again')` (`endChat` answers `'current'` via `embedded!.call.mockImplementation`); `it('archive and detach of a left chat use endChat too')`; `it('stopping the chat on screen names a working left chat in its panel')` (`confirm` called with `STOP_ASK.alsoLeft`, `['Stop', 'Cancel']`; Cancel → nothing sent); `it('a left chat that never went idle can still be stopped')` (left S stays live and idle across captures; Stop → `endChat`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `leftIn`, the copy, and the `stop` branch.
- [ ] **Step 4: Run** `npm.cmd test -- test/main/hub.test.ts` → PASS.
- [ ] **Step 5: Commit** `feat: stopping a chat its panel left ends only that chat`.

### Task 8: Docs and the full check

**Files:**
- Modify: `docs/decisions.md` (new `### D46. …` under the same section as D24; amend D24's list), `docs/lockdown.md:125-126` (+ rows for the `open_folder` stubs and `open_in_editor`), `docs/verification.md` (reword check 10, add the 8 manual checks from the spec), `docs/overview.md:79`

- [ ] **Step 1: Write D46** — `### D46. Session history in the chat; the hub follows panel switches — owner` with **Why:** (cloud resume), **Rejected:** (several live chats per panel; inferring switches from the registry), **Cost:** (patches into extension internals; a bump may need them re-fitted). D24's list drops the Session history button and names D46.
- [ ] **Step 2: Update** lockdown rows, verification check 10 and the new manual checks (spec "Manual checks" 1–8, plus: a cloud session with a branch runs `git checkout` in the chat's folder, which other hub chats in that folder share), overview line.
- [ ] **Step 3: Rebuild the vendor copy** — stop any development hub running from `vendor/`, then `npm.cmd run vendor` → exits 0 (all anchors fit the real 2.1.345 bundle).
- [ ] **Step 4: Run** `npm.cmd run build` then `npm.cmd test` from PowerShell → both exit 0; judge by exit code, then read the log.
- [ ] **Step 5: Commit** `docs: D46, Session history and panel switches`.

Manual checks (spec list) are run by the owner in the app after the PR builds; the PR's test plan lists them.
