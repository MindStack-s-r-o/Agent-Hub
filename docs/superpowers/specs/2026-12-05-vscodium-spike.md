# VSCodium spike: findings (Task 3, design Part B6)

Hands-on run on 2026-12-05 in `C:\Repos\agent-hub-spikes` (Windows 11, Electron 45 spike shell
`shell-codium\`). Evidence lives under `C:\Repos\agent-hub-spikes\out\codium\` (logs `r*.log`, screenshots
`r*.png`) and the server logs `C:\Repos\agent-hub-spikes\codium\server*.out.log`.

**Result: not blocked, but B4 must change.** Chats do not load from Microsoft's CDN with VSCodium
1.143.17232 at all (not only when it is blocked), and the `product.json` fallback in B4 does not work. A
fallback that does work: the hub's Electron session answers the `*.vscode-cdn.net` webview requests itself,
from the server's own `pre/` files (Step 3c). Env reaches the extension host. The Open VSX `extension.js` is
byte-identical to the Marketplace copy.

## Values for later tasks

| What | Value |
|---|---|
| Server command line (cwd = server root) | `node.exe out\server-main.js --host 127.0.0.1 --port <port> --connection-token-file <file> --server-data-dir <dir> --extensions-dir <dir> --disable-telemetry` (`bin\codium-server.cmd <same args>` also works). Optional, verified: `--disable-workspace-trust` |
| Ready line (exact, stdout) | `Web UI available at http://localhost:<port>?tkn=<token>`: says `localhost` although bound to 127.0.0.1, and **contains the token** (don't log stdout as is) |
| `vscode.env.remoteName` | `127.0.0.1:8124`, the authority the page was loaded from (so the view must load `http://127.0.0.1:<port>/…`, not the `localhost` URL from the ready line) |
| Chat iframe origin | `https://<52-char base-32 hash>.vscode-cdn.net`, a different hash per webview; path `/insider/ef65ac1ba57f57f2a3961bfe94aa20481caca4c6/out/vs/workbench/contrib/webview/browser/pre/` |
| CDN result | **Chat stays blank even with the CDN reachable**: the CDN's `service-worker.js` for that pinned insider commit is `VERSION=4`, VSCodium's workbench expects `6`. Blocked: frame goes to `chrome-error://chromewebdata/` |
| Fallback | Electron `session.protocol.handle('https', …)` serves `https://*.vscode-cdn.net/…/webview/browser/pre/{index.html,service-worker.js,fake.html}` from `<server>\out\vs\workbench\contrib\webview\browser\pre\`. Chat loads, streams, mic shows. `product.json` fallback: does **not** work (Step 3c) |
| Env in extension host | Yes: `AGENT_HUB_NO_FOLDER` set on the server process is visible as `process.env.AGENT_HUB_NO_FOLDER` in an extension. Everything else is inherited too (scrub `VSCODE_*`, `CLAUDE*`, `ELECTRON_*`) |
| `--extensions-dir` without `extensions.json` | Starts fine, writes `extensions.json` itself, both extensions activate |
| sha256 server | `391348e8fcecce9a6a14907d9663d5d0a67726abb2a001a71aaabe2616613489` (`vscodium-reh-web-win32-x64-1.143.17232.tar.gz`, matches the release `.sha256`) |
| sha256 vsix | `44cef3637e964b85bcdf6bb4e16d9d5e66665337fe506a00accf8911726be53a` (`Anthropic.claude-code-2.1.337@win32-x64.vsix`, matches Open VSX `…/file/Anthropic.claude-code-2.1.337@win32-x64.sha256`) |
| Chat stylesheet | `webview/index.css` (in use, observed). The extension picks `webview/newLook.css` instead when its "new look" is on (`this.look?.isNew`), so append the hiding CSS to both |

Selectors (chat UI 2.1.337; "request" = what reached the extension's handler, logged by an instrumented
copy of the A2 handler patch):

| Entry | Selector | Request sent |
|---|---|---|
| Chat header "New session" (+) | `button[aria-label="New session"]` | `new_conversation_tab` `{}` |
| Chat header "Session history" (clock) | `button[aria-label="Session history"]` | none (opens the history dropdown) |
| History row, session not open elsewhere | `button[class*="sessionItem_"]` (only a CSS-module class, no aria/data) | none: loads the old chat **in place** in the same tab |
| History row, session open in another tab | same | `open_in_editor` `{sessionId}` |
| Message menu → "Fork session from here" | trigger `button[title="Message actions"]` (new look: title `Fork` / `Fork or rewind`); items `button[class*="popupOption_"]`, text only | `new_conversation_tab` `{initialPrompt}` |
| Message menu → "Fork session and rewind code" | same menu | not clicked; same code path (`forkConversation`, webview.pretty.js:65736-65743) |
| Slash menu "New session" (typed `/new`; filter-only, not in the `/` button's list) | `[id^="command-menu-list-option-"]` with text "New session" (id = filter text + index, not stable) | `new_conversation_tab` `{}` |
| Sessions list view (activity-bar "Claude Code" → Sessions), "New session" | `button[data-new-session]` | `open_in_editor` `{}` |
| Sessions list view rows | not explored | UNKNOWN by test; by code `open_in_editor` `{sessionId}` (webview.pretty.js:113246) |
| Header "Bookmarks" | `button[aria-label="Bookmarks"]` | none observed (list was empty) |

Selector strings found in `webview/index.js` (for A2's build check): `ariaLabel:"New session"` 1×,
`ariaLabel:"Session history"` 1×, `"data-new-session"` 2×, `Fork session from here` 1×,
`Fork session and rewind code` 1×, `ariaLabel:"Bookmarks"` 1×. `title:"Message actions"` 0× (it's a
ternary: `title:w()?F?"Fork or rewind":"Fork":"Message actions"`).

## Step 1: Download, hash check, extract

- Each download went into its own new empty folder (`codium\dl-server\`, `codium\dl-vsix\`).
- `Get-FileHash` server = `391348e8…3489`, equal to the release asset's `.sha256` content
  (`391348e8fcecce9a6a14907d9663d5d0a67726abb2a001a71aaabe2616613489  vscodium-reh-web-win32-x64-1.143.17232.tar.gz`).
- vsix = `44cef363…e53a`, equal to Open VSX's published sha256 (from the version metadata `files.sha256`).
- `C:\Windows\System32\tar.exe -xzf …tar.gz -C server` and `tar.exe -xf …vsix -C ext-x`: both exit 0. The
  tarball has no top-level folder: `server\{bin,extensions,node_modules,out,resources,node.exe,package.json,product.json}`.
- `product.json`: `nameShort` VSCodium, `quality` stable, `commit` `c072cf642cbbadabefa22f39c58cc902a8b7427f`,
  `serverApplicationName` `codium-server`, `serverDataFolderName` `.vscodium-server`,
  `extensionsGallery.serviceUrl` `https://open-vsx.org/vscode/gallery`,
  `webviewContentExternalBaseUrlTemplate` `https://{{uuid}}.vscode-cdn.net/insider/ef65ac1ba57f57f2a3961bfe94aa20481caca4c6/out/vs/workbench/contrib/webview/browser/pre/`.
- The D7 patches (same two regexes as `src/main/patcher.ts`, via `agent-hub-spikes\patch-claude.js`) both
  applied to the Open VSX `extension.js` ("patched"; `extension.js.orig` kept).

## Step 2: Server start and ready line

Command (from `codium\start-server.ps1`, cwd `codium\server`):

```
node.exe out\server-main.js --host 127.0.0.1 --port 8124 --connection-token-file C:\Repos\agent-hub-spikes\codium\token.txt --server-data-dir C:\Repos\agent-hub-spikes\codium\server-data --extensions-dir C:\Repos\agent-hub-spikes\codium\extensions --disable-telemetry
```

stdout (`codium\server1.out.log`, token redacted here):

```
Server bound to 127.0.0.1:8124 (IPv4)
Extension host agent listening on 8124
[reconnection-grace-time] No CLI argument provided, using default: 10800000ms (10800s)
Web UI available at http://localhost:8124?tkn=<token>
[01:01:15] Extension host agent started. (validation: true)
```

- Ready line: **`Web UI available at http://localhost:<port>?tkn=<token>`**, with `localhost` and no slash
  before `?`. `parseReadyLine` must accept this and must not log the line, since it carries the token.
- Don't treat `Server bound to …` as ready: on the first attempt the token file was missing, and the
  server printed `Server bound to 127.0.0.1:8124 (IPv4)` and `Extension host agent listening on 8124`,
  then on stderr `Unable to read the connection token file at 'C:\Repos\agent-hub-spikes\codium\token.txt'.`
  and exited.
- `netstat`: `TCP 127.0.0.1:8124 … LISTENING <server pid>`. `GET /?tkn=<t>&ew=true` returns 302, `GET /`
  without a token returns 403.
- `bin\codium-server.cmd --host 127.0.0.1 --port 8125 …` (same flags, separate dirs): same output,
  `Web UI available at http://localhost:8125?tkn=<token>`. The `.cmd` only runs
  `"%ROOT_DIR%\node.exe" "%ROOT_DIR%\out\server-main.js" %*`, so calling `node.exe` directly is equivalent
  and avoids `cmd.exe` quoting.
- `--disable-workspace-trust` is a real server flag (`enableWorkspaceTrust:!args["disable-workspace-trust"]`
  in `server-main.js`). With it, Claude activated in fresh browser partitions without the user-settings
  seed (runs B–H). Without it and without the seed, a folder window opened in Restricted Mode and neither
  Claude nor the probe activated (`exthost2\remoteexthost.log` lists only git/github/emmet activations).
- Lingering processes: after the spike's Electron windows closed, their extension hosts and `claude.exe`
  kept running until the server was killed (3 extension hosts and 10 `claude.exe` at the end). This is the
  default 3 h reconnection grace (log line above). The server takes `--reconnection-grace-time`; not tested.

## Step 3: In the spike shell

The shell is `shell-codium\main.js` + `drive.js` (Playwright). The view uses
`http://127.0.0.1:8124/?tkn=<t>&ew=true` for the empty window and `…/?tkn=<t>&folder=/c:/Repos/agent-hub-spikes/ws-test`
for chats. The extensions dir holds the D7-patched Claude extension and a probe extension
(`spike.probe-0.0.1`, activation `*`) that logs what an extension sees.

### 3a. remoteName and env (probe)

`out\codium\probe.jsonl` (and the same line as `SPIKE-PROBE` in the view console, `out\codium\r3b.log`):

```
{"remoteName":"127.0.0.1:8124","AGENT_HUB_NO_FOLDER":"C:\\Repos\\agent-hub-spikes\\ws-root\\NO_FOLDER-probe","appName":"VSCodium","appHost":"server-distro","uiKind":2,"version":"1.143.1","execPath":"C:\\Repos\\agent-hub-spikes\\codium\\server\\node.exe","folders":["file:///c%3A/Repos/agent-hub-spikes/ws-test"],"claude":true}
```

- `remoteName` = `127.0.0.1:8124`, so the bridge's `remoteName?.startsWith('127.0.0.1:')` check holds.
- **Env reaches the extension host.** `AGENT_HUB_NO_FOLDER`, set only in the server's environment, is
  visible in the extension. The empty window (`ew=true`) gave the same values with `folders: []`.
- Everything else is inherited as well. The first server was started from a shell running inside
  VS Code + Claude Code, and the extension host picked up `VSCODE_*` (log line
  `[node-compile-cache] extension-host: packaged cache inactive (… configured: C:\Users\…\Microsoft VS Code\fd90a6deb0\resources\app\node-compile-cache\extension-host …)`)
  and `CLAUDECODE` / `CLAUDE_CODE_*`. The hub should start the server with those removed. The spike did
  this from the second start on.

### 3b. Chat iframe origin and the CDN

- Iframe URL (run r2, `out\codium\r2.log`):
  `https://0pfnmjomn046sbhj441eguurdqb580n3chpfqo6b7inlrtcj4ftb.vscode-cdn.net/insider/ef65ac1ba57f57f2a3961bfe94aa20481caca4c6/out/vs/workbench/contrib/webview/browser/pre/index.html?id=…&parentId=1&origin=…`
  The inner content frame (`fake.html`) has the same origin. The host is a hash of the parent origin and a
  per-webview salt, checked by `pre/index.html` (`Expected '<hash>' as hostname or subdomain!`), so it
  differs per webview: `0pfnmjom…`, `1kksmq0h…`, `0mauu631…`, `05p2rfpi…`, `1ur1o2ro…` were all seen.
- **CDN reachable: the chat stays blank** (`out\codium\r2-chat-open.png`, `r3-chat-open.png`, 25 s
  wait). Console of the webview frame (`out\codium\r3b.log`):
  `Found unexpected service worker version. Found: 4. Expected: 6` then `Attempting to reload service worker`.
  Cause: the workbench passes `swVersion=6` (VSCodium's own `pre/service-worker.js` has `VERSION=6`), but
  the CDN's copy for the pinned insider commit `ef65ac1b…` has `VERSION=4`, and its `index.html` is a
  different build (35 162 B vs 42 472 B). Fetched into `codium\dl-cdn\`.
- **CDN blocked** (`webRequest.onBeforeRequest` cancel on `*.vscode-cdn.net`, run rA0): the frame ends at
  `chrome-error://chromewebdata/`.
- Other hosts the workbench contacts on its own (`HOSTS` lines): `https://raw.githubusercontent.com`
  (`/VSCodium/vscodium/master/announcements-extra.json`, welcome-page announcements) and `https://open-vsx.org`
  (`/vscode/gallery/extensionquery`, `/vscode/gallery/anthropic/claude-code/latest`).

### 3c. Fallbacks for the webview origin

1. **`product.json` template → server: does not work.** The server reads `server\product.json` from disk,
   but sends the browser only `productConfiguration = {embedderIdentifier, voiceWsUrl, extensionsGallery}`
   (`server-main.js`). The webview template is baked into `out\vs\code\browser\workbench\workbench.js`
   (one occurrence). With the template changed to `http://{{uuid}}.localhost:8124/stable-{{commit}}/static/out/vs/workbench/contrib/webview/browser/pre/`,
   the workbench still requested `https://<uuid>.vscode-cdn.net` (runs rA0/rA1: `HOSTS … "https://<uuid>.vscode-cdn.net BLOCKED":1`).
2. **Patching that string in `workbench.js` instead: blocked by the workbench CSP** that the server sends:
   `Framing 'http://1shnn9dt….localhost:8124/' violates the following Content Security Policy directive: "frame-src 'self' https://*.vscode-cdn.net data:"`
   (runs rA2/rA3). This would also need a `server-main.js` CSP patch, the port in the template at run time
   and the token on every webview request (next point). Not pursued; originals restored.
3. **The server does serve the `pre/` files itself**, at
   `/stable-c072cf642cbbadabefa22f39c58cc902a8b7427f/static/out/vs/workbench/contrib/webview/browser/pre/{index.html,service-worker.js,fake.html}`,
   but only with the connection token (the gate exempts only `/version` and `/delay-shutdown`):
   `curl` without cookie gives 403, with `-b vscode-tkn=<t>` 200, also on `Host: abc.localhost:8124`.
4. **Works: answer the CDN requests in Electron.** `session.protocol.handle('https', handler)` on the
   view's partition. For hosts ending `.vscode-cdn.net` with path `…/out/vs/workbench/contrib/webview/browser/pre/<file>`
   it returns the file from `<server>\out\vs\workbench\contrib\webview\browser\pre\` (`text/html`,
   `text/javascript`, `Service-Worker-Allowed: /` on the worker). Other vscode-cdn paths get 404 and never
   go to the network. Other hosts pass through with `net.fetch(req, { bypassCustomProtocolHandlers: true })`.
   No change to the server. Runs rB, rC2: the chat loads (`out\codium\rB-chat-open.png`). Every CDN
   request was answered locally: 4 vscode-cdn requests in `HOSTS`, 4 `INTERCEPT` lines (`index.html`,
   `service-worker.js`, `fake.html`, `service-worker.js`).
   - Caveat: a `webRequest.onBeforeRequest` cancel for `*.vscode-cdn.net` runs **before** `protocol.handle`
     and kills this too (run rC: `REQHOST https://<uuid>.vscode-cdn.net BLOCKED subFrame …`, no `INTERCEPT`,
     no chat). D16's view rules must let those requests reach the handler and block in the handler.
   - Partition-wide: `protocol.handle('https')` sees every https request of that session.

### 3d. Chat, login, streaming, dictation

- CLI login used: no sign-in screen, model pill `Opus 5.5 High` (`out\codium\rB-chat-open.png`).
- Streaming (run rC2, prompt "Count slowly from 1 to 80, one number per line", sampled every 1.5 s):
  `STREAM numbers shown=0`, `0`, **`73`**, `80`, … The partial count mid-reply means live streaming (D7
  patch) works.
- Dictation: the mic shows. `FRAMEEVAL … [{"aria":"Voice dictation","title":null,"cls":"micButton_cKsPxg …"}]`,
  visible in `rB-chat-open.png`. It was not clicked: no audio or permission flow was tested.
- Stylesheet in use: `<link rel=stylesheet href=…/anthropic.claude-code-2.1.337-win32-x64/webview/index.css>`
  (FRAMEEVAL in rB). The extension chooses `newLook.css` instead when `this.look?.isNew`
  (`getHtmlForWebview` in `extension.js`).

### 3e. `--extensions-dir` without `extensions.json`

`Test-Path extensions\extensions.json` returned `False` before the first start. The server log then shows
`Started initializing default profile extensions in extensions installation folder. file:///c%3A/Repos/agent-hub-spikes/codium/extensions`
and `Completed initializing default profile extensions …`, and afterwards `extensions.json` lists
`[["anthropic.claude-code","2.1.337","anthropic.claude-code-2.1.337-win32-x64"],["spike.probe","0.0.1","spike.probe-0.0.1"]]`.
Both activated: probe output, and Claude's `Claude VSCode.log` shows `Claude code extension is now active`.

## Step 4: Open VSX vs Marketplace `extension.js`

**Identical.** Open VSX `extension\extension.js` vs
`%APPDATA%\Agent Hub\server\extensions\anthropic.claude-code-2.1.337-win32-x64\extension.js.orig`: both
sha256 `08D220D4E9C1CD280BA43B96798DC4D133D636347078FA6E59EFCA97505EF514`, and `fc.exe /b` reports
`FC: no differences encountered`. Compared before any patch.

## Step 5: Entries that send `new_conversation_tab` / `open_in_editor`

Method: the spike's copy of `extension.js` got the A2 handler patch with a log line (`codium\patch-handlers.js`):
`type==="<t>"){` gets `console.log("SPIKE-REQ <t> "+JSON.stringify(e.request));return{type:"<t>_response"};`.
Each string occurs exactly once. Each entry was clicked through Playwright, and the `SPIKE-REQ` line in the
view console names the request (`out\codium\rF.log`, `rG.log`, `rH.log`). The table is in the top block.

- **A2 handler patch works.** After `SPIKE-REQ open_in_editor {"sessionId":"a0ed6c1e-…"}` nothing opened:
  the tab stayed on "Untitled" (`out\codium\rH-3-row-open-elsewhere.png`). After the header "New session"
  nothing opened either (`rF-1-new.png`).
- Fork with the handler patch: the request arrived without `sessionId`. No new transcript appeared in
  `~\.claude\projects\c--Repos-agent-hub-spikes-ws-test\` (only the two chats the spike started).
- History rows are **not covered by the handler patch** when the session isn't open elsewhere: the row
  loads that old chat in place, with no request, in the hub's folder for that view. Hiding "Session history"
  (A2 item 2) is what stops this.
- The **Sessions list view** (`claudeVSCodeSessionsList`, its own activity-bar container
  `claude-sessions-sidebar`) opened through the command palette "Focus on Sessions View" even with the
  activity bar hidden. Its `[data-new-session]` button sends `open_in_editor`. A2 item 3 doesn't list this
  view; hiding it (e.g. a `when` on the view in `package.json`) is worth adding.
- The `/` button's menu (`[title="Show command menu (/)"]`) lists "Clear session" (in-place, no request),
  "Open Claude in Terminal" (not clicked) and others, but not "New session". That one appears only when
  typing (`filterOnly`).
- UNKNOWN: the CLI slash command `/fork` (not run, to avoid model calls), keyboard shortcuts inside the chat,
  rows in the Sessions list view and in Bookmarks (no bookmarks existed), "Fork session and rewind code"
  (not clicked).
- Webview `pre/` files: the server serves them itself (Step 3c point 3), but only with the token. In the
  shipped config the browser never asks it for them; it uses the CDN template baked into `workbench.js`.

## Step 6: Stop conditions

- Chats without the CDN: they load, with the Electron-side fallback (3c point 4), not with the
  `product.json` fallback B4 planned. B4 should change to the protocol handler, and D16 must allow
  `https://*.vscode-cdn.net` subframes in the view while serving them locally.
- Env reaches the extension host: yes.
- Open VSX vs Marketplace `extension.js`: identical.

None of the stop conditions hit.

## Also observed (not asked, may matter)

- Claude writes `~\.claude\ide\<port>.lock` with `"ideName":"VSCodium"` and `"pid"` = the **server's** PID.
  Force-killing the server leaves these stale (12 from this spike; left untouched, not ours to write).
- `webviewContentExternalBaseUrlTemplate` and the Open VSX gallery are also baked into the browser bundle.
  Whether stripping `extensionsGallery` from `server\product.json` (B2 step 5) stops the browser's own
  gallery calls is UNKNOWN (not tested).
- VSCodium's welcome page and its own "CHAT" secondary side bar are visible in this layout. The hub's
  machine settings may need entries for them.
