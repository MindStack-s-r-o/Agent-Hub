# Embedded editor rework: one window, VSCodium, no bridge in your VS Code — design

Date: 2026-12-05. Status: approved by the owner (2026-12-05). Three parts, built in this order (C, B, A):

- **Part C. No bridge in your normal VS Code.** "Open in VS Code" just opens the folder. (Mostly
  removal; it also makes Part A smaller.)
- **Part B. VSCodium instead of your installed VS Code**, server and extensions prepared at build time.
  Before A, so that A is built and tested against the pinned Claude extension, not whatever version the
  runtime installer fetches that day.
- **Part A. One embedded window with no folder** (empty window) for all chats, each chat in its own
  folder, via a third build-time patch to the pinned Claude extension.

## Intent

Today the hub needs your installed VS Code, downloads Microsoft's server on start, installs and patches
the Claude extension at runtime, opens one embedded window (one `WebContentsView`, one extension host)
per workspace folder, and installs our bridge into your normal VS Code to hand chats over. We want:

- **one embedded window** in which every chat runs in **its own folder**: one extension host instead of
  one per folder (≈280 MB and 2–13 s startup saved per extra folder), switching chats never boots a
  window;
- **an editor that comes with the hub**: VSCodium's web server build plus the Claude extension and our
  bridge, version-locked and prepared during the build, so the bundle is deterministic (same pins and
  same commit give the same editor), nothing is downloaded or patched at runtime and VS Code doesn't have
  to be installed;
- **your normal VS Code left alone**: no extension of ours in it, no remote control of its chats.

## Background (what the spikes and checks established)

