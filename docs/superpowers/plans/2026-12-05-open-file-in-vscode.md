# File links open in desktop VS Code: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A file link clicked in a hub chat opens desktop VS Code on the chat's folder at that file and line, instead of an unclosable split in the embedded editor.

**Architecture:** A build-time patch makes Claude's `open_file` request hand the resolved path to a `globalThis` function the helper installs. The helper sends a fire-and-forget `openFile` message over the authenticated socket. The hub checks the folder belongs to one of its chats, validates the path, and runs `code <folder> -g <path>:<line>` through the existing `VsCodeCli`.

**Tech Stack:** TypeScript, Electron main process, vitest, the helper VS Code extension, `scripts/patches.mjs` string patches.

**Spec:** `docs/superpowers/specs/2026-12-05-open-file-in-vscode-design.md`

## Global Constraints

- Only the `open_file` request hands off. `open_user_settings_file`, `openMemoryFileInEditor`, `openPlan` and plan-comment links keep calling `openFile` unchanged.
- Path accepted only if: matches `^[A-Za-z]:\\`, has no `:` after the drive letter, does not end in `.code-workspace` (case-insensitive), and is an existing file.
- Folder accepted only if `folderKey` equals that of a saved chat's `cwd` or a pending chat's `folder`.
- `line` is a positive integer or absent. No column.
- Never fall back to opening the file in the embedded editor.
- Copy: VS Code missing → `Opening files needs VS Code. Install it, then restart MindStack Agent Hub.`; refused folder or path → `Couldn't open <basename>.`; CLI failure → the CLI error text.
- Messages go through `HubDeps.ui.notify(msg)` (today's one-argument signature; the agents-window-look work adds levels later).
- Run vitest from PowerShell at `C:\Repos\Agent-Hub` (Git Bash runs fail).
- No commits: the working tree holds other uncommitted work (`src/main/main.ts` among it). The developer commits.

## Review Focus

- A link to a file that Claude's resolver could not find (`openFile` resolves to a non-existent path): hub shows `Couldn't open <name>.`, nothing opens. Test in Task 3.
- A link clicked in a chat that is still pending (just started, no session id yet): opens normally. Test in Task 3.
- A path with spaces or `&`/`%` characters: reaches the CLI verbatim (spawn without shell). Covered by the existing `spawnArgs` test; Task 1 asserts the `-g` argument is built by concatenation only.
- Lowercase drive letter / forward slashes from Claude (`c:/repo/a.ts`): normalized with `path.win32.normalize` before the checks, so it is accepted. Test in Task 1.
- `startLine` of 0, negative, fractional or a string from the patch: helper drops it and opens without a line, rather than the hub closing the socket. Test in Task 4.

---

### Task 1: Path validation and the CLI call

**Files:**
- Modify: `src/main/ipcInput.ts` (add `fileLinkTarget`)
- Modify: `src/main/vscode.ts` (add `VsCodeCli.openFileAt`)
- Test: `test/main/ipcInput.test.ts`, `test/main/vscode.test.ts`

**Interfaces:**
- Produces: `fileLinkTarget(file: unknown, isFile?: (p: string) => boolean): string` — returns the `path.win32.normalize`d path or throws `Error('Refused path')`; default `isFile` uses `fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true`.
- Produces: `VsCodeCli.openFileAt(folder: string, file: string, line?: number): Promise<void>` — runs `[noOption(folder), '-g', noOption(file) + (line ? ':' + line : '')]`.

- [ ] **Step 1: Write the failing tests**

`test/main/ipcInput.test.ts`, `describe('fileLinkTarget')`, with `isFile = (p) => ['C:\\r\\a.ts', 'C:\\r\\my file&%x.ts', 'C:\\r\\w.code-workspace', 'C:\\r\\W.CODE-WORKSPACE'].includes(p)`:
- `fileLinkTarget('C:\\r\\a.ts', isFile)` → `'C:\\r\\a.ts'`; `fileLinkTarget('c:/r/a.ts', ...)` → `'c:\\r\\a.ts'` only if `isFile` sees the normalized form (adjust the fake to compare `toLowerCase()`).
- `'C:\\r\\my file&%x.ts'` accepted verbatim.
- throws for: `'C:\\r\\missing.ts'`, `'C:\\r\\w.code-workspace'`, `'C:\\r\\W.CODE-WORKSPACE'`, `'C:\\r\\a.ts:stream'`, `'\\\\host\\share\\a.ts'`, `'\\\\?\\C:\\r\\a.ts'`, `'r\\a.ts'`, `'-C:\\x'`, `''`, `42`, `undefined`.

`test/main/vscode.test.ts`, extend the `wraps run()` test: `await cli.openFileAt('C:\\x', 'C:\\x\\a b.ts', 12)` and `await cli.openFileAt('C:\\x', 'C:\\x\\a.ts')` record `['C:\\x', '-g', 'C:\\x\\a b.ts:12']` and `['C:\\x', '-g', 'C:\\x\\a.ts']`. Extend the `rejects ... starting with "-"` test: `openFileAt('-x', 'C:\\a')` and `openFileAt('C:\\x', '-a')` reject `/Refusing/`.

- [ ] **Step 2: Run, expect FAIL** — `npx vitest run test/main/ipcInput.test.ts test/main/vscode.test.ts` → fails: `fileLinkTarget` / `openFileAt` not defined.
- [ ] **Step 3: Implement both** as in Interfaces. The drive and colon rules are one regex on the normalized path: `/^[A-Za-z]:\\[^:]*$/`.
- [ ] **Step 4: Run, expect PASS** — same command.

### Task 2: Protocol message and server validation

**Files:**
- Modify: `src/shared/protocol.ts` (`HelperToHub` gains `| { type: 'openFile'; folder: string; path: string; line?: number }`)
- Modify: `src/main/helperServer.ts:153-159` (new branch beside `strayPanel`)
- Test: `test/main/helperServer.test.ts`

**Interfaces:**
- Produces: `helperServer` emits `'openFile'` with `(folder: string, path: string, line: number | undefined)`. Shape check only (non-empty strings, `line` undefined or a positive integer); anything else closes the socket like a malformed `strayPanel`. Ignored on a replaced connection (after the existing `this.current !== conn` guard).

- [ ] **Step 1: Write the failing test** `it('emits openFile, closes on a malformed one')`, modelled on `emits strayPanel with the session id` (line 323): send `{ type: 'openFile', folder: 'C:\\r', path: 'C:\\r\\a.ts', line: 3 }` → event args `['C:\\r', 'C:\\r\\a.ts', 3]`; without `line` → `['C:\\r', 'C:\\r\\a.ts', undefined]`; then `{ type: 'openFile', folder: 'C:\\r', path: 'C:\\r\\a.ts', line: 0 }` → socket closed. Add `openFile` to the replaced-connection test (line 112) so a message on `ws1` after `ws2`'s hello emits nothing.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run test/main/helperServer.test.ts`.
- [ ] **Step 3: Implement** the type and the branch.
- [ ] **Step 4: Run, expect PASS.**

### Task 3: Hub acts on the message

**Files:**
- Modify: `src/main/hub.ts` (`HubDeps.openFile`, `Hub.openFile`)
- Modify: `src/main/main.ts:221-231` (dep + `helperServer.on('openFile', …)`)
- Test: `test/main/hub.test.ts`

**Interfaces:**
- Consumes: `fileLinkTarget` (Task 1), `VsCodeCli.openFileAt` (Task 1), the `'openFile'` event (Task 2).
- Produces: `HubDeps.openFile: ((folder: string, file: string, line?: number) => Promise<void>) | null` (null when VS Code was not found, like `openFolder`); `Hub.openFile(folder: string, file: string, line?: number, isFile?: (p: string) => boolean): Promise<void>` — never throws; reports through `ui.notify`.

Behaviour, in order: folder not held (saved `sessions[].cwd` or `pending[].folder`, by `folderKey`) → log + `Couldn't open <basename>.`; `fileLinkTarget` throws → log + same message; `d.openFile` null → the VS Code-missing message; `d.openFile` rejects → notify its error text; else call `d.openFile(heldFolder, target, line)` where `heldFolder` is the hub's own spelling of the folder, not the message's.

- [ ] **Step 1: Write the failing tests** in `describe('openFile')`, with the fake dep `openFile: async (f, file, line) => { fileOpens.push([f, file, line]) }` added beside `openFolder` in `beforeEach`, and `isFile = () => true` unless stated:
  - held saved chat: `hub.openFile(CWD.toLowerCase(), CWD + '\\a.ts', 4, isFile)` → `fileOpens` = `[[CWD, CWD + '\\a.ts', 4]]`, `notes` empty.
  - pending chat: after `hub.newSession('C:\\new')` has queued a pending entry (stub `helpers.waitFor` so it stays pending), `hub.openFile('C:\\new', 'C:\\new\\a.ts', undefined, isFile)` opens.
  - folder not held: `hub.openFile('C:\\other', 'C:\\other\\a.ts', 1, isFile)` → nothing opened, `notes` = `["Couldn't open a.ts."]`.
  - missing file: `isFile = () => false` → `["Couldn't open a.ts."]`.
  - workspace file: `CWD + '\\x.code-workspace'` → `["Couldn't open x.code-workspace."]`.
  - VS Code missing: `d.openFile = null` → `['Opening files needs VS Code. Install it, then restart MindStack Agent Hub.']`.
  - CLI failure: `d.openFile = async () => { throw new Error('VS Code CLI -g exited with 1: boom') }` → notes contain that text.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run test/main/hub.test.ts`.
- [ ] **Step 3: Implement** `Hub.openFile`, the dep type, and in `main.ts`: `openFile: code && ((f, file, line) => code.openFileAt(f, file, line))` and `helperServer.on('openFile', (f, p, l) => void h.openFile(f, p, l))`. Fix the type errors other `HubDeps` fakes now raise (`npx tsc --noEmit -p .`).
- [ ] **Step 4: Run, expect PASS** — the hub tests and `npx tsc --noEmit -p .` clean.

### Task 4: Helper forwards the hand-off

**Files:**
- Modify: `helper/src/client.ts` (return type gains `openFile`)
- Modify: `helper/src/extension.ts` (install `globalThis.__agentHubOpenFile`)
- Test: `test/helper/handshake.test.ts`

**Interfaces:**
- Consumes: the `openFile` message type (Task 2).
- Produces: `client.openFile(folder: unknown, file: unknown, line: unknown): void` — sends `{ type: 'openFile', folder, path: file, line }` when connected and both strings are non-empty; includes `line` only if `Number.isInteger(line) && line > 0`; otherwise drops and `console.warn`s. `globalThis.__agentHubOpenFile = (file, line, folder) => client.openFile(folder, file, line)` — argument order as the patch calls it (Task 5).

- [ ] **Step 1: Write the failing test** in `handshake.test.ts`, using its existing fake hub: after hello, `client.openFile('C:\\r', 'C:\\r\\a.ts', 7)` → hub receives `{ type: 'openFile', folder: 'C:\\r', path: 'C:\\r\\a.ts', line: 7 }`; with `line` `0`, `-1`, `1.5`, `'3'`, `undefined` → received without a `line` key; `client.openFile(undefined, 'C:\\r\\a.ts', 1)` → nothing received.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run test/helper/handshake.test.ts`.
- [ ] **Step 3: Implement** `openFile` in `client.ts` and the global in `extension.ts` next to `__agentHubCwd`.
- [ ] **Step 4: Run, expect PASS**, then `npm run build:helper` succeeds.

### Task 5: Extension patch and docs

**Files:**
- Modify: `scripts/patches.mjs` (new `patchOpenFile`, wired into `patchExtensionJs`, missing-name `'open-file'`)
- Modify: `test/fixtures/claude-min-snippet.js` (two new lines, below)
- Modify: `docs/lockdown.md` section 6 (new row)
- Test: `test/scripts/patches.test.ts`

**Interfaces:**
- Consumes: `globalThis.__agentHubOpenFile(file, line, folder)` (Task 4).
- Produces: patched `extension.js` where `open_file` calls `this.openFile(s,r,{agentHub:!0})` and `openFile` begins its editor-opening part with `if(C?.agentHub){globalThis.__agentHubOpenFile?.(P,B?.startLine,this.cwd);return}` (`B`, `C`: openFile's 2nd and 3rd parameters; `P`: the resolved-path variable).

Anchors (2.1.337), each must match exactly once or the patch reports `'open-file'` missing:
- call site: `/else this\.openFile\((\w+),(\w+)\);return\{type:"open_file_response"\}/`
- definition: `/async openFile\((\w+),(\w+),(\w+)\)\{/`; within the next 1500 chars (same `shortcut:` comment style as `BODY_WINDOW`): the resolved path `/(\w+)=\w+\.resolve\(\1\);let \w+=\w+\.Uri\.file\(\1\)/` and the insertion point `/let (\w+);try\{\1=this\.panelTab\?\.viewColumn\}catch\{\}/` (insert before it).
- Idempotent: already patched when `globalThis.__agentHubOpenFile?.(` and `{agentHub:!0}` are both present.

Fixture lines to add (minified shape of 2.1.337):
```js
case"open_file":{let{filePath:n,location:r}=e.request,s=n;if(s===null)this.warnCouldNotOpen(n);else this.openFile(s,r);return{type:"open_file_response"}}
async openFile(e,t,n){let o=e;o=un.resolve(o);let s=J.Uri.file(o),i=!0;try{if(Ps.statSync(o).isDirectory()){return}}catch(p){i=!1}let l;try{l=this.panelTab?.viewColumn}catch{}J.window.showTextDocument(s,{})}
```

- [ ] **Step 1: Write the failing tests**: add `'open-file'` to `ALL_MISSING`; `it('open-file patch hands only open_file to the hub')`: output contains `else this.openFile(s,r,{agentHub:!0});return{type:"open_file_response"}` and `if(n?.agentHub){globalThis.__agentHubOpenFile?.(o,t?.startLine,this.cwd);return}let l;try{l=this.panelTab`; a second `else this.openFile(s,r);return{type:"open_file_response"}` appended → `missing: ['open-file']`; fixture without the `panelTab` line → `missing: ['open-file']`. Run the extracted openFile body with `vm.runInNewContext` (as the folder test does): with `n={agentHub:!0}` the global gets `('C:\\r\\a.ts', 5, 'C:\\r')` and `showTextDocument` is not called; with `n={pinned:!0}` the global is not called and `showTextDocument` is.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run test/scripts/patches.test.ts`.
- [ ] **Step 3: Implement** `patchOpenFile` and add the row to `docs/lockdown.md` section 6: feature "File links in a chat", how "`open_file` hands the path to the hub, which opens desktop VS Code (`code <folder> -g file:line`)", where `patches.mjs` (`patchOpenFile`), why "the embedded editor would open it in a split the hub cannot close", lose/get back "links open in VS Code, not here; remove `patchOpenFile`", decision: the spec file name.
- [ ] **Step 4: Run, expect PASS**; then `npm run vendor` succeeds against the real 2.1.337 bundle (proves the anchors match), and `npm test` is green.

### Task 6: Check it in the real app

- [ ] **Step 1:** `npm run build`.
- [ ] **Step 2:** Drive the app with `.temp/drive/driver.mjs` as on 2026-12-05: open a chat in `C:\Repos\Agent-Hub\.temp\smoke\projA`, ask for a markdown link to `b.txt` line 4, click it.
- [ ] **Step 3:** Expected: the embedded editor still has one editor group (no split); a VS Code window titled `b.txt - projA - Visual Studio Code` exists (list windows with `.temp/drive/windows.ps1`). Then close that window.
