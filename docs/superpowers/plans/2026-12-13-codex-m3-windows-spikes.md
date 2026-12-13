# Codex M3, part 1: Windows spikes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Settle on Windows the facts that M3's design still depends on, with a mock model and a throwaway Codex
home, and write the M3 implementation plan (part 2) from them.

**Architecture:** A spike branch makes Codex startable in a dev hub with throwaway code: the helper's `new`, `open` and
`close` drive Codex through `vscode.openWith`, three splices in the Codex `extension.js` hand the helper the app-server
connection, the webview provider and each panel's per-webview session, and a logger writes what crosses them to a JSONL
file. A local mock Responses API answers every turn, so no OpenAI account is needed except for the sign-in spike. Only
the findings leave the spike branch: they go into the spec on `feat/codex-chats`.

**Tech Stack:** Electron 45 hub, VSCodium reh-web 1.143.17232, `openai.chatgpt` 26.51209.41427 (codex 0.177.4),
TypeScript helper extension, Node 24 for the mock.

**Spec:** `docs/superpowers/specs/2026-12-13-codex-sessions-design.md` ("Spikes", "Spike results", "Design").

## Global Constraints

- Never create, read or write the developer's own `~\.codex` (D10). Every Codex run uses
  `%TEMP%\agent-hub-spike\codex-home` through `CODEX_HOME`. Check before and after each task: `Test-Path ~\.codex` is
  `False` (it is today).
- Spike code is committed only on `spike/codex-windows`, which is never pushed for review or merged. Findings are
  committed on `feat/codex-chats`, in the spec and in part 2.
- Run the dev hub with `npm start` from PowerShell; it uses `%APPDATA%\Agent Hub Dev` and never touches the installed
  hub. Run `npm test` from PowerShell at `C:\` (vitest fails under Git Bash and with a lowercase drive letter).
- Each finding is recorded with its evidence (a log line, a command and its output, a screenshot path) and marked
  "verified (Windows run)", the spec's status wording.
- Stop and report instead of guessing when an anchor does not match once, or when a spike's "If it fails" column in the
  spec says hard stop.

## Review Focus

- Two Codex chats in the same folder at once: the tap must tell their turns apart by panel, not by folder.
- A panel that prewarms a thread and is closed before the first message: nothing may be bound, and no rollout written.
- A Codex tab restored at hub start (quit with one open): the restored thread must not stay locked after cleanup.
- A turn still running when its tab closes: the tap must keep reporting it busy.
- The empty window (`ew=true`): a chat without C1 must fail visibly, not send under `/`.

---

### Task 1: Spike branch, mock model and throwaway Codex home

**Files (spike branch only):**
- Create: `scripts/spike/mockModel.mjs`
- Create: `scripts/spike/codexHome.mjs`
- Modify: `src/main/main.ts` (the `serverEnv` line in `start()`, about line 571)

**Interfaces:**
- Produces: mock at `http://127.0.0.1:47123/v1`; home at `%TEMP%\agent-hub-spike\codex-home`; dev hub reads
  `AGENT_HUB_SPIKE_CODEX_HOME`.

- [ ] **Step 1: Branch.** `git checkout -b spike/codex-windows feat/codex-chats`.
- [ ] **Step 2: Mock Responses API in `scripts/spike/mockModel.mjs`.** `node scripts/spike/mockModel.mjs [port]`
  serves `POST /v1/responses` as SSE: `response.created`, `response.output_item.added` (an assistant `message`),
  `response.output_text.delta` ("Mock reply #<n>"), `response.output_item.done`, `response.completed` with usage. The
  last user message chooses the mode:
  - contains `SLOW`: stream deltas for 30 s (Stop, Quit-while-busy);
  - contains `SHELL <cmd>`: return a `function_call` named `shell` with `{"command":["cmd","/c","<cmd>"]}`, then a text
    reply on the next request (approvals, S13; the command env, S14);
  - contains `FAIL`: HTTP 500 (the Error row).

  It appends every request body to `%TEMP%\agent-hub-spike\mock-requests.jsonl`. `GET /v1/models` returns one model
  `mock`.