Evidence: `C:\Repos\agent-hub-spikes\re\REPORT.md` (code reading of Claude extension 2.1.337, every
claim re-checked by a second reader) and the "option 2" spike (`C:\Repos\agent-hub-spikes\opt2\`,
screenshots `out\opt2-*.png`, extension log `server-data\data\logs\20261204T234148\exthost3`).

- When a chat panel is created, `setupPanel` stamps it with one folder:
  `realpath(workspace.workspaceFolders[0] || os.homedir())`. The panel never changes it. That folder
  decides where the panel looks up a session's transcript, the `claude.exe` working directory, the
  trust prompt, and `--add-dir` (the other workspace folders).
- The extension reads `homedir` through a live getter on Node's shared `os` module, so another
  extension in the same extension host can change what it returns.
- Spike result: in an **empty** window, setting `os.homedir` to folder X around
  `claude-vscode.editor.open` gave each panel its own folder. Two resumed chats from two folders loaded
  their history; the spawn log showed `cwd: …\ws-test2, resume: a9886e06…` and
  `cwd: …\ws-test, resume: 4f6c654c…`; a new chat answered `pwd` with its folder and its transcript
  landed under that folder's project directory. No "open a folder" banner appeared.
- The spoof needed more than it first seemed (second opinion, 2026-12-05): the read is **not**
  synchronous with the command (`createPanel` can await `startClaudeGroup()` first, :149422), and the
  extension-side tab list lags panel creation. With the extension version-locked (Part B), a patch is
  simpler and deterministic, so the spoof was dropped (owner, 2026-12-05).
- `setupPanel(panel, sessionId, …)` has exactly two callers: `createPanel` (:149442, every
  `claude-vscode.editor.open`, including the in-chat "new conversation" button, :144387) and the tab
  restore after a reload (:152158), which passes the restored tab's `openSession`. The folder is computed
  in one statement there: `d = sn().map((y) => y.uri.fsPath), c = tl(d)` (:149640).
- Window reload: restored tabs are rebuilt before our bridge has any folders, so they can't get theirs
  (see A6).
- Chats whose transcript says `entrypoint: "sdk-cli"` (made with `claude -p` / the SDK) never open in a
  panel, spoof or not: the extension hides them.
- Checked 2026-12-05: VSCodium publishes `vscodium-reh-web-win32-x64-<version>.tar.gz` with a `.sha256`
  per release (latest 1.143.17232; your VS Code is 1.149). Open VSX serves
  `Anthropic.claude-code-2.1.337@win32-x64.vsix`, the version the reverse engineering used. The
  extension requires VS Code `^1.94.0`.

## Goals

- One embedded window; any number of chats from any folders open in it at the same time.
- Each chat's `claude.exe` runs in the chat's folder; resumed chats show their history.
- A failed folder hand-over is a visible error at the moment of opening, never a chat silently running
  in the home folder.
- The hub starts without VS Code installed and downloads nothing at start. (Whether the chat UI's
  iframes still load from Microsoft's CDN is settled by the B6 spike; see B4.)
- Our code never installs into, or drives, your normal VS Code.

## Non-goals

- Handing a running chat over to your normal VS Code (removed with the bridge there).
- Opening or starting chats from inside the editor (switched off for now, A2).
- Explorer, search or `@file` across project folders in the embedded window (the window has no
  folders; the sidebar is hidden today anyway).
- Surviving a window reload with chats kept alive (a reload kills their processes; see A6).
- An installer or distributing the built app (D2 stands).

## Anti-goals

- Patching anything but the hub's pinned copy of the Claude extension, or patching at runtime.
- Any path where a chat panel silently gets your home folder.
- Downloading, updating or patching anything at runtime.
- Committing the Claude extension (licence "All rights reserved") or the VSCodium build to git.

## Approaches considered (single window)

| Approach | Verdict |
|---|---|
| **A. Patch `setupPanel` to ask our bridge for the folder (chosen)** | One patch site, applied at build time to the pinned extension; a version bump that moves the code fails the build. Folder by session ID, so resumed and restored chats are deterministic. |
| B. Spoof `os.homedir` from our bridge around `editor.open` | Works without a patch (spike), but needs `AsyncLocalStorage` to attribute the read, a stack check, and bookkeeping because tabs appear late. Its advantage (surviving extension updates) matters little once the version is pinned. Dropped. |
| C. Keep one window per folder, close idle ones | Smallest change, but keeps the memory and startup cost per folder. |
| D. `claudeCode.claudeProcessWrapper` choosing the cwd | Rejected: the panel drops a foreign session ID before launching, so the wrapper never learns which chat it is starting. |
| E. Spoof `workspace.workspaceFolders` | Rejected: the `vscode` API object is per extension, so it needs a module-loader hook that must run before the Claude extension loads. |

---

## Part C. No bridge in your normal VS Code

### C1. What goes

- Installing `anthropic.claude-code` and `mindstack.agent-hub-helper` into your VS Code
  (`hub.ts:139-146`), waiting for its helper (`nativeHelperTimeoutMs`), the `vscode://…/open?session=`
  fallback, `closeIn` against a native connection, and the "Move here" flow (`hub.ts:70-80`).
- The `native` helper kind: `HelperKind`, the `kind` field in `hello`, per-folder lookups in
  `HelperServer`, the bridge's native code path and its `remoteName` check.
- `openIn: 'vscode'` in state. Stored values from earlier runs read as `'hub'`.
- `HubDeps` fields that only served the above (`listExtensions`, `installExtension`, `openUrl`,
  `helperVsix`, `nativeHelperTimeoutMs`), and the "VS Code" tag in the list (`left.ts:34`).

### C2. "Open in VS Code"

- The menu item is shown only when VS Code is found (checked at start; not found → item hidden, no
  error). Today `locateVsCode()` throws when it's missing and looks only at the per-user install
  (`vscode.ts:8-11`); the lookup returns "not found" instead and also checks the system-wide install
  and `code` on PATH.
- Click: run `code <folder>` (no shell, clean environment, as today). Nothing else: nothing is closed
  in the hub, no extension, no chat opened in VS Code. (Owner, 2026-12-05; replaces an earlier "close in
  the hub first".)
- Accepted risk: if you then resume the same chat in VS Code while it is still open in the hub, two
  Claude processes write to one session file. The hub doesn't prevent it.

### C3. A chat already running in your VS Code

The live registry still tells us (entry with `entrypoint: 'claude-vscode'` whose process is not in the
hub's server tree). Selecting such a chat in the hub shows "This chat is open in VS Code. Close it there,
then select it again." and does **not** open it (decided by the owner, 2026-12-05; the hub can no longer close it for you; two writers on
one session file is the failure D17 exists to prevent). Terminal chats keep today's warning.
The registry has no liveness check today (`registry.ts`), and without "Move here" a stale entry would
make a chat unselectable for good: entries whose process is no longer running are ignored.

The opposite order (chat open in the hub first, then opened in VS Code too) is only noticed afterwards: on
  every refresh, a chat in the hub's state that the registry shows in the hub's server tree and in a
  `claude-vscode` process outside it gets one notification, "This chat is open in both Agent Hub and VS
  Code. Close it in one of them to avoid conflicting edits." It warns again only after the chat has
  stopped being open in both. (Owner, 2026-12-05.)

### C4. Old bridges in your normal VS Code

A bridge installed there by earlier runs still reads `%APPDATA%\Agent Hub\hub.json` and would pass
today's handshake; with one connection where the newest wins (A3), the next VS Code window you open
would take over and receive the hub's `open` commands. So:

- the handshake domain strings change (`agent-hub/v2/hello:`, `agent-hub/v2/welcome:` or similar), so
  an old bridge fails the handshake; a unit test proves an old-format hello is rejected;
- the hub hands the connection details to the bridge through the embedded server's environment, not a
  file other processes look for (builder: keep `hub.json` only if the server can't pass them);
- to clean up, run once by hand: `code --uninstall-extension mindstack.agent-hub-helper`. The hub
  doesn't touch your VS Code.

---

## Part A. One embedded window

### A1. The embedded window

- The hub creates **one** `WebContentsView`, loaded as an empty window:
  `<origin>/?tkn=<token>&ew=true` (`ew=true` makes the editor open empty instead of restoring a folder).
- `ViewManager` becomes a single view: `show()`/`reveal()` lose their folder argument; the per-folder
  map, `has()`, `current()` and `onSwitchFolder` go away. Settings seeding is unchanged.
- **Ctrl+W and Ctrl+F4 do nothing in the view** (owner, 2026-12-05): the view's `before-input-event`
  drops them before the editor sees them (also when focus is inside a chat iframe), so a chat tab is
  never closed by a keystroke behind the hub's back. Done in Electron rather than in editor keybindings,
  which differ between desktop and web builds.
- **No tab bar** (owner, 2026-12-05): `workbench.editor.showTabs` changes from `single` to `none` in the
  machine settings (`embeddedSetup.ts:7`), so there is no close button on the chat either. The hub's
  list selects chats.
- View rules (`viewSecurity.ts`): the main frame may load only our origin's empty-window URL, with
  `ew=true` required (today `ew` is a forbidden parameter; it becomes allowed with exactly that value).
  Any same-origin navigation with `folder=`, `workspace=` or `payload=` is **denied** (the Claude
  extension's own "open folder" flow would otherwise turn the window into a folder window and stamp new
  panels with that folder). `switchFolder` is removed. Sub-frame and permission rules are unchanged
  (Part B may change the chat iframe origin; see B4).

### A2. The folder patch (build step, B2) and the bridge (`helper/src`)

**The patch.** In `setupPanel`, the statement that collects the window's folders becomes:

```js
d = globalThis.__agentHubCwd?.(t) ?? [process.env.AGENT_HUB_NO_FOLDER || __agentHubFail()]   // t = setupPanel's session ID parameter
```

`__agentHubFail()` throws "Agent Hub: no folder for this chat". `tl` falls back to `homedir()` for an
empty first entry (`Dr(e[0] || ibt.homedir())`, :146842), so an empty value must stop the panel, never
reach `tl`.

- `tl(d)` (unchanged) realpaths `d[0]`, so the hook returns a one-element array.
- The original `sn().map(…)` is dropped, not kept as a fallback: the window has no folders, so it would
  only ever lead to your home folder. Before the bridge is active the panel gets
  `AGENT_HUB_NO_FOLDER`, a hub-owned empty folder (`%APPDATA%\Agent Hub\no-folder`) that the hub creates
  and passes in the server's environment.
- Regex anchor: the **definition** `setupPanel\((\w+),(\w+),[^)]*\)\{`, then the `.map((x)=>x.uri.fsPath)`
  inside that body, capturing the minified names. `setupPanel(` occurs 3 times in the minified file and
  the first is a call site (`setupPanel(p,e,…)`): a regex anchored on `setupPanel(` alone matches once
  and captures the panel object instead of the session ID. Must match exactly once, or the build fails.

**The bridge's hook** (installed at activation, `globalThis.__agentHubCwd = cwdFor`):

```ts
const folders = new Map<string, string>();   // sessionId → folder, filled by `open`
let pendingNew: string | null = null;         // set only while the hub's `new` runs

function cwdFor(sessionId: string | undefined): string[] {
  try {
    const f = sessionId ? (folders.get(sessionId) ?? transcriptCwd(sessionId))
                        : takePendingNew();
    if (f) return [f];
    reportStrayPanel(sessionId);          // dropped until the first hello (restored tabs during startup)
  } catch { /* never throw inside setupPanel */ }
  return [NO_FOLDER];
}
```

- `transcriptCwd(sessionId)`: find `~\.claude\projects\*\<sessionId>.jsonl` and return the `cwd` of its
  first entry that has one, if that folder exists (read only, D10). Covers the extension re-creating a
  lost tab for a known chat (:149301), so it resumes in the right folder instead of `NO_FOLDER`.
- `NO_FOLDER` comes from `process.env.AGENT_HUB_NO_FOLDER`; the bridge refuses to activate without it.

- `open(sessionId, folder)`: `folders.set(sessionId, folder)`, then `claude-vscode.editor.open(sessionId,
  …, { programmatic: 'pin-to-panel' })`. Already open → the extension only reveals it.
- `new(folder)`: `pendingNew = folder`, run `editor.open` with no session ID, then check `pendingNew`
  was taken (else error "Claude did not take folder X") and clear it in `finally`.
- **One command at a time.** The bridge runs its commands through one queue (new code: today
  `client.ts` runs each message as it arrives), so `pendingNew` never belongs to two opens. The queue
  moves on only when `executeCommand` settles, not when the hub's call times out: a timed-out `new`
  can still reach `setupPanel` later (`startClaudeGroup` may be the slow part, :149422) and would take
  the next `new`'s folder. The hub reports the timeout; later commands wait behind it.
- `folder` must be an absolute drive path that exists; the bridge rejects anything else before opening.
- `closeActive`, `closeAllClaude`, `listTabs` are unchanged.
  *(Superseded: the plan dropped `closeActive` with `closeIn`; the final-review fix brought it back as the hub's
  "Close" (`Hub.close`), closing the active Claude tab and returning how many tabs it closed.)*

**Panels with no folder** (a session with no transcript, a new chat before the bridge has opened
anything, e.g. tabs restored right after a reload) get `NO_FOLDER` and the bridge sends the hub a `strayPanel`
event. The hub shows: "Start new chats from the hub's New session; this one has no project folder." A
chat started there runs in that empty folder, which is harmless. The only overlap: pressing the in-chat
button during the instant a hub `new` is running gives that tab the new chat's folder, a folder you
picked anyway.

**Opening chats from inside the editor is switched off** (owner, 2026-12-05, "for now"). The extension
has many ways to open or start a chat on its own: the chat's "New session" and "Session history"
buttons, "open in new tab", fork into a new tab, the command palette, keyboard shortcuts. Each raises
questions the hub doesn't answer yet (does an old chat opened from history join the hub's list? which
folder does a new one get?). Until then only the hub opens chats: its New session, Attach and the list.
All of it is done in the build step (B2), on the pinned extension:

1. **In-chat requests do nothing.** Both chat-panel request handlers that open tabs,
   `type==="new_conversation_tab"){` and `type==="open_in_editor"){` (each once in the minified file;
   extension.pretty.js:144384, :144392), get `return{type:"<same>_response"};` inserted at the start of
   their body. This covers every in-chat path, visible or not (buttons, history rows, fork into a tab,
   shortcuts inside the chat), because they all send one of these two requests
   (webview.pretty.js:19980-19985, :65727-65745, :113335).
2. **The visible entries are hidden** with a CSS rule appended to the chat stylesheet ("New session",
   "Session history", and any other entry the B6 spike finds that sends those requests), so no dead
   buttons remain. The build checks each selector's text still occurs in the chat UI's script.
3. **Commands and shortcuts are removed** in the extension's `package.json` (a JSON edit, not minified
   code): the keybindings for `claude-vscode.editor.open`, `claude-vscode.newConversation`,
   `claude-vscode.reopenClosedSession` and `claude-vscode.focus` are deleted, and the commands that open
   a chat (`editor.open`, `editor.openLast`, `primaryEditor.open`, `window.open`, `sidebar.open`,
   `terminal.open`, `newConversation`, `reopenClosedSession`, `sessionsView.newSession`) get
   `"when": "false"` in `menus.commandPalette`. Our bridge still runs `claude-vscode.editor.open`
   directly; hiding a command doesn't stop `executeCommand`.

Anything that still gets through (a path we missed) lands in `NO_FOLDER` with the notice, never in your
home folder.

**Activation.** The bridge now runs only in the hub's editor, so it no longer checks `kind` and no
longer needs a workspace folder to start (today `activate()` returns early without one).

### A3. Protocol (`src/shared/protocol.ts`, `helperServer.ts`, `helper/src/client.ts`)

- `hello` becomes `{ mac, windowId }` (no `kind`, no `folder`; Part C).
- `cmd` args become `{ sessionId?: string; folder?: string }`; `open` and `new` require `folder`; `open`
  keeps requiring a UUID `sessionId`.
- New bridge → hub event `strayPanel`.
- The server's environment gets `AGENT_HUB_NO_FOLDER` (and the connection details, C4).
- `HelperServer` keeps one connection (the newest wins); `get()`/`waitFor()` take no arguments besides
  the timeout.

### A4. Hub flows (`hub.ts`, `main.ts`)

- `embedded(folder)` becomes `embedded()`: show the single view, wait for the bridge. `selectSession`,
  `newSession` and the close-in-hub step pass the chat's folder (`s.cwd`, or the folder picked for a
  new chat) in the command args.
