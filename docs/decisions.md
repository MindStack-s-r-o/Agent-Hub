# MindStack Agent Hub — decisions

The decisions behind how the hub works today, each with its reason and its cost. "Owner" decisions were made by the owner;
"build" decisions were made while building and can be revisited. Numbers are stable ids that code and docs cite. A missing
number is a decision that no longer applies (it is in git history).

## Product

### D1. Show each agent's real extension, never a custom chat UI — owner
The real extension of each agent: Anthropic's Claude Code and OpenAI's Codex (`openai.chatgpt`, D42). The reasons and the
rejected options below apply to both.
**Why:** the Agents window's problems (unreliable thinking/output, missing commands and settings, misread
`.claude` folders, sessions out of sync) all come from being a separate chat UI. Any re-implementation
would drift the same way.
**Rejected:** a custom chat UI on the Agent SDK (endless catch-up; exposed to SDK billing changes);
hosting the extension's webview outside VS Code (needs its private host code; licence is "All rights
reserved"); native VS Code windows docked beside the hub via Win32 (focus, DPI, moving and minimising are fragile); a VS
Code fork; the hub as a VS Code extension; the Claude Desktop app (filters by org, no VS Code option).

### D3. The list holds only hub-owned chats — owner
Chats started in the hub plus chats you **Attach** from a picker over all existing chats, Claude's and Codex's (a Codex
chat from its editor extension or the CLI; not sub-agent, exec, MCP or custom threads, and not one that ran with full
access, which only opens through Codex's Recent chats and asks first, D47). No automatic history import. Detach removes a
chat from the hub without touching the chat.

### D4. Account-agnostic — owner
The hub ignores which account/org is logged in; every chat runs under whatever the Claude CLI is signed
in to. No org badges, filters or warnings. A Codex chat runs under whatever the Codex home (`CODEX_HOME`, else `~\.codex`)
is signed in to; signing in happens only inside the Codex chat (its sign-in link opens in the system browser, D16), and the hub reads nothing about the account.

### D5. Chats keep running when you switch — build
Like tabs in VS Code. Cost: memory, about 250 MB per running Claude chat. Codex chats share one `codex.exe` per window
(one `codex app-server` serves every chat), so a Codex chat costs far less after the first: measured on Windows, a hub with
Codex never used has the extension host at about 75 MB; one Codex chat brings the host to about 150 MB plus `codex.exe` at
about 100 MB; five chats, about 190 MB and 110 MB (working sets).

## Architecture

### D7. Patch the hub's copy of each agent's extension — owner
The embedded editor counts as a "remote" window (`vscode.env.remoteName` is set), so the extension turns off **dictation**
(hides the mic) and **live streaming** (replies appear only when finished). The microphone itself works from the server's
Node process. Two small replacements restore both. Only the hub's copy is patched, never your normal VS Code; the original
is kept as `extension.js.orig`. The patches are applied at build time (D22). The same goes for the Codex extension:
its manifest, a few splices in its `out/extension.js` and a style in its webview page (lockdown.md section 7). **Rejected:**
Win+H only (Windows' own dictation, a different engine).

### D10. Never write to `~\.claude` or the Codex home — build
The hub keeps its own state in `%APPDATA%\Agent Hub\state.json`; Claude's files are read only (head and
tail of each session file; the live registry `~\.claude\sessions\<pid>.json`). The same holds for the Codex home
(`CODEX_HOME`, else `~\.codex`): the hub reads only rollouts (`sessions\`, and `archived_sessions\` for a chat it already
holds) and `session_index.jsonl`, always read-only; it never opens `state_5.sqlite` or another database, `auth.json`,
`config.toml` or `history.jsonl`. A writer lock (`thread-writer-locks\<id>.lock`) is never taken, created, written, deleted or renamed; read once to tell held from stale (D44). Codex itself writes its home (its sign-in and trust entries, its sandbox setup);
that is Codex's own doing, not the hub's.

### D11. Identify new chats via Claude's live registry — build
`claude-vscode.editor.open` returns no session ID. The hub binds a new chat by matching registry entries
whose process is inside the hub's own editor-server process tree and whose folder matches. This also keeps
chats started in your normal VS Code out of the hub's list. A session-file scan is a throttled fallback. Both bind only
Claude's pending chats: a new chat of another agent is never bound to a Claude chat in its folder (a Codex chat binds
through D43, with no transcript fallback). Both also bind only
chats of Claude's extension (entrypoint `claude-vscode`, which the extension sets for every chat it starts): a `claude`
(`cli`), `claude -p` (`sdk-cli`) or Agent SDK script run in a hub terminal is never taken as a chat; Quit and Reload
count it through its terminal (D40).

### D12. Fixed editor port — build
The extension keys saved state by `remoteName` (which includes the port) and browser storage is
per-origin, so a new port each start would reset both. The port is picked once and saved.

### D21. One embedded window for all chats, from a bundled VSCodium — owner
The hub creates one `WebContentsView` loaded as an empty window (`<origin>/?tkn=<token>&ew=true`) and every
chat of either agent runs in it, each in its own folder (D23): one extension host instead of one per folder (≈280 MB and
2–13 s saved per extra folder; switching chats boots nothing). The editor is the VSCodium `reh-web` server (own
`node.exe`) plus the Claude and Codex extensions, all from the pins in `vendor.json` (D22); nothing is downloaded, installed or
patched at run time, and VS Code need not be installed. The hub closes a chat on request: Stop closes the chat's own panel, found by its
id through the patched extension (`close`), which ends its `claude.exe`. Stop of a Codex chat ends no process (one `codex app-server` serves every Codex chat): the
helper closes its tab,
found by its document URI or its `/local/<id>`, then drops the thread through Codex's own `discardConversationFromCache`, which
interrupts a running turn, unsubscribes the thread and evicts Codex's cached copy, so reopening the chat resumes it (a bare
`thread/unsubscribe` left the cache saying "resumed", and the next send went to a thread the app-server had unloaded). A Codex
build without it falls back to `thread/unsubscribe`. Either way the helper first sends `turn/interrupt` for the turn it saw start:
Codex's discard interrupts only a turn its own cache still sees (and ignores a failed interrupt). The thread then stays loaded in the app-server for about 60 s (observed
on Windows) and keeps its writer lock, so a `codex resume` of it elsewhere fails until Codex reports it closed; closing a
Codex tab alone stops nothing. "Open it, then close the active tab" closed
another chat: the open resolves before the tab is revealed. Only when no panel is bound to the id does Stop still open the chat
and close the focused column's active Claude tab; Detach does the same first, and Quit and Reload Editor count every busy chat
in the hub editor, listed or not (a Codex chat counts when the helper's snapshot lists its thread as busy). The main frame may load only the empty-window URL (`ew=true`); any same-origin navigation
with `folder=`, `workspace=` or `payload=` is denied, so Claude's "open folder" flow can't turn it into a folder window.
Chat frames: D16. Browser storage is the partition `persist:agent-hub-codium`. The server data dir is
`%APPDATA%\Agent Hub\server`; the extensions run from the app's own `vendor\extensions` (D22).
**Rejected:** one window per folder (memory, start time); Microsoft's server downloaded at run time (not deterministic,
needs VS Code).

### D22. A version-locked bundle built at install time — owner
`vendor.json` pins the server archive and a list of extensions, Claude's and Codex's, both in every build
(URL + sha256, plus `key`, `version`, `dir` and `patcher`). `npm run vendor` downloads them from GitHub /
Open VSX, checks the hashes, extracts them, applies each extension's patches (Claude: D7 dictation and
streaming, folder hook, in-editor chat opening off, programmatic transcripts, from `scripts/patches.mjs`;
Codex: the manifest, from `scripts/patchesCodex.mjs`), strips `extensionsGallery` from the server's
`product.json`, builds the helper extension and writes `vendor/stamp.json`. `npm start` runs it first; it
does nothing when the stamp matches the pins, the helper build, the patch code and every patched file on disk, and
every extension's required files (`codex.exe` included) are there; a pin list without Claude's or Codex's fails. A
patch that doesn't fit **fails the build**, so an extension update shows up when you bump the pin, never at run time.
At run time the editor server runs the extensions where they are (`--extensions-dir` is the app's `vendor\extensions`:
`%LOCALAPPDATA%\Programs\agent-hub\resources\app\vendor\extensions` when installed, the repo's `vendor\extensions` in
development); nothing is copied (owner, 2026-12-13). The server writes its `extensions.json` there, which needs a
writable folder (the per-user install is, D36; seen on Linux, a Windows install still to check), and Claude's
extension keeps V8's compiled code (`extension.*.compiled`) beside its `extension.js`. An update replaces the whole
install folder (the hub's quit force-stops the server tree, D26, and the installer first stops any process still
running from the install folder), so neither file outlives a version. `afterPack.cjs` leaves them out of the package
when a dev run wrote them into the repo's `vendor/extensions`, and `checkPackage.mjs` fails a package that holds one.
A new stamp drops the editor's HTTP cache (the server sends its static files, the letterpress among them, with a
one-year max-age under a URL keyed by VSCodium's commit, which the vendor build does not change); the last stamp seen
is in the data folder's `vendor-stamp` (`%APPDATA%\Agent Hub`, or `%APPDATA%\Agent Hub Dev` for a dev build). Earlier
versions copied the extensions to `%APPDATA%\Agent Hub\server\extensions-<stamp>` (about 300 MB in released versions;
1.6 GB in builds with Codex); the hub deletes those copies after the editor has started, and retries a locked one at
the next start. The downloads grew from about 270 MB to about 720 MB.
Extension auto-update is off (seed settings), and Python is never needed.
**Rejected:** the stamped copy in `%APPDATA%` (about 1.6 GB with Codex, in the roaming profile, remade on every new stamp,
left behind by uninstall). It kept a leftover `claude.exe` from locking a folder an update replaces, but the server's own
`node.exe` already runs from the install folder and the installer stops both alike.
**Cost:** an extension folder put beside an `extensions.json` of another version (by hand; neither an update nor
`npm run vendor` leaves one) is marked obsolete and never loads until that file is deleted; `npm run vendor` fails while
a development hub runs from `vendor/`, as it already did for `vendor/server`. Codex's elevated
`codex-windows-sandbox-setup.exe` runs from the install folder too, and neither the hub nor the installer can stop
it (open-items.md). Observed (owner present): the elevated part runs for about a second and the long part (about 2.5 minutes,
read access on the profile) runs non-elevated under the hub's `codex.exe`, so the clash with an update is a narrow window.
**Bumping a pin:** edit `vendor.json`, `npm run vendor`, `npm test`, then the checks marked "on bump" in
[verification.md](verification.md) (a Codex bump also runs the Codex checks so marked). A bump usually means re-fitting `patches.mjs` or `patchesCodex.mjs` (the
folder patch uses minified names; the other patches anchor on text).

### D23. Each chat runs in its own folder in the one window — owner
The patched `setupPanel` asks the bridge (`globalThis.__agentHubCwd`, set by the helper extension) for the
chat's folder: the folder the hub opens it for, else the `cwd` in its transcript. With no answer the chat
gets the hub-owned empty `%APPDATA%\Agent Hub\no-folder` and the hub shows "Start new chats from the
hub's New session; this one has no project folder." It never falls back to the home folder (the
extension's own fallback). A Codex chat gets its folder differently: the extension's webview takes the cwd of the project the
host serves it, so the patched `registerAppHostSessionForWebview` serves each panel one local project whose root is the
folder the hub opened it for (`projectCatalog`, `workspaceRoots` and `applicationState` go through `__agentHubCodex.forPanel`).
Without that the webview refuses to send in the hub's empty window ("Please open a folder or workspace to continue"). A panel
the hub did not place gets the no-folder project and is reported as a stray; a thread resumed from the Codex home keeps its
stored cwd. Chats written by the SDK are listed too (the extension would otherwise list only
interactive transcripts and open them empty). Only an `sdk-ts` chat was verified to resume; `sdk-py`
and `sdk-cli` are unverified, and Attach hides `sdk-cli` chats (`ipcInput.ts`) until one is.

### D24. No way to open or start a chat inside the editor — owner
The hub opens chats; a chat opened from inside the window would lack a folder (D23) or be unknown to the
hub. Switched off in the pinned extension at build time: the "New session" button
(CSS; "Session history" is shown again, D46), both "Fork" items, the slash commands New session, Resume session and Open Claude in Terminal, the
worktree banner (its "Open worktree" asks for a new editor window, which the hub blocks; Open in VS Code opens the
chat's worktree, D34), the
sidebar, secondary sidebar and Sessions views, the editor-title buttons, the keybindings that open or start a chat (Alt+K,
new conversation, reopen), the walkthroughs, and the palette entries; the handler for `new_conversation_tab`
does nothing; `open_in_editor` with a chat hands that chat to the hub, and without one does nothing (D46). "Rewind code to
here" and `/clear` stay. A panel that still appears
without the hub asking is reported (`strayPanel`).
Codex's in-editor ways to start a chat are off the same way: its sidebar and secondary sidebar, native chat-session view,
Ctrl+N and every `chatgpt.*` command (manifest and command filter), the webview's New chat control (CSS), and its requests
to run an editor command, to open a thread in a new tab and to restart its app-server (which would reload the whole
editor), which the patched `handleMessage` asks the helper about first. Exception, D47: Codex's Recent chats menu and
Branch in new chat stay, and open through the hub.

### D46. Session history in the chat; the hub follows panel switches — owner
Amends D24: the chat's **Session history** button is visible again (`/resume` stays dropped, New session stays hidden).
Its Cloud tab resumes a claude.ai cloud session into the chat's panel (the extension saves a local copy and shows it),
and its Local tab switches the panel to another chat of the same folder. A patched `setupPanel` report callback tells the
hub which chat each panel now shows and which it left (`__agentHubPanelSession`; UUID ids only: a cloud chat keyed
`remote:<id>` inside the extension is skipped, so the next report carries the last real chat as the one left). **One live
chat per panel:** the hub moves the screen to the new chat when the panel on screen switched, and the chat left behind is
marked *left* (in memory): it ends once idle (the webview's own `endIdleProcess`, retried while the host still sees it
busy; a draft in its prompt box keeps it alive), gets no "Needs you" mark and is not reopened by restore or Reload. Stop,
Archive and Detach of a left chat end only that chat (`__agentHubEndChat`, which refuses the chat the panel shows now),
with the same "Stopping…" mark and confirm as any Stop; of the chat on screen they close the panel, which ends the left
chats in it too, and the confirm names a working one. Selecting a left chat in the list switches its panel back; when the
extension refuses (that chat's turn still runs), it opens a "held elsewhere" panel: the hub closes that panel, opens the
chat the panel now shows (bringing its panel forward) and says "That chat is still finishing its turn in its panel.
Select it again when it is done." A chat open in another panel that is picked from history (`open_in_editor` with its
id) is selected in the hub (`__agentHubOpenChat`); `open_in_editor` without one does nothing. The "Different repository"
dialog's Open folder (`open_folder`, `open_folder_in_new_window`) answers "nothing opened". `/clear`, Clear session and
New session keep working: `cleared()` still hands the terminal over when the same process gets a new id, and a pending
New session row still binds an unknown chat picked from history through capture ("show it when it arrives" is only the
fallback). A detached chat picked from history comes back into the hub.
**Why:** the owner wants to resume cloud sessions inside the hub, and the extension offers that only in its Session
history list; a pick there switches the panel in place, which the hub did not notice.
**Rejected:** several live chats per panel (the hub would need a panel-to-chats model, and Stop, terminals, attention and
restore would all be reworked, for the gain of a chat working unseen); inferring the switch from the process registry
(a new process in the same folder looks like a New session and names no panel).
**Cost:** patches into extension internals (minified names, `panelComms`, `panelLastReportedSession`, the webview's
session effect); a pin bump may need them re-fitted, and the build fails when an anchor no longer matches. A cloud
session with a branch runs `git checkout` in the chat's folder, which other hub chats in that folder share. A cancelled
teleport can leave a local copy on disk. Not run in the app yet: verification.md checks 34 to 41.

### D25. "Open Folder in VS Code" only opens the folder; VS Code is optional — owner
The menu item runs `code <folder>` (no shell, clean environment) and does nothing else: no extension of
ours in your VS Code, nothing closed in the hub, no chat opened there. VS Code is looked up per user, system
wide and as `code.cmd` on PATH; when absent the item is hidden and the hub starts normally. Handover rules:
D17. File links in a chat also use VS Code: D31. A chat in a git worktree opens that worktree instead: D34.

### D26. Editor server process — build
Loopback and token as D13. The server and, through it, the extension host get the hub's registry-built
environment minus `VSCODE_*`, `ELECTRON_*`, `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_CODE_SSE_PORT`
(markers of a parent session can leak in from the shell that launched the hub; the base env is already rebuilt from the
registry, so only a variable you set yourself could be lost). Also dropped: `SHELL` (the Codex extension's remote window probes it and may then move `CODEX_HOME`) and the session
markers of a parent Codex (`CODEX_THREAD_ID`, `CODEX_SESSION_ID`, `CODEX_TOOL_CALL_ID`, `CODEX_PERMISSION_PROFILE`,
`CODEX_SANDBOX*`, `CODEX_CI`, `CODEX_VERSION`, `CODEX_INTERNAL_ORIGINATOR_OVERRIDE`, `CODEX_APPLY_PATCH_*`); `CODEX_HOME`, `OPENAI_*` and
the proxy variables are the user's configuration and stay. `NODE_*` and the other `CLAUDE_CODE_*` variables
(`NODE_EXTRA_CA_CERTS` behind a TLS-inspecting proxy, `CLAUDE_CODE_GIT_BASH_PATH`, Bedrock/Vertex switches) are kept; the
bridge's connection details (port, token) and the no-folder path travel in that environment, not in a file. It runs
with `--reconnection-grace-time 300` (default 3 h) so a closed window leaves no zombie host. It is always
force-stopped with `taskkill /T /F` (a plain stop is refused by the windowless `node.exe`), so Claude's
`~\.claude\ide\*.lock` files accumulate; D10 holds, the hub leaves them. They are harmless and can be
deleted by hand while the hub is closed. If the hub dies without its quit path (a crash, a force kill), Windows still ends
the server and every Claude process under it: libuv puts each non-detached child in a kill-on-close job object
(`test/e2e/crash.test.ts` guards this).

### D27. One bridge connection, newest wins; seed view shut out — build
Settings are seeded through a hidden view that loads the workbench once and writes the user settings into
IndexedDB; its websockets are cancelled so it never gets an extension host, and the bridge channel is
armed only when the real view loads. One bridge connection at a time, the newest wins; a replacing hello
means the editor reloaded and the hub re-opens the chat that was showing (after View > Reload Editor: every chat that was
running, the shown one last). Handshake: D15.

### D28. The app calls itself MindStack Agent Hub — owner
The display name is "MindStack Agent Hub": window title, dialogs, messages, the folder-patch error, the helper's display
name, the docs. Kept on purpose, so nothing moves or breaks: the data folder `%APPDATA%\Agent Hub` (and `no-folder` under
it), `HUB_DATA_DIR`, the package and extension ids (`agent-hub`, `mindstack.agent-hub-helper`), the partition
`persist:agent-hub-codium`, the `AGENT_HUB_*` variables, the `agent-hub/v2/...` handshake strings and the `__agentHubCwd`
hook. No `productName` or `app.setName` (Electron's own paths would move).

### D29. The editor boots at start, hidden — build
A view created on the first chat click made that click wait for the seed, the workbench, the extension host and the
helper's hello: about 6 s, and about 26 s on the first start after a bundle update. Now `start()` calls `views.show()` once
the list is up; the view stays hidden until the first open. A click 10 s after start shows the chat in 1.5-1.7 s. A click
before the editor is up shows "Starting the editor…" until the helper connects. Cost: the extension host runs even in a
session where no chat is opened. `backgroundThrottling` stays on for the hidden view: turning it off made no measurable
difference.

## Security

### D13. The editor server on loopback with a token — build
The editor server gives code execution as you to anyone who reaches it: 127.0.0.1 only, a fresh 32-byte token each start,
passed as a token file, never logged (`tkn=` is redacted).

### D14. Child processes: no shell, clean environment — build
Every process is spawned without a shell (folder names with `&`, `%`, `^` can't inject commands) and with
an environment rebuilt from the Windows registry, not the hub's own (otherwise Claude session variables like `CLAUDECODE`
and `ELECTRON_RUN_AS_NODE` are inherited). Values starting with `-` are refused as CLI arguments.

### D15. Authenticated helper channel — build
WebSocket on 127.0.0.1; upgrades carrying an `Origin` header are rejected (blocks web pages in your
browser); both sides prove they hold the token with HMACs over fresh nonces, **domain-separated** so the
hub's reply can't be reflected back as a hello; the helper uses the `ws` library, which sends no Origin header. Session IDs
are validated as UUIDs on both sides, and so are a Codex chat's `pendingId`, `replaces` and every id in the helper's
snapshot. `open`, `new` and `close` carry the chat's agent: the hub sends only one it can open, and the helper refuses a
missing or unknown one. What the helper reports about Codex is checked in the hub before use: the agents' status list in
the hello and in `agentStatus` (known agent, known state, short strings), `agentLive` (at most 256 threads with a UUID,
a drive-path folder and a known status; pending ids UUIDs) and `chatStarted` (UUIDs, a drive-path folder); anything
malformed kills the socket. The domain strings are `agent-hub/v2/…` (unchanged: the hub and the helper ship together), so a bridge left in your normal VS Code by
an old version fails the handshake.

### D16. View navigation and permissions — build
Views load only the server origin; chat iframes only from `https://<label>.vscode-cdn.net`, and the hub
answers those itself: on the editor partition (`persist:agent-hub-codium`), `session.protocol.handle('https')`
serves `…/webview/browser/pre/<name>.html|js` from the vendored server's own `out\…\pre\` folder (the CDN's
copy has a different service-worker version than VSCodium and leaves chats blank), 404s every other
vscode-cdn path and passes other https requests on through the partition session's own `fetch` (never `net.fetch`: that is
the default session). No `webRequest` rule may cancel vscode-cdn requests before that handler. Folder values
in URLs must be plain drive paths (a crafted link in chat output could otherwise feed junk to the hub);
external http(s) links open in your browser; clipboard read only for the server origin. Seeding the
embedded user settings never overwrites settings it can't parse (JSONC with comments).

