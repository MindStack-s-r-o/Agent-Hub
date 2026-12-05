# MindStack Agent Hub — decision log

Decisions made while designing and building MindStack Agent Hub (December 2026), with the reason and the cost of
each. "User" decisions were made by the owner; "build" decisions were made during implementation and can
be revisited. Evidence comes from throwaway spikes (VS Code 1.149.0, Claude extension 2.1.336; for the
embedded editor rework VSCodium 1.143.17232, extension 2.1.337) and code reviews. D6, D8 and D9 were
replaced by D21, D22 and D25 on 2026-12-05 and D17 was rewritten; the old text stays where it was, marked.

## Product

### D1. Show the real Claude Code extension, never a custom chat UI — user
**Why:** the Agents window's problems (unreliable thinking/output, missing commands and settings, misread
`.claude` folders, sessions out of sync) all come from being a separate chat UI. Any re-implementation
would drift the same way.
**Rejected:** a custom chat UI on the Agent SDK (endless catch-up; exposed to SDK billing changes);
hosting the extension's webview outside VS Code (needs its private host code; licence is "All rights
reserved").

### D2. Personal tool first — user
No installer, no Marketplace publishing, no setup for other machines yet. The VS Code Server licence
review for public distribution is deferred with it.

### D3. The list holds only hub-owned chats — user
Chats started in the hub plus chats you **Attach** from a picker over all existing chats. No automatic
history import. Detach (remove from the hub without touching the chat) was added as our call.

### D4. Account-agnostic — user
The hub ignores which account/org is logged in; every chat runs under whatever the Claude CLI is signed
in to. No org badges, filters or warnings (the original handoff suggested a badge; dropped).

### D5. Chats keep running when you switch — build
Like tabs in VS Code. The list shows a busy dot from Claude's live registry. Cost: memory (≈250 MB per
running chat; the editor is one window since D21, it was ≈280 MB per open workspace as well).

## Architecture

### D6. Electron + your own VS Code as `code serve-web` (approach A) — user, after spikes
**Replaced by D21 (2026-12-05): one window, VSCodium bundle; your VS Code is no longer needed.**
The hub embeds your installed VS Code's web UI in an Electron view per workspace.
**Spike evidence:** the extension installs and runs in serve-web, uses the CLI login, chats work and are
saved normally; opening a chat by ID works.
**Rejected:** B — native VS Code windows docked beside the hub via Win32 (looks embedded but focus, DPI,
moving and minimising are fragile; kept as fallback); a VS Code fork; the hub as a VS Code extension; the
Claude Desktop app (filters by org, no VS Code option); third-party GUIs.
**Consequence:** you must have VS Code installed; the hub's embedded VS Code has its own settings and
extensions, separate from your normal one. (The VSCodium move planned here is D20, done as D21.)

### D7. Patch the hub's copy of the Claude extension — user
In serve-web the extension sees a "remote" window (`vscode.env.remoteName = 127.0.0.1:<port>`) and turns
off **dictation** (hides the mic) and **live streaming** (replies appear only when finished — the same
symptom as the Agents window). The microphone itself works from the server's Node process. Two small
regex replacements restore both (measured: streaming 0 → 119 → 199 → 250 lines vs everything at once).
**Rules:** only the hub's copy is patched, never your normal VS Code; the original is kept as
`extension.js.orig`. **Rejected:** Win+H only (Windows' own dictation, different engine); switching to
approach B. Since D22 the patches are applied at build time, not at run time.

### D8. Keep the last patchable extension version — user
**Replaced by D22 (2026-12-05): a pinned build; a patch that doesn't fit fails the build.**
On start the hub installs the newest version into a temporary folder and test-patches it; it switches only
if the patch fits, otherwise it keeps the current version and shows "available but can't be patched yet".
VS Code's own extension auto-update is turned off in the embedded copy so it can't replace the patched one.
Exception: on the very first install there is no older version to keep, so an unpatchable version is
installed anyway and the panel warns that dictation and streaming are off in the hub.

### D9. "Open in VS Code" through our helper extension in both VS Codes — user
**Replaced by D25 (2026-12-05): "Open in VS Code" only opens the folder; no extension of ours in your VS Code.**
The hub closes the chat in the embedded window, runs `code <folder>`, waits for that window's helper and
asks it to open the chat. **Spike evidence:** the `vscode://anthropic.claude-code/open?session=…` link
goes to the last-focused VS Code window and Windows blocks focus stealing, so it's unreliable — kept only
as a fallback. **Rejected:** link-only; opening the window and picking the chat by hand; `claude --resume`
in a terminal (different UI).

### D10. Never write to `~\.claude` — build (anti-goal from the spec)
The hub keeps its own state in `%APPDATA%\Agent Hub\state.json`; Claude's files are read only (head and
tail of each session file; the live registry `~\.claude\sessions\<pid>.json`).