- *(Superseded by the one-lock design, plan R20: opening, starting and closing a chat all take the one `'embedded'`
  lock; archive and detach keep their per-folder lock and do not nest it.)* Serialization: flows keep their per-folder lock for their whole length (it covers dialogs). Each
  **sequence of calls to the embedded window** (for example `open` then `closeActive` in `closeIn`)
  additionally holds one `'embedded'` lock. Order is always folder lock first, then `'embedded'`;
  nothing takes them the other way round.
- `closeIn(id)`: `open` with the chat's folder (only reveals: the bridge opened it earlier), then
  `closeActive`. *(Built as `Hub.close(id)` in the final-review fix: only for a chat running in the hub, with a
  confirm when it is busy; the context menu shows it as "Close" and Detach calls it first.)*
- New-chat capture is unchanged: the registry entry's `cwd` is the chat's folder, and its process is
  inside the hub's server tree.

### A5. Reload of the embedded window

A reload (Ctrl+R in the view, or an extension-host restart) kills the chats' processes. The editor
restores the Claude tabs with their session IDs, but before the new bridge has received any folders, so
they get `NO_FOLDER`. Handling (as today):

- The bridge's existing `onHello` cleanup closes all restored Claude tabs. Its folder map starts empty.
- The hub re-opens the chat that was showing only when a hello's `windowId` **replaces** an earlier
  connection (a reload), never on the first hello of a run (then a flow is already waiting in
  `waitFor` and would open it twice). The re-open runs under the same locks as `selectSession`.
