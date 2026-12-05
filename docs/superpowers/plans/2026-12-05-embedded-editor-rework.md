# Embedded Editor Rework Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One embedded editor window for all chats (each chat in its own folder), running a version-locked VSCodium + Claude extension prepared at build time, with no bridge in the user's normal VS Code.

**Architecture:** Three phases, each leaving a working app: **C** removes the native bridge and the handover flows; **B** replaces `code serve-web` with a vendored VSCodium `reh-web` server and moves the Claude extension install and patching into a build step (`npm run vendor`); **A** adds the build-time folder patch, the bridge's folder hook, and collapses the hub to one empty-window view.

**Tech Stack:** Electron 45, TypeScript (esbuild bundles), vitest, `ws`, VS Code extension API 1.94, Node ESM build scripts (`.mjs`), Windows `tar.exe`.

**Spec:** `docs/superpowers/specs/2026-12-05-single-window-design.md` (read it first; this plan argues from it).

## Global Constraints

- Windows only. Every child process: `spawn`/`execFile` with `shell: false`, environment from `buildCleanEnv()` (D14); values starting with `-` are never passed as CLI arguments.
- Never write anything under `~\.claude` (D10). Never set `CLAUDE_CONFIG_DIR` on the server or anywhere (spec A5).
- Never touch the user's normal VS Code beyond running `code <folder>` (spec C).
- Server stays on `127.0.0.1` with a connection token file (D13).
- No new runtime dependencies. Build scripts use Node built-ins and `C:\Windows\System32\tar.exe`.
- Run vitest from a cwd spelled `C:/Repos/Agent-Hub` (uppercase drive): `npx vitest run <path>`.
- Pins: VSCodium `1.143.17232`, asset `vscodium-reh-web-win32-x64-1.143.17232.tar.gz`; Claude `2.1.337` from `https://open-vsx.org/api/Anthropic/claude-code/win32-x64/2.1.337/file/Anthropic.claude-code-2.1.337@win32-x64.vsix`.
- Hub-owned empty folder: `%APPDATA%\Agent Hub\no-folder`, passed to the server as env `AGENT_HUB_NO_FOLDER`.
- Handshake domain strings become `agent-hub/v2/reply:` and `agent-hub/v2/hello:`.
- Before Task 1: the working tree has another session's uncommitted edits in `src/main/hub.ts`, `main.ts`, `views.ts`, `embeddedSetup.ts`, `jsonl.ts` and tests. They must be committed (or the owner says how to handle them) before this plan starts; do not build on top of uncommitted foreign changes.

## Review Focus

1. **Folder paths with spaces, `&`, `%`, non-ASCII** (`C:\Users\x\My Projects\Žluťák & co`) — the chat opens and runs in exactly that folder. Test in Task 8 (`cwdFor`) and Task 9 (hub passes the folder unchanged).
2. **A chat whose folder was deleted or moved** — selecting it fails with "Folder not found: <path>", never opens in `NO_FOLDER` silently. Test in Task 8 (bridge rejects missing folder).
3. **A Claude process that crashed and left its registry file** — the chat stays selectable; the dead entry is ignored. Test in Task 1.
4. **An interrupted vendor download** (partial file) — the next `npm start` re-downloads; a hash mismatch fails with the file name and both hashes and leaves no file that passes later. Test in Task 4.
5. **An old `extensions-<stamp>` folder still locked by a leftover `claude.exe`** — start continues; cleanup of old folders is best effort. Test in Task 5.

---

## Phase C — No bridge in your normal VS Code

### Task 1: Hub flows without the native side

**Files:**
- Modify: `src/main/hub.ts`, `src/main/main.ts:100-114,227-231`, `src/main/registry.ts`, `src/main/state.ts`, `src/shared/types.ts`, `src/renderer/left.ts:34`
- Test: `test/main/hub.test.ts`, `test/main/registry.test.ts`, `test/main/state.test.ts`

**Interfaces:**
- Consumes: today's `HelperServer.waitFor('embedded', folder, timeoutMs)` (Task 2 drops the kind argument).
- Produces: `HubDeps` = `{ state; index; helpers: Pick<HelperServer,'waitFor'>; views; openFolder: ((folder: string) => Promise<void>) | null; hubPids; ui; now; embeddedHelperTimeoutMs }`; `Hub.openInVsCode(sessionId): Promise<void>`; `HubSession`/`HubListItem` without `openIn`; `readRegistry(dir, isAlive?: (pid: number) => boolean)`.

