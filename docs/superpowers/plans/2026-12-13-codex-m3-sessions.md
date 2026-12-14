# Codex Sessions (M3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Codex chats start, bind, show their state, stop, hand over and restore in Agent Hub like Claude chats, through
the vendored, patched OpenAI Codex extension.

**Architecture:** Build-time splices in the Codex extension (C1 folder, C2 tap, C4 no in-editor opening, the spawn
environment) call `globalThis.__agentHubCodex`, which the helper's new `helper/src/agents/codex.ts` installs. The helper
ties each Codex panel to its tab URI, binds threads at `startConversation`, keeps a thread table from the app-server's
notifications and pushes it to the hub as `agentLive`; the hub merges it with Claude's registry into the one `live` map
that drives rows, restore, Stop and Quit. Agent availability becomes a runtime status from the helper.

**Tech Stack:** TypeScript, Electron 45, VSCodium reh-web 1.143.17232, `openai.chatgpt` 26.51209.41427 (codex 0.177.4),
vitest, Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-12-13-codex-sessions-design.md` (sections "Starting a Codex chat", "Row states",
"Attach", "Handover", "Stop, Archive…", "Availability", "Vendoring, patching, lockdown", "Protocol, state and helper",
"Tests", "Manual checks"; the C1–C8 table; facts F11–F34). Spike evidence: `.superpowers/sdd/2026-12-13-codex-m3-windows-spikes/progress.md`
in the main checkout. A working throwaway prototype of the tap is `helper/src/spike.ts` on the local branch
`spike/codex-windows` (worktree `C:\Repos\Agent-Hub-codex-spike`): read it for the shapes, copy none of its logging.

## Global Constraints

- Never create, read or write the developer's own `~\.codex` or `~\.claude` in a test or a manual run; tests use temp copies of `test/fixtures/`.
- D10: the hub never writes under an agent's home; never opens `state_5.sqlite` or another database, `auth.json`, `config.toml`, `history.jsonl`; never creates, writes, deletes or renames a writer lock; Task 8 reads one to tell held from leftover (owner, 2026-12-14).
- The tap never logs a request or response body, a notification's params, or an account reply (S10 captured auth tokens that way). Log method names, ids and counts only.
- Binding is exact: a Codex chat binds only through the helper's `chatStarted` (D43); no rollout or transcript fallback; Claude's matchers keep taking Claude's pending chats only.
- Activation stays lazy (D45): nothing at the helper's hello activates Codex; the first Codex `new` or `open` does.
- Anchors match exactly once or the build fails; every spliced JS file passes `vm.Script`; originals stay as `*.orig`.
- `isUuid` for every id crossing the socket; drive paths for every cwd; anything malformed kills the socket (D15, D27). Handshake strings stay `agent-hub/v2`.
- Message texts (exact): "This chat is open elsewhere. Close it there, then select it again." / "This chat is also running elsewhere; opening it here too may conflict." / "The chat did not take folder <folder>" / "Codex started without the hub's hooks" / "Some older Codex chats could not be read." / "No agent is ready: <reason>".
- Run tests from PowerShell at `C:\` (vitest fails under Git Bash and with a lower-case `c:\` cwd): `npm run test:changed -- main` while working; `npm run build` then `npm test` before the PR.
- `core:time-reviewer` reviews `src/main/codexRollout.ts`, `src/main/codexIndex.ts` and any time code this plan touches before the PR.
- Commits: `type: summary` messages that say why and what state the repo is left in; trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Quit, then start again:** Quit kills the editor tree (`taskkill /T`), so every Codex thread loaded at Quit leaves its writer-lock file (F21). Every Codex chat open at Quit must still reopen at the next start, and selecting it must not warn. Test in Task 8.
2. **A Codex pending row vanishing before its tab exists:** an `agentLive` that arrives between the click and the helper's `new` returning must not remove the pending chat (only an `agentLive` after `new` resolved may). Test in Task 7.
3. **Stop, then select again within a minute:** after `thread/unsubscribe` the hub's own app-server keeps the thread and its lock for about 60 s (F31). The row reads Stopped at once, and reopening it opens it with no warning or refusal. Tests in Tasks 6, 7 and 8.
4. **Restored tabs at start:** the editor restores Codex tabs, which activates Codex at once. Their panels must not send from the no-folder project, their threads must be unsubscribed, and the helper token must not reach `codex.exe`. Tests in Tasks 5 and 6.
5. **The app-server dying:** on a crash (non-zero exit), a clean exit, or a failed start, every Codex row goes Stopped and the card reads "Could not start" with the reason. Reload Editor is offered only when a reload can help (after initialize, once per hub session), so nothing loops. Tests in Tasks 6 and 7.

---

## File Structure

| File | Responsibility |
|---|---|
| `helper/src/agents/claude.ts` (new, moved) | Claude's chat commands, tab test, diff schemes, the `__agentHubPanel` close path |
| `helper/src/agents/codex.ts` (new) | Everything Codex in the helper, `vscode` injected: panel ties, C1 fakes, C2 wrappers, thread table, binding, Stop, hello cleanup, C4 refusals, status |
| `helper/src/extension.ts` | Wiring: dispatch on `args.agent`, `keepTab`, `onHello`, globals |
| `helper/src/client.ts` | New messages to the hub; `agents()` in hello |
| `src/shared/protocol.ts` | `pendingId`, `closeAllChats`, `AgentStatus`, `LiveThread`, new `HelperToHub` messages |
| `src/shared/agents.ts` | Status-driven `startableAgent` / `openableAgent`, `AgentView`, card note |
| `src/main/helperServer.ts` | Validation and events for the new messages; `gone` |
| `src/main/sessions.ts` (new) | Facade over `SessionIndex` and `CodexIndex`: `meta(id, cwd, agent)`, `recentWorkspaces`, `watch` |
| `src/main/hub.ts` | Codex pending lifetime, `onChatStarted`, `onAgentLive`, merged `live`, Stop, busy counts, Codex handover |
| `src/main/processTree.ts` | `CommandLine`, ancestors, `codex` boundary, `codexHolder` |
| `src/main/main.ts` | Status map, dialog `AgentView`s, wiring of the new events, facade, Codex watch |
| `src/main/cleanEnv.ts`, `src/main/embeddedSetup.ts` | `SERVER_DROP` (`SHELL`, Codex markers); `COMMAND_FILTERS`, `MACHINE_SETTINGS` |
| `src/main/codexRollout.ts`, `src/main/codexIndex.ts`, `src/main/ipcInput.ts` | Full-access threads hidden; unreadable-file count; the picker note |
| `src/renderer/overlay.ts` | Card status line and tooltip; "No agent is ready" |
| `scripts/patchesCodex.mjs` | C1, C2, C4, spawn-environment splices in `out/extension.js`; the style in `webview/index.html` |
| `test/fixtures/codex-min-snippet.js`, `test/fixtures/codex-min-index.html` (new) | One copy of each anchor, for the patcher tests |
| `test/fixtures/fake-codex/` (new) | Test-only Codex stand-in for the e2e |
| Docs | `docs/decisions.md`, `docs/lockdown.md`, `docs/verification.md`, `docs/overview.md`, `README.md`, the spec's milestone row |

---

### Task 1: Move Claude's helper code into `agents/claude.ts`

Pure move plus two clean-ups M0 left (spec "Seams", Milestones M0 row): no behaviour change.

**Files:**
- Create: `helper/src/agents/claude.ts`
- Modify: `helper/src/extension.ts`, `src/shared/protocol.ts:6` (`Command`), `test/helper/handshake.test.ts`, `docs/lockdown.md` §8

**Interfaces:**
- Produces: `createClaudeAgent(d: { noFolder: string; claudeDir: string; report(sessionId?: string): void }): { open(a: CmdArgs): Promise<void>; new(a: CmdArgs): Promise<void>; close(a: CmdArgs): Promise<number>; isTab(t: vscode.Tab): boolean; keepTab(t: vscode.Tab): boolean; tabInfos(): TabInfo[]; closeAll(): Promise<number>; helloSeen(): void }` in `helper/src/agents/claude.ts`. It installs `__agentHubCwd` and `__agentHubOpenFile` as today (the latter through a `openFile` callback it takes).
- Produces: `Command` member `'closeAllChats'` replacing `'closeAllClaude'` (closes Claude's and, from Task 6, Codex's tabs).

- [ ] **Step 1: Move** `isClaudeTab`, `claudeTabs`, `DIFF_SCHEMES`, the Claude part of `keepTab`, `tabInfos`, `openClaude`, `close` and the folder-hook setup from `helper/src/extension.ts` into `createClaudeAgent`; `extension.ts` keeps `claudeOnly`'s check as a dispatch: `const agent = a.agent === 'codex' ? codex : claude` (Codex arrives in Task 6; until then `codex` handlers throw "Codex chats cannot run in this editor yet").
- [ ] **Step 2: Remove** every `[DEBUG-st0p]` line (`dbgFile`, `dbg`, its calls; search `DEBUG-st0p` afterwards: zero hits) and rename `closeAllClaude` to `closeAllChats` in `protocol.ts`, `extension.ts` and the tests.
- [ ] **Step 3: Run** `npm run test:changed -- main` from PowerShell at `C:\`. Expected: PASS, the same test count as before plus none.
- [ ] **Step 4: Build** `npm run build`. Expected: exit 0.
- [ ] **Step 5: Commit** `refactor: Claude's helper code moves to agents/claude.ts, and the stop debug logging goes`