- Other chats re-open when selected, as today.

Never set `CLAUDE_CONFIG_DIR` on the server (the spike did): Claude also places its main config file
under it (extension.pretty.js:20085, 109733), which would move `~\.claude.json`.

### A6. Attach

The Attach picker hides chats whose transcript `entrypoint` is `sdk-cli` (they cannot open in a panel).

---

## Part B. VSCodium, prepared at build time

### B1. Pins (`vendor.json`, committed)

```json
{
  "vscodium": { "version": "1.143.17232", "asset": "vscodium-reh-web-win32-x64-1.143.17232.tar.gz", "sha256": "…" },
  "claude":   { "version": "2.1.337", "url": "https://open-vsx.org/api/Anthropic/claude-code/win32-x64/2.1.337/file/Anthropic.claude-code-2.1.337@win32-x64.vsix", "sha256": "…" }
}
```

Updating either is a reviewed change to this file: bump, run `npm run vendor`, run the checks in B5.

### B2. `npm run vendor` (build step; `start.mjs` runs it when `vendor/` is missing or its stamp differs)

1. Download both files into `vendor/` (git-ignored), check each sha256, stop on mismatch.
2. Extract the server to `vendor/server/`.
3. Extract the Claude extension, apply the two D7 patches (moved from `extensionManager.ts`), keep
   `extension.js.orig`, then apply the folder patch, the handler patch, the `package.json` edit and the
   button-hiding CSS (A2). A patch that doesn't fit **fails the build** (replaces D8's runtime "keep the
   last patchable version": the pin simply isn't bumped).