### D19. Workspace trust off in the embedded editor — build
With trust on, every folder opened in Restricted Mode, which disables Claude (it has no untrusted-workspace support), and
the hidden status bar gave no sign of it. VS Code has no setting to pre-trust folders, and an extension can't grant trust,
so the choice was a trust click per folder or trust off. Trust is off (`security.workspace.trust.enabled: false`, written
through the seed view, D27, re-applied each start). Accepted cost: a folder's `.vscode` settings/tasks can run programs when
the hub opens it. Why that's acceptable: the hub only opens folders you picked (your recent Claude
workspaces or Browse), Claude runs commands as you in them anyway, and Claude's own trust prompt stays.
`task.allowAutomaticTasks: "off"` closes the most direct path (a repo's `runOn: folderOpen` tasks).
**Rejected:** declaring untrusted support in Claude's manifest (a third patch site that every update can break).

## Never open in two places

### D17. Handover rules — build
Two Claude processes appending to one session file is the failure to avoid. The hub can't close a chat in your VS Code
(D25), so it refuses instead:
- Selecting a chat the live registry shows in another editor (`entrypoint: claude-vscode`, process outside
  the hub's server tree) does **not** open it: "This chat is open elsewhere. Close it there, then select
  it again." (The registry cannot tell VS Code from Cursor, VSCodium or a second hub, so the text names no app.)
- A chat running outside an editor (a terminal, the SDK) gets a warning instead and still opens: "This chat is also
  running elsewhere; opening it here too may conflict." (It can't be closed remotely.)
- Registry entries whose process is gone are ignored, otherwise a stale entry would make the chat
  unselectable for good.
- The opposite order (open in the hub first, then elsewhere) is only noticed afterwards: one message,
  "This chat is open both here and elsewhere. Close it in one of them to avoid conflicting edits.", repeated only after
  the chat has stopped being open in both.
- Accepted risk: "Open Folder in VS Code" closes nothing, so resuming the same chat there while the hub still
  shows it gives two writers; the hub only warns.
- Opening a chat and starting a new one both drive the one editor window, so they queue in click order;
  archive and detach queue per folder.
- Codex chats follow the same two texts with other signals: D44.

## Look and controls

### D30. One look, no editor controls — owner
The embedded VSCodium is only the surface the chat lives on, so it gets one look and no controls. **Look:** the editor is
pinned to Dark+ and Light+ (machine settings). The hub's own views do not pick their own colors: `scripts/build.mjs`
copies the tokens they use from those two theme files into `theme.css` and fails the build if one is missing, so a bundle
update can't drop a color silently. Dark+ and Light+ leave most of those colors to VS Code's color registry, so
`scripts/theme.mjs` carries the registry defaults (read once from the bundle) as fallbacks; they do not refresh on a bundle
update. View > Theme (System / Light / Dark) sets Electron's `nativeTheme.themeSource`; that drives `prefers-color-scheme`
in every view, so the editor, the hub's views and the window background follow live, and the choice is saved in
`state.json`. **Lockdown:** three layers (hidden chrome, a key allow list, and VS Code's own `commands.filters` setting that
refuses listed command ids from every route). The palette could disable or uninstall the hub's extensions and leave the
hub on "Starting the editor…", so the controls are removed instead of self-healing that. **Reload Editor** (View menu)
replaces the palette's reload; like Quit, it first asks if any chat is busy, because a reload ends every `claude.exe` and the one `codex.exe`.
The Codex extension is locked down the same way (lockdown.md sections 3 and 7: every `chatgpt.*` command filtered, `chatgpt.openOnStartup` pinned off,
the sign-in modal's Configure Trusted Domains filtered). Accepted costs: Claude's settings buttons do nothing; Claude's auto-mode setup still opens a terminal through the API; the
command filter lives in the best-effort seed, so one run after a failed first seed has no filter. Everything that is off,
with where it lives and how to get it back, is in [lockdown.md](lockdown.md).

### D32. The window copies the VS Code Agents window — owner
The owner wants the whole window to feel like the VS Code Agents window (not the plain editor) and every click to show
that it is being worked on. **Rejected:** restyling only a left panel (pickers and messages stay inside 300 px, no top
bar); putting the list inside the embedded editor as a side view of our helper (undoes D21 and D30, and the list would
appear only after the editor boots).
- The window is frameless with Windows' own caption buttons (`titleBarOverlay`, coloured from the theme). One chrome
  view covers the window and draws the top bar, the hub's own File / View / Help menu bar, the sessions sidebar and the
  MindStack mark (or "Starting the editor…") behind the panel. The editor view is the panel: 36 px from the top, 8 px
  from the right and bottom, 8 px after the 300 px sidebar, rounded by 8 px (`src/main/layout.ts`).
- A third, transparent overlay view holds menus, the New Session dialog (D41), the Attach Existing Chats picker and messages. It is
  hidden unless one is showing and is re-added on top each time it opens, because the editor view is created later.
  Its IPC is minimal: main builds each menu and takes back only the index picked, and folder and session ids from the
  pickers are checked again in main.
- Electron's application menu is removed (`Menu.setApplicationMenu(null)`): its shortcuts (reload, close window) would
  act on the hub's own views. Ctrl+N, Ctrl+= / - / 0, Ctrl+Shift+I and Alt+F / V / H are handled by the hub in every view,
  before the editor's allow list (lockdown.md section 4). Zoom applies to the whole window and is saved in `prefs`.
- Sessions are always grouped by folder, with a collapsed Archived group at the end. Row actions come from one list that
  drives the hover buttons, the right-click menu and the keys, so they cannot drift. The menu lists every action
  available for the row, even ones reachable another way (menus are the keyboard and screen-reader path).
- Progress shows where the user looks (the clicked row, a line under the Sessions header or under the top bar, the panel
  area). Errors and notices are messages at the bottom right with the button that fixes them, and never take keyboard
  focus, so a message cannot interrupt typing in the chat. Every progress ends when its own IPC call settles.
- There is no Edit menu: copy and paste in text fields do not depend on it on Windows.
Costs: three views to keep in step with zoom and the theme; the overlay must be kept from covering the editor by
accident; no activity bar, status bar, search, sidebar toggle or message history.

## Chat states and lifecycle

### D35. Each row shows one state, derived from each agent's live source and transcripts — owner
Highest priority wins. A Claude chat's live source is its registry entry, a Codex chat's the helper's snapshot of the threads
loaded in the hub's app-server (D43); the transcript is Claude's `.jsonl` or Codex's rollout.

| State | Shown when | Ends when |
|---|---|---|
| Working | the chat's registry status is `busy` (background subagents included); Codex: the thread is `active` | the status changes |
| Needs you | the registry status is `waiting` (a dialog or question is open); Codex: `active` and waiting on an approval or on the user's input | the user answers |
| Error | the chat's last user/assistant transcript record is an API error (`isApiErrorMessage: true`); Codex: the thread is in `systemError` (it stays so until its next turn), or its rollout's last turn ended in an error | a newer record replaces it, or the next turn starts |
| Needs you | **attention flag**: the chat stopped working while unseen, or was cut off by a hub quit | the user views the chat |
| Idle | the hub's editor has a live process for the chat; Codex: its thread is loaded and idle | — |
| Stopped | no live process in the hub's editor; Codex: the thread is not in the snapshot (not loaded, stopped, or no helper connected) | — |

"Unseen" means not the chat on screen, or the hub window not focused. Viewing means selecting the chat, or focusing the
window while it is on screen. `state.json` keeps per chat `open`, `working` and `attention`, plus `lastShown`. On start the
hub reopens every chat that was open, one at a time, the last shown one last, and flags the ones that were working (this
covers a crash too). Stopping or detaching a chat from the hub sets no flag. Chats running outside the hub show only Error
or Stopped. **Rejected:** Claude Code hooks (they need entries in the user's Claude settings, which D10 rules out, and
only repeat the registry). Known gap: a busy → idle → busy flip inside one refresh is not seen, so no flag is set.

### D33. Archive stops a running chat — owner
Archive either just moves a chat down or stops its Claude first and then moves it. A chat not running in the hub moves into
Archived at once. A running chat is stopped through the same path as Stop (`Hub.close`); a working chat asks first ("This
chat is still working. Archiving stops it.", Archive / Cancel) and its row says "Stopping…" until the stop settles. If it
was on screen, nothing is on screen afterwards. Archive never opens a chat. Archived rows are therefore always stopped, so
their only hover button is Unarchive, and Unarchive only moves the row back (a click on an archived row unarchives and
opens it). "Archive Stopped Sessions" on a folder archives only stopped chats, so it never stops anything. Detach takes
the chat out of the hub altogether and the chat stays on disk; the Delete key asks first because it can stop a live chat.

## VS Code and file links

### D31. File links in a chat open in desktop VS Code — owner
In the embedded editor a file link opened as a split beside the chat that the hub cannot close (tabs and title buttons are
hidden, D30). The patched `open_file` request hands the resolved path to the hub through the helper, and the hub runs
`code <chat folder> -g <file>:<line>`: VS Code reuses the window showing that folder or opens one. The hub accepts only a
folder one of its chats (pending included) is in, and only an existing file on a drive path, with no other `:` and not a
`.code-workspace`. VS Code missing: a warning, never the split. For Claude, only `open_file` changes; settings, memory files, plans and
diffs still open in the embedded editor, beside every chat (editors belong to the window); View > Close Open Files closes
them all except a permission diff still waiting for an answer, since closing that one rejects the edit. Since D34 the
Claude request also carries the link as the chat page sent it and the panel's session, and links of a chat in a worktree
open there. Codex's per-panel `openIn` service sends the resolved file and optional line through the same helper, using
the chat's folder for the VS Code window. Codex's Reveal in Explorer action still uses the OS file manager.

### D34. A chat in a git worktree: Open in VS Code and file links follow it — owner
A chat can enter or leave a worktree whenever it wants (Claude Code's EnterWorktree / ExitWorktree), but "Open in VS
Code" and file links kept using the folder the chat was started in, and the extension resolved a relative link against
that folder, so a link to `src/a.ts` opened the main checkout's copy. The hub now reads the chat's current worktree, at
the moment of the click, from the newest `worktree-state` record in its transcript (tail only, up to 8 MB back).
- Open in VS Code opens that worktree, else the chat's folder.
- File links: the patched `open_file` passes the link as the chat page sent it (`openFile`'s untouched first parameter)
  and the panel's session id (only when the panel holds exactly one chat). A drive-absolute link opens exactly as
  written. A relative link from a chat in a worktree resolves in that worktree (its top, or for a chat started in a
  repository subfolder the same subfolder of it) and is refused when the file is not there: Claude writes links from
  where it works, so the main checkout's copy would be the wrong file. Rooted links without a drive (cloud paths) and
  links from a chat not in a worktree keep the extension's resolution. The window is the worktree the file lies in,
  else the chat's folder. The chat is the one the session id names, else the chat on screen.
- Which worktrees: any worktree git registered for the repository of the chat's folder, wherever it lies (worktrees
  outside the repository are common): `wt\.git` names `.git\worktrees\<name>`, whose `gitdir` names `wt\.git` back.
  That rules out removed worktrees, leftover folders, submodules and other repositories' worktrees. The path must be a
  drive path, checked before any disk access, so a UNC path in the transcript never reaches the network. This is not a
  security boundary (the agent can register a worktree anywhere), and needs none: the agent can start `code` on any
  folder itself. Not followed: worktrees git did not make (hook-based) and worktrees of nested repositories; those
  chats open their folder.
- Known limits: a relative link from a message written before the chat entered or after it left the worktree resolves
  against the current place; `/cd` moves a chat without a worktree record and is not followed; a chat the hub has not
  captured yet (pending) gets no worktree; a link written with the workspace root's name as its first segment is not
  stripped in a worktree.
Checked by four independent reviews (links, lifecycle, security, completeness) and a skeptic on 2026-12-05.

## Distribution and updates

### D36. A per-user NSIS installer, unsigned — owner
Replaces D2 (personal tool first): colleagues install the hub from one `.exe` on the repository's Releases page.
electron-builder builds an NSIS installer that installs for the current user into `%LOCALAPPDATA%\Programs\agent-hub`, with
no admin rights, so updates never need a UAC prompt. `asar` is off, because `vendor\server\node.exe` is started from the app
folder and Windows cannot run a program from inside an asar archive; every runtime path stays as in the source tree.
`vendor/` is copied into the package as-is by `scripts/afterPack.cjs`, except the files a dev run writes into
`vendor/extensions` (D22) (electron-builder's file filters drop `node_modules`, `*.d.ts` and test folders from every copy
it makes), and `scripts/checkPackage.mjs` fails the build if any vendor file is missing. The installer is not
code-signed: SmartScreen warns on the first install, and an update is trusted on HTTPS and the
SHA-512 in the release's `latest.yml` only, so whoever can publish a release in this repository can ship an update.
**Rejected:** MSIX (needs a certificate every machine trusts, and its container redirects AppData writes for the app and,
likely, the `claude.exe`, `node.exe` and VS Code it starts); a portable single exe (unpacks the ~3,900 vendor files to
`%TEMP%` on every start, and cannot update itself); a per-machine install (every update needs admin).
**Cost:** an installer of about 830 MB with Codex (828 MB measured for 0.1.11 with Codex; 323 MB before it, D42), a cached copy of the same size per user in
`%LOCALAPPDATA%\agent-hub-updater`, and the full app unpacked under `%TEMP%` during every install; no publisher check
until the builds are signed.

### D37. Updates work like VS Code's — owner
The packaged app checks GitHub Releases (electron-updater) right after the window opens, before any startup step that can
fail (so a release that breaks on one machine can still fetch its fix), and every 4 hours, and downloads by itself. Help
shows the version and one item that follows the updater: Check for Updates… → Checking for Updates… → Downloading Update… →
Restart to Update; a dot marks Help once an update is downloaded. Restart to Update runs the hub's own shutdown first (the
busy-chat warning, then the server tree is killed) and only then starts the installer with its progress window, which
restarts the hub; without a click the update installs silently at the next quit. A manual check answers in the message
bar; automatic checks show nothing. The updater logs to `update.log` in the data folder. The development build has no updater and keeps its data in
`%APPDATA%\Agent Hub Dev`, so it runs next to an installed hub. **Rejected:** Windows notifications (need app-id setup and
would repeat every 4 hours); an update setting like VS Code's `update.mode`.
Restart to Update shows the installer because a silent one ran for minutes with the old app already removed and the Start
menu shortcut broken, which looked like an uninstall (observed going from 0.1.2 to 0.1.3).
**Cost:** the install at the next quit shows no progress, and starting the hub during it can start a half-replaced install; a server
process that survives the shutdown would make the install fail to replace its files.

### D38. A merged version bump releases, after the tests pass — owner
The Tests workflow (build and every test on Windows) runs on each pull request and each push to `main`; GitHub-hosted
runners are free for this public repository. After a successful Tests run on `main`, the Release workflow takes the tested
commit and releases only if `package.json`'s version is `x.y.z` and higher than every `v*` tag. It packages the app and the
installer in one build (electron-builder writes the updater's `app-update.yml` only when it builds the installer, so not
with `--dir` or `--prepackaged`), checks the vendor files and that file, smoke-tests the packaged exe, and creates one **draft**
release with the installer, `latest.yml` and the `.blockmap` and its description (an install note plus GitHub's list of pull
requests merged since the previous release). A draft left by a failed run is replaced, keeping its description. The commit
is tagged `v<version>` last, so a failed run leaves no tag and the next one retries. electron-builder only builds: its own
upload creates two drafts at once (two publishers race, electron-builder 26.18), and editing a draft's description without
its tag resets the tag. A person publishes the draft as a full release, not a pre-release: installed hubs and the README's
download link see only the latest full release. Pull request titles are the changelog. **Rejected:** releasing on a pushed tag (one more manual step, and a tag could disagree
with `package.json`); a curated CHANGELOG file (work in every pull request, and stale when forgotten).
**Cost:** pre-release versions (`x.y.z-beta`) are refused; keep old releases, since an update downloads only the changed
parts by comparing with the previous release's `.blockmap`.

### D39. MIT licence; bundled parts keep theirs — owner
Agent Hub's own code is MIT (`LICENSE`, MindStack s.r.o.), and MindStack's CEO approved publishing the releases. The
installer also carries the VSCodium server (MIT), the patched Claude Code extension (Anthropic's terms) and the patched
Codex extension (D42), both from Open VSX, which keep their own licences; the README says so. The Codex extension is
under OpenAI's terms: its `LICENSE.md` says only "See https://openai.com/policies/row-terms-of-use." The programs it
bundles keep theirs: `codex.exe` and the helpers `codex-command-runner`, `codex-windows-sandbox-setup`,
`codex-code-mode-host` and `codex-voice-host` are built from openai/codex (commit 50c90d2e; Apache-2.0, with its NOTICE)
and `rg.exe` is ripgrep (MIT or the Unlicense). `codex-resources\voice` also ships GStreamer and GLib (LGPL-2.1), opus,
zlib, PCRE2, libffi and proxy-libintl, with their licence texts, and Microsoft's `vcruntime140.dll`; their terms still
need checking (OpenAI's own notice there says Microsoft's runtime terms alone do not grant redistribution).
**Not yet:** the Apache-2.0 licence and NOTICE of the Codex programs and ripgrep's licence inside the installer (no
notices file yet; open-items.md). The agent icons' path data comes
from lobe-icons (MIT, LobeHub): its notice is a `/*! */` comment in `agentIcon.ts`, which esbuild keeps in the shipped bundle; the Claude and OpenAI marks stay their owners'
trademarks (D41).

### D40. A terminal per chat — owner
Amends D30, which allowed no terminal you can open. The hub, only through the helper, opens one terminal per chat, in the
chat's folder or its worktree, and it shows only while its chat is on screen; the panel never lists or switches terminals.
The editor is kept to that by three things: machine settings (`terminal.integrated.tabs.enabled: false`,
`workbench.panel.defaultLocation: bottom`), the command filter, and CSS the hub injects into the editor page on every load
(`PANEL_CSS` in `src/main/views.ts`) that hides the terminal picker, the split and new-terminal buttons and the panel's view tabs.
- The filter still refuses every command that opens, picks, moves or kills another terminal, or shows another panel view
  (Output, Problems), and the ids that dock the panel elsewhere. `workbench.action.togglePanel` is allowed: it is the panel's
  × button, and it only shows or hides the panel. The terminal's own kill button stays too.
- Stop, Archive and Detach end the chat's terminal; `/clear` restarts it in the same place.
- The key filter is unchanged: the editor accepts the same keys as the chat. Ctrl+` is a hub shortcut, not an editor key.
- **Known and deferred:** every terminal inherits the server's environment, so it carries the helper's port and token. The
  owner moved that fix out of this feature (spec, "Helper token").

**Rejected:** an external terminal (`wt -d <folder>`: opens outside the hub and cannot follow the chat); a terminal of the hub's own (xterm.js and node-pty: a native module and a new view to redo what the editor has); full shell keys while the terminal has focus (loosens the key filter). **Cost:** the CSS selectors come from
the workbench's markup and break silently on a bundle bump (the manual checks cover it).
Spec: `docs/superpowers/specs/2026-12-07-chat-terminal-design.md`.

### D41. New Session is a dialog: a workspace and an agent, nothing agent-specific — owner
New Session (Ctrl+N, the sidebar button, File and the sidebar's right-click menu) and a folder's "+" (and its menu's
New Session in …) open one dialog in the overlay. It asks two things: the **workspace** (recent folders, filtered by
typing, or Browse…) and the **agent** (Claude Code or Codex; the card of one that cannot start is greyed and says why: "Starting…" until the
editor's helper has connected, "Could not start" with the reason as its tooltip, "Not in this build"; with none startable the
hint reads "No agent is ready: <reason>"). A folder's "+" opens it with
that folder selected and Start focused, so "+" then Enter starts at once; otherwise the folder of the chat on screen is
selected and the filter has the keyboard. Model, effort, permissions and modes such as ultracode are **not** in the
dialog: they differ per agent and the agent's own chat sets them.
- Every chat records its agent (`agent` in `state.json`, `HubSession`); chats saved before 0.1.11 are migrated to
  `claude`, archived ones too. The sidebar rows and the Attach list show it as an icon (`agentIcon.ts`: the
  vendors' own marks, Claude's for Claude and OpenAI's for Codex, as they name the products; plain glyphs drawn in the app
  were tried first and read as less clear), and Attach is one list
  over every agent the hub reads, newest first. Attach lists an agent only while it can be started; when one agent's chats
  cannot be read it says "Claude Code chats could not be read." or "Codex chats could not be read." and lists the other's,
  and when only some of Codex's rollouts were unreadable (a corrupt one, a compressed one over 32 MB) it says "Some older
  Codex chats could not be read.". The dialog's agent cards carry the same icon beside the name, not a second label.
- A chat's agent is kept as saved. One this version does not know (a newer hub's, or a hand edit) is never read as
  Claude: its row shows "Unknown agent" (a plain ring, greyed), selecting it only says the agent is not supported, restore
  skips it, it never shows the attention flag (the saved flag is kept for a later version), and the hub sends the
  helper no command for it; Archive and Detach still work. A saved Codex chat is refused the same way while Codex is
  missing ("Codex is not part of this build") or failed ("Codex could not start: <reason>", with no ": <reason>" when none is
  given). An id already saved under one agent is not added under another, and Attach adds nothing from a batch
  in which one id is. Every helper `open`, `new` and `close` names the chat's agent (D15). **Why:** before this, an
  unknown agent read as Claude, so a Codex id would have been handed to Claude's extension; what that shows is
  untested. **Cost:** a chat
  saved by a newer hub cannot be used in an older one, only archived or detached.
- Main checks the agent again (`startableAgent`, from the helper's last status of each agent): one that is unknown, missing or failed is refused, and Hub
  refuses it too; one that is still starting is accepted and its chat waits for the helper. The folder is checked as before (a folder Claude or the hub knows, or the last Browse result).
- **Not yet:** a first message typed in the dialog. Passing it needs the pinned extension's `claude-vscode.editor.open`
  prompt argument verified (open-items.md).
**Rejected:** a session-shaped page in the panel instead of a dialog (it would sit where the chat appears and look like
one); per-agent settings in the dialog (vendor-specific, and the chat already has them).
**Cost:** a click on "+" no longer starts a chat by itself; it takes Enter or Start Session.

### D42. Codex is vendored beside Claude in every build, patched like Claude's — owner
Owner decision, 2026-12-13: OpenAI's Codex extension (`openai.chatgpt`, with its own `codex.exe`) is bundled in every
build from the start, public installers included, with no dev-only flag and no build switch, and the hub patches its
copy wherever it needs to, as it does Claude's (D7). The pin is the win32-x64 VSIX from Open VSX, sha256-checked
(D22). Codex chats run in the extension's own chat tab (`chatgpt.conversationEditor`) in the one window (D21), and how they are
bound, counted, stopped and kept from clashing with other editors is D43 to D45 and D47. What the vendoring and the manifest
patch do:
- Only the manifest is patched (`scripts/patchesCodex.mjs`, lockdown.md section 7): every in-editor way to open, start
  or list a Codex chat is removed or hidden, the dictation companion (`openai.codex-audio`) and the native
  chat-sessions list with its proposed APIs are dropped, and the extension has **no activation events** of its own and
  no `codex-rules` language or grammar: VS Code derives `onLanguage:codex-rules` from that language, so any `*.rules`
  file opened in the editor (a `firestore.rules` that Claude reads before an edit, for one) activated it. Only the
  implicit events of its commands and its chat tab are left, and the build fails on any other contribution point.
  Activating it starts `codex app-server` at once, which creates or migrates the databases in the Codex home for every
  user, Codex used or not (D10), and contacts OpenAI. So nothing in the editor activates the
  extension, and `codex.exe` does not run, until the hub opens a Codex chat (D45).
- The New Session card offers Codex like Claude (D41), and its chats are listed in Attach, started, opened, stopped and
  restored by the hub (D43 to D47).
- The hub can read Codex's chat files for Attach (`codexIndex.ts`, `codexRollout.ts`): only the rollouts under
  `sessions\` and `archived_sessions\` and `session_index.jsonl` in the Codex home (`CODEX_HOME`, else `~\.codex`),
  opened read-only. Never the databases, `auth.json` or `config.toml`; a writer lock is read once, only to tell held from stale
  (D44); and nothing is written there (D10).
  Times come from the records (UTC with `Z`), never from the file name, whose time is local.

**Why:** "dual Claude and Codex support" in one hub, with the real extension, as D1 does for Claude. Activation lazy (D45),
because a Claude-only user's hub must not touch the Codex home or start a second agent process. **Rejected:** a dev-only or
licence-gated build; installing from Open VSX on first use (D21, D22); the Codex CLI in a terminal as the chat surface
(D1, D24); the hub running its own `codex app-server` (a second writer).
**Cost:** every installer grows by about 500 MB compressed (from 323 MB to about 830 MB; the VSIX download itself is
465 MB) and the installed app by 1.3 GB; OpenAI's extension is closed and minified: anchors written with `\w+` for
mangled names held on every build from 26.51117 to 26.51209, so its patches need re-fitting when the code's structure
changes, not on most bumps; once active it sends its
own telemetry to OpenAI unless the user's Codex config turns it off. Design and the rest of the plan:
`docs/superpowers/specs/2026-12-13-codex-sessions-design.md`.

### D43. Codex chats are bound and counted through a tap on the extension's own app-server — build
Codex runs one `codex app-server` per extension host, and each chat's webview is its JSON-RPC client. The patched extension
(lockdown.md section 7) hands the helper the app-server connection at activation (`register`) and wraps, per panel, the
manager that panel's webview talks to (`forPanel`). So the helper sees which panel started which thread, and every thread's
status from the app-server's notifications (`thread/started`, `thread/status/changed`, `turn/started`, `turn/completed`,
`thread/closed`; the extension's own title threads are `ephemeral` and ignored). It pushes the thread table to the hub as
`agentLive` (debounced 150 ms) and a new chat's id as `chatStarted`. The Codex manifest depends on the helper extension, so
these hooks exist before Codex runs anything, also when a restored tab activates it at start.
- **Binding is exact.** A new chat's tab is opened with `vscode.openWith` on
  `openai-codex://route/extension/panel/new?agentHubPending=<pendingId>`, so the tab itself names its pending chat. The
  thread belongs to the panel whose manager returned a created `startConversation` (the first message), not to a prewarmed
  `thread/start` before the user types. Then `chatStarted {sessionId, folder, pendingId}` makes `Hub.onChatStarted` bind
  that pending chat (saved as `codex`, origin `created`); two new chats in one folder are told apart by their panel, not by
  age. There is no rollout or transcript fallback, and Claude's matchers take Claude's pending chats only (D11). If a
  hub-placed panel later starts another thread, `chatStarted {replaces}` runs the `/clear` path: the row moves to the new id
  and the chat's terminal restarts in the same place (D40). A thread from a panel the hub did not place is not adopted.
- **A new Codex chat's row lives as long as its tab is open** (no 10-minute expiry): each `agentLive` lists the open pending
  ids, and the hub drops a placed pending chat whose tab is gone (closed before the first message, nothing is left behind).
  Nothing else in the hub reaches that tab (the tab bar is hidden, the close and switch keys are dropped), so the row does: a
  click shows the blank chat again (`new` with the same pending id only reveals its tab), and Close (button, menu, Delete) closes
  the tab, without asking, with any draft typed in it. The same goes for a blank chat left by picking a thread from its Recent
  chats. A first message sent in the moment of closing is released, not listed. Not closed on leaving it: that would lose a
  draft silently. Not expired like Claude's: that would hide the row and leave the tab.
  A `new` whose tab does not show within 10 s fails with "The chat did not take folder <folder>".
- **States** come from the snapshot (D35). A thread stays in it until the app-server reports it unloaded, so a turn still
  running after its tab closed still counts as busy; Stop drops it at once. When the helper goes (Reload Editor, a crash) the
  snapshot is cleared and every Codex row reads Stopped, as the app-server dies with the extension host.
- **When Codex is not working** it is marked failed, which makes it unstartable and its saved chats unopenable (restore leaves
  them closed): a Codex chat tab open for 20 s with no `register` ("Codex started without the hub's hooks"), or the
  app-server's fatal error or disconnect. A stop after it had started (a disconnect, or a fatal error after its handshake) offers Reload Editor once per hub session ("Codex stopped
  working: <reason>. Reload the editor to start it again."); a failed start only says "Codex could not start: <reason>".
- **What the tap never logs:** a request, a response, a notification's params or an account reply. The spike's tap captured
  sign-in tokens that way; the helper logs method names, ids and counts.
**Why:** Codex has no live registry like `~\.claude\sessions`, and a rollout cannot say which process owns it.
**Rejected:** rollout or SQLite watching as the source of ids (racy, adopts a chat the user started in their own VS Code in
the same folder, cannot say Needs you); pre-minting thread ids with a hub-owned app-server (it writes the Codex home, and a
second app-server holding a thread makes the extension's resume fail); Codex hooks or config (they write the Codex home).
**Cost:** the deepest patches the hub has, in closed, minified code (each anchor must match exactly once or the build fails);
a pin bump re-fits them and re-runs the Codex checks.

### D44. A Codex chat open elsewhere: refuse for an editor, warn for a terminal — build
Codex refuses a second writer itself ("thread-store conflict: thread … already has an active writer"), so the hub only avoids
a confusing failure, with D17's two texts. A chat in the helper's snapshot is the hub's own and is never checked.
- **A holder is found by its command line.** One process listing (with command lines, shared for 5 s between asks) finds a
  `codex.exe` outside the hub's server tree whose command line names the chat id (`codex resume <id>`). If an ancestor of it
  is `Code.exe`, `Code - Insiders.exe`, `VSCodium.exe`, `Cursor.exe` or `Windsurf.exe` it is an **editor**: selecting the chat
  is refused, "This chat is open elsewhere. Close it there, then select it again." Any other ancestry is **other** (a
  terminal, a script): "This chat is also running elsewhere; opening it here too may conflict." and the chat opens.
- **No holder named: the writer lock decides.** An extension in another VS Code serves every thread from one app-server with
  no id on its command line, so it is found only through `thread-writer-locks\<id>.lock`, which the hub reads once
  (`readFileSync`): Windows refuses with `EBUSY` while Codex holds it, so the lock is held and the chat is refused as for an
  editor; a file that reads is the leftover of a killed holder and is ignored; none is nothing. The read opens the file
  for reading with sharing, so Codex is never blocked, and the hub never takes, creates, writes, deletes or renames a lock
  (D10). A chat that has been in the hub's snapshot, or that the hub stopped, in this run is never probed: its own app-server keeps the lock for about 60 s after Stop. So is a chat open at Quit whose lock is not held when the hub starts (read before the editor boots): the editor's restored tab locks it a moment later, and that lock is the hub's own.
- **An open turn written moments ago** (the rollout's last turn open, written within 2 minutes, and the hub did not have the
  chat in that time) warns as "other": something outside the hub is probably still working on it. Only for a row that is not
  open: a chat that was open at Quit and is reopened at start, or one still marked open, never takes this guess.
- **Restore at start** skips a chat in the editor or lock-held case without a word (its row stays closed) and opens one that
  only a terminal runs, with no warning and no open-turn guess.
- **No "open both here and elsewhere" message afterwards** for Codex: Codex's own refusal shows in the panel instead.
**Rejected:** refusing every chat whose lock file exists (a crash leaves it behind for good and the chat could never be
opened again); Codex hooks or a lock of the hub's own (D10).
**Accepted risk:** a chat the hub opens first and the user then resumes in another editor is refused by Codex there, not by the
hub; a Codex chat open in another VS Code whose thread is not loaded yet cannot be seen.

### D45. Codex activates on first use, not at start — build; the cost accepted by the owner, 2026-12-14
Activating the Codex extension starts `codex app-server` at once, which creates or migrates the databases in the Codex home and
contacts OpenAI, and costs about 75 MB in the extension host plus about 100 MB for `codex.exe` (measured on Windows, D5). So the
manifest has no activation events of its own (D42), the helper's hello activates nothing, and the first Codex `new` or `open`
(`vscode.openWith` of the chat editor) does. A Claude-only user never runs `codex.exe` and never touches the Codex home. The
helper never starts the app-server itself: its cleanup after hello unloads threads only when Codex has registered.
**Accepted cost:** the editor restores the tabs of its last window, and a Codex tab restores as a chat tab. A Codex tab open
at Quit is therefore restored at the next start and starts Codex (the app-server, and a resume of the visible tab's thread)
before the helper's hello. The helper then closes every restored Codex tab and unsubscribes the threads they loaded that the
hub did not place, so none stays loaded and locked for `codex resume` elsewhere. The hub still reopens the chats that were
open at Quit, as D35 says. The cost is the app-server running for that start even if no Codex chat comes back.
**Rejected:** blocking the restore (the editor offers no way); activating at hello (cost for every user, Codex used or not).

### D47. Codex's Recent chats and Branch in new chat open through the hub — owner, 2026-12-14
Amends D24. Inside a Codex tab, its Recent chats menu, its "View all" list
and the offer to fork on a writer conflict ask the host to open the thread in a new tab (`navigate-in-new-editor-tab`
to `/local/<id>`). The patched extension asks the helper first, and the helper answers with `openChat {sessionId, agent:
'codex', folder?}` (the folder is the thread's cwd from the helper's table, else the one the hub opened it for, else none), so the
host opens nothing; the current tab stays whatever `replaceCurrentEditor` says, and any other such request is refused with the
notice "Codex chats open from the hub's list, not from inside a chat." The hub's `openChat` then:
- **Holds the chat** (listed, archived or not): selects it, which brings its open tab forward (no second tab) and runs D44's
  checks. A detached chat the user picks is un-detached first, as D46 does for Claude.
- **Does not hold it:** the folder is the message's, else the rollout's cwd, and must be a drive path ("That chat could not be
  opened: its folder is unknown." otherwise: a branch's rollout may not be written yet, but it always has the folder). The chat must be one Attach could list
  by source and folder (an editor or CLI chat; sub-agent, exec, MCP and custom ones get "This Codex chat cannot be opened in
  the hub."). A chat that ran with full access and no approvals asks first, "This chat runs with full access and no approvals.
  Open it anyway?" (Open, Cancel); Attach hides such chats, this is the only way in. Then it is attached and selected through
  the same checks.
Branch in new chat does not navigate: Codex forks through the panel's own manager and shows the fork in the same tab. The helper sees the fork through its manager wrapper and reports a chat started with `branchOf` (the base's id); the hub lists the fork and follows it when it was showing the base, and the base is released and reads Stopped. Selecting the base opens it in a new tab: a tab URI already in use gets an `?agentHubTab=<n>` query, so the editor opens a second tab instead of bringing the fork's forward. Found in the manual run of 2026-12-14; the owner chose this over keeping the base on the row.
New chat stays hidden (the hub starts chats), as Claude's New session does (D24).
**Why:** the owner wants Codex's own history and branching in the hub, with no duplicate chats and no chat the hub does not know.
**Cost:** a patch on the extension's tab-opening request, and an assumption read from the pinned bundle that every in-chat way to
reach another thread goes through it; what "View all" shows inside a panel is a manual check (verification.md X22).
