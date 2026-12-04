# Agent Hub — design

Date: 2026-12-04 · Status: draft for approval · Working name: Agent Hub (repo `MindStack-s-r-o/Agent-Hub`)

## Intent

One desktop window for the Claude Code chats the user works on, across all local workspaces and both
orgs (enterprise seat and private Max), where every chat is shown and driven by the **real Claude Code
VS Code extension**, not a re-implementation.

Why: VS Code's Agents window is its own chat UI on top of Claude Code. It shows thinking/output
unreliably, lacks slash commands and settings the extension has (e.g. effort/ultracode), sometimes
misreads `.claude` folders, and its sessions don't line up with the normal extension's. The hub must hold
**no chat logic**: what the user reads and types is the extension, on the same session files, so a chat is
the same chat in the hub, in normal VS Code, and in the CLI.

Success: everything the extension does in normal VS Code (streaming, thinking, commands, settings,
dictation, diffs) works in the hub; several chats can run at once; a chat moves between the hub and
normal VS Code without being open in two places.

## Goals

- Left panel modelled on VS Code Agents: sessions grouped by workspace, plus an **Archived** group.
- The list holds only chats the hub owns: chats **started in the hub** and chats the user **attaches**.
  It is not pre-filled with history.
- **New session**: pick a workspace (recent workspaces from existing chats' real `cwd`, plus Browse…),
  then a new chat opens in the right pane and joins the list.
- **Attach existing chat**: a picker over all chats in `~\.claude\projects` (title, workspace, last
  activity, newest first); multi-select; read only when the picker opens.
- Right-click a session: **Archive / Unarchive**, **Detach** (remove from hub, chat untouched),
  **Open in VS Code**, Copy session ID.
- Right pane: the selected chat in the real extension, inside the same window.
- Chats keep running when the user switches to another chat (like tabs in VS Code); the list shows which
  are busy.
- Dictation via the extension's own mic button (Ctrl+D); live streaming of replies and thinking.

## Non-goals

- Ready for other people: no Marketplace publishing, no installer, no setup for other machines (personal
  tool first; MindStack public release is later and out of scope).
- Licence review of VS Code Server for public distribution (deferred with the above).
- Cloud / claude.ai/code sessions, a custom chat renderer, forking VS Code, changing the Desktop app.
- Showing all historical chats automatically.
- Anything account- or org-aware. The hub doesn't care who is logged in: every chat runs under whatever
  the CLI is currently signed in to (`/login` switches it). No org badges, filters or warnings.
- Managing Claude Code's own archive (`claudeCode.archiveInactiveSessions`); hub archive is separate.

## Anti-goals (failure even if it "works")

- The hub writes to Claude's `.jsonl` files or `~\.claude` state. It only reads them.
- A chat open in two places at once (embedded and normal VS Code / CLI).
- Anything reachable from outside the machine, or by a web page in the user's browser: serve-web or the
  helper channel on a non-loopback address, without a token, or accepting browser-origin connections.
- Hub-side chat features that drift from the extension (the Agents-window problem again).
- Changing the user's normal VS Code beyond installing our helper extension (and, with consent, the
  Claude extension). That includes its settings.
- Weakening VS Code's protections in the embedded copy (e.g. turning workspace trust off).

## Constraints

- Windows 11, VS Code user install (`%LOCALAPPDATA%\Programs\Microsoft VS Code`), `code` on PATH.
  The user must have VS Code installed; the hub uses its `serve-web`.
- The Claude extension's commands, URI handler, session files and registry are undocumented and may
  change. Parse defensively, skip unknown lines, fail visibly.
- Session storage: `~\.claude\projects\<lossy-encoded-cwd>\<sessionId>.jsonl`. Real path comes from
  the `cwd` field. Useful records: `ai-title` (`aiTitle`, last one wins), `session-owner`
  (`organizationUuid`), `user`/`assistant` (`cwd`, `gitBranch`, `timestamp`, `entrypoint`), `last-prompt`.
  Claude appends metadata (`cost-state`, `tools-used`, …) when a chat is merely opened or closed.
- Live registry: `~\.claude\sessions\<pid>.json` per running Claude process:
  `{ pid, sessionId, cwd, entrypoint, status: 'busy'|'idle', updatedAt, … }`.