4. Build the bridge vsix (as `start.mjs` does today) and extract it.
5. Strip `extensionsGallery` from the server's `product.json` (no machine setting turns the gallery off;
   auto-update is off through the user-settings seed).
   Determinism: same `vendor.json` and same commit give the same `vendor/` (hash-checked downloads,
   patches and bridge built from the repo with its lockfile); the stamp records the hash of the patched
   `extension.js`.
6. Lay out `vendor/extensions/` with both extensions, keeping the folder names the editor uses
   (`anthropic.claude-code-<version>-win32-x64`; Part A relies on the prefix), and write
   `vendor/stamp.json`: the pins **plus hashes of the built bridge vsix and of the patch code**, so a
   bridge or patch change also refreshes `vendor/` (today `start.mjs` rebuilds the vsix only when it's
   missing).

Tools: Windows' own `System32\tar.exe` extracts both the `.tar.gz` and the `.vsix` (zip). The patch code
moves into a module the script can run (today `patcher.ts` is TypeScript in `src/main`).

### B3. Runtime (`serveWeb.ts`, `main.ts`)

- Start the server from `vendor/server/` with its bundled Node: `--host 127.0.0.1 --port <port>
  --connection-token-file <file> --server-data-dir <dir> --extensions-dir <dir> --disable-telemetry`
  (exact entry point and flags: the spike, B6). Same loopback + token rules as D13.