- [ ] **Step 3: Home in `scripts/spike/codexHome.mjs`.** It creates `%TEMP%\agent-hub-spike\codex-home` with
  `config.toml`:

  ```toml
  model = "mock"
  model_provider = "mock"
  [model_providers.mock]
  name = "mock"
  base_url = "http://127.0.0.1:47123/v1"
  wire_api = "responses"
  [analytics]
  enabled = false
  ```

  and `auth.json` `{"OPENAI_API_KEY":"sk-mock"}`. With `--fresh` it deletes the folder first.
- [ ] **Step 4: CLI check.** `node scripts/spike/mockModel.mjs`, then in another PowerShell:
  `$env:CODEX_HOME="$env:TEMP\agent-hub-spike\codex-home"; & <vendor codex.exe> exec "hello"`.
  Expected: "Mock reply #1", and a rollout under `codex-home\sessions`. If the CLI asks for a login, fix `auth.json` or
  the provider settings until it doesn't, and note the working form in the findings.
- [ ] **Step 5: Dev-only passthrough.** In `start()`, after `serverEnv` is built:
  `if (!app.isPackaged && process.env.AGENT_HUB_SPIKE_CODEX_HOME) serverEnv.CODEX_HOME = process.env.AGENT_HUB_SPIKE_CODEX_HOME;`
- [ ] **Step 6: Commit on the spike branch** (`chore: spike harness for Codex on Windows`).

### Task 2: Make Codex startable on the spike branch, with taps that log