- Login comes from the CLI (`~\.claude.json` `oauthAccount`); the user switches orgs with `/login`.
  Don't use per-org `CLAUDE_CONFIG_DIR`. Dictation also needs a claude.ai login (both orgs are).

## Approaches considered

| | Approach | Trade-off | Verdict |
|---|---|---|---|
| **A** | Electron hub + the user's VS Code run as `serve-web`, shown in an Electron `WebContentsView` per workspace; a helper extension drives it | One real window, instant switching. Undocumented behaviour; extension disables dictation and streaming in remote windows (fixed by a patch, below) | **Chosen** (user picked A; spikes passed) |
| B | Native VS Code windows per workspace, borderless and docked beside the hub via Win32 | Extension behaves exactly as normal; only looks embedded; focus/DPI/move/minimise are fragile | Fallback only |
| — | VS Code fork, custom chat UI on the Agent SDK, hub as a VS Code extension, Claude Desktop, third-party GUIs | See handoff | Rejected |

For "Open in VS Code" (user picked 1):

| | Approach | Verdict |
|---|---|---|
| **1** | Our helper extension in **both** the embedded and the normal VS Code; hub runs `code <folder>`, that window's helper opens the chat | **Chosen**: independent of focus/timing |
| 2 | `code <folder>` then `vscode://anthropic.claude-code/open?session=X` | Rejected as primary: VS Code delivers the link to the last-focused window (spike 4). Fallback when the helper is missing |
| 3 | `code <folder>`, user picks the chat in history | Manual |
| 4 | `claude --resume X` in a terminal | Different UI |

## Spike evidence (2026-12-04, VS Code 1.149.0, Claude extension 2.1.336)

Throwaway code in `C:\Repos\agent-hub-spikes` (not part of the product).

1. **serve-web + extension: works.** Extension installs into the server's own extensions dir from the
   Marketplace, uses the CLI login (Opus 5.5), chats work, sessions saved normally with
   `entrypoint: claude-vscode`. A plain HTTP request without the token got 403 (not saved; re-test,
   including a WebSocket upgrade without the token).
2. **Inside Electron: works** (load, type, send). Chat iframes come from `https://*.vscode-cdn.net`
   (needs internet). Copy/paste, diff views and real dictation use still to be checked by hand.
3. **Open by ID: works.** `claude-vscode.editor.open(sessionId)` resumes the chat with history;
   calling it again focuses the existing tab (no duplicate). The command returns nothing (no session ID).
4. **Handover via `vscode://` link: unreliable** (goes to last-focused window; Windows blocks focus
   stealing from background processes). Hence the helper route.
5. **Other-org chat: opens** with full history under the current login. Sending in it is untested.
6. **Load (5 workspaces):** workbench ready in 2.4–13 s each when opened back to back; ≈236–322 MB per
   view (Electron) + server extension hosts + ≈250 MB per running `claude.exe` and its MCP servers
   (server tree measured at ≈4 GB with 4 chats, including leftovers from earlier runs). In that run 3 of 5
   helpers weren't ready 4 s after the view loaded — the hub must wait for `hello`, not a timer.
7. **Dictation and streaming are disabled in remote windows.** In serve-web `vscode.env.remoteName` is
   `"127.0.0.1:<port>"`; the extension hides the mic (`isSpeechToTextEnabled`) and turns off partial
   messages (`includePartialMessages: !remoteName`), so replies appear only when complete. Recording
   itself works (native `audio-capture.node` loads in the server's Node and captured 16 kHz audio).
   **Patching those two checks** in the hub's copy restored the mic button and streaming (measured:
   0 → 119 → 199 → 250 lines vs. 0 → 260 at once unpatched).

Other findings the design absorbs (from the spikes and a review of the extension code):