- Ready line: the server prints `Web UI available at http://localhost:<port>`, but `parseReadyLine`
  accepts only `127.0.0.1` (`serveWeb.ts:24`); it must accept what the server prints (B6 confirms the
  exact text).
- Extensions dir: copied from `vendor/extensions/` into `%APPDATA%\Agent Hub\server-data\extensions-<stamp>`
  and passed with `--extensions-dir`; older `extensions-*` folders are deleted when nothing locks them.
  Never replaced in place: `claude.exe` lives inside the extension folder and a leftover process locks
  it. (The editor writes `extensions.json` there, so it doesn't run from the build folder.)
- Browser storage: the view uses a **new partition** (today `persist:agent-hub`, `views.ts:6`). The
  embedded profile's settings and state live in that partition's IndexedDB per origin and port (D12);
  reusing it would hand VSCodium 1.143 state written by VS Code 1.149.
- Removed at runtime: `locateVsCode()` as a requirement (kept only for C2), the Microsoft server
  licence dialog (`acceptLicense`), the serve-web download and the `~/.vscode/cli` server lookup
  (`serveWeb.ts:64`), `ServerCli` and the runtime extension installs (`main.ts:185-201`),
  `ensurePatchedClaude` and its update check.
- First start after the switch: new server data dir and new partition, so the embedded profile is fresh
  (settings are re-seeded as today). Chats and `~\.claude` are untouched.

### B4. Chat iframe origin

Microsoft's workbench serves webview iframes (the chat UI) from `https://<hash>.vscode-cdn.net/<quality>/<commit>/out/vs/workbench/contrib/webview/browser/pre/`,
one hash per webview, and D16's view rules allow only that origin. The spike (B6) found that VSCodium 1.143.17232
loads blank chats from that CDN even when it is reachable: the CDN's `service-worker.js` for the pinned commit is
`VERSION=4`, VSCodium's workbench expects `6`. Changing `product.json` does not help, because the server sends the
browser no webview template and the one in `workbench.js` is baked in.

So the hub answers those requests itself. On the editor partition's session, `session.protocol.handle('https', …)`:

- hostname matches the single-label `*.vscode-cdn.net` rule (the same predicate as the subframe rule);
- a path ending `/out/vs/workbench/contrib/webview/browser/pre/<name>.html|js` (`<name>` is `[a-z-]+`) is served from
  `<server>/out/vs/workbench/contrib/webview/browser/pre/<name>` as `text/html` or `text/javascript`, and
  `service-worker.js` also gets `Service-Worker-Allowed: /`;
- every other vscode-cdn path answers 404 and never reaches the network;
- other https requests go on with the partition session's `ses.fetch(req, { bypassCustomProtocolHandlers: true })` (not `net.fetch`, which would use the default session's cookies, cache and proxy).