---

### Task 2: Protocol for Codex chats, both ends

**Files:**
- Modify: `src/shared/protocol.ts`, `helper/src/client.ts`, `src/main/helperServer.ts`
- Test: `test/shared/protocol.test.ts`, `test/helper/handshake.test.ts`, `test/main/helperServer.test.ts`

**Interfaces:**
- Produces in `src/shared/protocol.ts`:
  ```ts
  export interface CmdArgs { sessionId?: string; folder?: string; visible?: boolean; from?: string; agent?: AgentId; pendingId?: string }
  export type AgentState = 'missing' | 'starting' | 'ready' | 'failed';
  export interface AgentStatus { id: AgentId; version: string | null; state: AgentState; error?: string; canReload?: boolean }
  export type LiveStatus = 'busy' | 'waiting' | 'idle' | 'error';
  export interface LiveThread { id: string; cwd: string; status: LiveStatus; hubPlaced: boolean }
  export const MAX_THREADS = 256;
  export const MAX_ERROR = 500;
  export function validAgentStatuses(v: unknown): v is AgentStatus[];
  // HelperToHub gains / changes:
  | { type: 'hello'; mac: string; windowId: string; agents: AgentStatus[] }
  | { type: 'agentStatus'; agents: AgentStatus[] }
  | { type: 'agentLive'; agent: 'codex'; threads: LiveThread[]; openPending: string[] }
  | { type: 'chatStarted'; agent: 'codex'; sessionId: string; folder: string; pendingId?: string; replaces?: string }
  | { type: 'strayPanel'; sessionId?: string; agent?: AgentId }
  | { type: 'reloadEditor' }
  | { type: 'refusedOpen'; agent: 'codex' }
  ```
  `validAgentStatuses`: an array of 1–8 entries, each `isAgentId(id)`, `state` in the set, `version` a string of at most 64 characters or null, `error` absent or a string of at most `MAX_ERROR`, `canReload` absent or a boolean, no duplicate ids.
- Produces in `helper/src/client.ts`: option `agents(): AgentStatus[]` (sent in every hello); methods `agentStatus(agents)`, `agentLive(threads, openPending)`, `chatStarted(m)`, `strayPanel(sessionId?, agent?)`, `reloadEditor()`, `refusedOpen()`. Each sends only while connected and drops (with a `console.warn` naming the message type, no values) what the hub would reject: a non-UUID id, a non-drive cwd, more than `MAX_THREADS` threads (keeps the first 256).
- Produces in `src/main/helperServer.ts`: the hello is refused without valid `agents`; events `hello(conn, replaced, agents)`, `agentStatus(agents)`, `agentLive(threads, openPending)`, `chatStarted({sessionId, folder, pendingId?, replaces?})`, `strayPanel(sessionId?, agent?)`, `reloadEditor()`, `refusedOpen()`, and `gone()` when the current connection closes. All but `gone` only from the current connection; any malformed one kills the socket.
- `client.ts`'s argument checks: `new` requires `pendingId` to be a UUID when `agent` is `'codex'`.

- [ ] **Step 1: Write the failing tests**
  - `test/shared/protocol.test.ts` `it('validAgentStatuses accepts the helper's report and refuses a bad state, an unknown agent, a duplicate, a long error')`.
  - `test/main/helperServer.test.ts`:
    - `it('refuses a hello without agents')`; `it('emits hello with the agents')`;
    - `it('emits agentLive, chatStarted, agentStatus, reloadEditor and refusedOpen from the current connection')`;
    - `it('closes on an agentLive with a bad UUID, a bad status, a non-drive cwd or 257 threads')`, `it('closes on a chatStarted with a bad pendingId or replaces')`;
    - `it('hears none of them from a replaced connection')`; `it('emits gone when the current connection closes, not when a replaced one does')`;
    - `it('emits strayPanel with its agent')`.
  - `test/helper/handshake.test.ts`: `it('sends the agents in hello')`; `it('new for codex requires a pendingId UUID')`; `it('drops a chatStarted with a non-UUID id instead of sending it')`; `it('agentLive sends at most 256 threads')`.