- serve-web must start with a **clean environment**: started from a Claude Code shell it inherited
  `CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, the messaging socket, `ELECTRON_RUN_AS_NODE`, etc.
- Folder URL parameter: `?folder=/c:/path` (leading slash). `--connection-token-file` needs an absolute path.
- Window-scope layout settings work from the server's **Machine** settings. Application-scope settings
  (e.g. `extensions.autoUpdate`) don't; they must go in the browser-side user settings (IndexedDB
  `vscode-web-db` / `vscode-userdata-store`, key `/User/settings.json`) — seeding that worked.
- Extension hosts of closed windows exit within about a minute (from `serve.log`); only the management
  connection lingers.
- The extension keys saved state by `remoteName` (`127.0.0.1:<port>`), and browser storage is per origin,
  so the **port must stay the same** across hub starts.
- `editor.open` without the `programmatic` option writes `claudeCode.preferredLocation` to the user's
  **global** settings; pass `{programmatic: 'pin-to-panel'}`.
- VS Code restores Claude tabs on reload/reopen (`registerWebviewPanelSerializer`, `tabs-at-exit.json`),
  so a chat can reappear in a window by itself.
- A Claude tab can switch to another chat in place (history button), and tab labels are truncated titles.
- In remote windows diffs don't open side by side and the extension's post-diff focus watch is off;
  MCP OAuth uses its fallback flow; links go through `env.openExternal` (→ the hub's window-open handler).
- Each embedded window writes `~\.claude\ide\<port>.lock`; a CLI session on the same folder may attach to
  the hidden hub window for diffs (accepted).
- `chat.disableAIFeatures: true` appears to stop VS Code's own agent host/Copilot runtime from starting
  in serve-web (verify).

## Design

### Components

1. **Hub app** (Electron main + a left-panel renderer). Owns state, the session index, serve-web
   lifecycle, the helper channel, and the right-pane views.
2. **Embedded VS Code**: the user's VS Code run as `serve-web` by the hub, with its own data dir.
3. **Helper extension** (ours, `mindstack.agent-hub-helper`), installed in the embedded VS Code and in the
   user's normal VS Code from a local `.vsix`. Declares `untrustedWorkspaces: { supported: true }` so it
   runs before a folder is trusted.
4. **Claude extension, hub copy**: Anthropic's extension from the Marketplace in the embedded VS Code's
   extensions dir, patched (below). Never shipped by us.

### Hub data (`%APPDATA%\Agent Hub\`)

- `state.json`: `{ port, sessions: [{ sessionId, cwd, addedAt, archived, origin: 'created'|'attached',
  openIn: 'hub'|'vscode'|null }], prefs }`. Written atomically (temp file + rename).
  Titles and activity are not stored; they come from the index.
- `server/` serve-web data dir, `token` (serve-web connection token), `hub.json` (helper channel
  `{ port, token }`, deleted on exit). All files user-only.

### Session index (read-only)

- Reads `.jsonl` files of sessions in `state.json`, plus a full scan when the Attach or workspace picker
  opens. Per file, head and tail only (files reach 50 MB): `cwd`, first `entrypoint`, last `aiTitle`,
  last `timestamp` / mtime, `lastPrompt` as fallback title.
- Reads `~\.claude\sessions\*.json` for which chats are running, busy or idle, and in which process.
- Watches both folders to refresh.

### serve-web lifecycle

- Spawn `<VS Code>\bin\code-tunnel.exe serve-web --host 127.0.0.1 --port <port>
  --connection-token-file <abs> --server-data-dir <abs> --accept-server-license-terms
  --disable-telemetry` directly (`shell: false`, never a command string). `<port>`: picked free once,
  saved in `state.json`, reused; pick a new one only if it's taken.
- Environment: rebuilt from the user's registry environment (HKLM + HKCU `Environment`, plus
  `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `SystemRoot`, …), like a fresh logon process — not the hub's
  own inherited environment. Same for every `code`/`Code.exe` the hub starts.
- `--accept-server-license-terms`: the user accepts the VS Code Server licence once in a first-run dialog.
- First run (and after each VS Code update) downloads the server build (~1 min); show progress. The
  server's `bin` path moves with the VS Code commit (`~\.vscode\cli\serve-web\<commit>\`); look it up.
- Token: 32 random bytes, regenerated each start. Redact `tkn=` in anything logged.
- Exit: if any hub chat is busy (registry), warn first. Then ask the server to stop, wait briefly, and only
  then kill the process tree.

### Embedded VS Code setup (idempotent, on every start)