### D11. Identify new chats via Claude's live registry — build
`claude-vscode.editor.open` returns no session ID. The hub binds a new chat by matching registry entries
whose process is inside the hub's own editor-server process tree and whose folder matches. This also keeps
chats started in your normal VS Code out of the hub's list. A session-file scan is a throttled fallback.

### D12. Fixed serve-web port — build
The extension keys saved state by `remoteName` (which includes the port) and browser storage is
per-origin, so a new port each start would reset both. The port is picked once and saved.

## Security

### D13. The editor server on loopback with a token — build
The editor server (serve-web, now the vendored VSCodium server, D21) gives code execution as you to
anyone who reaches it: 127.0.0.1 only, a fresh 32-byte token each start, passed as a token file, never
logged (`tkn=` is redacted). (Workspace trust was kept on here; reversed by D19.)

### D14. Child processes: no shell, clean environment — build
Every process is spawned without a shell (folder names with `&`, `%`, `^` can't inject commands) and with
an environment rebuilt from the Windows registry, not the hub's own (a spike inherited Claude session
variables like `CLAUDECODE` and `ELECTRON_RUN_AS_NODE`). Values starting with `-` are refused as CLI
arguments.

### D15. Authenticated helper channel — build
WebSocket on 127.0.0.1; upgrades carrying an `Origin` header are rejected (blocks web pages in your
browser); both sides prove they hold the token with HMACs over fresh nonces, **domain-separated** so the
hub's reply can't be reflected back as a hello (a reflection attack found in review and fixed); the helper
uses the `ws` library, which sends no Origin header. Session IDs are validated as UUIDs on both sides.
Since D27 the domain strings are `agent-hub/v2/…`, so a bridge left in your normal VS Code by an earlier
run fails the handshake.

### D16. View navigation and permissions — build
Views load only the server origin; chat iframes only from `https://<label>.vscode-cdn.net`, and the hub
answers those itself: on the editor partition (`persist:agent-hub-codium`), `session.protocol.handle('https')`
serves `…/webview/browser/pre/<name>.html|js` from the vendored server's own `out\…\pre\` folder (the CDN's
copy has a different service-worker version than VSCodium and leaves chats blank), 404s every other
vscode-cdn path and passes other https requests on through the partition session's own `fetch` (never `net.fetch`: that is the default session). No `webRequest` rule may cancel vscode-cdn
requests before that handler. Folder values
in URLs must be plain drive paths (a crafted link in chat output could otherwise feed junk to the hub);
external http(s) links open in your browser; clipboard read only for the server origin. Seeding the
embedded user settings never overwrites settings it can't parse (JSONC with comments).

## Never open in two places

