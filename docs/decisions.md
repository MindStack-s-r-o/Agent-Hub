# Agent Hub — decision log

Decisions made while designing and building Agent Hub (December 2026), with the reason and the cost of
each. "User" decisions were made by the owner; "build" decisions were made during implementation and can
be revisited. Evidence comes from throwaway spikes (VS Code 1.149.0, Claude extension 2.1.336) and code
reviews.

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
running chat plus ≈280 MB per open workspace view).

## Architecture

### D6. Electron + your own VS Code as `code serve-web` (approach A) — user, after spikes
The hub embeds your installed VS Code's web UI in an Electron view per workspace.
**Spike evidence:** the extension installs and runs in serve-web, uses the CLI login, chats work and are
saved normally; opening a chat by ID works.
**Rejected:** B — native VS Code windows docked beside the hub via Win32 (looks embedded but focus, DPI,
moving and minimising are fragile; kept as fallback); a VS Code fork; the hub as a VS Code extension; the
Claude Desktop app (filters by org, no VS Code option); third-party GUIs.
**Consequence:** you must have VS Code installed; the hub's embedded VS Code has its own settings and
extensions, separate from your normal one. A move to VSCodium is planned (D20).

### D7. Patch the hub's copy of the Claude extension — user
In serve-web the extension sees a "remote" window (`vscode.env.remoteName = 127.0.0.1:<port>`) and turns
off **dictation** (hides the mic) and **live streaming** (replies appear only when finished — the same
symptom as the Agents window). The microphone itself works from the server's Node process. Two small
regex replacements restore both (measured: streaming 0 → 119 → 199 → 250 lines vs everything at once).
**Rules:** only the hub's copy is patched, never your normal VS Code; the original is kept as
`extension.js.orig`. **Rejected:** Win+H only (Windows' own dictation, different engine); switching to
approach B.

### D8. Keep the last patchable extension version — user
On start the hub installs the newest version into a temporary folder and test-patches it; it switches only
if the patch fits, otherwise it keeps the current version and shows "available but can't be patched yet".
VS Code's own extension auto-update is turned off in the embedded copy so it can't replace the patched one.
Exception: on the very first install there is no older version to keep, so an unpatchable version is
installed anyway and the panel warns that dictation and streaming are off in the hub.

### D9. "Open in VS Code" through our helper extension in both VS Codes — user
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
whose process is inside the hub's own serve-web process tree and whose folder matches. This also keeps
chats started in your normal VS Code out of the hub's list. A session-file scan is a throttled fallback.

### D12. Fixed serve-web port — build
The extension keys saved state by `remoteName` (which includes the port) and browser storage is
per-origin, so a new port each start would reset both. The port is picked once and saved.

## Security

### D13. serve-web on loopback with a token — build
serve-web gives code execution as you to anyone who reaches it: 127.0.0.1 only, a fresh 32-byte token
each start, never logged. (Workspace trust was kept on here; reversed by D19.)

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

### D17. Handover rules — build (rulings R7, R8)
Two Claude processes appending to one session file is the failure to avoid.
- Selecting a chat that is open in VS Code (`openIn = vscode`, or the registry shows it in a non-hub
  process started by the extension) asks to move it; the hub closes it there first and stops if it can't.
- A chat running in a terminal gets a warning instead (it can't be closed remotely).
- A stale "open in VS Code" flag (nothing running, no VS Code window connected) is ignored, otherwise the
  chat would be unselectable after VS Code closes.
- Closing a specific chat is "open it (focuses its tab), then close the active tab", and a close that
  didn't happen is an error.
- All flows that drive the same window are serialized.

## After hands-on testing

### D19. Workspace trust off in the embedded VS Code — build, after testing (replaces part of D13)
In the first real run Claude never started: the fresh embedded profile opened every folder in Restricted
Mode, which disables extensions without untrusted-workspace support (Claude has none), and the hub hides
the status bar that shows it. The only symptom was "command 'claude-vscode.editor.open' not found".
VS Code has no setting to pre-trust folders, and an extension can't grant trust, so the choice was a
trust click per folder or trust off. Trust is off (`security.workspace.trust.enabled: false`, user
setting, re-applied each start). Accepted cost: a folder's `.vscode` settings/tasks can run programs when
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
kill (a graceful kill can't stop the windowless process); R6 domain-separated handshake MACs; R7/R8
handover rules above. Full log: `.superpowers/sdd/2026-12-04-agent-hub/progress.md` (local, not committed).

## Planned

### D20. Move the embedded editor to VSCodium — user (planned, not started)
We aim to replace your installed VS Code (D6) with VSCodium's web server build (`reh-web`), pinned to a
version and prepared during the Agent Hub build, so the hub no longer needs VS Code installed to show
chats. "Open in VS Code" then only opens the folder in your normal VS Code. Design:
`docs/superpowers/specs/2026-12-05-single-window-design.md`, Part B.

## Open items

To verify by hand in the running app: chat iframes load under the view rules; streaming and dictation;
copy/paste; diffs with the single-tab layout; Attach of an other-org chat and sending in it; Open in VS
Code and back with the helper in your normal VS Code; quitting while a chat is busy.