- **Machine settings** (`server/data/Machine/settings.json`): activity bar hidden, status bar hidden,
  layout control off, breadcrumbs off, command center off, secondary side bar hidden,
  `chat.disableAIFeatures: true`, `claudeCode.preferredLocation: panel`, `claudeCode.hideOnboarding: true`,
  `workbench.editor.showTabs: single` (so a diff or file opened from the chat can be closed to get back;
  revisit after testing diffs).
- **User settings** seeded into IndexedDB: `extensions.autoUpdate: "off"`,
  `extensions.autoCheckUpdates: false`, `workbench.startupEditor: "none"`. Workspace trust stays **on**:
  VS Code asks once per folder, as normal.
- On window start the helper closes the side bar and panel and any Claude tabs the hub didn't ask for
  (restored ones).
- Claude extension: ensure installed via the server's `code-server.cmd --extensions-dir …
  --install-extension anthropic.claude-code` (spawned without a shell string), then patch.

### Claude extension patch and updates (hub copy only)

- Two regex replacements in `extension.js`:
  `isSpeechToTextEnabled(){if(<x>.env.remoteName||this.isConfined())return!1;` → drop the remoteName
  test; `includePartialMessages:!<x>.env.remoteName` → `includePartialMessages:!0`.
- Keep `extension.js.orig`. Re-check on every start and whenever a new `anthropic.claude-code-*` folder
  appears.
- Updates (user's choice: keep the last patchable version): on start the hub checks for a newer version,
  installs it into a temporary extensions dir, test-patches it, and swaps it in only if both patterns
  apply. Otherwise it keeps the current version and shows "Claude extension X.Y.Z available but can't be
  patched yet". Swapping needs the embedded windows' extension hosts restarted, so it happens at hub
  start, or later only when no hub chat is busy and the user agrees.
- Never patch the user's normal VS Code (dictation and streaming already work there).

### Views (right pane)

- One `WebContentsView` per workspace, created on first use and kept alive.
  URL: `http://127.0.0.1:<port>/?tkn=<token>&folder=/<c:/path>`.
- Partition `persist:agent-hub`; `sandbox`, `contextIsolation`, no `nodeIntegration`, no preload.
- Navigation: top level only to the server origin with that view's folder; subframes from the server
  origin and `https://*.vscode-cdn.net`. `window.open` / navigation to the server origin for another folder
  (extension "open folder", "new window") → handled inside the hub (switch/create that workspace's view),
  never the system browser. Other http(s) → `shell.openExternal`. Everything else denied. Downloads →
  explicit save dialog.
- Permissions decided by the **requesting frame's** origin: clipboard write allowed for the server origin
  and `*.vscode-cdn.net` (the chat copies from there); clipboard read only for the server origin
  (verify paste in the chat works with that); everything else denied (mic isn't needed in the renderer).

### Helper channel

- Hub: WebSocket server on `127.0.0.1:<random>`; writes `{ port, token }` (32 random bytes, per start)
  to `hub.json`; deletes it on exit.
- Hardening: reject upgrades that carry an `Origin` header (helpers run in Node and send none); mutual
  auth — the helper sends a nonce, the hub answers `HMAC(token, nonce)`, the helper then sends
  `hello { HMAC(token, hubNonce), kind, folder, windowId }`; constant-time compares; close sockets
  without a valid `hello` within 2 s; small `maxPayload`. The hub never spawns processes or opens paths
  from helper-supplied data, and helpers validate `sessionId` as a UUID.
- `kind` = embedded when `vscode.env.remoteName` is `127.0.0.1:<hub port>`, else native.
  Native helper without a running hub: idle, retries with back-off, no UI.
- Commands hub → helper: `open { sessionId }` (calls `claude-vscode.editor.open(sessionId, undefined,
  undefined, undefined, undefined, {programmatic: 'pin-to-panel'})`), `new {}`, `closeActive {}`
  (closes the active Claude tab), `closeUnknown { keep: sessionId[] }`, `listTabs`.
  Helper → hub events: `tabsChanged`.
- Closing a specific chat: `open(sessionId)` (focuses its tab) then `closeActive`. This avoids relying on
  tab labels.

### Flows

- **Select session**: if the registry shows it running in a process outside the hub's server tree (normal
  VS Code or CLI), say "open in VS Code / a terminal" and offer to bring it here (close it there via the
  native helper when it's VS Code; for the CLI, just warn). Else show (or create) the workspace view →
  wait for its helper `hello` → `open(sessionId)`. Other chats in that view keep running.
- **New session**: workspace picker → view → `new`. ID capture: a new registry file whose `pid` is a
  `claude.exe` inside the hub's server process tree and whose `cwd` is that workspace binds to the pending
  item (verify the registry entry for extension-launched chats; fallback: the first new `claude-vscode`
  `.jsonl` in that workspace after the request). Chats started with the extension's own "New session"
  button inside the hub are captured the same way; chats started in normal VS Code are not (different
  process tree).
- **Attach**: picker → add to `state.json` (`origin: attached`) → appears under its workspace.
- **Archive / Unarchive / Detach**: `state.json` only. Archive doesn't stop a running chat.
- **Open in VS Code**: check the normal VS Code has the Claude extension and our helper
  (`--list-extensions`); offer to install what's missing (with consent). Then: embedded `open(id)` +
  `closeActive` → `code <folder>` (no shell, clean env) → wait for the native helper `hello` with that
  folder (~30 s) → native `open(id)` → `openIn: 'vscode'` saved. Fallback if no native helper connects:
  the `vscode://` link plus a toast "If it didn't open, pick it from Claude's session history".
- **Back to the hub**: selecting a chat with `openIn: 'vscode'` (or found running there) asks that native
  helper to close it (`open` + `closeActive`), then opens it embedded.
- **Chat from another org**: nothing special (user's choice); it runs under the current login.

### Left panel

Plain HTML/TS (no framework). Header: New session, Attach. Groups: workspaces (name = folder name,
tooltip = path), sessions sorted by last activity, each with title, relative time, busy dot
(from the registry). Bottom group: Archived (collapsed). Context menu as in Goals.

## Decided by the user

- Approach A (Electron + serve-web) — after spikes.
- List contains only hub-created and attached chats; Attach button; no history pre-fill.
- Personal tool first.
- Dictation: patch the hub's copy of the Claude extension (option 2).
- Open in VS Code: helper extension in both VS Codes (option 1).
- Extension updates that can't be patched: keep the last patchable version.
- Accounts/orgs: the hub ignores them; chats run under whatever the CLI is signed in to.
- Cheaper models (Sonnet) are fine for implementation work.

## Calls made in this document (check these)

- Working name "Agent Hub" (matches the repo); MindStack Agents naming deferred with public release.
- Added **Detach**. Dropped the handoff's org badge (the hub shouldn't care about the account).
- Patch also restores **live streaming**.
- Chats keep running in the background when you switch (you run several at once today).
- Workspace trust stays on in the hub (VS Code asks once per folder) — reviewer: turning it off lets a
  cloned repo's settings/tasks run programs without a prompt.
- Fixed serve-web port; tabs shown as `single` instead of hidden.
- New-chat ID from Claude's live registry, matched to the hub's process tree.
- "Back to the hub" closes the chat in normal VS Code first; chats running in the CLI get a warning.
- Views stay alive with no limit (≈280 MB per workspace view + ≈250 MB per running chat).
- VS Code Server licence accepted by the user in a first-run dialog.

## Left to the builder

- Electron/TypeScript project setup and build tooling; WebSocket library (`ws` in the hub; Node's
  global `WebSocket` or `ws` in the helper).
- Left-panel rendering and IPC (contextBridge).
- Head/tail sizes for `.jsonl`, watcher debouncing, back-off timings.
- How to seed IndexedDB (before first boot vs first load + reload).
- Packaging the helper `.vsix` at build time.

## Still to verify during the build

- Copy/paste (with the per-frame clipboard rule), diff views with `showTabs: single`, actual dictation.
- Registry entries for chats launched by the extension in serve-web (`pid`, `entrypoint`).
- Sending in a chat from the other org under the current login (expected to just work).
- Handover with the helper in the user's normal VS Code.
- WebSocket upgrade to serve-web without the token is refused.
- `chat.disableAIFeatures` keeps VS Code's agent host/Copilot runtime from starting in serve-web.