No `webRequest` rule may cancel `*.vscode-cdn.net` before the handler (it runs first and kills the chat). The request to
file mapping is a pure function (`mapCdnRequest`, `viewSecurity.ts`), unit-tested for traversal, other hosts and other
paths. The view rules keep allowing exactly `https://<single label>.vscode-cdn.net` subframes.

### B5. Checks when bumping a pin

`npm run vendor` (hashes, patches), `npm test`, and the manual checks marked "on bump" in Testing: each
chat runs in its own folder, streaming and dictation work.

### B6. Spike for Part B (before its plan's first code task)

Run `vscodium-reh-web-win32-x64` 1.143.17232 with the patched 2.1.337 extension in the spike shell:
entry point and flags that work on Windows; the exact ready line; the chat iframe origin, and whether
chats load with `vscode-cdn.net` blocked; selectors for "New session", "Session history" and any other
entry in the chat UI that sends `new_conversation_tab` or `open_in_editor` (walk its menus, including
fork); the extension host inherits the server's environment
(`AGENT_HUB_NO_FOLDER` visible to extensions); the extension starts, uses the CLI login, a chat streams and
dictation shows.

---

## Error handling

| Situation | Behaviour |
|---|---|
| `new`, `pendingNew` not taken | Error "Claude did not take folder X"; hub shows it. |
| `open` of a chat already open | The extension reveals it; no `setupPanel`, no error. |
| A panel the bridge has no folder for | `NO_FOLDER` + `strayPanel` event; hub shows the "start new chats from the hub" notice. |
| Folder patch doesn't match the pinned extension | `npm run vendor` fails; the pin isn't bumped. |
| Folder missing or not a drive path | Command fails before any open. |
| Bridge does not connect | As today: timeout error after 45 s. |
| Selected chat is open in your VS Code | "Close it there, then select it again"; not opened. |
| `vendor/` missing or stale at start | `start.mjs` runs `npm run vendor`; a hash or patch failure stops the start with the reason. |

## Before building: spikes

- **Part B**: B6.
- **Part A**: none needed beyond B6; the patch is checked by the build and the manual tests below.

## Testing

- Unit (helper, vitest): `cwdFor` — known session, `pendingNew` taken once, stray → `NO_FOLDER` and a
  report; `new` taken/not taken and `pendingNew` cleared on error, with a fake `executeCommand`; the
  command queue runs one command at a time.