- [ ] **Step 2: Run** `npm run test:changed -- main`. Expected: FAIL (`validAgentStatuses` not exported; hello without agents accepted).
- [ ] **Step 3: Implement** the types, `validAgentStatuses`, the client methods and the server's validation and events. Cwd check on the hub side: `/^[A-Za-z]:[\\/]/`, at most 1024 characters.
- [ ] **Step 4: Run** `npm run test:changed -- main`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the helper protocol carries agent status, the Codex thread table and new-chat binding`

---

### Task 3: Agent availability from the helper's status

Spec "Availability", D41 amended, Q8.

**Files:**
- Modify: `src/shared/agents.ts`, `src/shared/overlay.ts:36`, `src/main/main.ts` (status map, `openNewDialog`, `overlay:newSession`, `candidates`, hello/agentStatus/gone wiring), `src/main/hub.ts` (`HubDeps.agentStatus`, every `startableAgent`/`openableAgent` call), `src/main/ipcInput.ts:51` (`attachList`'s `listed`), `src/renderer/overlay.ts:233,299-322`
- Test: `test/shared/agents.test.ts`, `test/main/ipcInput.test.ts`, `test/main/hub.test.ts`, `test/main/overlay.test.ts`

**Interfaces:**
- Consumes: `AgentStatus`, `AgentState` (Task 2).
- Produces in `src/shared/agents.ts`:
  ```ts
  export interface AgentInfo { id: AgentId; label: string; note: string }   // `available` removed
  export const AGENTS = [{ id: 'claude', label: 'Claude Code', note: 'Anthropic' }, { id: 'codex', label: 'Codex', note: 'OpenAI' }];
  export interface AgentView extends AgentInfo { status: AgentStatus }
  export function canStart(s: AgentStatus): boolean;                 // 'ready' | 'starting'
  export function startableAgent(v: unknown, status: (a: AgentId) => AgentStatus): AgentId;
  export function openableAgent(agent: string, status: (a: AgentId) => AgentStatus): AgentId;
  export function cardNote(v: AgentView): { text: string; tooltip?: string };
  ```
  Refusal texts: unknown → "Unknown agent" (start) / `UNSUPPORTED_AGENT` (open); `missing` → "Codex is not part of this build"; `failed` → "Codex could not start: <error>". `cardNote`: ready → the vendor note; starting → "Starting…"; failed → "Could not start" with tooltip = error; missing → "Not in this build". `UNKNOWN_AGENT` keeps its view (with no `available`; `openableAgent` refuses it).
- Produces in main: `agentStatus(a: AgentId): AgentStatus`, both agents `starting` with version null until the first hello, replaced by each hello and `agentStatus`, reset to `starting` on `gone`. `HubDeps.agentStatus` is that function.
- Produces: `NewSessionContent.agents: AgentView[]`.

- [ ] **Step 1: Write the failing tests**
  - `test/shared/agents.test.ts` (replaces "lists … Codex as coming" and the two `available` pins): `it('startableAgent accepts ready and starting, refuses missing and failed with the reason, and an unknown id')`; `it('openableAgent refuses an unknown agent and a failed one, saying why')`; `it('cardNote shows Starting…, Could not start with the reason, Not in this build, else the vendor')`.
  - `test/main/ipcInput.test.ts`: `it('attachList does not scan an agent that cannot start, and scans one that is starting')`.
  - `test/main/hub.test.ts`: remove the `codexStarts` mock (the deps' `agentStatus` replaces it); `it('newSession and attach refuse Codex while it is missing or failed')`; `it('selecting a saved Codex chat while Codex failed refuses with the reason and sends no helper command')`.
  - `test/main/overlay.test.ts` (renderer): `it('a failed agent card is disabled and its note says Could not start, with the reason as tooltip')`; `it('Start is disabled with "No agent is ready: <reason>" when no agent can start')`.
- [ ] **Step 2: Run** `npm run test:changed -- main`. Expected: FAIL.
- [ ] **Step 3: Implement.** Main builds `agents: AGENTS.map((a) => ({ ...a, status: agentStatus(a.id) }))`. The renderer disables a card when `!canStart(status)`, writes `cardNote` into `.nt` and `title`; when no card can start, the hint line reads "No agent is ready: " + the first failed agent's reason and Start stays disabled.
- [ ] **Step 4: Run** `npm run test:changed -- main`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: agents are startable by the editor's status, and the cards say why one is not`

---

### Task 4: Sessions facade, Codex watch and the Attach rules M1 left

Spec "Seams" (facade), "Attach" (watch, recent workspaces, the note, full-access threads).

**Files:**
- Create: `src/main/sessions.ts`
- Modify: `src/main/hub.ts:18-19,121,501` (`HubDeps.index.meta` takes the agent), `src/main/main.ts:61-63,132,179,190,227,287,619`, `src/main/codexRollout.ts`, `src/main/codexIndex.ts`, `src/main/ipcInput.ts`, `src/renderer/overlay.ts:417`
- Test: `test/main/sessions.test.ts` (new), `test/main/codexRollout.test.ts`, `test/main/codexIndex.test.ts`, `test/main/ipcInput.test.ts`

**Interfaces:**
- Produces `createSessions(claude: SessionIndex, codex: CodexIndex): { meta(id: string, cwd: string, agent: SavedAgent): Promise<SessionMeta | null>; recentWorkspaces(): Promise<{ cwd: string; lastActivity: number }[]>; watch(cb: () => void): () => void; running: SessionIndex['running']; scanAll: SessionIndex['scanAll'] }`. `meta` routes `codex` to `CodexIndex.meta`, `claude` to `SessionIndex.meta`, anything else to null. `recentWorkspaces` merges both by `folderKey`, newest `lastActivity` wins, first spelling kept. `watch` watches both and returns one unsubscribe. A missing Codex home: no watch, no error.
- Produces `CodexMeta.fullAccess: boolean`: the newest `turn_context` in the tail (else the head) has `approval_policy` `"never"` and `sandbox_policy.type` `"danger-full-access"`.
- Produces `CodexIndex.lastUnreadable: number`, the count of rollouts the last `scanAll` skipped as unreadable (corrupt, or a `.zst` over the cap).
- Produces `AttachList.partial: AgentId[]` (agents whose scan skipped unreadable files); the picker shows "Some older Codex chats could not be read." for `codex` in `partial`.
- `ATTACHABLE.codex` additionally hides `fullAccess` threads (spec "Attach": hide, not warn).

- [ ] **Step 1: Write the failing tests**
  - `test/main/sessions.test.ts`: `it('meta routes by agent and gives null for an unknown one')`; `it('recentWorkspaces merges both agents by folder, newest wins')`; `it('watch fires for a change under either home and unsubscribes both')`; `it('a missing Codex home watches only Claude')`.
  - `test/main/codexRollout.test.ts`: `it('fullAccess is true only for never + danger-full-access in the newest turn_context')` (use the fixture that has both; a copy with `on-request` gives false).
  - `test/main/codexIndex.test.ts`: `it('counts a corrupt .zst as unreadable and lists the rest')`.
  - `test/main/ipcInput.test.ts`: `it('hides a full-access cli thread')`; `it('reports codex as partial when files were unreadable')`.