**Files (spike branch only):**
- Modify: `scripts/patchesCodex.mjs` (add `patchCodexExtensionJs`; wire it into the Codex patcher's patched files)
- Create: `helper/src/spike.ts`
- Modify: `helper/src/extension.ts` (`open`, `new`, `close` handlers for `agent === 'codex'`)
- Modify: `src/shared/agents.ts` (`codex.available: true`)

**Interfaces:**
- Produces: `globalThis.__agentHubCodex = { register({connection, views}), session(t, r, n), managerFor(t, manager) }`,
  and the log `%APPDATA%\Agent Hub Dev\codex-spike.jsonl`, one JSON object per line
  `{t: ISO instant, kind, panel?: string, method?: string, params?: unknown, result?: unknown}`.

- [ ] **Step 1: Three splices in `extension.js`,** each anchor matched exactly once or the vendor build fails (the
  patchers' existing contract):
  - after `let G=new sH(j,q);` insert `try{globalThis.__agentHubCodex?.register?.({connection:m,views:j})}catch{}`.
    First confirm by reading the code before the anchor that `m` is the app-server connection and `j` the webview
    provider in this build; use the right names if not;
  - after `registerAppHostSessionForWebview(t,r,n){` insert `try{globalThis.__agentHubCodex?.session?.(t,r,n)}catch{}`;
  - replace `appServerManagers:this.hostedManager` with
    `appServerManagers:globalThis.__agentHubCodex?.managerFor?.(t,this.hostedManager)??this.hostedManager`.
- [ ] **Step 2: `helper/src/spike.ts`.** `installSpike(logFile: string): void` sets `globalThis.__agentHubCodex`:
  - `register` logs the connection's and views' own method names (one line each), and calls
    `connection.registerProvider("agent-hub-spike", {onNotification})` to log every notification;
  - `session(t)` names the panel (`p1`, `p2`, … by first sight of `t.webview`) and logs `t`'s keys and, for a custom
    editor, the document URI;
  - `managerFor(t, manager)` returns a `Proxy` that logs each method call with the panel's name, its arguments, and its
    resolved result or error, then forwards it unchanged.
- [ ] **Step 3: Codex in the helper.** In `extension.ts`, call `installSpike` at activation and handle `agent ===
  'codex'` before `claudeOnly`:
  - `new`: `vscode.openWith` of `openai-codex://route/extension/panel/new?agentHubPending=<pendingId or a randomUUID>`
    with `chatgpt.conversationEditor`, `{preview: false}`;
  - `open`: the same with `openai-codex://route/local/<sessionId>`;
  - `close`: close the `TabInputCustom` tab whose `uri.path` ends with `/local/<id>`.
- [ ] **Step 4: Codex startable.** `agents.ts`: `available: true` for codex.
- [ ] **Step 5: Build.** `npm run vendor` then `npm run build`. Expected: both exit 0, and `extension.js` contains all
  three splices once each.
- [ ] **Step 6: Commit on the spike branch** (`chore: spike taps in the Codex extension`).

### Task 3: S2, S3, S6 — open, render, stream, tabs, and how a panel's requests travel

Start the mock and the hub, each in its own PowerShell:
`node scripts/spike/mockModel.mjs`, and
`$env:AGENT_HUB_SPIKE_CODEX_HOME="$env:TEMP\agent-hub-spike\codex-home"; npm start`.

- [ ] **Step 1: S2.** New Session → Codex in folder A. Record: the tab renders; `codex.exe` starts only now (Task
  Manager); the extension host log (`%APPDATA%\Agent Hub Dev\server\data\logs`) has no activation errors. Send "hi".
  Expected without C1: the refusal "Please open a folder or workspace to continue". Record what shows.
- [ ] **Step 2: S6, which side builds the requests.** From `codex-spike.jsonl`: which manager methods the panel called
  for its `thread/start` (prewarm) and the "hi" send, with which panel name, and what the app-server saw
  (notifications). The question part 2 depends on: does every thread-creating or turn-starting call pass through
  `managerFor`'s proxy with the right panel? Record the method names (`startThread`, `startTurn`, … as they are) and
  where the thread id appears in their results.
- [ ] **Step 3: S3, tabs.** A second New Session → Codex in folder A, then one in folder B: three tabs, three panel
  names. Run New again with the first pending id reused (temporary call in the helper, or a second `openWith` of the
  same URI from the spike): it focuses, no new tab. Record `Tab.input` (class, `viewType`, `uri`) of each Codex tab.
- [ ] **Step 4: Prove the transport in a folder window.** If no chat could send in Step 1, open the dev server in
  Chrome with `?folder=` A (the token is in `%APPDATA%\Agent Hub Dev\token`, the port in `state.json`), open the Codex
  panel there through the spike, and send "hi". Expected: "Mock reply #<n>". Record the same calls as in Step 2 for this
  successful send.

### Task 4: S4 — C1, a panel's project

**Files (spike branch only):** `scripts/patchesCodex.mjs`, `helper/src/spike.ts`

- [ ] **Step 1: Read the three objects.** In `spike.ts`, wrap `projectCatalog`, `workspaceRoots` and
  `applicationState` the way `managerFor` wraps the manager (splices on `projectCatalog:this.projectCatalog`,
  `workspaceRoots:new G2(this.appServerClient,this.workspaceStoragePath)` and
  `applicationState:this.globalStateService`, each once), and log which methods the webview calls and what they return
  in the Chrome folder window of Task 3 Step 4.
- [ ] **Step 2: Fake a project for a hub panel.** From those calls, return for a panel opened by `new` (its pending id
  is in the tab URI) one local project whose root is the panel's folder. Send "hi" in the hub's empty window. Expected:
  "Mock reply"; the rollout's `session_meta.cwd` is the folder.
- [ ] **Step 3: Two folders.** Chats in A and B at once; `SHELL cd` in each (approve). Expected: each prints its own
  folder; the two prewarmed threads differ; nothing new under `Documents\Codex`.
- [ ] **Step 4: Commit on the spike branch.**

### Task 5: S7, S8 — Stop, unload delay, locks, second writer (Windows parts)

- [ ] **Step 1: Stop.** In a chat sending `SLOW`, call from the spike `connection.request("turn/interrupt", {threadId,
  turnId})` then `("thread/unsubscribe", {threadId})` (a temporary helper command or the `close` handler). Record: the
  turn ends, `turn_aborted` in the rollout, `thread/closed` arrives after about 60 s; the time it took.
- [ ] **Step 2: Lock kind.** While a thread is loaded: Sysinternals `handle.exe <threadId>` shows what holds the lock
  file and how; in node, `fs.statSync` and `fs.readFileSync` of the lock file: record success or the error code
  (EBUSY?). After the unload, the same three.
- [ ] **Step 3: Second writer.** `codex.exe exec resume <id> "x"` with the same `CODEX_HOME` while the hub holds it.
  Expected: exit 1, "already has an active writer". Record `Get-CimInstance Win32_Process -Filter "Name='codex.exe'"`
  command lines: does the hub's app-server name a thread id? Does the CLI's?
- [ ] **Step 4: Kill.** `taskkill /F` the app-server's `codex.exe`: the lock file stays; record what the hub editor
  shows and whether the next chat brings a new app-server.

### Task 6: Restored tabs, approvals, keys, environment, memory (S13, S14, S17, S18)

- [ ] **Step 1: Restored tabs.** Quit the dev hub with a Codex tab visible, start it again. Record: does the tab come
  back before the helper's hello; is its thread resumed (log); is the thread still loaded after the helper closes the
  tab (`thread/loaded/list` from the spike); does `codex exec resume <id>` then fail?
- [ ] **Step 2: S13 approvals.** `SHELL echo hi` in a chat: record how the approval shows (inline in the chat webview,
  or a panel/editor with its viewType or URI scheme) and which keys approve and deny.
- [ ] **Step 3: S17 controls.** List every control in the Codex chat webview that opens, starts, forks or lists chats,
  or opens settings, with its aria-label (Chrome DevTools on the dev server page, or the webview's devtools).
- [ ] **Step 4: S14 environment.** `SHELL set` in a chat: record the `CODEX_*` and `SHELL` variables the command sees.
- [ ] **Step 5: S18 memory.** Task Manager Private bytes and Working set of the extension host and `codex.exe`: hub
  idle (Codex never opened), one Codex chat, five.

### Task 7: Sign-in and the sandbox setup (developer present)

These need the developer: a real OpenAI account, and a UAC prompt.

- [ ] **Step 1: S10.** With `codexHome.mjs --fresh` minus `auth.json` and without the mock provider lines, open a Codex
  chat and sign in with ChatGPT. Record: the trust modal, the system browser opening, the callback on 1455 completing,
  then a real one-line reply. Then delete the throwaway home (it now holds a real token).
- [ ] **Step 2: S16.** If Codex asks to set up its Windows sandbox, accept the UAC prompt. Record: what
  `codex-windows-sandbox-setup.exe` leaves (`net user`, `Get-NetFirewallRule | ? DisplayName -match codex`,
  `sc query`), how long it runs, and whether quitting the hub during it leaves the process running.

### Task 8: Record the findings and write part 2

**Files (`feat/codex-chats`):**
- Modify: `docs/superpowers/specs/2026-12-13-codex-sessions-design.md` ("What we rely on", "Spike results", C1–C4,
  "Row states", "Handover", "Starting a Codex chat")
- Create: `docs/superpowers/plans/<date>-codex-m3-sessions.md`

- [ ] **Step 1:** `git checkout feat/codex-chats`. Mark each F row and spike row these tasks touched as "verified
  (Windows run)" with the finding, or correct it. Rewrite C2 from Task 3 Step 2 and C1 from Task 4.
- [ ] **Step 2:** Write part 2 with superpowers:writing-plans: the helper's `agents/claude.ts` and `agents/codex.ts`
  split, protocol (`pendingId`, `agentLive`, `chatStarted`, `agentStatus`), Hub binding and row states, Stop,
  Quit/Reload counts, handover, lockdown (`COMMAND_FILTERS`, `MACHINE_SETTINGS`, `SERVER_DROP` of `SHELL`), C1–C5
  patches with anchors, availability on the cards, Attach on, "Coming soon" off, and the manual checks.
- [ ] **Step 3: Commit** (`docs: what the Windows spikes found for Codex sessions, and the M3 plan`).