- Unit (build): the handler patch inserts at both anchors exactly once each; the `package.json` edit
  removes the listed keybindings and hides the listed commands, and fails if one is missing.
- Unit (build): the folder patch matches the pinned `extension.js` exactly once, **captures the
  definition's second parameter** (`t` in 2.1.337, not the call site's `e`), and the result parses; it
  refuses a file where the anchor is missing or appears twice.
- Unit (helper): `cwdFor` falls back to the transcript's `cwd` (fixture folder), an id-less panel
  outside `new` gets `NO_FOLDER` and a report, never throws, drops
  reports before hello; the bridge refuses to activate without `AGENT_HUB_NO_FOLDER`.
- Unit (main): the view's key filter drops Ctrl+W and Ctrl+F4 and passes other keys such as
  Ctrl+C.
- Unit (main): `classifyNavigation` for the empty-window URL (`ew=true` only), denied
  `folder=`/`workspace=`, the VSCodium iframe origin; `HelperServer` hello without kind/folder; hub
  flows using one connection, folder-then-embedded lock order, re-open only on a replacing hello; a chat
  open in VS Code is refused, a dead registry entry is ignored; "Open in VS Code" hidden without
  `code`; an old-format (v1) hello is rejected; the ready-line parser accepts `localhost`; vendor stamp
  comparison (pins, bridge vsix hash, patch code hash) and hash check (with a small fake file).
- Manual (add to `docs/verification-2026-12.md`; "on bump" ones are repeated after a pin change): two
  chats from two folders open side by side, each `pwd` shows its folder and history loads (on bump); a
  new chat's transcript lands under its folder's project directory; a trust prompt names the chat's
  folder; streaming and dictation (on bump); no way inside the editor opens or starts a chat: buttons
  hidden, Ctrl+N / Ctrl+Shift+T / Ctrl+Shift+Esc do nothing, the palette lists none of the commands (on
  bump); Ctrl+R in the view then selecting chats re-opens them in
  the right folders; quitting with chats in several folders stops every `claude.exe`; the hub starts
  with VS Code uninstalled or off PATH; "Open in VS Code" opens the folder.

## Risks

- **Extension updates** move the patched code. With the pin (B1) this shows up as a build failure when
  you bump, never at runtime; re-fitting the patches is part of a bump (the folder patch uses minified
  names; the handler insertions, the `package.json` edit and the CSS use only text anchors).
- **A way of opening chats we didn't find** still works inside the editor; its chat lands in
  `NO_FOLDER` with the notice. The B6 spike walks the chat UI's menus to find them.
- **The in-chat "new conversation" button stops working usefully**: its chats get `NO_FOLDER`. New
  chats are started from the hub.
- **One window means one extension host**: if it crashes, every open chat stops at once.
- **VSCodium lags VS Code** (1.143 vs 1.149 today). A future Claude extension may require a newer
  editor than VSCodium has; the pin then waits for VSCodium.
- **Licences**: VSCodium is MIT. The Claude extension is downloaded onto your machine at build time,
  the same as installing it; it is never committed or redistributed (D2, anti-goals).
- **Open VSX availability and trust**: the pin names a URL and hash. Before the first pin, compare the
  Open VSX package's `extension.js` with the Marketplace copy installed today
  (`server\extensions\anthropic.claude-code-2.1.337-win32-x64\extension.js.orig`). If Open VSX drops
  a version, the Marketplace vsix is the fallback; whether its hash matches is unchecked.

## Left to the builder

- Exact empty-window URL check in `viewSecurity.ts` (allowed params and values).
- Which chat counts as "showing" for the re-open after a reload.
- The queue's timeout behaviour; the hub creates `no-folder` at start.
- Where `entrypoint` is read for the Attach filter (`SessionMeta` may need the field).
- Updating `docs/decisions.md` (new decisions replacing D6's per-workspace views, D8, D9 and the
  native part of D17), `docs/overview.md`, `README.md`.