- [ ] **Step 2: Run** `npm run test:changed -- main`. Expected: FAIL.
- [ ] **Step 3: Implement**; main replaces `index` with the facade where the spec lists (`hubFolders`'s recent workspaces, `knownFolder`, `dialogFolders`, the pre-hub list, the worktree lookup, `HubDeps.index`, `watch`); `candidates` keeps both sources.
- [ ] **Step 4: Run** `npm run test:changed -- main`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: one sessions facade over both agents, and Attach hides full-access Codex threads`

---

### Task 5: The Codex extension.js and webview patches (C1, C2, C4, spawn environment)

Spec C1, C2, C4, F26. Anchors counted once in 26.51209.41427 (`out/extension.js.orig` under `vendor/extensions/openai.chatgpt-26.51209.41427-win32-x64/`).

**Files:**
- Modify: `scripts/patchesCodex.mjs`, `docs/lockdown.md` §7
- Create: `test/fixtures/codex-min-snippet.js`, `test/fixtures/codex-min-index.html`, `test/fixtures/codex-min-catalog.js`
- Test: `test/scripts/patchesCodex.test.ts`

**Interfaces:**
- Produces the globals contract the helper implements (Task 6), every call wrapped so a throwing hook never breaks the extension:
  - `__agentHubCodex.register({ connection, views })` at activation. The helper is always active by then, because C7 now makes Codex depend on it (below), so there is no stash on `globalThis`;
  - `__agentHubCodex.forPanel(t, name, original)` → a replacement or `undefined` (then the original is used), for `name` in `appServerManagers`, `projectCatalog`, `workspaceRoots`, `applicationState`;
  - `__agentHubCodex.editor(uri, webviewPanel)` at the head of `resolveCustomEditor`;
  - `__agentHubCodex.refuse(webview, message)` → `true` to skip the case's body.
- Produces `patcher.patched = ['package.json', 'out/extension.js', 'webview/index.html']`.

| Splice | Anchor (exactly once) | Replacement |
|---|---|---|
| C2 register | `let G=new sH(j,q);` | anchor + `try{globalThis.__agentHubCodex?.register?.({connection:m,views:j})}catch{}` |
| C2 manager | `appServerManagers:this.hostedManager` | `appServerManagers:H("appServerManagers",this.hostedManager)` |
| C1 project | `projectCatalog:this.projectCatalog` | `projectCatalog:H("projectCatalog",this.projectCatalog)` |
| C1 roots | `workspaceRoots:new G2(this.appServerClient,this.workspaceStoragePath)` | `workspaceRoots:H("workspaceRoots",new G2(this.appServerClient,this.workspaceStoragePath))` |
| C1 state | `applicationState:this.globalStateService` | `applicationState:H("applicationState",this.globalStateService)` |
| C1/C2 editor | `resolveCustomEditor(t,r,n){let o=I1(t.uri);` | `resolveCustomEditor(t,r,n){try{globalThis.__agentHubCodex?.editor?.(t.uri,r)}catch{}let o=I1(t.uri);` |
| C4 command | `case"open-vscode-command":{` | anchor + `if(R(t,r))break;` |
| C4 new tab | `case"navigate-in-new-editor-tab":{` | anchor + `if(R(t,r))break;` |
| C4 restart | `case"codex-app-server-restart":{` | anchor + `if(R(t,r))break;` |
| F26 env | `let u={...process.env,...o,PATH:l,RUST_LOG:"warn"` | `let u={...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^AGENT_HUB_/i.test(k))),...o,PATH:l,RUST_LOG:"warn"` |
| C4 style | `</head>` in `webview/index.html` | `<style id="agent-hub">` + the selectors below + `{display:none!important}</style></head>` (the CSP allows inline styles) |

`H(name, x)` stands for `((o)=>{try{return globalThis.__agentHubCodex?.forPanel?.(t,name,o)??o}catch{return o}})(x)` written inline (the minified scope has no free helper name); `R(t,r)` for `(()=>{try{return globalThis.__agentHubCodex?.refuse?.(t,r)===true}catch{return false}})()`. The patch writes the expanded text.

- **C7 addition:** `extensionDependencies: ['mindstack.agent-hub-helper']` in Codex's `package.json` (the patcher's unknown-dependency check allows exactly this one). VS Code then activates the helper before Codex, also when a restored tab activates Codex at start. So the helper has already removed `AGENT_HUB_*` from the environment and installed `__agentHubCodex` before Codex spawns `codex.exe` or calls `register`. The F26 environment splice stays as a backstop for the token.
- **C4 refuses every `open-vscode-command`** (its only sender in this build is new chat, and `COMMAND_FILTERS` does not cover commands run from the extension host); the hook decides, the splice only asks.
- **Style selectors, built at patch time.** The webview's labels are translated (about 66 catalogs in `webview/assets/**/*.js`, switched on by a remote flag), so English selectors alone are not enough. For the message ids `header.newChatTitle` (exact label) and `codex.recentTasksMenu.trigger` and `codex.recentTasksMenu.triggerWithUnread` (label prefix: the text before the first `{`, trimmed), collect the English default (`New chat`, `Recent chats.`) and every catalog's `"<id>":"<text>"`. Emit `[aria-label="<text>"]` and `[aria-label^="<prefix>"]`, CSS-escaped and deduplicated. The build fails when an id is found in fewer than 10 catalogs (a bump renamed it).

- [ ] **Step 1: Write the fixtures:** `codex-min-snippet.js` is a small valid script containing each extension.js anchor once in a plausible scope (a function `registerAppHostSessionForWebview(t,r,n){return new U1({appServerManagers:…,…})}`, a `switch(r.type){case…}` inside `async handleMessage(t,r)`, `function GKe(e,t,r){…let u={…};…}`), so the patched output can be run in a `vm` context with a stub `globalThis.__agentHubCodex`. `codex-min-index.html` holds one `</head>`.
- [ ] **Step 2: Write the failing tests** in `test/scripts/patchesCodex.test.ts`:
  - `it('splices every anchor once and the result parses')`;
  - `it('throws naming the anchor when one is missing or doubled')` (each anchor, by removing and by duplicating it in the fixture);
  - `it('the spliced forPanel falls back to the original when the hook is missing, returns undefined or throws')` (run the snippet in `vm` three ways);
  - `it('refuse skips the case body only when the hook returns true')`;
  - `it('the spawn environment drops AGENT_HUB_* in any case and keeps the rest')` (run `GKe`'s env line in `vm` with a stub `process.env`);
  - `it('adds the hub style before </head> once, with every catalog's label for the hidden controls')` (`codex-min-catalog.js` holds two catalogs, one with a quote in a label);
  - `it('throws when a hidden control's message id is missing from the catalogs')`;
  - `it('adds the helper as Codex's only extension dependency')`;
  - `it('lists its code, the files it patches and the bundled CLI')` updated for `webview/index.html`;
  - the pinned run (`describe.skipIf(!pinned)`) also patches `out/extension.js` and `webview/index.html` of the real VSIX, `vm.Script`s the result, and finds each hidden control's id in at least 60 catalogs.
- [ ] **Step 3: Run** `npm run test:changed -- main`. Expected: FAIL.
- [ ] **Step 4: Implement** the splices in `scripts/patchesCodex.mjs` with the existing anchor contract (count, replace with a function to keep `$` literal, `vm.Script`, `.orig` read first so a re-run patches the original). Update the header comment (no longer "extension.js is not touched").
- [ ] **Step 5: Run** `npm run test:changed -- main`, then `npm run vendor`. Expected: PASS; vendor prints the Codex extension patched with no anchor error.
- [ ] **Step 6: Update** `docs/lockdown.md` §7 with the splice table (purpose per row, as the Claude section does).
- [ ] **Step 7: Commit** `feat: the Codex extension reports its panels, threads and requests to the hub, and its commands never see the helper token`

---

### Task 6: The helper's Codex agent

Spec "Starting a Codex chat" steps 3–8, "Row states", "Stop" steps 1–3, the C1/C2/C4 rows, D45.

**Files:**
- Create: `helper/src/agents/codex.ts`
- Modify: `helper/src/extension.ts` (dispatch, `keepTab`, `onHello`, hello agents), `helper/src/agents/claude.ts` (`closeAllChats` covers both)
- Test: `test/helper/codex.test.ts` (new)

**Interfaces:**
- Consumes: the globals contract (Task 5); client methods (Task 2); `createClaudeAgent` (Task 1).
- Produces:
  ```ts
  export interface CodexDeps {
    noFolder: string;
    openWith(uri: string): Promise<void>;            // vscode.openWith(Uri.parse(uri), 'chatgpt.conversationEditor', { preview: false })
    tabs(): { uri: string; close(): Promise<void> }[]; // tabs whose input is TabInputCustom with viewType chatgpt.conversationEditor; uri = input.uri.toString()
    extension(): { version: string } | undefined;      // vscode.extensions.getExtension('openai.chatgpt')?.packageJSON
    client: Pick<ReturnType<typeof createHelperClient>, 'agentLive' | 'chatStarted' | 'agentStatus' | 'strayPanel' | 'reloadEditor' | 'refusedOpen'>;
    log(m: string): void;                              // method names, ids, counts only
  }
  export const PANEL_TIMEOUT_MS = 10_000, REGISTER_TIMEOUT_MS = 20_000, LIVE_DEBOUNCE_MS = 150;
  export function createCodexAgent(d: CodexDeps): {
    hooks: { register(x: { connection: Connection; views: unknown }): void; forPanel(t: { webview?: object }, name: string, o: object): object | undefined;
             editor(uri: { toString(): string }, panel: { webview?: object }): void; refuse(webview: object, m: { type?: string; command?: string; args?: unknown[] }): boolean };
    newChat(folder: string, pendingId: string): Promise<void>;
    open(sessionId: string, folder: string): Promise<void>;
    close(sessionId: string): Promise<number>;
    closeTabs(): Promise<number>;
    onHello(): Promise<void>;
    status(): AgentStatus;
  };
  export function isCodexTabInput(input: { viewType?: string }): boolean; // chatgpt.conversationEditor tabs and chatgpt.panelView panels (Codex Diff / Plan / Settings): Close Open Files keeps them
  ```
  `codex.ts` imports no `vscode` (vitest loads it, like `folders.ts`). `Connection` is the minimal shape used: `registerProvider(id, { onNotification(n: { method: string; params: unknown }): void; onFatalError(e: unknown): void; onDisconnected(): void })`, `request(method: string, params: unknown): Promise<unknown>`.

**Decisions the implementer cannot make alone:**
- **Panel ties.** `editor(uri, panel)` maps `panel.webview → uri.toString()`. A URI matching `/extension/panel/new` with `agentHubPending(=|%3D)<uuid>` (the tab URI encodes `=`, F6/S3) is a new-chat panel for that pending id; `/local/<uuid>` is an opened chat. The panel's folder is the pending chat's folder or the folder `open` remembered for the id. Any other Codex panel is stray: report `strayPanel(undefined, 'codex')` once per webview, only after hello. Which thread a panel holds is kept **by panel** (webview), not by URI: after a `replaces` the tab URI still names the old id.
- **C1.** For a hub panel, `forPanel` returns a Proxy whose methods look up the panel's folder at call time and answer: `workspaceRoots.read(...)` → `{ ...original result, roots: [folder] }`; `projectCatalog.readLocalProjects()` → `{ [p.id]: p }`; `projectCatalog.readSelection()` → `{ type: 'local', projectId: p.id }`; `applicationState.read('local-projects' | 'selected-project')` → `{ value: … }` the same; every other call passes through with the target as `this` (`Reflect.get(target, prop)`, never the proxy: getters read private fields). `p = { id: 'agent-hub-' + sha256(folderKey(folder)).slice(0, 32), name: basename, rootPaths: [folder], createdAt: 1, updatedAt: 1 }`. A stray panel gets the same answers for `noFolder`.
- **C2.** `forPanel(t, 'appServerManagers', m)` returns a new Proxy per panel over the shared manager (never patch the shared object: every chat would bind to the last panel), whose `subscribe` runs with the proxy as `this` (so the extension's `open()` goes through it) and wraps the `manager` in `{ status: 'ready', manager }` results. The wrapped manager's `startConversation` result `{ status: 'created', conversationId }` binds: for a new-chat panel with no thread yet, `chatStarted({ sessionId: conversationId, folder, pendingId })`; for a hub panel already bound to another id, `chatStarted({ sessionId, folder, replaces: old })`. `prewarmConversation` binds nothing. Both compare `params.cwd` with the panel's folder by `folderKey` and `log` a mismatch.
- **Threads.** `register` stores the connection and registers provider `'agent-hub'` once (a second `register` with the same connection does nothing; `registerProvider` throws on a duplicate id). Notifications: `thread/started` (record `params.thread.cwd`, and `params.thread.ephemeral === true` ids as ephemeral, never listed or bound), `thread/status/changed` (`{ type, activeFlags }` → `waiting` if `active` with `waitingOnApproval` or `waitingOnUserInput`, `busy` if `active`, `error` if `systemError`, `idle` if `idle`, removed if `notLoaded`), `turn/started` (`params.turn.id` per `params.threadId`), `turn/completed` (clears it), `thread/closed` (removed). The cwd of a thread is `thread.cwd`, else its panel's folder; a thread with neither is left out. Only threads seen in a `thread/started`, bound, or opened by the hub are listed; status notifications for any other id are ignored. Each change schedules one `agentLive` after `LIVE_DEBOUNCE_MS` with every listed thread (`hubPlaced` = bound to or opened in a hub panel) and `openPending` = pending ids whose tab is open.
- **Stopped means gone from the snapshot.** `close(id)`: `request('turn/interrupt', { threadId, turnId })` when a turn is active, then `request('thread/unsubscribe', { threadId })`, then mark the id dropped (left out of every snapshot until `open(id)` or a new `turn/started` for it), then close the tab whose URI is `/local/<id>` or the new-chat tab bound to it. Returns 1 when it interrupted, unsubscribed or closed something. Without a registered connection it only closes the tab.
- **`newChat(folder, pendingId)`:** `openWith('openai-codex://route/extension/panel/new?agentHubPending=' + pendingId)`; resolves when `editor` reports that pending id, else throws "The chat did not take folder <folder>" after `PANEL_TIMEOUT_MS` and forgets the pending id.
- **`open(id, folder)`:** remember the folder; un-drop the id; if a tab is bound to the id, `openWith` its own URI (focuses it); else `openWith('openai-codex://route/local/' + id)`.
- **`onHello()`:** `closeTabs()`; when a connection is registered, `request('thread/loaded/list', {})` and `thread/unsubscribe` each listed id the hub did not place in this host (restored tabs, spec step 8). Before writing this, check the result shape against the bundled CLI's own schema: `vendor\extensions\openai.chatgpt-26.51209.41427-win32-x64\bin\windows-x86_64\codex.exe app-server generate-ts --out .temp\codex-schema` (no Codex home needed); expected a `data: string[]` field. Never activates Codex.
- **Status.** `missing` when `extension()` is undefined; else `ready` with its version, until: a Codex tab resolved (`editor`) and no `register` came within `REGISTER_TIMEOUT_MS` → `failed`, "Codex started without the hub's hooks"; `onFatalError(e)` → `failed` with `String(e?.message ?? e)` cut to `MAX_ERROR` and `canReload: e?.appServerCrashContext?.phase === 'post_initialize'` (a failed start or a crash before initialize repeats after a reload), every thread dropped and an empty `agentLive` pushed; `onDisconnected()` with no fatal error before it → the same with error "Codex stopped" and `canReload: true` (a clean exit reaches providers only this way). Every change pushes `agentStatus` with both agents.
- **C4 `refuse(webview, m)`:** every `open-vscode-command` → true; every `navigate-in-new-editor-tab` → `client.refusedOpen()` and true (the hub owns which chats have tabs; forks, "Branch in new chat" and sub-agent links land here); `codex-app-server-restart` → `client.reloadEditor()` and true. Anything else false. Log the type only.

- [ ] **Step 1: Write the failing tests** in `test/helper/codex.test.ts` with fake `deps` and a fake connection (a `registerProvider` that keeps the provider, a `request` spy), `vi.useFakeTimers()`:
  - `it('newChat opens the pending URI and resolves when that panel resolves')`; `it('newChat throws "The chat did not take folder" after 10 s and leaves no pending')`;
  - `it('two new panels in one folder each bind their own pendingId at startConversation, in the order the users type')`;
  - `it('a prewarm binds nothing')`; `it('a second startConversation in a bound panel reports replaces')`;
  - `it('C1 answers the panel's folder as its one project and passes other calls through with the target as this')`; `it('a stray panel gets the no-folder project and is reported once, after hello only')`;
  - `it('maps thread statuses: approval → waiting, active → busy, systemError → error, idle, notLoaded → gone')`;
  - `it('never lists an ephemeral thread')`; `it('debounces agentLive to one push per 150 ms with openPending')`;
  - `it('close interrupts the active turn, unsubscribes, drops the thread from the snapshot at once, and closes its tab')`; `it('open brings a dropped thread back')`; `it('close without a connection closes the tab only')`;
  - `it('onHello closes Codex tabs and unsubscribes loaded threads the hub did not place')`; `it('onHello does nothing to Codex when it never activated')`;
  - `it('registers its provider once')`;
  - `it('reports failed when a Codex tab resolves and no register comes within 20 s')`; `it('a fatal error marks Codex failed, empties the snapshot and pushes the status')`; `it('a crash before initialize cannot be fixed by a reload; one after can')`; `it('a disconnect with no fatal error marks Codex stopped')`;
  - `it('ignores status notifications for a thread it never saw start')`; `it('keeps a panel's thread by panel after replaces')`;
  - `it('refuse: every editor command and new-tab navigation are refused and the hub is told; the restart asks the hub to reload')`;
  - `it('never logs params or results')` (spy `log`, run a bind and a `turn/started` whose params hold a sentinel string; the sentinel never appears).
- [ ] **Step 2: Run** `npm run test:changed -- main`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `createCodexAgent`; wire it in `extension.ts`: `globalThis.__agentHubCodex = codex.hooks` before `createHelperClient`; dispatch `open`/`new`/`close` to `codex` for `agent: 'codex'`; `keepTab` keeps a tab whose input (`TabInputCustom` or `TabInputWebview`) passes `isCodexTabInput`; `onHello` runs Claude's cleanup and `codex.onHello()`, both inside the existing once-per-window `setupDone` guard; `closeAllChats` closes both; hello `agents()` = Claude (`anthropic.claude-code` installed → `ready`) and `codex.status()`; `workbench.action.closeAuxiliaryBar` added to the hello cleanup.
- [ ] **Step 4: Run** `npm run test:changed -- main`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the helper opens, binds, tracks and stops Codex chats`

---

### Task 7: The hub runs Codex chats

Spec "Starting a Codex chat" steps 1–2, 5–7, "Row states", "Stop, Archive, Detach, Reload, Quit".

**Files:**
- Modify: `src/main/hub.ts`, `src/main/newChatCapture.ts` (`PendingChat.placed?`), `src/main/main.ts` (wire `agentLive`, `chatStarted`, `strayPanel`, `reloadEditor`, `gone`, the fatal-error message)
- Test: `test/main/hub.test.ts`

**Interfaces:**
- Consumes: Task 2 events; `HubDeps.agentStatus` (Task 3); `HubDeps.index.meta(id, cwd, agent)` (Task 4).
- Produces on `Hub`: `onAgentLive(threads: LiveThread[], openPending: string[]): void`, `onChatStarted(m: { sessionId: string; folder: string; pendingId?: string; replaces?: string }): Promise<void>`, `helperGone(): void`, `onCodexFailed(status: AgentStatus): void`, `refusedOpen(): void`, and `codexSeen: Set<string>` (private: every id in any `agentLive` or stopped by the hub in this run; Task 8 reads it).

**Decisions:**
- `newSession` sends `new { agent, folder, pendingId }` for every agent (Claude's helper ignores it) and sets `p.placed = true` once `new` resolves.
- Codex pending chats never expire by `PENDING_TTL_MS`; `onAgentLive` removes a placed Codex pending chat missing from `openPending`, and never an unplaced one.
- `onChatStarted`: ignore a detached id; with a `pendingId` of a Codex pending chat → `addSession({ sessionId, cwd: pending.folder, origin: 'created', agent: 'codex' })`, `promote`, drop the pending; with `replaces` of a saved chat → add the new id with the old chat's cwd and run the `/clear` path (extract the body of `cleared` after the pid lookup into `followClear(old, sessionId)` and use it from both); an unknown id with neither → adopt as `created` (the helper sends `chatStarted` only for hub panels); a known id → nothing. Then `commit`.
- `live` = Claude's hub entries merged with `codexLive` (a `Map<string, LiveStatus>` from the last `agentLive`) in `capture` before `track`; `onAgentLive` stores the map and calls `refreshSoon()`; `helperGone` clears it and calls `refreshSoon()`.
- `chatState`: a live status `'error'` gives the existing `ChatState` `'error'` (checked after `waiting`).
- `stop`: for Codex, `mine` = `codexLive.has(id)`, busy = `codexLive.get(id) === 'busy'`; `stopLive(…, 'codex')`.
- `busySessions` adds every `busy` id in `codexLive`, listed or not.
- `onCodexFailed(status: AgentStatus)`: main calls it when an `agentStatus` turns Codex `failed`. With `canReload` and no Reload offered yet in this hub session: notify error "Codex stopped working: <error>. Reload the editor to start it again." with a "Reload Editor" action that runs `reloadEditor()`. Otherwise notify "Codex could not start: <error>" with no action. The helper's `reloadEditor` message runs `Hub.reloadEditor()` (asks when busy); `refusedOpen` notifies info "Codex chats open from the hub's list, not from inside a chat."

- [ ] **Step 1: Write the failing tests** in `test/main/hub.test.ts` (helpers: `codexLive(...)` builds `LiveThread`s; the deps' `agentStatus` answers `ready` for both):
  - `it('chatStarted with a pendingId binds that pending chat out of two in one folder')`;
  - `it('an agentLive before new resolved keeps the pending chat; after it, a pending missing from openPending goes')`;
  - `it('a Codex pending chat outlives PENDING_TTL_MS while its tab is open')`;
  - `it('chatStarted with replaces moves the chat and restarts its terminal')`;
  - `it('chatStarted for a detached id adopts nothing')`;
  - `it('maps the Codex snapshot to rows: busy Working, waiting Needs you, error Error, idle Idle, absent Stopped')`; `it('flags a Codex chat that finished unseen')`;
  - `it('every Codex row reads Stopped once the helper is gone')`;
  - `it('Stop on a busy Codex chat asks, then sends close with agent codex')`; `it('Stop on an idle Codex chat sends close without asking')`;
  - `it('busySessions counts busy Codex threads that are not listed')`;
  - `it('restore reopens an open Codex chat with open agent codex')`;
  - `it('Codex failing after initialize offers Reload Editor once per hub session; a failed start offers none')`;
  - `it('never writes under the Codex home')`: copy `test/fixtures/codex` to a temp home, run new, bind, refresh, attach, select, stop and detach through a hub whose `index` is `createSessions` over it, compare `hashDir` before and after, with spies on `fs.promises.open`, `fs.openSync`, `writeFile`, `mkdir`, `rename` and `rm` failing on any write flag or any write under the temp home.
  - Update the pins whose expected `new` args gain `pendingId`.
- [ ] **Step 2: Run** `npm run test:changed -- main`. Expected: FAIL.
- [ ] **Step 3: Implement** in `hub.ts` and the wiring in `main.ts`.
- [ ] **Step 4: Run** `npm run test:changed -- main`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the hub binds, shows, stops and counts Codex chats`

---

### Task 8: Codex handover

Spec "Handover" (H1–H5, owner kinds, texts), D44, Q4, F21, F22.

**Files:**
- Modify: `src/main/processTree.ts`, `src/main/hub.ts` (`selectSession`, `reopen`), `src/main/main.ts` (`HubDeps.codexHolder`)
- Test: `test/main/processTree.test.ts`, `test/main/hub.test.ts`

**Interfaces:**
- Produces: `Proc.cmd?: string` (`CommandLine` added to the `Get-CimInstance` select); `chatBoundary` also matches `codex.exe`; `ancestors(procs: Proc[], pid: number): Proc[]`; `EDITOR_EXES = /^(code|code - insiders|vscodium|cursor|windsurf)\.exe$/i`; `codexHolder(procs: Proc[], hubPids: Set<number>, sessionId: string): 'editor' | 'other' | null` — a `codex.exe` outside the hub tree whose command line contains the id; `editor` if an ancestor matches `EDITOR_EXES`, else `other`.
- Produces `HubDeps.codexHolder(sessionId: string): Promise<'editor' | 'other' | null>` (main: one `listProcesses` with the hub tree); and `HubDeps.codexLock` (below).

**Decisions:**
- `selectSession` for Codex (H1 first: the snapshot has the id → open, no check): editor → refuse with the D17 text; other → warn and open; H4 (`meta.lastTurn === 'open'`, rollout mtime within 2 min, not in `codexLive`, and the hub's state does not say `open`) → warn and open; else open.
- `reopen` (restore) skips a Codex chat whose holder is `editor`; H4 never applies there (the hub had it open).
- No `warnDualOpen` branch for Codex (H5: Codex refuses the second writer itself).
- **Writer lock (H2): read probe approved by the owner (2026-12-14).** A stat alone cannot tell a held lock from the file a killed holder leaves (F21), and every Quit leaves one per loaded thread, so a stat-based "unknown" would skip every Codex chat at restore and warn on every select. Hence:
  - `HubDeps.codexLock(id): 'held' | 'stale' | 'absent'` reads `<codexHome>\thread-writer-locks\<id>.lock` with `fs.readFileSync` (libuv shares read, write and delete, so Codex is never blocked): `EBUSY` → held, read → stale, `ENOENT` → absent. Never for an id in `codexSeen` (the hub's own app-server holds it for about 60 s after Stop, F31). `held` with no H3 pid → refuse with the D17 refuse text on select and skip on restore. D10's amendment then reads "never taken, created, written, deleted or renamed; read once to tell held from stale".

- [ ] **Step 1: Write the failing tests**
  - `test/main/processTree.test.ts`: `it('codex.exe is a boundary: a claude.exe under it is not the hub's')`; `it('codexHolder finds a codex resume of the id outside the hub tree and classes it by its ancestors')` (Code.exe → editor, Cursor.exe → editor, pwsh.exe → other, the hub's own codex.exe → null).
  - `test/main/hub.test.ts`: `it('reopens at start every Codex chat that was open at Quit, though their lock files remain')`; `it('opens a chat stopped a moment ago without a lock check')`; `it('refuses a Codex chat whose lock is held by someone else')`; `it('refuses a Codex chat open in an editor')`; `it('warns and opens a Codex chat held by a terminal')`; `it('warns for an open turn written in the last 2 minutes by someone else')`; `it('restore skips a Codex chat held by an editor, silently')`; `it('a chat in the snapshot opens without a holder check')`.
- [ ] **Step 2: Run** `npm run test:changed -- main`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test:changed -- main`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: a Codex chat open in another editor is refused, and one held elsewhere warns`

---

### Task 9: Lockdown and environment for Codex

Spec "Lockdown", "Environment (D26)", "Sign-in" (trusted-domain modal).

**Files:**
- Modify: `src/main/embeddedSetup.ts`, `src/main/cleanEnv.ts:50`, `docs/lockdown.md` §1, §3, §8
- Test: `test/main/commandFilters.test.ts`, `test/docs/lockdown.test.ts`, `test/main/cleanEnv.test.ts`, `test/main/embeddedSetup.test.ts`

**Decisions:**
- `COMMAND_FILTERS` gains every `chatgpt.*` command id the vendored `extension.js` registers (from `HIDDEN_COMMANDS` plus any `registerCommand("chatgpt.…")` the test finds) and `workbench.action.manageTrustedDomain`.
- `MACHINE_SETTINGS` gains `'chatgpt.openOnStartup': false`.
- `SERVER_DROP` becomes `/^(VSCODE_|ELECTRON_|CLAUDECODE$|CLAUDE_CODE_ENTRYPOINT$|CLAUDE_CODE_SSE_PORT$|SHELL$|CODEX_(THREAD_ID|SESSION_ID|TOOL_CALL_ID|PERMISSION_PROFILE|SANDBOX\w*|CI|VERSION|INTERNAL_ORIGINATOR_OVERRIDE|APPLY_PATCH_\w*)$)/i`; `CODEX_HOME`, `OPENAI_*` and proxies stay.

- [ ] **Step 1: Write the failing tests:** `commandFilters.test.ts` `it('filters every chatgpt.* command the Codex extension registers')`; `cleanEnv.test.ts` `it('drops SHELL and the Codex session markers, keeps CODEX_HOME and OPENAI_API_KEY')`; `embeddedSetup.test.ts` `it('keeps Codex from opening on start')`; `lockdown.test.ts` covers the new filter entries in the doc.
- [ ] **Step 2: Run** `npm run test:changed -- main`. Expected: FAIL.
- [ ] **Step 3: Implement**; update `docs/lockdown.md` §1, §3 and §8 (hello closes Codex tabs, unsubscribes restored threads, closes the auxiliary bar; Close Open Files keeps Codex chats and panels).
- [ ] **Step 4: Run** `npm run test:changed -- main`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: no Codex command, setting or inherited marker reaches the hub editor's Codex`

---

### Task 10: End-to-end with a fake Codex extension

Spec "Tests", e2e. The real extension needs an account; the fake drives the same globals.

**Files:**
- Create: `test/fixtures/fake-codex/package.json`, `test/fixtures/fake-codex/extension.js`, `test/e2e/codex.test.ts`
- Modify: `src/main/main.ts:566` (test extensions folder)

**Decisions:**
- Main uses `process.env.AGENT_HUB_E2E_EXTENSIONS` as the server's extensions folder only when `!app.isPackaged`. The test builds a temp folder holding a directory junction to the vendored helper extension and the fake.
- The fake (`publisher: openai`, `name: chatgpt`, so `getExtension('openai.chatgpt')` finds it) registers the custom editor `chatgpt.conversationEditor` for `openai-codex:/**/*` and, at activation, calls `__agentHubCodex.register` with a fake connection whose `request` answers `turn/interrupt`, `thread/unsubscribe`, `thread/loaded/list`. On `resolveCustomEditor` it calls `editor(uri, panel)` and `forPanel(panel, 'appServerManagers', fakeManager)`, then, after a scripted delay, `subscribe` → `open()` → `manager.startConversation({ cwd })`, and emits `thread/started`, `thread/status/changed` active, then idle through the provider. It writes nothing outside its temp `CODEX_HOME`.
- [ ] **Step 1: Write the test** `test/e2e/codex.test.ts` `it('starts a Codex chat, binds it, shows Working then Idle, stops it, and restores it after a restart')`, plus `expect` the temp Codex home unchanged except the fake's own files.
- [ ] **Step 2: Run** `npx vitest run test/e2e/codex.test.ts` from PowerShell (check no `electron.exe` is left from an earlier run first). Expected: FAIL (no seam yet).
- [ ] **Step 3: Implement** the seam and the fake.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `test: a fake Codex extension drives a Codex chat end to end`

---

### Task 11: Codex's Recent chats and Branch in new chat open through the hub (D47)

Spec "Recent chats and branches (D47)". Added 2026-12-14 after the owner approved the design; the full-access confirm is the owner's answer.

**Files:**
- Modify: `scripts/patchesCodex.mjs` (the hidden style's message ids), `helper/src/agents/codex.ts` (`refuse`), `helper/src/client.ts` and `helper/src/extension.ts` (`openChat` with agent and folder), `src/shared/protocol.ts`, `src/main/helperServer.ts`, `src/main/ipcInput.ts` (`codexOpenable`), `src/main/hub.ts` (`openChat`), `src/main/main.ts` (wiring)
- Test: `test/scripts/patchesCodex.test.ts`, `test/helper/codex.test.ts`, `test/helper/handshake.test.ts`, `test/main/helperServer.test.ts`, `test/main/hub.test.ts`

**Interfaces:**
- Consumes: #36's `openChat { sessionId }` message, `Hub.openChat` and its main wiring; Task 6's thread table (`thread.cwd`) and `open`'s remembered folders; Task 8's `selectSession` checks; `ATTACHABLE` in `ipcInput.ts`.
- Produces: `HelperToHub` `{ type: 'openChat'; sessionId: string; agent?: 'codex'; folder?: string }` (no `agent` = Claude, as #36 sends it; `folder` a drive path of at most `MAX_CWD`, else the message is dropped); `client.openChat(sessionId, agent?, folder?)`; `Hub.openChat(sessionId: string, agent?: 'codex', folder?: string): Promise<void>`; `codexOpenable(m: SessionMeta): boolean` (entrypoint `vscode` or `cli`, drive-path cwd), with `ATTACHABLE.codex = codexOpenable && !fullAccess`.

**Decisions:**
- **Style.** `HIDE_LABELS` (or however Task 5 named the list) keeps only `header.newChatTitle`; the pinned test still finds that id in at least 60 catalogs and asserts the Recent chats ids are absent from the built style.
- **Helper.** `refuse(webview, m)` for `navigate-in-new-editor-tab`: `m.path` matching `^/local/(<uuid>)(?:[?#].*)?$` → `client.openChat(id, 'codex', folder)` and true, `folder` = the thread table's cwd for the id, else the folder `open` remembered, else undefined; `replaceCurrentEditor` ignored. Any other path → `refusedOpen()` and true, as today. Log the type and whether a folder was known, never the path.
- **Hub `openChat` for Codex**, inside the editor queue like `selectSession`:
  - held (`this.holds(id)` or in state, archived or not) → `selectSession(id)`;
  - detached → `this.detached.delete(id)`, then as held;
  - else `cwd = folder ?? meta?.cwd` with `meta = await index.meta(id, folder ?? '', 'codex')`; no drive-path cwd → notify info "That chat could not be opened: its folder is unknown."; `meta` present and not `codexOpenable` → notify info "This Codex chat cannot be opened in the hub."; `meta?.fullAccess` → `ui.confirm('This chat runs with full access and no approvals. Open it anyway?', ['Open', 'Cancel'])`, anything but 0 → nothing; then `attach([{ sessionId: id, cwd, agent: 'codex' }])` and `selectSession(id)`. A `meta` of null with a folder from the helper (a branch whose rollout is not written yet) is added.
  - Without `agent`, `openChat` keeps #36's behaviour unchanged.

- [ ] **Step 1: Write the failing tests**
  - `patchesCodex.test.ts`: `it('the hidden style keeps New chat hidden and shows Recent chats')` (fixture catalogs and the pinned run).
  - `codex.test.ts`: `it('a Recent chats pick asks the hub to open the thread, with its folder when known')`; `it('a branch's navigate carries the cwd its thread/started reported')`; `it('replaceCurrentEditor never closes the current tab')`; `it('a navigate to any other path is still refused and reported')`; `it('never logs the navigate path')`.
  - `handshake.test.ts` / `helperServer.test.ts`: `it('openChat carries agent and folder, and a bad folder drops the message')`.
  - `hub.test.ts`: `it('openChat for a held Codex chat selects it, so its open tab comes forward')`; `it('openChat brings a detached Codex chat back')`; `it('openChat adds an attachable Codex chat from another folder and opens it there')`; `it('openChat asks before a full-access Codex chat; Cancel adds nothing')`; `it('openChat refuses a sub-agent Codex chat with a notice')`; `it('openChat with no folder and no rollout gives the folder notice')`; `it('openChat adds a branch with no rollout yet in the folder the helper gave')`; `it('openChat for a Codex chat open in an editor is refused like a select')`; `it('openChat without agent keeps the Claude behaviour')` (#36's tests stay unchanged).
- [ ] **Step 2: Run** `npm run test:changed -- main`. Expected: FAIL.
- [ ] **Step 3: Implement**; then `npm run vendor` (the patcher changed) and check the vendored `webview/index.html` style has no Recent chats selector.
- [ ] **Step 4: Run** `npm run test:changed -- main`, then the Codex e2e once (`npx vitest run test/e2e/codex.test.ts`, no leftover `electron.exe` first). Expected: PASS.
- [ ] **Step 5: Commit** `feat: Codex's Recent chats and Branch in new chat open through the hub`

---

### Task 12: Docs, the card, and the release checks

**Files:**
- Modify: `docs/decisions.md` (D43, D44 as built, D45 as built, D47; amendments D1, D3, D4, D5, D7, D10, D11, D15, D17, D21, D23, D24, D26, D30, D35, D41), `docs/verification.md` (new "Codex chats" section X1–X22; checks 4, 4a, 14), `docs/overview.md`, `README.md` (Known limitations: Codex's Windows sandbox setup, what it leaves — users `CodexSandboxOffline`/`CodexSandboxOnline`, group `CodexSandboxUsers`, firewall rules, read access on the profile — that it is Codex's own and stays after uninstalling the hub), the spec's M3 row and status lines.

- [ ] **Step 1: Write** the docs. `verification.md` takes the spec's "Manual checks" list with the Windows-run facts (approval card texts, 60 s unload, S16 banner). D45 records the accepted cost (owner, 2026-12-14): a Codex tab open at Quit is restored at the next start and starts Codex, which the helper then closes and unloads. `docs/planned/open-items.md` says the release is held until M3 ships. The release notes of the version that enables Codex say that an older hub reading the same `state.json` sends Codex chats to Claude (spec "Availability", older hubs).
- [ ] **Step 2: Run** `npm test` (PowerShell) for `test/docs/lockdown.test.ts`. Expected: PASS.
- [ ] **Step 3: Ask `core:time-reviewer`** to review `src/main/codexRollout.ts`, `src/main/codexIndex.ts` and Task 4's `fullAccess` read. Expected: no finding, or each fixed with a failing test first.
- [ ] **Step 4: Run** `npm run build`, then `npm test` from PowerShell at `C:\`. Expected: both exit 0.
- [ ] **Step 5: Commit** `docs: Codex chats in the decisions, lockdown, verification and README`
- [ ] **Step 6: Manual checks** X1–X4, X8, X10, X11, X13, X14, X17, X19–X22 in the dev hub (this PC is signed in and its sandbox is set up). Record the results in the PR. Also check these three, which only a run can answer:
  - **Restart with a Codex tab open.** Codex works at once: `register` arrived, because the helper activated first. The editor's Developer Tools console shows no "Codex started without the hub's hooks".
  - **Edit the first message, and open a side chat, in a bound chat.** The row stays on its chat. If either calls `startConversation` again, the `replaces` move must follow the panel. A side chat that moves the row is a finding.
  - **Reload Editor with a Codex chat open.** The chat reopens and continues. If Codex refuses the resume ("already has an active writer"), the old `codex.exe` had not exited yet. That is a finding: the fix is to wait for that pid to exit, up to 10 s, before the reopen.