### D17. Handover rules — build (rulings R7, R8); the VS Code part replaced 2026-12-05; texts reworded 2026-12-05 (D32)
Two Claude processes appending to one session file is the failure to avoid. The hub can no longer close a
chat in your VS Code (D25), so it refuses instead:
- Selecting a chat the live registry shows in your VS Code (`entrypoint: claude-vscode`, process outside
  the hub's server tree) does **not** open it: "This chat is open elsewhere. Close it there, then select
  it again." (The registry cannot tell VS Code from Cursor, VSCodium or a second hub, so the text names no app.)
- A chat running outside an editor (a terminal, the SDK) gets a warning instead and still opens: "This chat is also
  running elsewhere; opening it here too may conflict." (It can't be closed remotely.)
- Registry entries whose process is gone are ignored, otherwise a stale entry would make the chat
  unselectable for good.
- The opposite order (open in the hub first, then in VS Code) is only noticed afterwards: one notification,
  "This chat is open both here and elsewhere. Close it in one of them to avoid conflicting edits.", repeated only after the chat has stopped being open in both.
- Accepted risk: "Open Folder in VS Code" closes nothing, so resuming the same chat there while the hub still
  shows it gives two writers; the hub only warns.
- Opening a chat and starting a new one both drive the one editor window, so they queue in click order;
  archive and detach queue per folder.

## After hands-on testing

### D19. Workspace trust off in the embedded VS Code — build, after testing (replaces part of D13)
In the first real run Claude never started: the fresh embedded profile opened every folder in Restricted
Mode, which disables extensions without untrusted-workspace support (Claude has none), and the hub hides
the status bar that shows it. The only symptom was "command 'claude-vscode.editor.open' not found".
VS Code has no setting to pre-trust folders, and an extension can't grant trust, so the choice was a
trust click per folder or trust off. Trust is off (`security.workspace.trust.enabled: false`, user
setting written through the seed view, D27, re-applied each start; the VSCodium server is started with no
trust flag). Accepted cost: a folder's `.vscode` settings/tasks can run programs when
the hub opens it. Why that's acceptable: the hub only opens folders you picked (your recent Claude
workspaces or Browse), Claude runs commands as you in them anyway, and Claude's own trust prompt stays.
`task.allowAutomaticTasks: "off"` closes the most direct path (a repo's `runOn: folderOpen` tasks).
Narrower options checked and rejected: VS Code has no trusted-folders setting to pre-fill; declaring
untrusted support in Claude's manifest would be a third patch site that every update can break.
Your normal VS Code is untouched.

## How it was built

### D18. Spikes before design; subagent-driven implementation — user
Seven spikes settled the architecture before any product code. The build followed a 12-task plan: each
task implemented by a fresh agent on Sonnet (the owner's preference for code-writing), then reviewed for
spec compliance and quality (Opus for security-sensitive tasks), with fix rounds until approved. Reviews
caught, among others: the handshake reflection attack, a race where the embedded window's startup could
close the chat you just opened, several paths that could leave a chat open twice, settings loss on
seeding, and unchecked folder names from URLs and the renderer.

Build rulings recorded during implementation: R1 helper uses `ws` (no Origin header); R2 helper
connection logic separate from the VS Code API for testing; R5 serve-web is stopped with a forced tree
kill (a graceful kill can't stop the windowless process; superseded by D26, which keeps the forced kill
for the VSCodium server); R6 domain-separated handshake MACs; R7/R8 handover rules (superseded by the
rewritten D17: there is no handover into VS Code any more). Full log:
`.superpowers/sdd/2026-12-04-agent-hub/progress.md` (local, not committed).

## Embedded editor rework (2026-12-05)

Design: `docs/superpowers/specs/2026-12-05-single-window-design.md`; VSCodium spike:
`docs/superpowers/specs/2026-12-05-vscodium-spike.md`. Checks: `docs/verification-2026-12.md`.

### D20. Move the embedded editor to VSCodium — user (done; built as D21–D27)
Replaces your installed VS Code (D6) with VSCodium's web server build (`reh-web`), pinned and prepared
during the build, so the hub no longer needs VS Code installed to show chats.

### D21. One embedded window for all chats, from a bundled VSCodium — user (replaces D6)
The hub creates one `WebContentsView` loaded as an empty window (`<origin>/?tkn=<token>&ew=true`) and every
chat runs in it, each in its own folder (D23): one extension host instead of one per folder (≈280 MB and
2–13 s saved per extra folder; switching chats boots nothing). The editor is the VSCodium 1.143.17232
`reh-web` server (own `node.exe`) plus the Claude extension 2.1.337, both from the pins in `vendor.json`
(D22); nothing is downloaded, installed or patched at run time, and VS Code need not be installed.
The window has no tab bar (`workbench.editor.showTabs: none`), and the view drops Ctrl+W, Ctrl+Shift+W
and Ctrl+F4 by key code (also from inside a chat frame; AltGr passes), and the seeded user keybindings unbind
the Ctrl+K close chords (W, U, Ctrl+W, Ctrl+Shift+W), so a keystroke can't close a chat behind the hub's back
(superseded by D30: the key allow list drops Ctrl+K, Ctrl+W and Ctrl+F4, and the keybindings seed was removed).
The hub itself closes a chat on request: "Close" in the context menu opens the chat and closes the active Claude
tab (`closeActive`), which ends its `claude.exe`; Detach does the same first, and Quit counts every busy chat in
the hub editor, listed or not. ~~The palette (F1) stays usable by design: "View: Close Editor" still closes a panel
(recoverable by selecting the chat).~~ Superseded by D30: the palette is switched off. The main frame may load only the empty-window URL (`ew=true`); any same-origin
navigation with `folder=`, `workspace=` or `payload=` is denied, so Claude's "open folder" flow can't turn
it into a folder window. Chat frames: D16. Browser storage is a new partition (`persist:agent-hub-codium`),
so VSCodium never reads state VS Code 1.149 wrote.
**Deviation from spec B3 (final review M2):** the server data dir stays `%APPDATA%\Agent Hub\server` (spec: a new
dir). VSCodium 1.143 therefore reads what 1.149 left in `data\User\globalStorage`, `workspaceStorage` and
`CachedProfilesData`; it ran on the owner's data without trouble, and a new dir would lose the machine settings and
extension state for nothing. The unstamped `server\extensions` of the old hub (Marketplace Claude, old helper) is removed on
start, best effort, like the old stamps. The old `persist:agent-hub` partition and `prefs.licenseAccepted` stay as they are.
**Rejected:** keeping one window per folder (memory, start time); keeping Microsoft's server downloaded at
run time (not deterministic, needs VS Code).

### D22. A version-locked bundle built at install time — user (replaces D8)
`vendor.json` pins the server archive and the Claude extension (URL + sha256). `npm run vendor` downloads
both from GitHub / Open VSX, checks the hashes, extracts them, applies the patches (D7 dictation and
streaming, folder hook, in-editor chat opening off, programmatic transcripts) from `scripts/patches.mjs`,
strips `extensionsGallery` from the server's `product.json`, builds the helper extension and writes
`vendor/stamp.json`. `npm start` runs it first; it does nothing when the stamp matches the pins, the helper
build, the patch code and the patched `extension.js` on disk. A patch that doesn't fit **fails the build**,
so an extension update shows up when you bump the pin, never at run time. At run time `vendor/extensions`
is copied to `%APPDATA%\Agent Hub\server\extensions-<stamp>` (older stamps removed): Claude's `claude.exe`
sits inside the extension folder and would lock a folder replaced in place. Extension auto-update is off
(seed settings), and Python is never needed.
**Bumping a pin:** edit `vendor.json`, `npm run vendor`, `npm test`, then the checks marked "on bump" in
`verification-2026-12.md`. A bump usually means re-fitting `patches.mjs` (the folder patch uses minified
names; the other patches anchor on text).

### D23. Each chat runs in its own folder in the one window — user, after spikes
The patched `setupPanel` asks the bridge (`globalThis.__agentHubCwd`, set by the helper extension) for the
chat's folder: the folder the hub opens it for, else the `cwd` in its transcript. With no answer the chat
gets the hub-owned empty `%APPDATA%\Agent Hub\no-folder` and the hub shows "Start new chats from the
hub's New session; this one has no project folder." It never falls back to the home folder (the
extension's own fallback). Chats written by the SDK are listed too (the extension would otherwise list only
interactive transcripts and open them empty). Only an `sdk-ts` chat was verified to resume (check 3); `sdk-py`
and `sdk-cli` are unverified, and Attach still hides `sdk-cli` chats (spec A6, `ipcInput.ts`) until one is.

### D24. No way to open or start a chat inside the editor — user
The hub opens chats; a chat opened from inside the window would lack a folder (D23) or be unknown to the
hub. Switched off in the pinned extension at build time: "New session" and "Session history" buttons
(CSS), both "Fork" items, the slash commands New session, Resume session and Open Claude in Terminal, the
sidebar, secondary sidebar and Sessions views, the editor-title buttons, the keybindings that open or start a chat (Alt+K,
new conversation, reopen), the walkthroughs, and the palette entries; the handlers for `new_conversation_tab`
and `open_in_editor` do nothing. "Rewind code to here" and `/clear` stay. A panel that still appears
without the hub asking is reported (`strayPanel`).

### D25. "Open in VS Code" only opens the folder; VS Code is optional — user (replaces D9)
The menu item runs `code <folder>` (no shell, clean environment) and does nothing else: no extension of
ours in your VS Code, nothing closed in the hub, no chat opened there. VS Code is looked up per user, system
wide and as `code.cmd` on PATH; when absent the item is hidden and the hub starts normally. Handover rules:
D17. An older bridge left in your VS Code is removed once by hand:
`code --uninstall-extension mindstack.agent-hub-helper`; the hub doesn't touch your VS Code. File links in a
chat also use VS Code: D31. A chat in a git worktree opens that worktree instead: D34.

### D26. Editor server process — build
Loopback and token as D13. The server and, through it, the extension host get the hub's registry-built
environment minus `VSCODE_*`, `ELECTRON_*`, `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_CODE_SSE_PORT`
(spike 3a saw such markers leak in from the shell that launched it; the base env is already rebuilt from the registry, so only a
variable you set yourself could be lost). `NODE_*` and the other `CLAUDE_CODE_*` variables (`NODE_EXTRA_CA_CERTS` behind a
TLS-inspecting proxy, `CLAUDE_CODE_GIT_BASH_PATH`, Bedrock/Vertex switches) are kept (final review M3); the bridge's
connection details (port, token) and the no-folder path travel in that environment, not in a file. It runs
with `--reconnection-grace-time 300` (default 3 h) so a closed window leaves no zombie host. It is always
force-stopped with `taskkill /T /F` (a plain stop is refused by the windowless `node.exe`), so Claude's
`~\.claude\ide\*.lock` files accumulate; D10 holds, the hub leaves them. They are harmless and can be
deleted by hand while the hub is closed.

### D27. One bridge connection, newest wins; seed view shut out — build
Settings are seeded through a hidden view that loads the workbench once and writes the user settings into
IndexedDB; its websockets are cancelled so it never gets an extension host, and the bridge channel is
armed only when the real view loads. One bridge connection at a time, the newest wins; a replacing hello
means the editor reloaded ("Reload Editor" in the View menu, D32) and the hub re-opens the chat that was showing (after "Reload Editor": every chat that was running, the shown one last). Handshake: D15 (v2).

### D28. The app calls itself MindStack Agent Hub — owner
The display name is now "MindStack Agent Hub": window title, left panel title, dialogs, status and notify
text, the folder-patch error, the helper's display name, the docs. Unchanged on purpose, so nothing moves or
breaks: the data folder `%APPDATA%\Agent Hub` (and `no-folder` under it), `HUB_DATA_DIR`, the package and
extension ids (`agent-hub`, `mindstack.agent-hub-helper`), the partition `persist:agent-hub-codium`, the
`AGENT_HUB_*` variables, the `agent-hub/v2/...` handshake strings and the `__agentHubCwd` hook. No
`productName` or `app.setName` (Electron's own paths would move).

### D29. The editor boots at start, hidden — build
Owner report: the first chat click after a start seemed to hang. The view was created on that click, so the click
waited for the seed, the workbench, the extension host and the helper's hello behind a hidden pane: about 6 s, and
about 26 s on the first start after a bundle update (fresh extension copy, scanned on first read). Now `start()` calls
`views.show()` once the list is up; the view stays hidden until the first open. Measured on scratch data, a click 10 s
after start shows the chat in 1.5-1.7 s (3 runs). A click before the editor is up shows "Starting the editor…" until
the helper connects (cleared only if the line still says so). Cost: the extension host runs even in a session where no
chat is opened. `backgroundThrottling` stays on for the hidden view: turning it off made no measurable difference.
Supersedes "created on first use" in the 2026-12-04 design.

## Theme and lockdown (2026-12-05)

### D30. One look, no editor controls — owner
The embedded VSCodium is only the surface the chat lives on, so it gets one look and no controls. **Look:** the editor is
pinned to Dark+ and Light+ (machine settings). The left panel does not pick its own colors: `scripts/build.mjs`
copies the tokens it uses from those two theme files into `theme.css` and fails the build if one is missing, so a bundle
update can't drop a color silently. Dark+ and Light+ leave most of those colors to VS Code's color registry, so
`scripts/theme.mjs` carries the registry defaults (read once from the bundle) as fallbacks; they do not refresh on a bundle update.
A System / Light / Dark choice (a panel button here; View > Theme since D32) sets Electron's
`nativeTheme.themeSource`; that drives `prefers-color-scheme` in both views, so the editor, the panel and the window
background follow live, and the choice is saved in `state.json`. **Lockdown:** three layers (hidden chrome, a key allow
list in place of the old block list, and VS Code's own `commands.filters` setting that refuses listed command ids from
every route). The palette could disable or uninstall the hub's extensions and leave the hub on "Starting the editor…",
so the controls are removed instead of self-healing that. **Reload editor:** with the palette gone (it was the way to
reload), the right-click menu on a chat gets "Reload editor" (View > Reload Editor since D32); like Quit, it first asks if any chat is busy, because a
reload ends every `claude.exe`. It exists only in the chat menu: with an empty list there is nothing to be stuck on.
Accepted costs: Claude's settings buttons do nothing; Claude's auto-mode setup still opens a terminal through the API; the
command filter lives in the best-effort seed, so one run after a failed first seed has no filter. Everything that is off,
with where it lives and how to get it back, is in [lockdown.md](lockdown.md); the design and its two reviews are in the
[spec](superpowers/specs/2026-12-05-theme-and-lockdown-design.md).

## File links (2026-12-05)

### D31. File links in a chat open in desktop VS Code — owner
A file link opened in the embedded editor as a split beside the chat that the hub cannot close (tabs and title buttons are
hidden, D30). Now the patched `open_file` request hands the resolved path to the hub through the helper, and the hub runs
`code <chat folder> -g <file>:<line>`: VS Code reuses the window showing that folder or opens one. The hub accepts only a
folder one of its chats (pending included) is in, and only an existing file on a drive path, with no other `:` and not a
`.code-workspace`. VS Code missing: a warning, never the split. Only `open_file` changes; settings, memory files, plans and
diffs still open in the embedded editor. Design, review and the window-choice check are in the
[spec](superpowers/specs/2026-12-05-open-file-in-vscode-design.md). Since D34 the request also carries the link as the
chat page sent it and the panel's session, and links of a chat in a worktree open there.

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

## Agents-window look (2026-12-05)

### D32. The window copies the VS Code Agents window — owner
The right side was the real extension and the left side was two big buttons, a green dot, modal dialogs squeezed into
300 px, native Windows menus and a one-line footer that cut errors off: two halves that looked like two apps. The owner
wants the whole window to feel like the VS Code Agents window (not the plain editor) and wants every click to show that it
is being worked on. Three options were weighed: restyle only the left panel (rejected: pickers and messages stay inside
300 px, no top bar), draw the Agents-window frame around the editor (chosen), or put the list inside the embedded editor
as a side view of our helper (rejected: it undoes D21 and D30, and the list would appear only after the editor boots).
What was built:
- The window is frameless with Windows' own caption buttons (`titleBarOverlay`, coloured from the theme). One chrome
  view covers the window and draws the top bar, the hub's own File / View / Help menu bar, the sessions sidebar and the
  MindStack mark (or "Starting the editor…") behind the panel. The editor view is the panel: 36 px from the top, 8 px
  from the right and bottom, 8 px after the 300 px sidebar, rounded by 8 px (`src/main/layout.ts`).
- A third, transparent overlay view holds menus, pickers (New Session, Attach Existing Chats) and messages. It is
  hidden unless one is showing and is re-added on top each time it opens, because the editor view is created later.
  Its IPC is minimal: main builds each menu and takes back only the index picked, and folder and session ids from the
  pickers are checked again in main.
- Electron's application menu is removed (`Menu.setApplicationMenu(null)`): its shortcuts (reload, close window) would
  act on the hub's own views. Ctrl+N, Ctrl+= / - / 0, Ctrl+Shift+I and Alt+F / V / H are handled by the hub in every view,
  before the editor's allow list (lockdown.md section 4). Zoom applies to the whole window and is saved in `prefs`.
- Sessions are always grouped by folder (no choice of grouping), with a collapsed Archived group at the end. Row
  actions come from one list that drives the hover buttons, the right-click menu and the keys, so they cannot drift.
  The menu lists every action available for the row, even ones reachable another way (menus are the keyboard and
  screen-reader path).
- The footer is gone. Progress shows where the user looks (the clicked row, a line under the Sessions header or under
  the top bar, the panel area). Errors and notices are messages at the bottom right with the button that fixes them,
  and never take keyboard focus, so a message cannot interrupt typing in the chat. Every progress ends when its own
  IPC call settles.
- Names: New Session, Attach Existing Chats, Stop (was Close), Open Folder in VS Code. Archive, Unarchive and Detach
  keep their names. The "open in VS Code" / "running in a terminal" / "open in both" texts became the "elsewhere"
  texts (D17).
- Reload Editor moved from the chat's right-click menu to View and keeps its confirm. The Edit menu is not kept: copy
  and paste in text fields do not depend on it on Windows (manual check V8 confirms it).
Costs: three views to keep in step with zoom and the theme; the overlay must be kept from covering the editor by
accident; no activity bar, status bar, search, sidebar toggle or message history. Design, wireframe and plan:
[spec](superpowers/specs/2026-12-05-agents-window-look-design.md),
[wireframe](superpowers/specs/2026-12-05-agents-window-look-wireframe.html),
[plan](superpowers/plans/2026-12-05-agents-window-look.md).

### D33. Archive stops a running chat — owner
Before, Archive only set a flag, so an archived chat could keep running in the hub. The owner decided on 2026-12-05 that Archive either just moves a chat down or stops its
Claude first and then moves it. A chat not running in the hub moves into Archived at once. A running chat is stopped
through the same path as Stop (`Hub.close`); a working chat asks first ("This chat is still working. Archiving stops it.",
Archive / Cancel) and its row says "Stopping…" until the stop settles. If it was on screen, nothing is on screen
afterwards. Archive never opens a chat. Archived rows are therefore always stopped, so their only hover button is
Unarchive, and Unarchive only moves the row back (a click on an archived row still unarchives and opens it, as before).
"Archive Stopped Sessions" on a folder archives only stopped chats, so it never stops anything. Detach is unchanged: it
takes the chat out of the hub altogether and the chat stays on disk; the Delete key asks first because it can stop a live
chat.

## Open items

Smoke run 2026-12-05 (one scripted run after the rename to "MindStack Agent Hub", `verification-2026-12.md`): checks 1-5,
8, 9, 11-15 and 18 pass; 10 failed on Ctrl+N and the editor-title Close button and passes after the fix; 6 (dictation)
and 7 (clipboard) are owner-only; 16 and 17 were skipped. Not yet run in the real app: the Ctrl+K W/U step of check 10
(keybindings seed, final review M1), the busy confirm of the Close menu item (check 19 did not hit it), `sdk-cli`
chats (D23), and real AltGr typing. Not yet decided: whether the hub should clean up the stale `~\.claude\ide\*.lock`
files (D26).