- [ ] **Step 1: Write failing tests** (replace the `openInVsCode`, "Move here" and "never two places" groups):
  - `it('openInVsCode only opens the folder')` — `opened` equals `[CWD]`, embedded `calls` is empty, state unchanged.
  - `it('refuses to open a chat running in VS Code')` — registry `run(99, S, CWD)` (pid 99 not a hub pid, entrypoint `claude-vscode`); `selectSession(S)` makes no embedded call and notifies exactly `This chat is open in VS Code. Close it there, then select it again.`
  - `it('warns for a terminal chat and still opens it')` — entrypoint `cli`: note `This chat is running in a terminal; opening it here too may conflict.` and one `open` call.
  - `registry.test.ts`: `it('skips entries whose process is gone')` — two files, `isAlive = (p) => p === 1`, only pid 1 returned.
  - `state.test.ts`: `it('loads a state with openIn from older runs')` — file with `openIn: 'vscode'` loads; `addSession` result has no `openIn`.
- [ ] **Step 2: Run** `npx vitest run test/main/hub.test.ts test/main/registry.test.ts test/main/state.test.ts` — FAIL.
- [ ] **Step 3: Implement**:
  - `hub.ts`: delete `CLAUDE_EXT`, `HELPER_EXT`, `NATIVE_OPEN_TIMEOUT_MS`, `closeIn` (no flow closes a single chat any more), the Move-here branch and every `openIn` write. `selectSession`: VS Code check = registry entry for this session, not in `hubPids`, `entrypoint === 'claude-vscode'` → notify (text above) and return. `openInVsCode`: throw `VS Code was not found` when `openFolder` is null, else `await openFolder(s.cwd)` (no lock needed, no state change).
  - `registry.ts`: default `isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } }`; skip dead pids.
  - `types.ts`/`state.ts`: remove `openIn`; `parseState` keeps loading old files (extra keys are ignored by readers).
  - `left.ts`: remove the `VS Code` tag line.
  - `main.ts`: `openFolder: (f) => new VsCodeCli(install, env).openFolder(f)`; drop `helperVsix`, `nativeHelperTimeoutMs`; menu item comment about `'link'`/`null` goes.
- [ ] **Step 4: Run** `npm test` — all PASS; `npx tsc --noEmit -p .` — no errors.
- [ ] **Step 5: Commit** `feat(hub): Open in VS Code only opens the folder; no handover into VS Code`.

### Task 2: Handshake v2, bridge only in the hub's editor

**Files:**
- Modify: `src/shared/protocol.ts`
- Modify: `src/main/helperServer.ts`
- Modify: `helper/src/client.ts`, `helper/src/extension.ts`, `src/main/hub.ts` (calls `waitFor(folder, timeoutMs)`)
- Test: `test/helper/handshake.test.ts`, `test/main/helperServer.test.ts`, `test/shared/protocol.test.ts`

**Interfaces:**
- Consumes: Task 1 (the hub no longer uses the native helper or `closeActive`).
- Produces: `HelperToHub` hello = `{ type: 'hello'; mac: string; folder: string; windowId: string }` (no `kind`); `HelperKind` removed; `HelperConn = { folder; folderKey; windowId; call; close }`; `HelperServer.get(folder): HelperConn | undefined`; `HelperServer.waitFor(folder, timeoutMs): Promise<HelperConn | null>`; `Command = 'open' | 'new' | 'closeAllClaude' | 'listTabs'` (`closeActive` removed: no hub flow closes a single chat any more, spec C1/C2).

- [ ] **Step 1: Write failing tests**
  - `protocol.test.ts`: `it('v2 hello mac differs from the v1 string')` — `helloMac(t,'a','b') !== mac(t,'agent-hub/hello:a:b')` and equals `mac(t,'agent-hub/v2/hello:a:b')`; same for `replyMac` with `agent-hub/v2/reply:`.
  - `helperServer.test.ts`: `it('rejects a v1 hello')` — a raw `ws` client completes the challenge, sends a hello with `mac(token, 'agent-hub/hello:'+n+':'+hubNonce)`; socket is closed and no `'hello'` event fires. `it('accepts a hello without kind')`.
  - `handshake.test.ts`: update existing tests to `createHelperClient({ hubJsonFile, folder, windowId, handlers })` (no `kind`).
