# Codex sessions in the hub

Builds on the New Session dialog and the agent field per chat (D41; commits 81284d1, 0be8315, a87174e, 8399b41,
e93aae2). Codex was listed as "Coming soon" (`src/shared/agents.ts`) until M3, and every chat records its agent in
`state.json`. This document designs real OpenAI Codex chats beside Claude's.

**Status (2026-12-14):** M0 to M3 are built (see "Milestones"): Codex chats start, bind, show their states, stop, restore, open
from Attach and from Codex's own Recent chats and branches (D47), and are counted by Quit and Reload; the card shows Codex's
status; handover, lockdown and the C1 to C4 patches are in; the Windows spikes S2 to S4, S6 to S8, S10, S13, S14 and S16 to S18
ran (see "Spike results"). What was built is in `docs/decisions.md` (D43 to D45, D47 and the amendments) and `docs/lockdown.md`;
where this document and the code differ, the code is right (the differences found when the docs were written: the helper's Stop
closes the chat's tab through the tabs API and does not dispose a panel from `views.editorPanels`; a writer lock read as held
refuses a chat, and a Codex chat in a terminal reopens at start with no warning; there is no "open both here and elsewhere" message
for Codex; Attach hides a full-access chat and D47 asks before opening one). The manual checks (X1 to X25 in
`docs/verification.md`) have not been run in the app. M4 (file links) and M5 (the installer's notices) are open, and the release is
held until M3 ships.

Repo facts were read from the code at `1dd4ffd` and are cited by file and line (the line numbers have moved since M0).
Facts about Codex are marked:

- **verified (extension 26.51209.41427)**: read in the pinned VSIX (`package.json`, `LICENSE.md`, `extension.js`
  beautified, the webview chunks). Static only: what the code says, not how it ran in the hub.
- **verified (codex 0.177.4 run against a mock model)**: seen when running the real `@openai/codex` 0.177.4 linux-x64
  CLI (the same version as the bundled `codex.exe`) on Linux, as `codex exec` and as an `app-server` driven the way
  `extension.js` drives it, with every model call going to a local mock of the Responses API (no account). Windows
  behaviour (lock kind, path spelling, `.zst` ageing) is not covered.
- **verified (binary)**: the string is in the `@openai/codex` 0.177.4 **linux-x64** CLI binary from npm (`strings` only,
  never run). This proves the string exists in that build, not how it behaves, nor that the Windows `codex.exe`
  bundled in the extension has it.
- **verified (npm)**: npm registry metadata.
- **reported**: stated in a web search excerpt of the cited issue or page. The research session could not open
  open-vsx.org, developers.openai.com or the Marketplace (DNS and proxy refusals), so none of these pages were read in
  full. A reported fact is not treated as verified: each one the design leans on has a spike.
- **inferred**: reasoning, not seen in any source.
- **not found**: searched for and not seen. Absence of a string is not proof of absence.

The VSIX was downloaded and read on 2026-12-13 (S1). The findings are in the facts register and "Spike results", and
the anchors the patches need are in the patch table under "Vendoring, patching, lockdown". Anchors and local names are
per pin: a bump re-finds them.

Marked **(call)**: a call made while writing this, open to correction. Marked **(owner)**: decided by the owner; so far
Q1 and Q2 (2026-12-13): Codex ships in every build from the start, and it is patched where needed, as Claude's
extension is (D7). Proposed amendments to owner decisions need the owner's approval before they apply.

## Why

The owner wants "dual Claude and Codex support": the same hub, the same panel and the same sidebar for Codex chats as
for Claude chats. The dialog already offers the Codex card and the rows already carry an agent icon; what is missing is
everything behind them: starting a Codex chat, binding its id, its row states, Attach, Stop, handover and the bundle.

## Goals

- Start a Codex chat from New Session (Codex card selectable), in the chosen folder, in the one embedded window
  (D21, D23, D41).
- Codex rows have the same five states (Working, Needs you, Error, Idle, Stopped), the attention flag, and restore
  after a quit or crash (D35).
- Attach lists existing Codex chats in the one Attach list over every agent (D3, D41).
- Never open one Codex chat in two places through the hub, with the same refuse / warn split as D17 where the hub can
  tell who holds the chat (D17).
- Stop, Archive, Detach, Reload Editor and Quit work for Codex chats, including the busy-chat questions (D21, D30, D33).
- The chat terminal (D40) works for Codex chats unchanged.
- Lockdown: no editor controls and no way inside the editor to open or start a Codex chat (D24, D30).
- A version-locked, hash-checked bundle patched at build time; a patch that does not fit fails the build (D22).
- The hub never writes to the Codex home and never reads Codex credentials (D4, D10).
- A Claude-only user loses nothing: Claude's behaviour is unchanged, apart from neutral message wording.

## Non-goals

- Codex dictation (`openai.codex-audio`, see Q5).
- Following Codex worktrees (D34 stays Claude-only; a Codex chat's Open in VS Code and file links use its folder).
- A first message typed in the dialog (D41 "Not yet") for either agent.
- Model, reasoning effort, approval or sandbox mode in the dialog (D41: the agent's own chat sets them).
- A sign-in screen, account badge or "Not signed in" status in the hub (D4, Q8).
- Codex cloud tasks, the Codex desktop app, WSL mode (`chatgpt.runCodexInWindowsSubsystemForLinux`).
- Codex `exec`, `mcp`, `custom` and sub-agent threads, and threads Codex itself archived, in Attach (Q6).
- Moving a chat from one agent to the other.
- An All / Claude / Codex filter in Attach. The filter box already matches "codex" and "claude" (e93aae2).

## Anti-goals

- A custom Codex chat UI, or Codex's webview hosted outside VSCodium (D1).
- The hub running its own `codex app-server`, `codex` CLI or `thread/start`: a second process loading threads is the
  two-writer failure D17 exists to prevent, and it writes threads under the Codex home.
- Any write under the Codex home: `auth.json`, `config.toml`, `state_*.sqlite` and its `-wal`/`-shm`,
  `session_index.jsonl`, rollouts, locks. That includes **taking a lock, even briefly**: an exclusive open of a lock
  file to "probe" it is taking the lock, and could make Codex itself fail with "failed to acquire thread writer lock".
- Opening `state_5.sqlite` at all, even read-only: opening a WAL database can create `-shm` (the hub already uses
  `node:sqlite` in `vscodeTitles.ts`, so the risk is real, not theoretical).
- Reading the contents of `auth.json`, or even its presence as a sign-in signal (credentials may be in the keyring).
- Downloading, installing or patching Codex at run time (D21: "nothing is downloaded, installed or patched at run
  time"; D22: an extension update shows up "never at run time"). Fetching from the VS Code Marketplace.
- Opening chats through the `vscode://openai.chatgpt/local/<id>` URI handler, which shows an "Allow … to open this
  URI?" prompt (reported, openai/codex#26772). It does not even open a tab: the handler focuses the sidebar and
  navigates the sidebar's route (verified (extension 26.51209.41427)), and C7 removes the sidebar.
- Using `chatgpt.newCodexPanel` for the hub's new chats: it always opens the same resource
  (`openai-codex://route/extension/panel/new`), so a second new chat would most likely focus the first new-chat tab
  (see "Starting a Codex chat").
- Enabling the extension's proposed APIs (`chatSessionsProvider`, `languageModelProxy`): a native chat-session list
  opens chats the hub does not know (D24).
- Binding a Codex pending chat to a Claude chat, or the reverse. The matchers could do this before M0 (see "Capture").
- Reading an unknown `agent` in `state.json` as Claude. A Codex id sent to Claude's `open` reaches Claude's extension;
  what it then shows is untested (closed in M0).
- Touching the user's own VS Code or its Codex extension (D25).

## Approaches

- **A. The real `openai.chatgpt` extension in the one window, with a vendor-time tap on its private app-server
  (picked, (call)).** Each Codex chat is a `chatgpt.conversationEditor` tab. A patch where the extension's app-server
  client dispatches JSON-RPC messages forwards thread events to the helper: new thread ids, each thread's status, and
  hooks for Stop. Because only the hub's own extension host has that app-server, everything the tap reports is inside
  the hub by construction, and no process-tree test is needed for Codex chats. It fits D1, D7, D21 to D24, D30, D35 and
  D41 best and changes the hub least: Codex statuses are mapped onto the strings the hub already uses. Costs: the tap
  is deeper than any Claude patch (Q2); OpenAI's extension is closed and minified, but anchors written with `\w+` for
  mangled names held on every build from 26.51117 to 26.51209, so re-fitting is needed when the code's structure
  changes, not on most bumps. S1 showed that the JSON-RPC client is each chat's webview, not the host (F12): the
  tap is one activation splice that hands the hub the host's connection and view objects, plus run-time wrappers on
  their methods (see "Spike results"). It ships in every build, public installers included **(owner, Q1)**.
- B. The same extension, with ids and states from watching rollout files (new `source=vscode` rollout in the folder
  after the request). Needs no tap, but a rollout cannot say which process owns it, so it can adopt a chat the user
  started in their own VS Code in the same folder. Working, Idle and Error can be read from the rollout almost live, but
  Needs you cannot, a Working state never clears after a crash, there is no Stop, and binding comes only after the first
  turn. Ruled out as
  the design; it is not even kept as a fallback for binding, for the adoption reason.
- C. The Codex CLI TUI (`codex`, `codex resume <id>`) in an editor-area terminal per chat. Depends only on the
  Apache-2.0 CLI (verified (npm)) and stable terminal API, so it survives most of A's unknowns. Ruled out as the
  default: it is not "the real extension" (D1 names it, D21 describes the window as the server plus the extension),
  and the TUI's `/new` and `/resume` switch threads inside the editor, which D24 forbids and cannot be patched away.
  Recorded as a **contingency** for the owner if spike S2 shows the extension cannot run in reh-web (Q3).
- D. A hub-owned app-server that pre-mints thread ids (`thread/start`) before the extension opens them. Deterministic
  binding, but the hub would write threads under the Codex home (`source` stays `vscode`, but the threads carry the hub
  as originator and `thread_source`; one `thread/name/set` makes a pre-minted thread real), and a second app-server
  loading threads is a second writer: the extension's resume is refused while the hub holds it, even after unsubscribe.
  Ruled out; S5 only records whether a thread exists before the first message.
- E. Install the extension on first use from Open VSX (to sidestep the licence question). Ruled out: it amends two
  owner decisions (D21, D22), and the owner decided to bundle Codex in every build (Q1).
- F. A full agent-adapter layer first (every Claude path moved behind `AgentAdapter`, no agent branch in `hub.ts`).
  Ruled out for now **(call)**: a large refactor of working code before Codex delivers anything. Only the seams that
  pay for themselves are cut (see "Seams").

## Design

### What we rely on about Codex

| # | Fact | Status, source | Spike |
|---|---|---|---|
| F1 | Extension id `openai.chatgpt`, display name "Codex – OpenAI’s coding agent", publisher `openai` | verified (extension 26.51209.41427) | S1 done |
| F2 | It is on Open VSX with win32-x64 builds; the pinned build is 26.51209.41427; versions read 26.5MMDD.n for pre-releases (51209 = 9 December) and 26.MMDD.n for stable. Past 404 gaps for win32-x64 (openai/codex#39476) and Open VSX lagging the Marketplace (posit-dev/positron#16086) stay reported | verified (extension 26.51209.41427) for the build; reported for the gaps | S1 done |
| F3 | VSIX URL `https://open-vsx.org/api/openai/chatgpt/win32-x64/<ver>/file/openai.chatgpt-<ver>@win32-x64.vsix`; the pinned file is 464 912 521 bytes, sha256 `3600fde8…40f3` (`vendor.json`) | verified (extension 26.51209.41427) | S1 done |
| F4 | The extension's licence: `package.json` says "SEE LICENSE IN LICENSE.md", and `LICENSE.md` only says "See https://openai.com/policies/row-terms-of-use." The bundled `codex.exe` is built from openai/codex (Apache-2.0, with a NOTICE); `rg.exe` is ripgrep (MIT or Unlicense) | verified (extension 26.51209.41427); the CLI's licence verified (npm) and from the repos | S1 done |
| F5 | The VSIX bundles `bin\windows-x86_64\codex.exe` (372 MB; `codex-package.json` says 0.177.4, the npm `@openai/codex` latest), with `codex-command-runner.exe`, `codex-windows-sandbox-setup.exe`, `codex-code-mode-host.exe`, `rg.exe` and a voice runtime in `codex-resources\voice` (`codex-voice-host.exe`, GStreamer and GLib DLLs, `vcruntime140.dll`). `chatgpt.cliExecutable` ("DEVELOPMENT ONLY", application scope, restricted) overrides the path. Unpacked the extension is 1.3 GB (`bin` 474 MB, `webview` 785 MB) | verified (extension 26.51209.41427) | S1 done; S2 |
| F6 | Chats live in editor tabs: custom editor `chatgpt.conversationEditor` (selector `openai-codex:/**/*`, priority default, `supportsMultipleEditorsPerDocument: false`). URI `openai-codex://route/local/<threadId>` is an existing thread; `openai-codex://route/extension/panel/new` a new chat; a query is kept as part of the webview's first route. The tab's thread tie is its document URI, so a new chat's tab keeps `/extension/panel/new` after its thread starts. On reh-web (Linux): different URIs give separate tabs, the same URI focuses, and `?agentHubPending=` gives one tab per pending chat; a later `open` by `local/<id>` of a chat started in a new-chat tab probably duplicates it, so `open` must reveal the bound tab | verified (extension 26.51209.41427) for the scheme and editor; tabs run on Linux reh-web | S3 |
| F7 | Commands `chatgpt.{implementTodo, openSidebar, openCommandMenu, newCodexPanel, addToThread, addFileToThread, newChat, dumpNuxState, resetNuxState}`, plus `chatgpt.continueOnWindows`, registered in code only (not in the manifest), so take the filter list from `extension.js`; no command takes a thread id. `newCodexPanel` always runs `vscode.openWith` on the same `/extension/panel/new` URI. Commands are registered in code whatever the manifest says | verified (extension 26.51209.41427) | S1 done; S3 |
| F8 | **Refuted for this build:** there is no `extensionDependencies`; `openai.codex-audio` is an `extensionPack` entry. Activation survives without it (the call to `_codex.microphone.available` is caught) | verified (extension 26.51209.41427) | S2 |
| F9 | It declares proposed APIs `chatSessionsProvider`, `languageModelProxy`; both uses are in try/catch, so activation survives without them | verified (extension 26.51209.41427) | S2 |
| F10 | The 26.1021.x report ("Codex could not start" on 1.143) cannot be traced: Open VSX has no such build. The pin 26.51209.41427 activates and completes a turn on reh-web 1.143.17232 (Linux). It is a pre-release on Open VSX; its stable twin 26.1209.41427 has the same `extension.js` and `bin/`. `engines.vscode` of the pin is `^1.96.2` | verified (Open VSX API; Linux reh-web run); the engine verified (extension 26.51209.41427) | S2, Q10 |
| F11 | One `codex app-server` per extension host, spawned **at activation** with no chat open: `codex.exe -c features.code_mode_host=true -c features.windows_sandbox_service=true app-server --analytics-default-enabled`, no shell, no `cwd`, env plus `RUST_LOG=warn` and `CODEX_INTERNAL_ORIGINATOR_OVERRIDE=codex_vscode`; JSONL over stdio with no `jsonrpc` field. **Windows run:** the same command line, one app-server for all chats; it was not running 8 s after a start in which the extension had already activated, so "at activation" is not certain on Windows. `GKe` builds its environment as `{...process.env, …}` **at spawn time**, so whatever the extension host's environment holds then reaches every command Codex runs (F26) | verified (extension 26.51209.41427); the wire verified (codex 0.177.4 run against a mock model); command line verified (Windows run) | S6 |
| F12 | **The webview is the JSON-RPC client**, not the extension host: each panel builds its own requests, but in VSCodium reh-web 1.143 they reach the app-server under the host-wide `app-server-manager` provider (wire ids `app-server-manager:<uuid>`), not as `mcp-request`; the per-panel tie must come from `registerAppHostSessionForWebview`. Responses go back to the webview that asked. Notifications (`thread/started`, `thread/status/changed`, `turn/started`, `turn/completed`, `thread/name/updated`, `thread/archived`, `error`, …) go to every view. Also present: `thread/unsubscribe`, `thread/loaded/list`, `turn/interrupt`, `turn/steer` (`thread/stop` is an unknown method in 0.177.4). ThreadStatus `{type: idle\|active\|systemError\|notLoaded, activeFlags: [waitingOnApproval\|waitingOnUserInput]}`; `turn/completed` status `completed`, `interrupted` or `failed` (with `turn.error`). **Windows run:** the panel's requests come from a manager the host shares between panels (`hostedManager`), which the webview receives through `appServerManagers.subscribe('local', cb)` → `open()` → `{status:'ready', manager}`. The per-panel methods are `manager.prewarmConversation({cwd, workspaceRoots, workspaceKind:'project', …})` → `thread/start`, result `{thread:{id}}`; `manager.startConversation({input, cwd, workspaceRoots, permissionsConfig, …})` → `turn/start` on the prewarmed thread, result `{status:'created', conversationId, firstTurn:{status:'accepted', turnId}}`; also `retainActiveConversation`, `markConversationAsRead`, `setThreadTitle`, `sendRequest(method, …)`. The extension also starts an **ephemeral** title thread per first message under its own `extension-request` provider (`ephemeral: true`, model `gpt-6-luna`) | verified (extension 26.51209.41427) for the routing and names; verified (codex 0.177.4 run against a mock model) for the statuses and both `activeFlags`; the per-panel methods verified (Windows run) | S6 |
| F13 | Home is `CODEX_HOME`, else `~\.codex`, in both the extension and the CLI. In a remote window with `CODEX_HOME` unset (the hub's case) the extension runs a login-shell probe when `SHELL` is set to a POSIX shell and may set `CODEX_HOME` from the shell's `$HOME` | verified (extension 26.51209.41427); the default verified (codex 0.177.4 run against a mock model) | S9, S14 |
| F14 | Rollouts `sessions/YYYY/MM/DD/rollout-<%Y-%m-%dT%H-%M-%S>-<uuid>.jsonl`. The file-name time is **local** and is the `thread/start` time, not the first message's; the date folders follow the same local date | verified (codex 0.177.4 run against a mock model); the folders inferred | S9 |
| F15 | Old rollouts are compressed to `.jsonl.zst` only when `local_thread_store_compression` is on (off by default in 0.177.4, F27); the 7-day age is reported, not verified. `rollout/compress` was accepted but compressed nothing on fresh files, so no `.zst` was seen | verified (binary) for `.zst`; the age reported | S9 |
| F16 | `archived_sessions/` holds threads Codex archived: `thread/archive` moves the rollout there, flat, with no date folders | verified (codex 0.177.4 run against a mock model) | S9 done |
| F17 | Lines are `{timestamp, ordinal, type, payload}` (`timestamp` ISO UTC with `Z` and milliseconds); types `session_meta`, `event_msg`, `response_item`, `turn_context`, `world_state`, `token_usage_record` (`compacted` not seen). `session_meta.payload` has `id`, `session_id`, `timestamp` (the thread start), `cwd`, `originator`, `source`, `cli_version`, `history_mode` (`paginated`), `base_instructions` (about 20 KB, so the first line is 22–29 KB); `parent_thread_id` / `forked_from_id` are absent when they don't apply | verified (codex 0.177.4 run against a mock model) | S9 done |
| F18 | `source` is `exec` for `codex exec` and **always `vscode` for any app-server client**; `originator` is `CODEX_INTERNAL_ORIGINATOR_OVERRIDE` when set (`codex_vscode` from the extension), else the client's `clientInfo.name` verbatim. So `originator: codex_vscode`, not `source`, marks the extension. `cli`, `mcp`, `custom`, `subAgent` and the originators `codex_cli_rs`, `codex-tui` were not run | verified (codex 0.177.4 run against a mock model) for `exec`, `vscode` and the originator rule; verified (binary) for the rest | S9 |
| F19 | `event_msg` subtypes written: `task_started`, `task_complete` (with an `error` field when the turn failed), `turn_aborted` (reason `interrupted`), `token_count`, `thread_settings_applied`, `item_completed` (`UserMessage`, `AgentMessage`, `CommandExecution`). **Not written:** `user_message`, `agent_message`, `error`, `turn_started`, `turn_complete`, `thread_name_updated`. The first `response_item` with role user is `<environment_context>`, not the prompt; an interrupt injects a `<turn_aborted>` user message and drops the partial answer. A killed app-server leaves the last turn open (no `task_complete`) for good | verified (codex 0.177.4 run against a mock model) | S9 done |
| F20 | `session_index.jsonl` holds `{id, thread_name, updated_at}`, written by `thread/name/set`. The extension persists its generated title (or the first prompt as a provisional title) that way; `state_5` `threads.title` only mirrors the first message. Threads never opened in the extension (TUI, exec) have no entry. The name is not in the rollout | verified (codex 0.177.4 run against a mock model); the extension's `thread/name/set` verified (extension 26.51209.41427, webview) | S15 done |
| F21 | Writer locks `thread-writer-locks/<threadId>.lock` (0 bytes, **no pid**) plus `.coordination.lock`. On Linux an advisory write `flock` is held for the whole time the thread is loaded (from `thread/start`, idle or not, and after `thread/unsubscribe`), released and the file deleted on archive and on a clean exit; after a kill the file **stays**, so a lock file existing does not mean it is held. The Windows lock kind is unknown. **Windows run:** while the thread is loaded `fs.statSync` succeeds and `fs.readFileSync` fails with `EBUSY`; once `thread/closed` arrives the file is deleted; after a kill of the app-server the file stays and reads without error. So on Windows a read of the lock tells held from stale | verified (codex 0.177.4 run against a mock model) on Linux; Windows lock kind verified (Windows run) | S8 |
| F22 | None is created by the extension. Codex 0.177.4 does have an app-server daemon (`app-server-daemon\daemon.pid`, a control socket, `daemon_auto_start` true) that the TUI may start; the extension does not use it, but a `cli` thread may stay loaded in a daemon after its terminal closes | verified (codex 0.177.4 run against a mock model) | S8 done |
| F23 | Thread ids are UUIDv7 (`01a26f68-f584-77e0-…`), minted at `thread/start` | verified (codex 0.177.4 run against a mock model) | S5 done |
| F24 | Sign-in through `account/login/start`: ChatGPT browser login (`{type:"chatgpt"}` → `authUrl`), device code (`chatgptDeviceCode`), or an API key; the webview opens `authUrl` through the host's only `env.openExternal` (`open-in-browser`); the host does not forward the login callback in a remote window, so the loopback listener is `codex.exe` on the hub's machine. Ports 1455 and the 1457 fallback verified | verified (extension 26.51209.41427) for the flows; the ports verified (codex 0.177.4 run) | S10 |
| F25 | `codex.exe` and its helper exes link the C runtime statically; only the voice DLLs use vcruntime140, and they ship it app-local. No VC++ prerequisite for this pin; re-check the imports on each bump (verification.md, check 17). The sandbox setup exe (`codex-windows-sandbox-setup.exe`) is in the pinned VSIX | verified (extension 26.51209.41427, imports) | S16 |
| F26 | Codex sets `CODEX_*` markers (sandbox, thread id) in the environment of commands it runs. **Windows run:** a command sees `CODEX_HOME`, `CODEX_THREAD_ID`, `CODEX_SESSION_ID`, `CODEX_TOOL_CALL_ID`, `CODEX_PERMISSION_PROFILE`, `CODEX_SANDBOX_NETWORK_DISABLED=1`, `CODEX_CI=1`, `CODEX_VERSION`, `CODEX_INTERNAL_ORIGINATOR_OVERRIDE=codex_vscode`, `CODEX_APPLY_PATCH_PRESERVE_LINE_ENDINGS=1`, `ELECTRON_RUN_AS_NODE=1`, `VSCODE_*`, `TERM=dumb` — and **`AGENT_HUB_HELPER_PORT`, `AGENT_HUB_HELPER_TOKEN`, `AGENT_HUB_NO_FOLDER`**, because Codex activated (restored tabs) and spawned before the helper deleted them (F11) | verified (Windows run) | S14 |
| F27 | Electron 45.6.1 (Node 24.23) has `zlib.zstdDecompressSync`, and codex 0.177.4 does not compress rollouts by default (`local_thread_store_compression` is false). Only a `.zst` over 32 MB or a corrupt one is skipped, silently until the note is built | verified (Electron 45.6.1 round trip on Linux; `codex features list`); Electron on Windows still to check | S9 |
| F28 | A thread's rollout is written only at its first `turn/start`; `thread/start` alone writes no rollout and no `state_5.sqlite` row, cannot be resumed later, and leaves only a lock file while loaded. `thread/start` announces the rollout `path` before the file exists | verified (codex 0.177.4 run against a mock model) | S5 done |
| F29 | Prewarm: a new-chat panel may `thread/start` before the user types (`thread-prewarm-start`); the host hides that thread's `thread/started` until the panel's first `turn/start` (then publishes a synthetic one to providers' `onNotification`) and unsubscribes an unused prewarm after 10 minutes. **Windows run:** in the hub the prewarm came with the user's first input, about a second before `startConversation`; a panel opened and never typed in prewarmed nothing and left no rollout | verified (extension 26.51209.41427); the trigger seen (Windows run) | S5 |
| F30 | A thread's cwd comes from the webview, which takes it from the **project** the host serves it (the window's `workspaceFolders`). With no workspace folder the VS Code webview (`canUseProjectlessThreads` hard-coded false) sends `thread/start` with cwd `/` and then refuses to send ("Please open a folder or workspace to continue"). Only a thread that was already projectless keeps its `Documents\Codex` cwd. `thread/resume` reuses the thread's stored cwd. **Windows run:** the refusal shows (`submitBlockReason` `missing-workspace`, from `workspaceRoots.read` → `{roots: []}`); with C1 the chat sends, and the rollout's `session_meta.cwd` is the hub's folder spelled as the hub spells it (`c:\Repos\…` stays lower-case) | verified (extension 26.51209.41427; Linux reh-web; Windows run); the resume cwd inferred | S4 |
| F31 | Closing a chat tab abandons its pending requests only: no `turn/interrupt`, no `thread/unsubscribe`. `turn/interrupt` stops a turn at once (`idle`, `turn/completed interrupted`, `turn_aborted` written). `thread/unsubscribe` answers `unsubscribed` but the thread **stays loaded** and keeps its writer lock until the unload delay, about 60 s by default. **Windows run:** `connection.request('turn/interrupt', {threadId, turnId})` → `turn/completed` `interrupted` within milliseconds and `turn_aborted` in the rollout; `thread/unsubscribe` → `unsubscribed`; `thread/closed` (status `notLoaded`) 60.0 s later. With the hub's own requests broken, closing the tab left the turn running to its end | verified (extension 26.51209.41427) for the tab; verified (codex 0.177.4, Linux and Windows run) for the requests | S7 |
| F32 | Codex refuses a second writer: `codex exec resume <id>` while an app-server holds the thread exits 1 with "thread-store conflict: thread … already has an active writer" and writes nothing. **Windows run:** the same (exit 1, `-32600`); after `thread/closed` the same command succeeds | verified (codex 0.177.4 run against a mock model), Linux and Windows run | S8 |
| F33 | Network once active: every log line at the enabled level goes to `chat.openai.com/ces/v1/telemetry/intake` unless the user's `config.toml` sets `[analytics] enabled = false`; Sentry is created at activation and sends only exceptions the code captures, and `[analytics] enabled=false` does not stop it; the app-server runs with `--analytics-default-enabled`; `clientInfo.name` is `vscode.env.appName`, which in the hub is "VSCodium", and the originator is `codex_vscode`. No VS Code telemetry setting is read; no update check in `extension.js` | verified (extension 26.51209.41427) | — |
| F34 | The webview can run any editor command (`open-vscode-command`), reload the whole window (`codex-app-server-restart` → `workbench.action.reloadWindow`) and open other threads in new tabs (`navigate-in-new-editor-tab`) | verified (extension 26.51209.41427) | S17 |

### Shape

```
Electron main
 ├─ SessionIndex (Claude, unchanged)          ~\.claude\projects, ~\.claude\sessions
 ├─ CodexIndex (built in M1, read-only)       <codexHome>\sessions\**\rollout-*.jsonl[.zst], archived_sessions\,
 │                                            session_index.jsonl; thread-writer-locks\ (stat only, M3)
 ├─ Sessions facade: meta(id, cwd, agent), scanAll, recentWorkspaces, watch over both (M3)
 └─ Hub: live = Claude registry (hub pids) ∪ Codex snapshot from the helper
VSCodium reh-web, one extension host
 ├─ Claude extension (patched, unchanged)     __agentHubCwd / __agentHubPanel / __agentHubOpenFile
 ├─ Codex extension (patched)  ──────────────  __agentHubCodex.register({connection, views}) at activation,
 │    │                                       forPanel(webview, …) per panel (C1), __agentHubOpenFile (C5)
 │    └─ codex.exe app-server (one per window; its client is each chat's webview, the host only routes)
 └─ helper ── WebSocket ── hub                agentLive snapshot, chatStarted, agentStatus, strayPanel{agent}
```

### Seams

Only the seams Codex needs, each a small per-agent branch, not a framework **(call)**:

- **`Sessions` facade** (main) over `SessionIndex` and `CodexIndex`: `meta(id, cwd, agent)` routes by agent (call
  sites hub.ts:121, the worktree lookup, and main.ts's pre-hub list all have `HubSession.agent`); `scanAll`,
  `recentWorkspaces` and `watch` merge both. `HubDeps.index` is this facade (`src/main/sessions.ts`, `createSessions`). Built (M3).
- **Per-agent `attachable`** in `ipcInput.ts` (`ATTACHABLE`, with `attachList`). Built (M1).
- **Per-agent helper dispatch**: `CmdArgs.agent` and `claudeOnly` (M0); built in M3: `helper/src/agents/claude.ts` (`openClaude`,
  `isClaudeTab`, `DIFF_SCHEMES`, the `__agentHubPanel` close path, moved, not rewritten) and `helper/src/agents/codex.ts`.
  `extension.ts` dispatches `open`, `new` and `close` on `args.agent`; `keepTab` and `onHello` cover both.
- **Capture filtered by agent** (below; built in M0). `chatState`, `track`, `restore`, `freeze`, the attention flag and
  the renderer stay as they are.

### Starting a Codex chat

1. The dialog's Codex card is selectable when its status allows it (see "Availability"). `overlay:newSession`
   (main.ts:404) calls `startableAgent('codex', status)`, then `startNew`, then `Hub.newSession(folder, 'codex')`.
2. `Hub.newSession` pushes `PendingChat {pendingId, folder, agent:'codex'}` as today (`pendingId` is already a
   `randomUUID()`, hub.ts:253) and, in the EMBEDDED queue, calls helper `new {agent:'codex', folder, pendingId}`. Every
   helper call site passes `agent` from the chat or pending chat.
3. Helper `codex.newChat(folder, pendingId)` **(corrected after S1: not `chatgpt.newCodexPanel`)**:
   - runs `executeCommand('vscode.openWith', Uri.parse('openai-codex://route/extension/panel/new?agentHubPending=' +
     pendingId), 'chatgpt.conversationEditor', {preview: false})`. `newCodexPanel` always opens the bare
     `/extension/panel/new` resource (F7), so a second new chat would most likely focus the first new-chat tab; a query
     makes each pending chat its own resource, and the webview's router matches the route without the query (S3
     confirms it still renders a new chat);
   - the tap's wrapper on `resolveCustomEditor` reports `panelOpened(documentUri, panel)`; the `pendingId` is in the
     tab's own URI (and in `TabInputCustom.uri`), so the helper ties `panel → {folder, pendingId}` with no FIFO;
   - no `panelOpened` within 10 s **(call)**: `new` throws "The chat did not take folder <f>" (the Claude message at
     folders.ts:75 becomes this neutral text too).
   - With the helper no longer running `newCodexPanel`, that command can be filtered in `COMMAND_FILTERS` like the
     other Codex commands.
4. **Folder (D23).** Patch C1 **(corrected after S4)**. The extension host never builds `thread/start` params: the
   chat's webview does, with the cwd of the *project* the host serves it (F30). Rewriting only `cwd` is not enough: with
   no workspace folder the VS Code webview (`canUseProjectlessThreads` hard-coded false) sends `thread/start` with cwd
   `/` and then refuses to send ("Please open a folder or workspace to continue"), leaving a stray thread. So in the
   hub's empty window no Codex chat can send at all until C1 gives its panel a project (seen on Linux reh-web). C1
   patches the per-webview service object built in `registerAppHostSessionForWebview(t,r,n){…new U1({…})`: its
   `projectCatalog`, `workspaceRoots` and `applicationState` properties (each one occurrence) become
   `globalThis.__agentHubCodex?.forPanel?.(t, <original>) ?? <original>`, so a panel the hub placed sees exactly one
   local project whose root is its hub folder (the new chat's folder, else the folder the helper `remember`ed on
   `open`), and any other panel gets the `AGENT_HUB_NO_FOLDER` project plus `strayPanel {agent:'codex'}`. A second layer
   in the wrapped `handleMessage` compares `params.cwd` of `thread/start`, `thread/startAeon`, `thread/fork`,
   `turn/start` and `thread-prewarm-start` with the panel's folder and reports a mismatch. The extension's own fallbacks
   (projectless folder, home) are never used. `thread/resume` reuses the thread's stored cwd (inferred), which for an
   attached chat is its rollout's cwd. Prewarmed threads are keyed by cwd and roots, so two panels in different folders
   must not share one (S4 run-time check). **Windows run:** with C1's four fakes a chat sends in the hub's empty window, `pwd` prints each panel's own folder (A, A, B), the three prewarmed threads differ, and nothing appears under `Documents\Codex`.
5. **Exact binding (corrected after S5/S6).** The panel is known only in the host's webview message handler, not in
   the connection, and a new-chat panel may prewarm a thread before the user types (F29). So a thread belongs to the
   panel whose webview sent the **first `turn/start`** (or `thread/resume`) with its `threadId`, and the helper pushes
   `chatStarted {agent:'codex', sessionId, folder, pendingId}` then, not at the prewarm's `thread/start` response.
   `Hub.onChatStarted` binds **that** pending chat (`addSession {origin:'created', agent:'codex'}`, promote to
   `showing` as hub.ts does today for a bound chat; the requests reach the host as `app-server-manager`, not
   `mcp-request`, so the tie goes through the C2 redesign, F12). Several new Codex chats in one folder are therefore
   told apart by the panel that started them, not by age. The FIFO-per-folder fallback is not needed: S6 found the
   panel tie. **Windows run:** the first message runs `manager.startConversation` on the panel's wrapped manager and
   returns `{status:'created', conversationId, firstTurn:{turnId}}`; that result is the bind point (C2). Which manager
   method an opened `local/<id>` chat resumes through was not named (the wire shows `thread/resume`).
6. **Late thread start (verified, F23, F28).** The id exists at `thread/start` (possibly a prewarm at panel open), but
   the rollout is written only at the first `turn/start`; a thread never messaged leaves no rollout and cannot be
   resumed. A Codex pending chat is therefore kept for as long as its tab is open (the helper lists open pending panels
   in each `agentLive`), with no `PENDING_TTL_MS` expiry (Q7), and removed when the tab closes. A tab closed before the
   first message leaves nothing behind.
7. **Thread switch in place.** In an editor panel the webview's "go to thread" opens other threads in **new tabs**
   (`navigate-in-new-editor-tab`, F34) rather than switching in place, so an in-place switch is unlikely beyond
   new-chat → its own thread (inferred). D47 sends `navigate-in-new-editor-tab` to a thread through the hub's
   `openChat` (it was refused before D47).
   As a safety net, a hub-placed panel that moves to a new thread reports `chatStarted {replaces: oldId}`, and the hub
   runs the existing `/clear` path (`cleared`): the row moves to the new id and the chat's terminal restarts in the
   same place (D40).
8. **Opening an existing chat.** Helper `open {agent:'codex', sessionId, folder}`: `remember(id, folder)`, then
   `executeCommand('vscode.openWith', Uri.parse('openai-codex://route/local/' + id), 'chatgpt.conversationEditor',
   {preview: false})`, the way the extension itself opens restored tabs (verified (extension 26.51209.41427)). Different
   ids are different resources, so several tabs coexist, and the same URI again focuses (Linux reh-web, S3). A chat
   started in a new-chat tab keeps its `/extension/panel/new?…` URI, so `open` by `local/<id>` would probably duplicate
   it: `open` reveals the tab bound to the id first.
   `vscode.openWith` is a built-in command and not in `COMMAND_FILTERS`. At start the extension re-opens every
   restored `openai-codex` tab (`ensureRestoredConversationTabsResolved`): the editor's restore activates Codex before the
   helper's hello, and the visible tab resumes its thread (cwd `/`). Closing the tab leaves that thread loaded and locked
   until Reload or Quit, so a `codex resume` of it elsewhere fails at every hub start; the helper's `onHello` must
   unsubscribe those threads as well as close the tabs, or the restore must be blocked (Linux reh-web run).

### Capture: no cross-agent binding

**Built in M0** (`fc3743a`): `boundByClaude` in `newChatCapture.ts` passes only Claude's pending chats to both
matchers, the transcript fallback no longer scans for another agent's pending chat, and a chat bound from Claude's
sources is saved as `claude`. What follows is the problem as found at `1dd4ffd`.

Before M0 neither matcher compared `PendingChat.agent` (newChatCapture.ts:8-34):

- `matchNewChats` (called at hub.ts:560) binds hub-owned Claude registry entries to the oldest pending chat in the
  same folder, whatever its agent, and saves the match with a hard-coded `agent:'claude'` (hub.ts:564).
- The jsonl fallback (hub.ts:569-584) runs over **every** unbound pending chat older than `SCAN_GRACE_MS` (30 s,
  hub.ts:43) and saves the newest `claude-vscode` transcript in its folder with `agent: p.agent` (hub.ts:579).

So a Codex pending chat that waits for its first message longer than 30 s (step 6 above) would be bound to a newer
Claude chat in the same folder, and saved as a Codex chat. The fix is in **both** places: `Hub.capture` passes only
`agent === 'claude'` pending chats to `matchNewChats` and to the jsonl fallback loop. Codex pending chats are bound
only by `chatStarted`. The hard-coded `agent:'claude'` at hub.ts:564 is then correct and stays. There is **no rollout
fallback** for Codex (Approach B).

A `chatStarted` for an id the hub does not know and that carries no `pendingId` and no `replaces` comes from a panel
the hub placed through `open` or a `new` whose pending chat is gone; it is adopted as `created` only if the panel was
hub-placed (it got a hub folder), else ignored and already reported as stray **(call)**. Detached ids (`detached`,
hub.ts) are never re-adopted.

### Row states

The tap observes ThreadStatus (F12). The helper keeps `Map<threadId, {cwd, status, hubPlaced, panel?}>`,
debounced (150 ms **(call)**) and pushed whole as `agentLive`. Codex statuses are mapped to the strings the Claude
registry already uses, so `track()` and `chatState` (hub.ts:137-144) need one added line (`'error'` → error, after
`waiting`):

| ThreadStatus | Pushed as | Row (D35 priority unchanged) |
|---|---|---|
| `active` with `waitingOnApproval` or `waitingOnUserInput` | `waiting` | Needs you |
| `active` | `busy` | Working |
| `systemError` | `error` | Error |
| `idle` (loaded in the hub's app-server) | `idle` | Idle, or Needs you by the attention flag |
| `notLoaded`, unsubscribed, absent, or no helper connected | not in the snapshot | Stopped |

- `live` becomes Claude's hub-pid registry statuses merged with the Codex snapshot before `track()`. The attention
  edge, `open`/`working` for restore, `freeze` on Quit and `HubListItem.live` work unchanged.
- A thread whose tab closed stays in the map until the app-server reports it unloaded, so a turn still running after
  its tab closed still counts as busy. Closing a tab neither interrupts nor unsubscribes its thread (F31).
- When the helper disconnects (editor reload), the snapshot is cleared and every Codex row reads Stopped, which
  matches the app-server dying with the extension host.
- **Error from files**, so stopped rows and chats outside the hub show it too **(built in M1, corrected after S9)**:
  there is no `error` record in a rollout; a failed turn ends in `task_complete` with an `error` field (F19).
  `readCodexMeta` reads the last turn as `complete`, `error`, `aborted` (`turn_aborted`) or `open` (a `task_started`
  with nothing closing it, which a killed app-server leaves for good), and `apiError` is true for `error` (a legacy
  `error` event also counts).
- **`systemError` sticks** (verified (codex 0.177.4 run against a mock model)): after a failed model call the thread
  stays `systemError` until its next `turn/start`, so a row stays Error while the user reads the failure, then goes
  Working. `waitingOnApproval` and `waitingOnUserInput` were both seen with codex 0.177.4: they are set just before the
  server request, stay set until the last parallel request is resolved, and clear to idle on `turn/interrupt`.
- Chats running outside the hub show only Error or Stopped, as D35 already says for Claude.
- **Tap silent.** A build-time anchor that matches proves only that the text is there, not that the notification names,
  the dispatch path or the panel wiring work at run time. Two run-time checks cover it: the activation splice calls
  `__agentHubCodex.register({connection, views})` (see "Spike results", C2), and if a Codex conversation tab is open and
  no `register` came within 20 s, the helper reports Codex as `failed: "Codex started without the hub's hooks"`; and a
  `new` with no `panelOpened` within 10 s fails with a message (step 3 of "Starting a Codex chat") **(call: timeouts)**.
  Neither proves that every notification arrives; the "on bump" manual checks catch the rest. **Found since (Linux
  reh-web run):** every chat request travelled as `app-server-manager:<uuid>`, none as `mcp-request`, so a tap built on
  `mcp-request` would bind nothing while both checks still pass. C2 must be redesigned on
  `registerAppHostSessionForWebview` before M3, with a check that fails when no `turn/start` reaches the tap.
  **Redesigned after the Windows run (C2):** the tie is the per-panel wrapper of `appServerManagers`; the check becomes
  "a `startConversation` result reached the tap".

### Attach

**Built in M1** (`f4bf84a`, `ff03cf2`), read-only and hidden: `attachList` does not scan an agent while
`agentInfo(agent).available` is false, so no Codex chat is listed until M3. `src/main/codexIndex.ts` `CodexIndex` has
`scanAll()`, `meta(id)`, `recentWorkspaces()` and `watch(cb)`; the handover reads below are M3.

- **Codex home:** `codexHome()` in `src/main/paths.ts` = `buildCleanEnv().CODEX_HOME` (any case, not empty), else
  `path.join(os.homedir(), '.codex')`, resolved once on first use. The server, and so `codex.exe`, gets the same
  registry-built environment (D14, D26), so both resolve the same folder, provided the extension's remote `SHELL`
  probe does not override it (F13; M3 drops `SHELL` from the server environment).
- **Scan:** `sessions\**\rollout-*.jsonl` and `.jsonl.zst` at any depth (a recursive readdir). The folder names never
  feed a time and never drop a file. If a `.jsonl` and a `.jsonl.zst` exist for one chat, the plain file wins. Meta is
  cached by `(file, mtime, size)`; names come from `session_index.jsonl`, last entry per id. A missing home gives an
  empty list; an unreadable one throws (and Attach shows the per-agent note). `archived_sessions\` (flat, F16) is read
  only for `meta(id)` of a chat already in the hub, never listed (Q6).
- **`src/main/codexRollout.ts` `readCodexMeta(file)`** reads a head of 64 KB, grown up to 1 MB until it holds the
  `session_meta` line (22–29 KB, F17) and the first prompt, and a tail of 256 KB, doubled up to 4 MB until it holds a
  timed record. `.zst` files are decompressed whole with `zlib.zstdDecompressSync`, input and output capped at 32 MB
  **(call)**. Malformed lines are skipped. It returns a `CodexMeta` (a `SessionMeta` plus `source`, `originator`,
  `parentThreadId`, `forkedFromId`, `prompt`, `lastTurn`):
  - `sessionId` = `session_meta.payload.id`; a mismatch with the filename's UUID rejects the file.
  - `cwd` = `session_meta.payload.cwd`.
  - `entrypoint` = `source` as written; an object source by its key (`subagent`, `custom`, `internal`); a thread with a
    parent counts as `subagent`; with no source, from `originator` (`codex_vscode` → `vscode`, `codex_exec` → `exec`,
    `codex_cli_rs`/`codex-tui` → `cli`, the last two from the binary only).
  - `agent: 'codex'`.
  - `title` **(corrected after S9/S15)**: the newest `session_index.jsonl` name for the id, which exists only for
    threads named through `thread/name/set` (F20); else the first prompt, taken from the head only (a later message is
    never used): the first `event_msg` `item_completed` with a `UserMessage`, else a `response_item` user message whose
    `content_item_kinds` are all `user.text`, else a legacy `user_message`; never `<environment_context>` or
    `<turn_aborted>` (F19); cut to 80 characters; else null ("Untitled chat"). The extension persists its generated
    title (or the first prompt as a provisional title) with `thread/name/set`, which writes `session_index.jsonl` (F20),
    so a chat the extension named shows that name; only TUI and exec threads fall back to the first prompt.
  - `lastActivity`: the newest record `timestamp` in the tail that is an ISO date-time with `Z` or an offset (all
    records carry `Z`, F17); a zone-less one is ignored. `session_meta.payload.timestamp` is used only for a file read
    whole; past the 4 MB tail cap, the file's mtime. **Never** from the filename or the date folders, whose time is
    local (F14), and CLAUDE.md treats timestamps read from agent files as instants.
  - `apiError` and `lastTurn` as in "Row states".
- **`.zst` rollouts:** Electron 45.6.1 (Node 24.23) has `zlib.zstdDecompressSync`, and codex 0.177.4 does not compress
  rollouts by default (F27). Only a `.zst` over 32 MB or a corrupt one is skipped, silently until the picker's note
  "Some older Codex chats could not be read." is built (M3).
- **`attachable`** for Codex: entrypoint `vscode` or `cli` and a drive-path cwd (no parent, since a parent makes it
  `subagent`). `exec`, `mcp`, `custom` and `subagent` stay hidden until one is verified to open, as D23 does for
  `sdk-cli` (Q6). S9 showed that `source: vscode` means "any app-server client", not "the extension" (F18); whether to
  filter on `originator: codex_vscode` instead is Q6. A resumed thread keeps its stored approval and sandbox policy
  (Linux run), so a `cli` thread started with `--yolo` would continue in the hub with no approvals and full access: M3
  hides such threads or warns before opening them.
- **Never read:** `state_5.sqlite` and the other databases, `auth.json`, `config.toml`, `history.jsonl` (the run wrote
  none), locks. A test over a copy of the fixtures with sentinel files spies every open, read and write: only rollouts
  and `session_index.jsonl` are opened, always with `'r'`.
- **Watch:** one recursive `fs.watch` on the Codex home filtered to `sessions`, `archived_sessions` and
  `session_index.jsonl` (built), debounced 300 ms like `SessionIndex.watch`; wiring it beside Claude's in main.ts is
  M3. A missing Codex home is not an error: no candidates, no watch until the next start **(call)**.
- **Merging (built):** `attachList(sources, mine, listed)` in `ipcInput.ts` returns `{items, failed: AgentId[]}` newest
  first; one source failing still lists the other's chats, and the picker shows "Claude Code chats could not be read."
  or "Codex chats could not be read." per failed agent. Each source keeps only its own agent's chats.
- `resolveAttach` still takes `agent` and `cwd` from main's own candidates, never from the renderer (D32). `Hub.attach`
  accepts Codex once `startableAgent` does.
- `recentWorkspaces()` (built) is merged into `hubFolders()` in M3, so a folder used only with Codex appears in the
  dialog and passes the folder check.
- The renderer needs nothing else: icon, tooltip and the agent filter already handle `agent:'codex'`.

### Handover (D17 for Codex)

Two processes appending to one rollout is the failure to avoid. **S8 (Linux part, corrected):** Codex itself refuses
a second writer (F32), and its writer lock names no pid and can outlive a killed holder (F21). So the hub's job is no
longer to prevent corruption but to avoid a confusing failure: a chat the hub opens while another process holds it
fails to resume inside the panel ("thread-store conflict … already has an active writer"), and a `codex resume` of a
thread the hub holds fails in the user's terminal. Signals, strongest first:

| Signal | Source | Status |
|---|---|---|
| H1. The hub has the thread | the tap snapshot | repo design |
| H2. The thread's writer lock file exists | `thread-writer-locks\<id>.lock`, `fs.stat` only, never opened, created, deleted or renamed | **weakened by S8:** no pid in it (F21), and a killed holder leaves the file, so presence alone is not "held". Whether Windows lets a reader tell a held lock without taking it is S8 on Windows |
| H3. A `codex.exe` outside the hub tree whose command line names the id (`resume <id>`) | the `Win32_Process` listing `hubPids` already makes (processTree.ts), now with `CommandLine` | inferred, S8 |
| H4. The rollout has an open turn and was written in the last 2 minutes, the hub does not have the thread, and the hub did not have it loaded in the last 2 minutes | rollout tail and mtime | inferred |
| H5. Codex refuses a second writer itself | Codex | **verified (codex 0.177.4 run against a mock model)**, Linux (F32) |

- **Owner kind.** For a pid from H3 outside the hub's server tree, the hub walks the pid's ancestors in the same
  process list. An ancestor named `Code.exe`, `Code - Insiders.exe`, `VSCodium.exe`, `Cursor.exe` or `Windsurf.exe`
  means **editor**; any other ancestry means **other** (a terminal, a script). No pid (H2 or H4 alone) means
  **unknown**. An extension in another VS Code serves every thread from one app-server with no id on its command line
  (F11), so it is always unknown.
- **Select** (`selectSession`): editor → refuse, "This chat is open elsewhere. Close it there, then select it again."
  Other → warn and open, "This chat is also running elsewhere; opening it here too may conflict." Unknown → refuse
  only if S8 on Windows shows H2 can tell a held lock from a leftover file; otherwise warn and open, and Codex's own
  refusal (H5) shows in the panel **(call, Q4)**. H4 alone → warn. Same texts as D17, naming no app.
- **Reopen at start** silently skips a chat classed editor or unknown.
- **Dual open noticed afterwards** (`warnDualOpen`) gets a Codex branch only for H3: with H5 verified, a second writer
  cannot get in, so the message would only ever follow a failed resume **(call)**.
- Lock stats run only for Codex chats the user selects, and for Codex chats in the snapshot at most once per capture.
- New-chat binding comes only from the tap, so capture never adopts a thread held elsewhere.
- **The hub holds the lock after Stop.** `thread/unsubscribe` leaves the thread loaded with its lock held (F31), so a
  `codex resume` of a chat the hub just stopped fails for about 60 s (the default `thread_unload_delay_secs`, which
  `config.toml` or managed config can change), after which `thread/closed` fires and the lock is released; `thread/stop`
  is rejected as an unknown method in 0.177.4. A tab only closed, never unsubscribed, stays locked until the app-server
  exits. S7 confirms the delay on Windows.
- Accepted risk, beside D17's "Open Folder in VS Code" one: a Codex chat open in another VS Code is not detected
  before the hub opens it; Codex refuses the second writer and the panel shows its error.

### Recent chats and branches (D47)

Added 2026-12-14 at the owner's request: Codex gets what D46 gave Claude, the chat's own history, with the hub
following and no duplicate chats. Approach and design approved by the owner; the full-access answer is the owner's.

**What Codex does (read from the pinned 26.51209.41427 bundle).** In an editor tab the webview never switches threads
in place: its "go to thread" hook (used by the "Recent chats" menu rows, its "View all" list and
the writer-conflict fork offer) sends `navigate-in-new-editor-tab {path: '/local/<id>', replaceCurrentEditor?}`, and
the host runs `vscode.open(openai-codex://route/local/<id>)`, closing the current panel first when
`replaceCurrentEditor` is set. A branch is made through the panel's own manager (`forkConversationFromLatest` /
`FromTurn`, through C2's wrapper) and shown in the same tab, with no navigate (the manual run of 2026-12-14 found this;
see item 5). Apart from a branch, each tab holds one thread, and D46's left chats, idle ending and panel following have no Codex
counterpart. Without the hub, a pick of a thread already open in a hub tab whose URI is a new-chat URI
(`/extension/panel/new?…`) opens a second tab on the same thread.

**Design.**

1. **Shown.** The hidden style (C4) drops `codex.recentTasksMenu.trigger` and `codex.recentTasksMenu.triggerWithUnread`;
   `header.newChatTitle` stays hidden, as Claude's New session does (D24).
2. **Helper.** `refuse` answers `navigate-in-new-editor-tab` whose `path` is `/local/<uuid>` (a query after it is
   ignored) with `openChat {sessionId, agent: 'codex', folder?}` and true, so the host opens nothing; `folder` is the
   thread's cwd from the helper's thread table, else the folder `open` remembered for the id, else absent.
   `replaceCurrentEditor` is ignored: the current tab stays. Any other `navigate-in-new-editor-tab` keeps today's
   `refusedOpen`.
3. **Hub, `openChat` for Codex.**
   - Held by the hub (in the list, archived or not): `selectSession`, which brings an open tab forward (no duplicate)
     and runs the handover checks (D44: editor refuses, a terminal warns, an open turn elsewhere warns).
   - Detached: un-detached, then as held (the user opened it on purpose, as D46 does for Claude).
   - Not held: the folder is the message's `folder`, else the rollout's cwd (`meta`). It must be a drive path. The
     chat must be one Attach would list (D23's entrypoints; sub-agent, exec, mcp and custom are refused with the info
     notice "This Codex chat cannot be opened in the hub."). A full-access chat asks first: "This chat runs with full
     access and no approvals. Open it anyway?" with Open and Cancel **(owner)**. Then it is added as `attached` and
     selected, through the same checks.
   - No rollout yet and no folder from the helper: the info notice "That chat could not be opened: its folder is
     unknown." A branch always has the folder (its `thread/started` came first).
4. **Unverified, for the manual checks:** what "View all" shows inside a panel.
5. **Branches (owner, 2026-12-14).** Branch in new chat does not navigate: Codex forks through the panel's own manager and shows the fork in the same tab. The helper sees the fork through its manager wrapper and reports a chat started with `branchOf` (the base's id); the hub lists the fork and follows it when it was showing the base, and the base is released and reads Stopped. Selecting the base opens it in a new tab: a tab URI already in use gets an `?agentHubTab=<n>` query, so the editor opens a second tab instead of bringing the fork's forward.

### Stop, Archive, Detach, Reload, Quit

- **Stop** (`Hub.stop`): for Codex, `mine` = the snapshot has the id. It asks (`STOP_ASK`) when the snapshot says
  `busy` or the chat's terminal is busy, then helper `close {agent:'codex', sessionId, folder}`:
  1. C3, through the connection the activation splice registered: `connection.request("turn/interrupt", {threadId,
     turnId})` if a turn is active (`turnId` from `turn/started`), then `connection.request("thread/unsubscribe",
     {threadId})`. As built: Codex's own `discardConversationFromCache` (on the manager the activation splice hands over)
     does both and also evicts its cached copy, so a reopened tab resumes; the helper still sends `turn/interrupt` for the turn it
     saw start (Codex interrupts only a turn its cache sees), and a bare `thread/unsubscribe` is the fallback. S7's run part showed the interrupt stops the turn at once and writes `turn_aborted`, and that
     unsubscribe leaves the thread loaded with its lock (F31, see "Handover");
  2. dispose the chat's panel, found in `views.editorPanels` by its document URI;
  3. fallback: close the tab whose input is `TabInputCustom` with viewType `chatgpt.conversationEditor` and a `uri.path`
     ending `/local/<id>`. It needs no open first, so it cannot close the wrong chat (the failure D21 records for
     Claude).

  Closing the tab alone does not stop a turn: its dispose path only abandons pending requests (F31). Unlike Claude, no
  process ends: one app-server serves every Codex chat, so killing `codex.exe` to stop one chat is ruled out.
- **Archive and Detach** are unchanged and agent-neutral (D33, D3); they run Stop first. Detach adds the id to
  `detached`, so a later snapshot or `chatStarted` does not re-adopt it.
- **`busySessions`** (hub.ts:648) adds every `busy` thread in the snapshot, **listed or not**, because Reload and Quit
  kill the server tree and with it the one app-server. Quit and Reload Editor ask about busy Codex chats too.
- **Terminal per chat (D40):** keyed by session id and folder only; no change.

### Availability

`AGENTS` keeps the static identity (`id`, `label`, vendor `note`). Whether an agent can be started becomes a status:

- Every build bundles Codex **(owner, Q1; D42)**, so "Coming soon" and `AgentInfo.available` went with M3: the card
  follows the helper's status below (`cardNote`), not the build.
- The helper's `hello` reports each agent: `{id, version|null, state: 'missing'|'starting'|'ready'|'failed', error?}`
  (`vscode.extensions.getExtension`, activation result, the tap-silent check). It pushes `agentStatus` when it changes.
- Main builds `AgentView {id, label, note, status}` for the dialog (main.ts:207 sends `[...AGENTS]` today).
  `startableAgent(id, status)` accepts `ready` and `starting` (before the helper's hello a chat is queued, as Claude's
  is today) and refuses `missing` and `failed`. It still runs in both main and Hub (D41's double check).
- The card's note line shows the state when it is not ready ("Starting…", "Could not start") with the reason in a
  tooltip. A status is not a setting, so this fits D41 (Q8). If no agent is startable, Start stays disabled with
  "No agent is ready: <reason>" instead of a silently disabled button.
- **Unknown agents (built in M0, `8045fb6`).** `parseState` keeps an unknown `agent` as it is (`SavedAgent`);
  `agentInfo` returns an "Unknown agent" view instead of Claude, and `openableAgent` refuses it. The row is greyed and
  selecting it refuses: "This chat's agent is not supported by this version of the hub." The hub never sends a helper
  command for it. `StateStore.addSession` refuses an id already saved under another agent (UUID collisions are
  practically impossible, but must not merge silently). Restore leaves such a chat stopped, Stop never matches it to a
  Claude registry entry, the attention flag is not shown for it (`5628cee`), and Archive and Detach work. A saved Codex
  chat is refused the same way until Codex is available.
- **Helper commands name their agent (built in M0, `679fd2d`).** `CmdArgs.agent` is sent on every `open`, `new` and
  `close`; the helper refuses the three without a known agent, and its handlers run Claude's chats only
  (`claudeOnly`), so a Codex command gets "Codex chats cannot run in this editor yet" until M3.
- **Older hubs:** a hub from before this change reads `agent:'codex'` as Codex (the id exists since 0.1.11) but sends
  its `open` without an agent, so Claude's helper gets a Codex id. That happens if someone installs an older installer
  by hand, or when an older hub on another machine reads the same roaming `%APPDATA%\Agent Hub\state.json`; restore()
  then sends the id at start, without a click. What Claude does with an unknown id is untested. Noted in the release
  notes of the version that enables Codex **(call)**.

### Sign-in

- Entirely inside the Codex extension (D4): the user clicks its sign-in. The webview calls `account/login/start`
  (browser, device code or API key), `codex.exe` listens on 127.0.0.1:1455 (verified) and the webview asks the
  host to open `authUrl` (`open-in-browser` → `env.openExternal`, the extension's only one; verified (extension
  26.51209.41427), F24). The host does not forward the callback in a remote window, so the listener is on the hub's own
  machine.
- In the reh-web workbench `openExternal` should become a `window.open` that the hub sends to `shell.openExternal`
  (D16), so it opens in the system browser on the same machine and the loopback callback completes (inferred, S10).
  The device-code flow is the fallback if it does not.
- An existing CLI or desktop login is shared through the Codex home, so most users are never asked (reported, S10).
- The hub reads nothing about the account and adds no menu item. If 1455 is busy, Codex cancels a competing Codex
  login there or falls back to 1457; only with both busy does Codex show its own error. VSCodium first asks "open the
  external website?" because auth.openai.com is not a trusted domain; that modal's "Configure Trusted Domains" runs
  `workbench.action.manageTrustedDomain`, which `COMMAND_FILTERS` does not block yet (M3).

### Vendoring, patching, lockdown

**Built in M2** (`1f314ba`, `861b43f`, `5a4a4fe`; the run-time copy `5a4a4fe` announced was removed after M2, D22).
**Pins.** `vendor.json` has `server` and a list of extensions, each
`{key, version, dir, url, sha256, patcher}`:

```json
"extensions": [
  { "key": "claude", "version": "2.1.345", "dir": "anthropic.claude-code-2.1.345-win32-x64", "url": "…", "sha256": "…", "patcher": "claude" },
  { "key": "codex", "version": "26.51209.41427", "dir": "openai.chatgpt-26.51209.41427-win32-x64", "url": "…", "sha256": "3600fde8…40f3", "patcher": "codex" }
]
```

`readPins()` migrates the legacy `pins.claude` shape in code and rejects duplicate keys or dirs (case-insensitive),
path-like dirs and unknown patchers. `openai.codex-audio` is not vendored (Q5); its `extensionPack` entry is removed.

**`scripts/vendor.mjs` / `vendorLib.mjs`:** loop over the list (download, hash, `tar.exe` extract, patch, rename).
`BUNDLED_AGENTS = ['claude', 'codex']`: vendoring throws if either pin is missing; there is no flag or switch to leave
Codex out **(owner, Q1)**. `computeStamp` hashes the build glue, each patcher's code and every patched file of every
extension; the "up to date" check needs the stamp plus every required file of every extension (`codex.exe` included).
`afterPack.cjs` was already generic over `vendor/extensions`, which the editor server now runs in place (D22; the
run-time copy in `extensionsDir.ts` was dropped after M2, and `afterPack.cjs` now leaves out the files a dev run writes
there). `checkPackage.mjs` `missingPackageParts()` fails a package without either pin's extension or a required file
(`codex.exe` included). `npm run vendor` needs `C:\Windows\System32\tar.exe`, so it was not run on Linux; the Codex
patch was tested against the real unpacked `package.json` instead.

**Patchers (built as `scripts/patches.mjs` for Claude and `scripts/patchesCodex.mjs` for Codex,** not the
`scripts/patches/` folder first proposed), with the same contract: each anchor must match exactly once or the build
fails, `vm.Script` checks spliced JS, the original is kept as `extension.js.orig`. Claude's patch steps moved from
`vendor.mjs` into `patchClaudeExtension`. The Codex patcher does C7 only so far; `extension.js` is untouched. The
anchors below are from the static spikes on 26.51209.41427; each was counted once in the minified file.

| Patch | Purpose | Claude counterpart | Spike |
|---|---|---|---|
| C1 Folder | **Verified (Windows run):** the panel's project, not the `thread/start` params. In `registerAppHostSessionForWebview`, `projectCatalog:this.projectCatalog`, `workspaceRoots:new G2(…)` and `applicationState:this.globalStateService` go through `__agentHubCodex.forPanel(t, name, original)`, which for a hub panel answers `workspaceRoots.read` → `{roots:[folder]}`, `projectCatalog.readLocalProjects` → `{[id]: {id, name, rootPaths:[folder], createdAt, updatedAt}}`, `readSelection` → `{type:'local', projectId:id}`, and `applicationState.read('local-projects' \| 'selected-project')` the same, passing every other call through. The panel's folder is found by its document URI: a splice at the head of `resolveCustomEditor(t,r,n){` reports `(t.uri, r)`, and the helper keyed the folder by the URI it opened. Plus a cwd guard on `prewarmConversation` / `startConversation` params | Folder (D23) | verified (Windows run, spike) |
| C2 Tap | **Rewritten after the Windows run.** Three splices, each one occurrence: (1) after `let G=new sH(j,q);` stash `{connection:m, views:j}` on `globalThis` and call `__agentHubCodex?.register?.(…)` — Codex can activate before the helper (restored tabs), so the helper also picks up the stash when it starts (**M3 plan:** replaced by C7 adding `extensionDependencies: ["mindstack.agent-hub-helper"]`, so the helper always activates first, and no stash); (2) in `registerAppHostSessionForWebview`, `appServerManagers:this.hostedManager` goes through `forPanel(t, 'appServerManagers', …)`, whose wrapper runs `subscribe` with itself as `this`, so `open()` and its `manager` are wrapped for that panel; the helper reads the results of `manager.prewarmConversation` (`thread.id`) and `manager.startConversation` (`conversationId`, `firstTurn.turnId`) and binds at the latter; (3) the `resolveCustomEditor` splice of C1. Notifications: `connection.registerProvider('agent-hub', {onNotification, onFatalError, …})` (seen: `thread/started`, `turn/started`, `turn/completed`, `thread/status/changed`, `thread/closed`); threads with `ephemeral: true` (the extension's title threads) are ignored. Requests of the hub's own (Stop) go through `connection.request(method, params)`; `sendRequest` takes a provider and an id. The same splice site strips `AGENT_HUB_*` from the environment `GKe` spawns `codex.exe` with (F26) | none (replaces D11's registry and D35's status) | verified (Windows run, spike) |
| C3 Panel API | Stop through `connection.request` (`turn/interrupt`, `thread/unsubscribe`) and the panel from `views.editorPanels`; no separate `__agentHubCodexApi` global is needed | Session panel | S6, S7 |
| C4 No in-editor opening | In the wrapped `handleMessage`: refuse chat-opening ids in `open-vscode-command` (the webview can run any command, F34; **M3 plan:** refuse every one, its only sender in this build is new chat), refuse `navigate-in-new-editor-tab` to a thread the hub did not place (report stray), reroute `codex-app-server-restart` (it reloads the whole hub editor) to a hub message or `connection.startCodexProcess()`, decide `show-settings`. Then the webview's new chat, history, fork and task list (CSS through a stylesheet linked before `</head>` in `webview/index.html`, which the CSP allows; aria-labels from S17). **D47:** Recent chats is shown again, and `navigate-in-new-editor-tab` to `/local/<id>` goes to the hub's `openChat` | D24 patches, `CHAT_SELECTORS` | S17 static part done |
| C5 File links | At the start of `A1.open` (anchor suffix `target:i}){let s=i==="fileManager"`): `if(globalThis.__agentHubOpenFile){try{if(await globalThis.__agentHubOpenFile(t,r,o,t,null))return{success:!0}}catch{}}`. The `cwd` argument is the thread's cwd; the thread id is not available and D31 does not need it | File links (D31) | S12 static done |
| C6 Remote window | Under `remoteName` the extension skips the WSL branch, its own file watcher, fast-mode estimates and a local file-read fast path, and runs the `SHELL` probe that can rewrite `CODEX_HOME` (F13). Streaming, login and pickers are not gated on it in `extension.js`. So C6 is likely empty; the `SHELL` probe is handled by dropping `SHELL` in `SERVER_DROP` (or neutralising `xir()`) | Dictation, Streaming (D7) | S11 static done; webview not searched |
| C7 `package.json` | **Built (M2).** Remove `extensionPack` (`openai.codex-audio`), `enabledApiProposals`, `chatSessions`, the Ctrl+N `chatgpt.newChat` keybinding, both view containers and their views, any `walkthroughs` (none in this build), and the `editor/title`, `editor/context`, `editor/title/context`, `webview/context` and `chatSessions/newSession` menu entries; add `commandPalette` `when:false` for all nine `chatgpt.*` commands (the manifest had no `commandPalette` entries); set `chatgpt.commentCodeLensEnabled` to default `false`; **empty `activationEvents`** (`onStartupFinished`, `onUri`; see D45); remove the `codex-rules` language and its grammar (VS Code derives `onLanguage:codex-rules` from a language with a configuration, so any `*.rules` file opened in the editor activated Codex; removed after M2). Keep `chatgpt.conversationEditor`, and only it. Throws if a listed entry is missing and on any command, keybinding, menu, view, container, `viewsWelcome`, `extensionDependencies` or contribution point outside `commands`, `configuration`, `customEditors` and `menus` it does not know | `patchPackageJson` | S1 done |
| C8 Checks | **Not built.** Codex diffs, plans and settings are webview panels (viewType `chatgpt.panelView`, titled "Codex Diff", "Codex Plan", "Codex Settings"), not `vscode.diff` editors, so there is no diff URI scheme to keep (S13 partly answered). C8 becomes a check that `keepTab` keeps those panels; approvals still need S13 | `DIFF_SCHEMES` check | S13 |

`chatgpt.newCodexPanel` is hidden through C7. It was kept out of `COMMAND_FILTERS` because the helper was going to run
it; since the helper now opens new chats with `vscode.openWith` (step 3), M3 can filter it with the other commands.
The commands are registered in code whatever the manifest says, so `COMMAND_FILTERS` is still needed for every
`chatgpt.*` id; it blocks the workbench's routes only, so a `chatgpt.*` command run from the extension host (Codex's
webview through `open-vscode-command`) needs C4.

**Lockdown (`src/main/embeddedSetup.ts`, `docs/lockdown.md`), M3:**

- `MACHINE_SETTINGS`: `chatgpt.openOnStartup: false` (the only open-on-start setting; default false, verified);
  `chatgpt.runCodexInWindowsSubsystemForLinux` is now marked "Deprecated" and only acts when `remoteName` is null,
  so it needs nothing; `chatgpt.cliExecutable` left unset. `chat.disableAIFeatures: true` stays: it does not block
  Codex (three headless runs streamed a reply), and it is VSCodium 1.143's default anyway.
- `COMMAND_FILTERS`: every `chatgpt.*` command (none is run by the helper any more).
- Keys: the allow list stays; S17 checks Codex's in-chat keys (approve / deny). Ctrl+N is the hub's before it reaches
  the editor.
- Helper `onHello` also closes Codex conversation tabs and unsubscribes their threads (the extension re-opens restored
  ones at start and resumes the visible one, step 8) and runs
  `workbench.action.closeAuxiliaryBar`; `closeFiles` keeps Codex chat tabs and the `chatgpt.panelView` panels.
- `test/main/commandFilters.test.ts` reads every vendored extension's `extension.js`; `test/docs/lockdown.test.ts`
  checks each patcher's hidden commands with its own prefix (built for the hidden commands).

**Environment (D26):** `SERVER_DROP` (cleanEnv.ts) drops `SHELL` (the extension's remote probe, F13) and the Codex
session markers S14 finds (candidates: `CODEX_SANDBOX*`, a thread-id variable; inferred), so a hub started from a Codex
shell or Git Bash does not hand them to the extension's app-server. `CODEX_HOME`, `OPENAI_*` and proxy variables are
user configuration and stay. The extension turns the editor's `http.proxy` into `HTTP(S)_PROXY` for `codex.exe`.

**Telemetry (owner call, not designed):** once active the extension ships its logs to OpenAI unless the user's
`config.toml` turns analytics off, and starts the app-server with analytics on (F33), like Codex in VS Code. The hub
can leave that alone, as it does for Claude, or add `-c analytics.enabled=false` at the spawn anchor
(`"app-server","--analytics-default-enabled"`) (Q14).

**Process tree:** `chatBoundary` (processTree.ts) adds `codex`: a `claude.exe` that the hub's `codex.exe` ran as a
tool is not a hub Claude chat, and H3 / owner-kind walks stop at the nearest agent process. Since D11 binds only
entrypoint `claude-vscode` (after the audit found a `claude -p` in a hub terminal adopted as a chat), such a `claude` or
`claude -p` registers as `cli` or `sdk-cli` and is not adopted either, as the server environment has no
`CLAUDE_CODE_ENTRYPOINT` (inferred); the boundary is still needed for the walks.

**Elevated sandbox helper:** `codex-windows-sandbox-setup.exe` is started elevated (`runas`) and, since D22 runs the
extensions in place, from the install folder. Neither the hub's `taskkill` nor the installer's non-elevated process sweep
can end it, so an update tried while it runs stops at "cannot be closed". It also leaves local users, firewall rules and
ACLs that outlive uninstalling the hub and need admin to remove. **S16 (owner present):** the elevated part runs for about a second, and the long part (about 2.5 min, read ACLs on the profile) runs non-elevated under the hub's `codex.exe`, so the update collision is a narrow window. **Owner (2026-12-13):** acceptable as Codex does it; M3 documents what the setup leaves (README) and keeps Codex's banner; the hub adds no undo and no prompt of its own.

**Packaging and licence (S1 done):** the VSIX is 465 MB (464 912 521 bytes) and unpacks to 1.3 GB in some 18,000 files
(`bin` 474 MB with the 372 MB `codex.exe`, `webview` 785 MB). The installer grows by about 500 MB as electron-builder
packs it (7z LZMA2 -mx=9), from 323 MB (v0.1.11) to about 830 MB; all pinned downloads went from about 270 MB to about
720 MB, and CI's cache with them. Each user also keeps a cached copy of the installer (about 830 MB) in
`%LOCALAPPDATA%\agent-hub-updater`, and every install unpacks the full payload under `%TEMP%` first. At run time the
editor server runs `vendor\extensions` in place in the install folder; D22's stamped copy under `%APPDATA%` is gone
(owner, Q13), and the copies earlier versions made are deleted after the editor starts (a locked one at a later start). The longest path inside the extension is 105
characters: 230 in the per-user install folder and 235 while NSIS unpacks it under `%TEMP%` (10-letter user name); the
259 limit is reached with a profile folder name longer than about 34 characters. A length check in `checkPackage.mjs`
would catch growth on bumps. The README names the licences: the extension under OpenAI's terms
(<https://openai.com/policies/row-terms-of-use>, all `LICENSE.md` says), `codex.exe` and its helper programs
Apache-2.0 with its NOTICE, `rg.exe` MIT or Unlicense, and the voice runtime (LGPL-2.1 GStreamer and GLib, Microsoft's
`vcruntime140.dll`) (D39). Shipping the licence and NOTICE texts inside the installer, and checking the voice runtime's
terms, is M5. `codex.exe` and its helper exes link the C runtime statically; only the voice DLLs use vcruntime140, and
they ship it app-local. No VC++ prerequisite for this pin; re-check the imports on each bump. S16 still covers the
sandbox setup on a clean VM.

### Protocol, state and helper

- **`src/shared/protocol.ts`:** `CmdArgs.agent?: AgentId` is **built (M0)**: the hub sends it on every `open`, `new`
  and `close`, and the helper refuses the three without a known agent. Still to do (M3): `pendingId?` (UUID, for
  `new`), and `closeAllClaude` (dead in production) becomes `closeAllChats`. `HelperToHub` gains:
  - `hello` + `agents: {id, version, state, error?}[]`; `agentStatus {agents}` on change;
  - `agentLive {agent:'codex', threads: {id, cwd, status: 'busy'|'waiting'|'idle'|'error', hubPlaced}[],
    openPending: string[]}` (the full table, debounced);
  - `chatStarted {agent, sessionId, folder, pendingId?, replaces?}`;
  - `strayPanel` + `agent?`.
  Ids are checked with `isUuid`, cwds as drive paths, statuses against the set, at most 256 threads (within the 64 KB
  `MAX_PAYLOAD`); anything malformed kills the socket, and only the current connection is heard (D15, D27). The
  handshake strings stay `agent-hub/v2`: hub and helper ship together.
- **`state.json`:** no schema change and no migration. `agent:'codex'` becomes valid; unknown values are kept (see
  "Availability"). Optional `prefs.lastAgent` only if Q9 says yes.
- **Helper:** `helper/src/agents/codex.ts` is written with its `vscode` calls injected (like `folders.ts`), so vitest
  can load it: panel ties by document URI, the run-time wrappers of C2, the thread map and its debounce, the status
  mapping, `forPanel` resolution, stray reporting after hello, the tap-silent timer. It plugs into the `claudeOnly`
  dispatch point M0 added in `extension.ts`. Moving Claude's code into `helper/src/agents/claude.ts` and removing the
  `[DEBUG-st0p]` logging were in M0's row but are not done; they move to M3.

### Time

Rollout timestamps are instants (CLAUDE.md "Extra time checks"): parsed only when they are ISO date-times with `Z` or
an offset (`instant()` in `codexRollout.ts`; S9 confirmed every record carries `Z` with milliseconds), never derived
from the filename's time or the `YYYY\MM\DD` folders, which S9 showed are **local** time of the thread's start (F14).
Inner fields such as `started_at` are unix seconds and are not used. The chat list's ages stay on the user's clock
(`listModel.ts`, unchanged). `core:time-reviewer` could not be run in the session that built M1 and its fixes; it must
review `codexRollout.ts` and `codexIndex.ts` before the pull request.

## Decisions

Numbered after D41. All are applied to `docs/decisions.md` as built: D42 (M2), D43, D44, D45 and D47 (M3), and the amendments to
D1, D3, D4, D5, D7, D10, D11, D15, D17, D21, D22, D23, D24, D26, D30, D35, D36, D39 and D41. D31 (file links) and D34 stay as
they are: Codex file links are M4, and D34 is Claude's only. The texts below are the proposals as written; the decisions file
says what was built.

**New**

- **D42. Codex chats are the real OpenAI Codex extension, vendored beside Claude's in every build.** Source: Open VSX
  only, the win32-x64 VSIX, pinned with sha256, patched at build time (C1–C8). `openai.codex-audio` stripped (no Codex
  dictation); proposed APIs not enabled; chats in `chatgpt.conversationEditor` tabs. Codex is in every build, public
  installers included, from the first release that has it, and is patched wherever the hub needs it, as Claude's
  extension is under D7 **(owner)**. In `decisions.md` since M2. **Rejected:** a hub-owned app-server (a second writer);
  the URI handler (consent prompt); the Marketplace; a download or install at run time (D21, D22); the CLI TUI as the
  default surface (D1, D24; Q3). **Cost:** closed, minified anchors, re-fitted when the code's structure changes (`\w+`
  anchors held from 26.51117 to 26.51209); a larger installer; a pin that may trail the newest release.
- **D43. Codex chat ids and states come from the hub's own app-server through a patched tap.** New chats bind exactly
  through the hub's `pendingId`, carried in the new-chat tab's URI, at the panel's first `turn/start` (not at a
  prewarm); statuses are mapped to `busy` / `waiting` / `idle` / `error`; a thread switch in a
  panel reuses the `/clear` path; a silent tap marks Codex failed. Codex pending chats live while their tab is open.
  **Why:** no live registry was found (F22), and a rollout cannot say which process owns it. **Rejected:** rollout or
  SQLite watching as the source of ids (racy; adopts the user's own VS Code chats in the same folder); pre-minting ids
  (writes the Codex home); Codex hooks or config (they would write the Codex home).
- **D44. Codex handover (revised after S8 on Linux).** Codex refuses a second writer itself (F32), so the hub only
  avoids a confusing failure. Writer locks are stat-only, never opened or taken; they name no pid and can outlive a
  killed holder, so a lock file alone is "unknown". A `codex.exe` naming the id on its command line is a holder,
  classified by its process ancestors: editor refuses, other warns. Unknown refuses only if Windows lets the hub tell a
  held lock from a leftover; otherwise the hub opens the chat and Codex's own refusal shows in the panel (accepted
  risk, Q4).
- **D45. Codex activates on first use (conditional).** Only if S18 shows a large idle cost (more than about 50 MB
  **(call)**): C7 narrows `activationEvents` to the helper's first Codex `new` or `open`, and the status reads `ready`
  for an installed, not yet active extension. **Built ahead of it (M2, `861b43f`):** C7 already empties
  `activationEvents` (`onStartupFinished`, `onUri`) whatever S18 shows, and removes the `codex-rules` language and
  grammar (their implicit `onLanguage:codex-rules` activated it on any `*.rules` file; removed after M2), because
  activation spawns `codex app-server` at once (verified (extension 26.51209.41427)), which creates and migrates the
  Codex home's databases for every user at every hub start. The condition is met: a Linux run measured about +75 MB in
  the extension host plus 73–88 MB for the app-server. So it stays lazy: M3 activates the extension at the helper's
  first Codex `new` or `open`, never at its hello.
- **D47. Codex's Recent chats and Branch in new chat open through the hub (owner, 2026-12-14).** A pick or a branch
  opens through the hub's `openChat` as a hub chat in its own tab: selected when held, added when attachable, asked
  first when full-access. A branch shows in the same tab; the hub follows it and the base reads Stopped. New chat stays hidden. Amends D24 and C4.

**Amended**

- **D1:** "the real Claude Code extension" becomes "the real extension of each agent: Anthropic's Claude Code,
  OpenAI's Codex (`openai.chatgpt`)"; the rejected options apply to both.
- **D3:** Attach covers Codex chats from the editor and the CLI.
- **D4:** a Codex chat runs under whatever the Codex home is signed in to; sign-in only inside the Codex panel.
- **D5:** Codex chats share one `codex.exe` per window; the per-chat cost is measured in S18.
- **D7:** the hub patches its copy of each agent's extension; the Codex list is C1–C8.
- **D10:** "Never write to an agent's home": `~\.claude` and the Codex home. No lock is ever taken or opened, not even
  to probe it; `state_5.sqlite` and the other databases are never opened; `auth.json` is never read. The M1 reader
  keeps to this (tested); D42 records it for now.
- **D11:** scoped to Claude; Codex binds through D43, with no transcript fallback. Both matchers take only Claude's
  pending chats (applied in M0), and only chats of Claude's extension (entrypoint `claude-vscode`): a `claude`,
  `claude -p` or SDK script run in a hub terminal is never taken as a chat (applied after M2).
- **D15:** the UUID check covers `pendingId`, `replaces` and snapshot ids; `agent` is validated on both sides (the
  `agent` part applied in M0).
- **D17:** the Codex rules are D44.
- **D21:** the window also hosts the Codex extension. Codex Stop interrupts and unsubscribes the thread, then closes its
  tab; no process ends, and the thread stays loaded in the hub's app-server for a while (F31); Quit counts every busy
  Codex thread in the hub editor, listed or not.
- **D22:** `vendor.json` lists extensions; the stamp hashes every patched file; bumping the Codex pin
  re-runs the Codex "on bump" checks (applied in M2); the server runs `vendor/extensions` in place, with no run-time
  copy (applied after M2, owner).
- **D23:** Codex chats get their folder through C1 (the panel's project, so the thread's cwd and roots follow).
- **D24:** Codex's in-editor new chat, sidebar and native chat-session view are off (C4, C7); its Recent chats menu
  and Branch in new chat open through the hub (D47).
- **D26:** Codex session markers are dropped from the server environment.
- **D30 / lockdown.md:** Codex settings, filters and hidden commands (the manifest part is in `lockdown.md` §7 since
  M2); every `chatgpt.*` command filtered in M3, `newCodexPanel` included, since the helper uses `vscode.openWith`.
- **D31:** Codex file links are handed over by C5, if S12 finds its site (Q12).
- **D34:** Claude only.
- **D35:** the title becomes "derived from each agent's live source and transcripts"; the table gains the Codex rows
  from "Row states".
- **D36:** installer size (about 500 MB more compressed, about 830 MB in all; 1.3 GB more unpacked; applied).
- **D39:** the Codex extension under OpenAI's terms, `codex.exe` and its helpers Apache-2.0, `rg.exe` MIT or Unlicense,
  the voice runtime's LGPL-2.1 libraries and `vcruntime140.dll` (applied in M2, the helpers and voice runtime after it).
- **D41:** Codex is selectable when its status allows; the cards show a status line; `startableAgent` takes the
  runtime status; unknown agents are never read as Claude (the last part applied in M0).

## Milestones

Each milestone is one or more pull requests (`type: summary` titles). Each ships something that stands even if a
later spike fails.

| | Ships | Gate | Status (2026-12-14) |
|---|---|---|---|
| M0 | Spikes S1–S6, S8, S9; the capture fix (agent filter in both matchers); unknown agents kept and not openable; `CmdArgs.agent` with Claude dispatch moved to `helper/src/agents/claude.ts`; debug logging removed. No user-visible change | none | **Done** in part: the capture fix (`fc3743a`), unknown agents (`8045fb6`), `CmdArgs.agent` with a `claudeOnly` dispatch point (`679fd2d`); S1 done, the static parts of S4/S6 and the Linux run parts of S5/S8/S9 done. Moved to M3: Claude's helper code into `helper/src/agents/claude.ts`, the `closeAllClaude` rename, removing `[DEBUG-st0p]`, and S2, S3 and the Windows parts of S4–S6, S8, S9 |
| M1 | The Codex read path: `CodexIndex`, `codexRollout.ts`, the merged Attach with per-source failure notes, unit-tested. No flag and no dev-only build: Attach starts listing Codex chats in M3, so no release lists a Codex chat it cannot open | S9, S15 | **Done** (`f4bf84a`, `ff03cf2`): fixtures from the real 0.177.4 run in `test/fixtures/codex/`. Moved to M3: wiring `watch` and `recentWorkspaces` into main, the `Sessions` facade, the "Some older Codex chats could not be read." note, and `core:time-reviewer` |
| M2 | Generic vendoring: the extension list, stamp over every patched file, patcher split. Codex vendored in every build with C7 and C8 only; the card stays "Coming soon" until M3 | S1, S2 | **Done** with C7 only (`1f314ba`, `861b43f`), activation emptied, the README licences (`92af623`) (the "Setting up the editor" message of `5a4a4fe` went with the run-time copy, which was removed after M2). C8 moved to M3 (it needs S13). Shipped before S2, which is safe only because the extension never activates (the `.rules` language was removed too, after the audit found it activated Codex) |
| M3 | Codex sessions: C1–C4, C6, the helper's Codex agent, exact binding, row states, Stop, Quit/Reload counts, handover, lockdown, AgentStatus on the cards. From the audit: C2 redesigned on `registerAppHostSessionForWebview`, `onHello` unsubscribing restored tabs' threads, C1 required (no folder, no send), activation kept lazy (D45), `--yolo` `cli` threads hidden or warned in Attach, the elevated sandbox helper versus update locking. From the Windows run: `AGENT_HUB_*` stripped from Codex's spawn environment (F26), Codex tabs closed at `onHello` (they are restored at every start), recovery when the app-server dies (S8) | S2–S8, S10, S11, S13, S14, S16, S17 | **Built** on branch `feat/codex-chats` (decisions D43 to D45 and D47, the amendments, lockdown.md section 7 and 8): C1 and C2 as rewritten after the Windows run, C3 as Stop through `connection.request` and the tab (not a panel dispose), C4 with D47, C6 empty (the `SHELL` drop), C7 with the helper as the extension's dependency, C8 not needed (S13: Codex has no diff scheme), `onHello` closing restored tabs and unloading their threads, recovery when the app-server dies (a Reload Editor offer, once per hub session). Not run in the app: the manual checks X1 to X25 (`docs/verification.md`); the release is held until M3 ships |
| M4 | File links (C5), `prefs.lastAgent` if Q9 says yes (lazy activation moved to M3: D45's condition is met) | S12 | Not started |
| M5 | Docs (decisions, lockdown, verification, README licences, open items, overview); the licence and NOTICE texts inside the installer | none | Docs written for M3 (decisions, lockdown, verification, README with Codex's sandbox setup, open items, overview); the installer notices are open |

**Hard stop before M3** (was "after M0"; M2 went ahead under the owner's Q1 because the vendored extension never
activates). If S2 shows the extension cannot activate in reh-web, or S3 shows the conversation editor cannot host
several independent chats, or the C2 anchors fail at run time, stop and bring the owner the degraded options: Codex
with Idle / Stopped rows only and Stop by closing the tab (no tap), the TUI contingency (Q3), or waiting for a later
pin. M1 (the read path) serves every one of those options. The static S6 found the tap's anchors, so that part of the
gate passed; the Linux reh-web run then showed that the chat requests do not travel where the tap was to listen (F12),
so C2 is redesigned before this gate is judged. S2 and S3 passed their Linux reh-web parts.

## Spikes

Each runs against the pinned VSIX in the hub's VSCodium 1.143 reh-web on the owner's Windows machine (CI cannot run the
app), on a throwaway branch. What could be done without it is in "Spike results" below the table. Network: open-vsx.org,
developers.openai.com and chatgpt.com must be reachable. The result is written into the facts table above.

| Spike | Verifies | How | If it fails |
|---|---|---|---|
| S1 | F1–F5, F7: newest win32-x64 build on Open VSX, URL, sha256, size, `LICENSE`, `package.json` (engines, `extensionKind`, `main`/`browser`, views and containers, `customEditors`, commands, keybindings, settings, `extensionDependencies`, `enabledApiProposals`, `activationEvents`), the bundled `codex.exe` path | Download and read the VSIX | No win32-x64 build: pin an older one (Q10). The licence text goes into the README and the installer's notices (D39); shipping is decided (Q1, owner) |
| S2 | F8–F10: activation in reh-web with `codex-audio` stripped and no proposals; a chat renders and streams; extension host log clean | Dev hub, a scratch helper command that opens `openai-codex://route/extension/panel/new?agentHubPending=<uuid>` with `vscode.openWith` (the patched manifest has no activation events, so this is also what activates it) | Hard stop; try another pin; Q3 |
| S3 | F6, F7: `vscode.openWith` of `/extension/panel/new?agentHubPending=<uuid>` (and, to compare, `chatgpt.newCodexPanel` twice) and of `openai-codex://route/local/<id>` give independent tabs, three at once; the query leaves the new-chat route working; a second `openWith` focuses, not duplicates; a CLI-made thread opens and continues; removing the view containers breaks neither; any open-on-startup reveal; the tab's `Tab.input` shape | Scratch helper commands | Hard stop (one chat at a time does not fit D21) |
| S4 | The cwd site(s) for `thread/start` and `thread/resume`; whether cwd sets where commands run and what the webview shows; other uses of `workspaceFolders` | Beautified `extension.js`; `pwd` in two chats | No single site: patch each; none: Codex chats run in the no-folder folder, which fails D23 → hard stop |
| S5 | F23: when `thread/start` happens (panel open or first message); the id format; observation only: whether a rollout exists before the first message (pre-minting is not designed) | Tap logging, rollout listing | Late start is already handled (pending chat lives with its tab) |
| S6 | F11, F12: the app-server client's dispatch site; notification names in the pinned build; whether a request can be tied to its panel; `thread/loaded/list` | Beautified `extension.js`, stdio logging | No anchor: hard stop. No panel tie: FIFO per folder in the helper |
| S7 | Does closing the tab interrupt or unload the thread? Do `turn/interrupt` + `thread/unsubscribe` stop a running turn and leave no writer? Is `turn_aborted` written? | Tap logging, rollout tail | Stop by tab only, with a known gap, put to the owner |
| S8 | F21, F22: `thread-writer-locks\` names, contents (pid?), Windows lock kind, held while loaded or while writing; what a second `codex resume` and a second VS Code do with a held thread; that `fs.stat` / `fs.readFile` read it without taking it; whether `codex.exe` command lines name the id | Two consoles, then CLI + desktop VS Code; Process Explorer | No readable lock: D44's accepted-risk path. Second writer not refused: tell the owner (Q4) |
| S9 | F13–F19, F27: `source` for extension chats; timestamps carry `Z`; filename time vs record time; `.zst` age and `zlib.zstdDecompressSync` in Electron 45 (`process.versions`); error and approval `event_msg` shapes; turn events persisted | Real sessions on Windows; capture fixtures | No persisted turn events: Error from `systemError` only |
| S10 | F24: sign-in from the embedded window: `authUrl` reaches the system browser, the 1455 callback completes, the login is shared with the CLI; 1455 busy | Fresh `CODEX_HOME` set in the dev server env only | If `openExternal` is lost: route it in the hub's window-open handler; else document the CLI login as the way in |
| S11 | What the extension turns off under `remoteName` / web `uiKind` (streaming, login, pickers) | Read code, compare with desktop | C6 grows or stays empty |
| S12 | The webview's open-file request and its site | Read code | No site: no C5; Close Open Files is the workaround (Q12) |
| S13 | How approvals and diffs show; their URI schemes | Click through | `keepTab` might close a pending Codex approval: keep every Codex diff scheme found |
| S14 | F26: variables `codex.exe` sets for commands it runs | `set` in a Codex shell command | Nothing to drop |
| S15 | F20: `session_index.jsonl` fields; whether auto titles land there or only in `state_5.sqlite` | Read the file after a few chats | Titles fall back to the first message |
| S16 | F25: re-check the imports on each bump; the sandbox helper in the VSIX (elevated, not stoppable by the hub or the installer); first run on a clean Windows VM | Clean VM | The card shows the start failure |
| S17 | Every webview control, slash action and key that opens, starts, forks or lists chats; their aria-labels | Click through, read code | C4 list; an unremovable one goes to the owner |
| S18 | Memory: hub idle with Codex vendored but never used; one Codex chat; five | Task Manager, against the current release | Decides D45 |
| S19 | Version skew: a Codex home last used by a newer Codex (the user's own VS Code), then opened by the hub's older pinned `codex.exe` | Scratch home | Pin bumps more often; Codex's own error shows in the chat |

Facts register: F1–F34 above, each with its spike. A fact moves from reported or inferred to verified only through
its spike, with the date and the pinned version.

### Spike results (2026-12-13)

Two kinds of work were possible outside the owner's Windows machine: reading the pinned VSIX (static), and running the
real Codex CLI 0.177.4 on Linux as `codex exec` and as an app-server driven like the extension drives it, against a
local mock of the Responses API with no account (run). Six of those runs are the fixtures in `test/fixtures/codex/`
(paths rewritten to `C:\Repos\…`; ids, timestamps and record shapes as Codex wrote them; their README says how). Nothing
below ran in the hub's editor. After M2 an audit also ran the patched extension in VSCodium reh-web 1.143.17232 on Linux
(headless Chrome, the same mock model); results from it are marked "Linux reh-web" here and in the facts.

A Windows run on 2026-12-13 drove the patched extension in the dev hub itself (Playwright, on the throwaway branch `spike/codex-windows`, never merged) against the same mock model, with a throwaway `CODEX_HOME` passed to the dev server only; results from it are marked "Windows run". The panel's model was rewritten to the mock's own name there, because Codex offers tools only to a model it has no metadata for (the real model's tool path needs an account, S10).

| Spike | Status | Result |
|---|---|---|
| S1 | **Done** | Pin 26.51209.41427 (win32-x64), URL, sha256 and size in `vendor.json` (F1–F5, F7). `LICENSE.md` is one line pointing to OpenAI's terms (F4). `package.json`: engines `^1.96.2`, `main ./out/extension.js`, no `browser`, no `extensionKind`, activation `onStartupFinished` + `onUri`, proposals `chatSessionsProvider` + `languageModelProxy`, `extensionPack` (not `extensionDependencies`) `openai.codex-audio` (F8 refuted), nine commands, custom editor `chatgpt.conversationEditor` for `openai-codex:/**/*`, views in `codexViewContainer` / `codexSecondaryViewContainer`, Ctrl+N → `chatgpt.newChat`, a `chatSessions` contribution, a `codex-rules` language (`.rules`, with a configuration) and its grammar, no `walkthroughs`, no `commandPalette` menu, setting `chatgpt.openOnStartup` (default false). `codex.exe` at `bin\windows-x86_64\`, CLI 0.177.4. VSIX 465 MB, unpacked 1.3 GB. C7 built from it |
| S2 | **Done** (Windows run) | The Codex tab renders in the dev hub and `codex.exe` starts when it is needed; in the empty window sending is refused ("Please open a folder or workspace to continue") until C1; with C1 a turn streams. The "Finish Windows setup to continue" banner (`windowsSandbox/readiness` `notConfigured`) does not block sending in read-only mode |
| S3 | **Done** (Windows run) | Three new chats (A, A, B) give three tabs and three threads. `Tab.input` is `TabInputCustom`, viewType `chatgpt.conversationEditor`, uri `openai-codex://route/extension/panel/new?agentHubPending%3D<id>` (the `=` encoded). `openWith` of the same pending URI again opens no tab and resolves no editor. `local/<id>` opens an existing chat and loads it (`thread/turns/list`, `thread/resume`) |
| S4 | **Done** (Windows run) | C1 as four per-panel fakes (see C1) makes a chat send in the hub's empty window; `pwd` after approval prints each panel's own folder (A, A, B); three different prewarmed threads; nothing under `Documents\Codex` |
| S5 | **Done** (run) | Ids are UUIDv7 minted at `thread/start`; the rollout appears only at the first `turn/start`; a never-messaged thread leaves no rollout (F23, F28). Static: the prewarm (F29) moves binding to the first `turn/start` |
| S6 | **Done** (Windows run) | The panel tie: `subscribe` → `open()` → `manager`, then `prewarmConversation` / `startConversation` per panel (F12). Wire ids carry no panel, so the tie is only at the per-panel service object; C2 rewritten |
| S7 | **Done** (Linux and Windows run) | Closing a tab does not stop a thread; `turn/interrupt` stops a turn and writes `turn_aborted`; `thread/unsubscribe` keeps the thread loaded with its lock for 60.0 s on Windows, then `thread/closed` (F31); `thread/stop` does not exist in 0.177.4 |
| S8 | **Done** (Linux and Windows run) | Lock files as on Linux; on Windows a held lock reads `EBUSY`, a stale one reads fine, an unloaded thread's lock is deleted (F21); a second writer is refused (F32); the app-server's command line names no thread. A killed app-server: the open chat shows "ChatGPT hit a snag", a new chat "We couldn't load your account", and no app-server comes back on its own (the hub must recover, e.g. by reloading the editor). Second desktop VS Code and `handle.exe` not run |
| S9 | Linux run done | Record shape and types (F17), what is and is not written (F19), the error as a `task_complete` field, `Z` timestamps, the local file-name time (F14), `source` always `vscode` for an app-server (F18), archive moves the file flat (F16). Open: a real extension chat on Windows (path spelling of `cwd`), `.zst` ageing, approval records. Electron 45.6.1 has zstd (F27) |
| S10 | **Done** (Windows run, owner present) | Three sign-in flows through `account/login/start`, `open-in-browser` → `openExternal`, no callback forwarding (F24). From the dev hub, with a fresh Codex home, the owner signed in with ChatGPT from a Codex chat: `account/login/start` to `account/login/completed` in 8.5 s, the system browser round trip working from the embedded window with no hub change; a real reply followed 2 s after sending, in the hub folder. Codex then wrote `[projects.'<folder>'] trust_level = "trusted"` into its own `config.toml` (Codex writing its home, not the hub). The tap logged the account replies, auth tokens included: the M3 tap must never log a request or response body |
| S11 | Static part done | What is gated on `remoteName` (see C6), including the `SHELL` probe that can rewrite `CODEX_HOME` (F13). The webview was not searched |
| S12 | Static done | The file-open site `A1.open` and the C5 splice |
| S13 | **Done** (Windows run) | Diffs, plans and settings are `chatgpt.panelView` webview panels, not diff editors. A command approval is a card inside the chat ("Allow ChatGPT to run this command?", Deny with Esc, Allow once with Enter, more in a dropdown), so `keepTab` has no Codex diff scheme to keep. Restored tabs: every start restores the editor's saved Codex tabs, closing them at run time does not prevent it, and each is resolved before the helper activates; a restored `local/<id>` tab sent no `thread/resume` before `onHello` closed it, and its thread stayed unloaded |
| S14 | **Done** (Windows run) | See F26. **The hub's helper token reaches Codex's commands** when Codex spawns before the helper scrubs the environment; C2 must strip `AGENT_HUB_*` in the spawn environment itself |
| S15 | **Done** (run, and the extension's code) | `session_index.jsonl` holds every name set with `thread/name/set`, which the extension uses for its generated or provisional titles; `state_5` `threads.title` only mirrors the first message (F20); TUI and exec threads fall back to the first prompt |
| S17 | **Done** (Windows run) | In the chat: "Chat actions" (Rename, Copy, Archive), "Recent chats. N in progress" (lists chats), "New chat", "More actions" on a reply ("Branch in new chat", a fork), "Edit message", "Copy message", "Select where to run the chat" (Work locally), "Change permissions", the model picker, "Turn off IDE context", "Add files and more", "Send", the banner's "Continue", and a settings gear with no aria-label. New chat, Recent chats and Branch start or list chats outside the hub (C4) |
| S18 | **Done** (Windows run) | Working set / private MB: hub idle, Codex never used: extension host 75/88, no `codex.exe`; one chat: 152/151 plus `codex.exe` 99/35; five chats: 192/196 plus 112/46. D45 holds |
| S16 | **Done** (Windows run, owner present; not on a clean VM) | The chat's "Finish Windows setup" banner → Continue → UAC → `codex-windows-sandbox-setup.exe` elevated for about a second: local users `CodexSandboxOffline` and `CodexSandboxOnline`, group `CodexSandboxUsers`, four firewall block rules for the offline user, `[windows] sandbox = "elevated"` in `config.toml`, `<CODEX_HOME>\.sandbox\setup_marker.json` and `.sandbox-secrets\sandbox_users.json`. Then a non-elevated run (about 2.5 min) gives `CodexSandboxUsers` inherited read-and-execute on 46 entries of the user profile, which is the lag the user feels; `windowsSandbox/readiness` then reads `ready`. This is what Codex does for every Windows user who accepts the setup, in VS Code or the CLI too: **owner (2026-12-13): acceptable as Codex does it; document it and keep the banner.** A user who set it up with the CLI or VS Code before already has it. Not tested: quitting the hub during the setup; a clean VM |
| S19 | Open | Not run |

Also found, not asked by a spike: the extension's telemetry and Sentry (F33), and the webview's ability to run any
command, reload the whole window and open threads in new tabs (F34, C4).

## Tests

Run `npm run test:changed -- main` from PowerShell while working; before the PR, `npm run build`, then `npm test`
(PowerShell; vitest fails under Git Bash).

**Unit.** Marked *(built)* where M0–M2 added it; the rest is M3 and later.

- *(built)* `test/main/newChatCapture.test.ts`, `test/main/hub.test.ts`: a Codex pending chat is never bound to a Claude
  registry entry in the same folder, **nor by the jsonl fallback** after `SCAN_GRACE_MS`; the reverse; Claude behaviour
  unchanged; a `claude`, `claude -p` or SDK script run in a hub terminal (entrypoint `cli`, `sdk-cli`, `sdk-ts`,
  `sdk-py`) is not adopted, and `busySessions` does not count a `cli` or `sdk-cli` one as a chat.
- `test/main/hub.test.ts`:
  - `chatStarted {pendingId}` binds that exact pending chat out of two in one folder; `replaces` runs the cleared path
    and restarts the terminal;
  - a Codex pending chat outlives `PENDING_TTL_MS` while listed in `openPending`, and goes when it is not;
  - the snapshot → state table (busy, waiting, error, idle, absent), the attention edge, restore flags, `freeze`;
  - no helper connected → every Codex row Stopped;
  - Stop sends `close {agent:'codex'}` and asks when busy; Detach ignores a later snapshot; `busySessions` counts
    unlisted busy Codex threads;
  - handover: refuse for an editor or unknown holder, warn for other, skip on reopen, one dual-open message per
    episode, a dead pid ignored, H4 not firing for a chat the hub just stopped;
  - *(built)* an unknown-agent row cannot be opened and sends no helper command; `addSession` refuses an id under
    another agent; restore skips it; no attention flag for a chat that cannot be opened;
  - Attach of a mixed batch; Codex refused while `missing` or `failed`;
  - the pins at :472, :846 and :851 updated.
- **D10 per agent:** `it('never writes under the Codex home')` beside hub.test.ts:1047, over `test/fixtures/codex`
  through scan, meta, watch, capture, attach, select, stop and detach, comparing `hashDir` before and after. A second
  guard spies `fs.promises.open`, `fs.openSync`, `writeFile`, `mkdir`, `rename`, `rm` and `DatabaseSync` and fails on
  any write mode or any path under either agent's home.
- *(built)* `test/main/codexRollout.test.ts`, with six real rollouts from the 0.177.4 run in `test/fixtures/codex/`
  (no real `.jsonl.zst`: none was produced; the zstd tests compress a fixture):
  `session_meta` parsing and a filename/id mismatch rejected; source/originator mapping; title priority; `lastActivity`
  from records, never the filename (a fixture whose filename time differs by hours, and one in a date folder a day
  off); a zone-less timestamp ignored; mtime fallback; head/tail limits; malformed lines; the 32 MB zstd cap; error
  detection (from `task_complete.error`); the first prompt from the head only; the tail growing to 4 MB.
- *(built)* `test/main/codexIndex.test.ts`: any-depth scan; exec and archived hidden; archived only through `meta`;
  the watch filter; `CODEX_HOME` override; a missing versus an unreadable home; the cache; a before/after snapshot of
  the fixture tree; spies over a copy with sentinel `auth.json`, `config.toml`, `history.jsonl`, `state_5.sqlite` and
  its `-wal`/`-shm` and lock files, showing only rollouts and `session_index.jsonl` are opened, always with `'r'`.
  Lock stats (M3) join it.
- *(built)* `test/main/ipcInput.test.ts`: per-agent `attachable`; `{items, failed}`; Codex never scanned while not
  available.
- `test/shared/agents.test.ts`: `startableAgent(id, status)` across ready, starting, missing, failed and unknown; the
  "Coming soon" pin became status-driven (built in M3).
- *(built)* `test/main/state.test.ts`: an unknown agent is kept, not rewritten.
- `test/main/processTree.test.ts`: `codex.exe` is a boundary; owner kind by ancestors (Code.exe, Cursor.exe → editor;
  pwsh → other).
- `test/main/cleanEnv.test.ts`: `SHELL` and the S14 markers dropped, `CODEX_HOME` kept.
- `test/main/helperServer.test.ts`, `test/helper/*`: `agent` required for `open`/`new`/`close` *(built)*; `agentLive`,
  `chatStarted`, `agentStatus` validation (bad UUID, bad status, non-drive cwd, oversize → socket killed; only the
  current connection); the Codex helper module against a mocked `vscode` (`openWith` arguments for new and existing
  chats, panel ties by URI, binding at the first `turn/start` and not at a prewarm, `forPanel` order, status mapping,
  debounce, tab-silent timer, close by tab match, `keepTab`, `onHello` closing both agents' tabs).
- `test/scripts/patchesCodex.test.ts`: *(built)* the manifest patch, a missing anchor for each listed entry, unknown
  additions (a second language or custom editor, any other contribution point), the `.rules` language and grammar
  removed, the file write, and a pinned run (`AGENT_HUB_CODEX_EXTENSION`, else the VSIX path from `vendor.json`
  with `tar.exe`); M3 adds a fixture per `extension.js` anchor including the tap with a `vm.Script` check. The Claude
  test's pinned VSIX path now comes from `vendor.json` too *(built)*.
- *(built)* `test/scripts/vendorLib.test.ts`: list reading and migration, malformed pins, the stamp over every patched
  file; `checkPackage.test.ts` fails a package without either extension or `codex.exe`.
- `test/main/commandFilters.test.ts`, `test/docs/lockdown.test.ts`: per extension (the lockdown test's Codex hidden
  commands *(built)*).
- Renderer: the card's status line and tooltip; Start disabled with "No agent is ready: …"; the unknown-agent row and
  the per-source failure note in Attach *(built, without a renderer test)*.

**e2e (`test/e2e/`, launches the app; no network, no account)**

- A **fake Codex extension** (`test/fixtures/fake-codex/`, test-only, installed into the test's extensions dir in place
  of the real one): it registers a `chatgpt.conversationEditor` custom editor for `openai-codex:` and calls the same
  `__agentHubCodex` globals the patches call (`register` with a fake connection and views object), with scripted
  statuses, while writing a scripted rollout into a temporary `CODEX_HOME` **(call)**. It covers New Session → bound row
  → Working → Idle → Stop → restore, Attach of a scripted CLI rollout, and that the temporary Codex home is unchanged
  except for the fake's own writes. Driving a fake app-server through `chatgpt.cliExecutable` was considered and not
  picked: it needs the private protocol and the real extension.
- With the real extension in the built app: the app starts with both extensions, the helper's hello reports both, and
  the Codex card is selectable.

## Manual checks

A new "Codex chats" section in `docs/verification.md`. **On bump** marks the ones repeated on every Codex pin change;
a bump also re-runs S2, S3, S4 and S6.

- X1 (on bump): New Session → Codex in a scratch folder. The row shows the OpenAI icon and "New chat"; after the first
  message it binds (state.json has `agent:"codex"`), gets a title, and the reply streams.
- X2 (on bump): two Codex chats in one folder, one in another, and one Claude chat, all running. `pwd` in each Codex
  chat shows its own folder; each row binds to its own chat.
- X3 (on bump): states. A long task shows Working; an approval shows Needs you; switching away while it finishes gives
  the attention flag; a forced API error shows Error; Quit while working, then restart, reopens it flagged.
- X4: Stop on a working Codex chat asks, then the work stops (no further rollout writes) and other Codex chats keep
  running. Archive, Archive Stopped Sessions, Unarchive and Detach behave as for Claude.
- X5: Attach lists Codex CLI and VS Code chats with titles and ages, including one older than 7 days (or the note
  shows); no exec or sub-agent chats; typing "codex" filters; an attached chat opens with its history in its folder.
- X6: handover. A chat open in desktop VS Code's Codex is refused; `codex resume <id>` in a console warns; open in the
  hub first, then in VS Code, gives one dual-open message.
- X7: sign-in from a fresh `CODEX_HOME` opens the system browser and completes; with an existing CLI login nothing is
  asked; with 1455 taken it falls back to 1457; with both taken, Codex's own error shows.
- X8 (on bump): no way inside the editor starts a Codex chat outside the hub (new chat, sidebar, Ctrl+N, palette,
  native chat sessions); Recent chats and Branch in new chat open only through the hub (X19–X22); no Codex sidebar or
  secondary sidebar ever shows.
- X9: a file link in a Codex chat opens in desktop VS Code at the line (if C5 ships).
- X10: Close Open Files keeps Codex chats and a pending Codex approval.
- X11: Reload Editor and Quit ask about a busy Codex chat, including one whose row was detached.
- X12: the chat terminal works for a Codex chat (D40); `/clear`-like thread switches do not happen from the chat UI.
- X13: the Codex home is not modified by the hub: listing and mtimes before and after a hub session in which no Codex
  chat was used.
- X14: card states. Removing the Codex extension from the unpacked app's extensions folder shows it missing; Starting…
  before the editor is up; renaming the bundled `codex.exe` gives "Could not start" with the reason; a build where the
  tap anchor was removed by hand shows the tap-silent failure.
- X15: the installer from `npm run dist` contains the Codex extension with its `codex.exe`, and Codex starts from an
  installed hub on a machine that never had Codex.
- X16: a Claude-only session's memory with Codex vendored but unused, against the previous release (for D45).
- X17 (on bump; applies from M2): with Codex vendored and never used, no `codex.exe` runs under the hub's server
  (Task Manager) after start and after opening a Claude chat, and the Codex home is unchanged (a user without one gets
  no `~\.codex`), also after Claude opens and edits a `firestore.rules`. In `docs/verification.md` as check 17b.
- X18: the first start after a new stamp copies nothing; copies an earlier version left in
  `%APPDATA%\Agent Hub\server\extensions-*` are removed, `claude.exe` runs from the install folder's
  `vendor\extensions`, and an update with a chat running installs. In `docs/verification.md` as check 17c.
- X19 (on bump): Recent chats → a chat open in another hub tab, including one started from New Session: the hub
  selects it and brings its tab forward; no second tab opens.
- X20: Recent chats → a chat the hub does not hold, from another folder: a row is added and the chat opens in that
  folder (`pwd`); a sub-agent chat, if the menu lists one, gives the "cannot be opened" notice.
- X21: Recent chats → a CLI chat started with `--yolo`: the hub asks first; Cancel opens nothing; Open adds and opens
  it. A chat open in desktop VS Code is refused and one in a console warns (D44), as from the hub's list.
- X22 (on bump): Branch in new chat on a reply: the branch opens as a hub chat in its own tab, in the same folder, and
  the original tab stays; what "View all" in the Recent chats menu shows inside a panel, and that its rows behave as
  in X19–X21.
- Existing checks to update: 4 and 14 (rows and Attach carry either icon), 4a (Codex is pickable when ready, shows its
  status when not).

## Open questions for the owner

- **Q1. May the public installer carry OpenAI's closed extension, patched?** **Decided (owner, 2026-12-13): yes.**
  Codex ships in every build from the start, public installers included; no dev-only or licence-gated build. S1 read
  its `LICENSE.md` (one line pointing to OpenAI's terms); the README names it (D39); the installer's notices are M5.
- **Q2. Is the app-server tap acceptable,** given it is deeper than any Claude patch and needs re-fitting when the
  code's structure changes (`\w+` anchors held on every build from 26.51117 to 26.51209)? **Decided (owner, 2026-12-13):
  yes.** The extension is patched wherever the hub needs it, the same way as Claude's (D7); the tap is one of those
  patches.
- **Q3. If the extension cannot run in reh-web, is the Codex CLI TUI in an editor terminal an acceptable fallback?**
  It amends D1 and leaves the TUI's `/new` and `/resume` against D24. Recommendation: no by default; ask again only if
  S2 fails on every candidate pin.
- **Q4. Handover: refuse any outside holder, or keep D17's refuse-for-editor / warn-for-terminal split where the pid
  and its ancestors are readable?** Recommendation: keep the split where the kind is known; refuse only when it is not.
  Since S8 (Linux): the lock names no pid and Codex refuses a second writer itself, so most outside holders are
  "unknown"; refusing them would refuse every chat whose lock file was left behind by a crash. Revised
  recommendation: refuse an editor holder, warn for other and unknown, and let Codex's own refusal show (D44).
- **Q5. Strip `openai.codex-audio` (no Codex dictation)?** Recommendation: yes; it is extensionKind `['ui']` with no
  browser entry, so it cannot run in reh-web; leaving it out does not block activation (the microphone check has a
  rejection handler). Built that way in M2 (it is an `extensionPack` entry in this pin); the owner may still
  reverse it.
- **Q6. Attach scope: only `vscode` and `cli` threads, hiding sub-agent, exec, mcp and Codex-archived threads?** S9
  showed `source: vscode` is written by any app-server client, so it does not prove a chat came from the extension;
  only `originator: codex_vscode` does (F18). M1 filters on `source`; filtering on `originator` would also hide
  threads of other app-server clients (other IDE plugins), which may well open fine.
  Recommendation: yes; widen per source once a resume is verified.
- **Q7. A Codex "New chat" row that lives as long as its tab is open, with no 10-minute expiry?** Recommendation: yes.
- **Q8. Runtime status on the agent cards ("Starting…", "Could not start: reason") under D41, and no sign-in UI in the
  hub (D4)?** Recommendation: yes to both.
- **Q9. Remember the last agent picked (`prefs.lastAgent`)?** Recommendation: yes, global, not per folder.
- **Q10. Pin strategy.** Recommendation: the newest win32-x64 build on Open VSX that passes S2/S3 on VSCodium 1.143;
  bump only with the "on bump" checks. The 26.1021.x report cannot be traced (Open VSX has no such build). Pinned for
  now: 26.51209.41427 (bundled CLI 0.177.4), the newest at the time, a pre-release on Open VSX whose stable twin
  26.1209.41427 has the same `extension.js` and `bin/`; it activates and completes a turn on Linux reh-web 1.143.17232,
  and S2/S3 on Windows are still to run.
- **Q13. Size.** Every installer grows by about 500 MB compressed (from 323 MB to about 830 MB; the VSIX download
  itself is 465 MB; all downloads from about 270 MB to about 720 MB), and the installed app by 1.3 GB in some 18,000
  files; each user also keeps a cached installer of about 830 MB. **Decided (owner, 2026-12-13): no run-time copy.** The
  editor server runs the extensions in place from the install folder (D22); the `%APPDATA%` copies of earlier versions
  are deleted after the editor starts (a locked one at a later start). The owner accepted Codex in every build (Q1); please confirm the size.
- **Q14. Codex telemetry.** Once active, the extension sends its logs to OpenAI unless the user's `config.toml` turns
  analytics off, and starts the app-server with analytics on (F33). Leave it as Codex does in VS Code (as the hub does
  for Claude), or turn analytics off at the spawn? Recommendation: leave it; the hub does not change agents' own
  settings.
- **Q11. Shared app-server memory, and lazy activation for Claude-only users?** Recommendation: accept one app-server
  per window; turn on D45 only if S18 shows more than about 50 MB idle.
- **Q12. Codex file links (C5) in the first release?** Recommendation: yes if S12 finds a clean site; else ship without
  them, with Close Open Files as the workaround, and record it in D31.