- [ ] **Step 2: Run** `npx vitest run test/shared test/main/helperServer.test.ts test/helper` — expected: the new tests FAIL.
- [ ] **Step 3: Implement**: domain strings in `replyMac/helloMac/verify*`; drop `kind` everywhere in the three files; `get`/`waitFor` match on `folderKey` only. In `extension.ts`: `if (!vscode.env.remoteName?.startsWith('127.0.0.1:')) return;` as the first line of `activate` (the bridge does nothing outside the hub's editor), remove the `kind` variable and the `closeActive` handler.
- [ ] **Step 4: Run** the same command — PASS. Then `npm run build:helper` — exits 0.
- [ ] **Step 5: Commit** `feat(helper): v2 handshake, bridge runs only in the hub's editor`.

---

## Phase B — VSCodium prepared at build time

### Task 3: VSCodium spike (manual, in `C:\Repos\agent-hub-spikes`)

**Files:**
- Create: `docs/superpowers/specs/2026-12-05-vscodium-spike.md` (findings; the only repo change)

- [ ] **Step 1:** Download and hash-check `vscodium-reh-web-win32-x64-1.143.17232.tar.gz` and the pinned Claude vsix into `C:\Repos\agent-hub-spikes\codium\`; extract with `tar.exe`.
- [ ] **Step 2:** Start the server with its bundled node and record the working command line, e.g. `node.exe out\server-main.js --host 127.0.0.1 --port 8124 --connection-token-file <f> --server-data-dir <d> --extensions-dir <e> --disable-telemetry` (try `bin\codium-server.cmd` too); record the exact ready line.
- [ ] **Step 3:** Load `http://127.0.0.1:8124/?tkn=<t>&ew=true` in the spike shell with the D7-patched extension in `<e>`. Record, each with evidence (log line or screenshot): `vscode.env.remoteName` value as seen by an extension; chat iframe URL origin; whether chats load with `*.vscode-cdn.net` blocked (`session.webRequest.onBeforeRequest` cancel); a chat streams and the mic shows; `process.env.AGENT_HUB_NO_FOLDER` set on the server is visible in the extension host; the server starts with an `--extensions-dir` that has no `extensions.json`.
- [ ] **Step 4:** Compare the Open VSX `extension.js` with `%APPDATA%\Agent Hub\server\extensions\anthropic.claude-code-2.1.337-win32-x64\extension.js.orig` (the Marketplace copy installed today); record identical or the diff size. Different → stop and report.
- [ ] **Step 5:** In the chat UI, list every visible entry that sends `new_conversation_tab` or `open_in_editor` (New session, Session history, history rows, fork, "open in new tab", menus) and a stable CSS selector for each (prefer `aria-label`/`data-*`). Record whether the server serves the webview `pre/` files itself (for the B4 `product.json` fallback).
- [ ] **Step 6:** Commit the findings note: `docs: VSCodium spike findings`. **Stop and report to the owner if chats can't load without the CDN and no fallback works, or if env doesn't reach the extension host** — Tasks 5 and 9 depend on both.

### Task 4: `npm run vendor` — pinned downloads, D7 patches at build time

**Files:**
- Create: `vendor.json`, `scripts/vendor.mjs`, `scripts/vendorLib.mjs`, `scripts/patches.mjs`
- Modify: `scripts/start.mjs`, `package.json` (script `"vendor": "node scripts/vendor.mjs"`), `.gitignore` (`vendor/`)
- Delete: `src/main/patcher.ts` (moved), `test/main/patcher.test.ts` (moved)
- Test: `test/scripts/patches.test.ts`, `test/scripts/vendorLib.test.ts`

**Interfaces:**
- Produces (`scripts/patches.mjs`): `patchExtensionJs(src: string): { ok: true; out: string } | { ok: false; missing: string[] }` (dictation + streaming today; Task 7 adds more); `PATCH_FILES: string[]` (paths of patch code, hashed into the stamp).
- Produces (`scripts/vendorLib.mjs`): `sha256File(path): Promise<string>`; `verifyHash(path, expected): Promise<void>` (throws `Hash mismatch for <file>: expected <e>, got <g>` and deletes the file); `computeStamp({ pins, helperVsixHash, patchCodeHash, patchedExtensionHash }): string`; `isStale(vendorDir, wanted: string): boolean`.
- Produces (layout): `vendor/server/` (extracted reh-web, `extensionsGallery` removed from `product.json`), `vendor/extensions/anthropic.claude-code-2.1.337-win32-x64/` (patched, `extension.js.orig` kept), `vendor/extensions/mindstack.agent-hub-helper-<ver>/`, `vendor/stamp.json`.

- [ ] **Step 1: Write failing tests**
  - `patches.test.ts`: port every case of `patcher.test.ts` to `patchExtensionJs` (applies both, idempotent on already-patched source, reports `missing`).
  - `vendorLib.test.ts`: `it('deletes a file whose hash does not match')`; `it('stamp changes when the helper vsix or patch code changes')`; `it('isStale when stamp.json is missing or differs')`.
- [ ] **Step 2: Run** `npx vitest run test/scripts` — FAIL.
- [ ] **Step 3: Implement** the three modules and `vendor.json` (fill the two `sha256` values from the release `.sha256` file and from hashing the downloaded vsix, which Task 3 recorded). `vendor.mjs` order: build helper vsix (`node helper/build.mjs`) → download each pin to `vendor/downloads/` if missing → `verifyHash` → extract with `tar.exe -xf` into a temp dir → strip `extensionsGallery` → patch `extension.js` (fail with `Patch did not fit: <missing>`) → move into place → write `stamp.json`. `start.mjs`: run `vendor.mjs` when `isStale`, replacing the "build helper if missing" line.
- [ ] **Step 4: Run** `npx vitest run test/scripts` — PASS; `npm run vendor` — exits 0 and prints the stamp; second run says up to date.
- [ ] **Step 5: Commit** `build: vendor pinned VSCodium server and Claude extension`.

### Task 5: Run the vendored server

**Files:**
- Modify: `src/main/serveWeb.ts`, `src/main/main.ts:137-205`, `src/main/views.ts:6`, `src/main/helperServer.ts` (connection details), `helper/src/extension.ts` (reads them), `src/main/viewSecurity.ts` (iframe origin, from Task 3)
- Delete: `src/main/extensionManager.ts`, `src/main/serverCli.ts`, their tests
- Test: `test/main/serveWeb.test.ts`, `test/main/extensionsDir.test.ts` (new), `test/main/viewSecurity.test.ts`

**Interfaces:**
- Consumes: Task 4 layout; Task 3 command line, ready line, iframe origin, env finding.
- Produces: `ServeWeb` options `{ serverDir: string; env; port; tokenFile; dataDir; extensionsDir; logFile; startTimeoutMs? }`, `start(): Promise<{ origin: string }>`; `prepareExtensionsDir(vendorDir: string, dataDir: string): Promise<string>` in `src/main/extensionsDir.ts` (returns `<dataDir>\server\extensions-<stamp>`); `parseReadyLine` accepts `localhost` and `127.0.0.1`.

- [ ] **Step 1: Write failing tests**
  - `serveWeb.test.ts`: `it('parses the reh-web ready line')` with the exact line from Task 3; spawn args equal Task 3's command line plus `--extensions-dir`.
  - `extensionsDir.test.ts`: `it('copies vendor extensions into extensions-<stamp> once')`; `it('keeps going when an old extensions folder cannot be deleted')` (inject a `rm` that throws `EBUSY`).
  - `viewSecurity.test.ts`: subframe rule allows exactly the origin Task 3 recorded and nothing else.
- [ ] **Step 2: Run** `npx vitest run test/main/serveWeb.test.ts test/main/extensionsDir.test.ts test/main/viewSecurity.test.ts` — FAIL.
- [ ] **Step 3: Implement**: `ServeWeb` spawns the vendored server; origin is `http://127.0.0.1:<port>`; delete `acceptLicense`, `LICENSE_URL`, `ServerCli`, helper install and `ensurePatchedClaude` from `main.ts` and the banner notes they fed; `PARTITION = 'persist:agent-hub-codium'`. If Task 3 confirmed env reaches the extension host: the server env gets `AGENT_HUB_HELPER_PORT`/`AGENT_HUB_HELPER_TOKEN`, `HelperServer.start()` stops writing `hub.json`, and the bridge reads the env instead of the file; otherwise keep `hub.json` and note it in the PR.
- [ ] **Step 4: Run** `npm test` and `npx tsc --noEmit -p .` — PASS. Then `npm start`: a chat opens, streams, the mic shows; `serve.log` shows the vendored server.
- [ ] **Step 5: Commit** `feat: run the vendored VSCodium server`.

### Task 6: VS Code optional

**Files:**
- Modify: `src/main/vscode.ts`, `src/main/main.ts` (menu + Hub deps)
- Test: `test/main/vscode.test.ts`

**Interfaces:**
- Produces: `findVsCode(env = process.env, exists = fs.existsSync): { codeExe: string; cliJs: string } | null` — per-user `%LOCALAPPDATA%\Programs\Microsoft VS Code`, then system `%ProgramFiles%\Microsoft VS Code`, then `code.cmd` on `PATH`; never throws. `VsCodeInstall` loses `tunnelExe`/`commit`; `locateVsCode` removed.

- [ ] **Step 1: Write failing tests** `it('finds a system-wide install')`, `it('finds code.cmd on PATH')`, `it('returns null when nothing is found')` (all with injected `env`/`exists`).
- [ ] **Step 2: Run** `npx vitest run test/main/vscode.test.ts` — FAIL.
- [ ] **Step 3: Implement**; in `main.ts` compute `findVsCode()` once at start, pass `openFolder: install ? (f) => new VsCodeCli(install, env).openFolder(f) : null`, and leave "Open in VS Code" out of the context menu when it is null.
- [ ] **Step 4: Run** `npm test` — PASS; start the hub with `PATH` and `LOCALAPPDATA` pointing elsewhere: it starts, the menu has no "Open in VS Code".
- [ ] **Step 5: Commit** `feat: VS Code is optional; Open in VS Code only when it is installed`.

---

## Phase A — One embedded window

### Task 7: Build-time patches for the single window

**Files:**
- Modify: `scripts/patches.mjs`, `scripts/vendor.mjs`
- Test: `test/scripts/patches.test.ts`, fixture `test/fixtures/claude-min-snippet.js`

**Interfaces:**
- Produces: `patchExtensionJs` additionally applies (a) the folder patch, (b) the handler no-op patch; `patchPackageJson(pkg: object): object`; `chatCss(selectors: string[]): string` and `CHAT_SELECTORS` (from Task 3) with `checkSelectors(webviewJs: string, selectors): string[]` (missing ones).
- Folder patch: anchor regex `/setupPanel\((\w+),(\w+),[^)]*\)\{/` then, in that body, `(\w+)=(\w+)\(\)\.map\(\((\w+)\)=>\3\.uri\.fsPath\)` → `$1=globalThis.__agentHubCwd?.($SID)??[process.env.AGENT_HUB_NO_FOLDER||(()=>{throw new Error("Agent Hub: no folder for this chat")})()]` where `$SID` is the definition's **second** parameter. Must match exactly once.
- Handler patch: after `type==="new_conversation_tab"){` insert `return{type:"new_conversation_tab_response"};`; after `type==="open_in_editor"){` insert `return{type:"open_in_editor_response"};`. Each anchor exactly once.
- `package.json` edit: delete keybindings for `claude-vscode.editor.open`, `claude-vscode.newConversation`, `claude-vscode.reopenClosedSession`, `claude-vscode.focus`; add `{ "command": <id>, "when": "false" }` to `contributes.menus.commandPalette` for `claude-vscode.editor.open`, `.editor.openLast`, `.primaryEditor.open`, `.window.open`, `.sidebar.open`, `.terminal.open`, `.newConversation`, `.reopenClosedSession`, `.sessionsView.newSession`. Throws if any listed id is absent.

- [ ] **Step 1: Write failing tests** (fixture: a minified snippet with the call site `this.setupPanel(p,e,t,f,s===!0,a,l)` **before** the definition `setupPanel(e,t,n,r,o,s=!1,i=!1){…d=sn().map((y)=>y.uri.fsPath),c=tl(d)…}`, plus both handler snippets):
  - `it('folder patch passes the definition's session parameter, not the call site's')` — output contains `__agentHubCwd?.(t)` and not `__agentHubCwd?.(e)`.
  - `it('folder patch fails when the anchor is missing or appears twice')`.
  - `it('handler patch makes both requests return at once')`.
  - `it('package.json edit removes the keybindings and hides the commands')`, `it('throws when a listed command is missing')`.
  - `it('reports selectors that no longer occur in the chat UI script')`.
  - `it('applies cleanly to the pinned extension')` — runs only when `vendor/downloads` holds the pinned vsix (`it.skipIf`).
- [ ] **Step 2: Run** `npx vitest run test/scripts` — FAIL.
- [ ] **Step 3: Implement**; `vendor.mjs` applies all patches, writes `package.json`, appends `chatCss` to the chat stylesheet found in Task 3, and fails on any missing selector. Add `scripts/patches.mjs` to `PATCH_FILES` (stamp changes, so `vendor/` rebuilds).
- [ ] **Step 4: Run** `npx vitest run test/scripts` — PASS; `npm run vendor` — exits 0.
- [ ] **Step 5: Commit** `build: folder hook and in-editor chat opening switched off in the pinned extension`. (Do not run the app between Task 7 and Task 9: the per-folder windows have no hook yet, so every chat would get `NO_FOLDER`.)

### Task 8: The bridge's folder hook and command queue

**Files:**
- Create: `helper/src/folders.ts`
- Modify: `helper/src/client.ts`, `helper/src/extension.ts`, `src/shared/protocol.ts`
- Test: `test/helper/folders.test.ts`, `test/helper/handshake.test.ts`

**Interfaces:**
- Consumes: Task 7 hook name `globalThis.__agentHubCwd(sessionId: string | undefined): string[]`.
- Produces (`folders.ts`): `createFolderHook(o: { noFolder: string; claudeDir: string; report(sessionId?: string): void; exists(p: string): boolean; readHead(file: string): string | null }): { cwdFor(sessionId?: string): string[]; remember(sessionId: string, folder: string): void; expectNew(folder: string): void; takeNewUnused(): boolean; helloSeen(): void }`.
- Produces (protocol): hello `{ type: 'hello'; mac; windowId }` (no `folder`); cmd args `{ sessionId?: string; folder?: string }`; new event `{ type: 'strayPanel'; sessionId?: string }`.
- `transcriptCwd`: glob `<claudeDir>\projects\*\<sessionId>.jsonl`, first JSON line with a string `cwd` whose folder `exists`.

- [ ] **Step 1: Write failing tests** (`folders.test.ts`):
  - known session → its folder; unknown session with a transcript fixture → the transcript's `cwd`; id-less after `expectNew('C:\\A')` → `['C:\\A']` once, then `NO_FOLDER`; `takeNewUnused()` true when `expectNew` was never consumed.
  - `it('never throws')` — `readHead` throws → returns `[noFolder]`.
  - `it('drops stray reports before hello')`.
  - `it('keeps folders with spaces, & and diacritics unchanged')` — `C:\\Users\\x\\My Projects\\Žluťák & co`.
  - `handshake.test.ts`: `it('runs one command at a time')` — second `open` handler starts only after the first resolves; `it('a timed-out command still blocks the next until it settles')`; `it('open rejects a folder that does not exist')` with message `Folder not found: <path>`.
- [ ] **Step 2: Run** `npx vitest run test/helper` — FAIL.
- [ ] **Step 3: Implement**: `client.ts` queues `run()` calls in one promise chain; `open` validates UUID + absolute drive path that exists; `extension.ts`: refuse to activate (log and return) without `process.env.AGENT_HUB_NO_FOLDER`; set `globalThis.__agentHubCwd = hook.cwdFor`; `open` → `remember` then `editor.open(sessionId, …)`; `new` → `expectNew(folder)`, `editor.open(undefined, …)`, then `if (hook.takeNewUnused()) throw new Error('Claude did not take folder ' + folder)`; `onHello` keeps closing all Claude tabs and calls `helloSeen()`. Drop the `remoteName` check from Task 2 (the bridge only exists in the hub's editor now) and the folder from hello.
- [ ] **Step 4: Run** `npx vitest run test/helper` — PASS; `npm run build:helper` — exits 0.
- [ ] **Step 5: Commit** `feat(helper): folder hook for the patched Claude extension, one command at a time`.

### Task 9: One connection, one view

**Files:**
- Modify: `src/main/helperServer.ts`, `src/main/hub.ts`, `src/main/views.ts`, `src/main/viewSecurity.ts`, `src/main/main.ts`, `src/main/serveWeb.ts` (env), `src/main/embeddedSetup.ts:7`
- Test: `test/main/helperServer.test.ts`, `test/main/hub.test.ts`, `test/main/viewSecurity.test.ts`, `test/main/views.test.ts` (new, key filter only)

**Interfaces:**
- Consumes: Task 8 protocol.
- Produces: `HelperServer.get(): HelperConn | undefined`, `waitFor(timeoutMs)`, events `'hello'(conn, replaced: boolean)` and `'strayPanel'(sessionId?)`; `Hub.reopenShowing(): Promise<void>` (re-opens the chat last passed to `selectSession`, or does nothing; same lock as `selectSession`) and `Hub.strayPanel(): void` (the notice); `main.ts` wires `helperServer.on('hello', (_c, replaced) => replaced && h.reopenShowing())` and `on('strayPanel', () => h.strayPanel())`; `HubDeps.views = { show(): void; reveal(): void }`; `viewUrl(origin, token) = <origin>/?tkn=<token>&ew=true`; `isBlockedKey(input: { type: string; control: boolean; alt: boolean; shift: boolean; key: string }): boolean` in `views.ts`.

- [ ] **Step 1: Write failing tests**
  - `hub.test.ts`: `selectSession` sends `['open', { sessionId: S, folder: CWD }]`; `newSession('C:\\B')` sends `['new', { folder: 'C:\\B' }]`; `it('re-opens the showing chat only when a hello replaces an earlier one')` (first hello: no call; replacing hello: one `open` for the last selected chat); `it('shows the notice on strayPanel')` — note `Start new chats from the hub's New session; this one has no project folder.`
  - `helperServer.test.ts`: newest connection wins; `'hello'` reports `replaced`.
  - `viewSecurity.test.ts`: allows `?tkn=x&ew=true`; denies `ew=false`, any `folder=`, `workspace=`, `payload=`; no `switchFolder` action exists.
  - `views.test.ts`: `isBlockedKey` true for Ctrl+W and Ctrl+F4 on `keyDown`; false for Ctrl+C and for any `keyUp`.
  - `attach`: `it('hides sdk-cli chats from Attach')` (candidates filter in `main.ts` moved to a testable `attachCandidates(metas, mine)` in `ipcInput.ts`).
- [ ] **Step 2: Run** `npx vitest run test/main` — FAIL.
- [ ] **Step 3: Implement**: single-connection `HelperServer`; `Hub.embedded()` without folder, commands carry `folder`; per-folder locks stay (no `'embedded'` lock is needed: no flow makes two embedded calls since `closeIn` is gone, and the bridge queue serializes); `ViewManager` one view (remove the map, `has`, `current`, `onSwitchFolder`, `folder` arguments); `will-frame-navigate`/window-open deny folder navigations; `before-input-event` → `if (isBlockedKey(input)) event.preventDefault()`; main creates `%APPDATA%\Agent Hub\no-folder` and sets `AGENT_HUB_NO_FOLDER` in the server env; `MACHINE_SETTINGS['workbench.editor.showTabs'] = 'none'`.
- [ ] **Step 4: Run** `npm test`, `npx tsc --noEmit -p .` — PASS.
- [ ] **Step 5: Commit** `feat: one embedded window for all chats`.

### Task 10: Manual verification and docs

**Files:**
- Modify: `docs/verification-2026-12.md`, `docs/decisions.md`, `docs/overview.md`, `README.md`, `docs/HANDOFF.md`

- [ ] **Step 1:** Add the spec's manual checks to `verification-2026-12.md` (mark "on bump" ones): two chats from two folders side by side, each `pwd` shows its folder and history loads; a new chat's transcript lands under its folder's project directory; trust prompt names the chat's folder; streaming and dictation; no way inside the editor opens a chat (buttons hidden, Ctrl+N / Ctrl+Shift+T / Ctrl+Shift+Esc / Ctrl+W / Ctrl+F4 do nothing, palette lists none of the commands); reload (Ctrl+R) then selecting chats re-opens them in the right folders; quitting with chats in several folders stops every `claude.exe`; hub starts with VS Code uninstalled; "Open in VS Code" opens the folder and closes nothing.
- [ ] **Step 2:** Run every check with `npm start`; record pass/fail. Any fail → fix in its owning task's files with a test, then re-run.
- [ ] **Step 3:** Decisions: new entries replacing D6's per-workspace views, D8 (runtime keep-last-patchable → pinned build), D9 (Open in VS Code), the native part of D17; mark D20 done. Update `overview.md`, `README.md` (run: `npm install; npm start`, first start runs `npm run vendor`; bump procedure from spec B1/B5; one-time `code --uninstall-extension mindstack.agent-hub-helper`), `HANDOFF.md`.
- [ ] **Step 4: Commit** `docs: single window, VSCodium bundle, verification results`.
