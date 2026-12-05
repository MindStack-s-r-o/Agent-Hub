# Installer, Self-Update and CI/CD Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Agent Hub as a per-user NSIS installer that updates itself from GitHub Releases the way VS Code does, with CI on pull requests and CD on version tags.

**Architecture:** electron-builder packages the existing esbuild output plus `vendor/` with asar off, so every runtime path stays as it is. A small updater module wraps electron-updater in a four-state machine that the Help menu and a dot on the top bar's Help name show. GitHub Actions runs the tests on PRs and, on a `v*` tag, builds, smoke-tests the packaged app and uploads it to a draft release.

**Tech Stack:** Electron 45, esbuild, electron-builder 26.18, electron-updater 6.8, vitest, playwright-core, GitHub Actions (`windows-latest`).

**Spec:** `docs/superpowers/specs/2026-12-05-installer-and-updates-design.md`

## Global Constraints

- `appId` `cz.mindstack.agenthub`, `productName` `MindStack Agent Hub`, publish to GitHub `MindStack-s-r-o/Agent-Hub`.
- NSIS: `oneClick: true`, `perMachine: false`, x64, icon `assets/icon.ico`. `asar: false`. `directories.output: release`.
- No runtime `node_modules` in the package: `electron`, `ws`, `electron-updater` are dev dependencies and get bundled by esbuild (`electron` is external, provided by the runtime).
- Updates: check after startup and every 4 hours, only when `app.isPackaged`. No Windows notifications. Log to `update.log` in the data dir.
- Help menu labels, exactly: `Version <x.y.z>` (header), `Check for Updates…`, `Checking for Updates…`, `Downloading Update…`, `Restart to Update`. Manual check with nothing new: `You're on the latest version.`
- Restarting to update always goes through the hub's own `before-quit` shutdown (busy-chat warning, server tree killed) before the installer starts.
- Releases are drafts; a person publishes them.
- Run vitest from PowerShell with the working directory spelled `C:\Repos\Agent-Hub` (uppercase drive); Git Bash and a lowercase `c:\` break every test.
- Licence: MIT, `Copyright (c) 2026 MindStack s.r.o.`; bundled VSCodium and Claude Code extension keep their own licences.

## Review Focus

1. **Restart to Update while a chat is working, then Cancel**: nothing installs, the app keeps running, the menu still says `Restart to Update`. (Task 3 wiring; flag reset is tested in Task 2.)
2. **Offline or GitHub down during an automatic check**: nothing is shown, a line goes to `update.log`, the menu goes back to `Check for Updates…`. (Task 2 test.)
3. **Manual check while a download is running**: no second check starts; the click does nothing. (Task 2 test.)
4. **A later check fails after an update is downloaded**: the state stays `ready`; `Restart to Update` is not lost. (Task 2 test.)
5. **The 4-hour timer fires after an update is downloaded**: no new check, no second download. (Task 2 test.)

---

### Task 1: Help menu shows the version and the update item

**Files:**
- Modify: `src/shared/menus.ts` (ActionId, `menuBar`)
- Modify: `src/main/main.ts:275` (the one `menuBar` call; pass a placeholder until Task 3)
- Test: `test/shared/menus.test.ts`

**Interfaces:**
- Produces: `export type UpdateState = 'idle' | 'checking' | 'downloading' | 'ready'` in `src/shared/menus.ts`; `export interface HelpCtx { version: string; update: UpdateState | null }` (`null` = dev build, no update item); `menuBar(name: 'file' | 'view' | 'help', theme: ThemePref, help: HelpCtx): MenuEntry[]`; new `ActionId` `'update'`.

- [ ] **Step 1: Write the failing tests** in `test/shared/menus.test.ts`. Replace every `menuBar(x, theme)` call with `menuBar(x, theme, dev)` where `const dev = { version: '0.1.0', update: null }`, and change the help expectation and add:

```ts
it('help menu: version header, the update item follows the updater, none in the dev build', () => {
  expect(labels(menuBar('help', 'system', dev))).toEqual(['#Version 0.1.0', 'Toggle Developer Tools']);
  const help = (update: UpdateState) => labels(menuBar('help', 'system', { version: '0.2.0', update }));
  expect(help('idle')).toEqual(['#Version 0.2.0', 'Check for Updates…', '|', 'Toggle Developer Tools']);
  expect(help('checking')[1]).toBe('Checking for Updates…');
  expect(help('downloading')[1]).toBe('Downloading Update…');
  expect(help('ready')[1]).toBe('Restart to Update');
  expect(entry(menuBar('help', 'system', { version: '0.2.0', update: 'ready' }), 'Restart to Update')).toMatchObject({ id: 'update' });
});
```

- [ ] **Step 2: Run to verify it fails** — PowerShell in `C:\Repos\Agent-Hub`: `npx vitest run test/shared/menus.test.ts`. Expected: FAIL (type error / wrong labels).

- [ ] **Step 3: Implement** `UpdateState`, `HelpCtx`, `'update'` in `ActionId`, and the help branch of `menuBar`: `[{ header: \`Version ${help.version}\` }, update item when `help.update !== null`]`, a separator, then Toggle Developer Tools (use `groups` so the dev build has no separator). In `main.ts:275` pass `{ version: app.getVersion(), update: null }` for now.

- [ ] **Step 4: Run to verify it passes** — `npx vitest run test/shared/menus.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `feat: Help menu shows the version and an update item`.

---

### Task 2: Updater state machine

**Files:**
- Create: `src/main/updater.ts`
- Test: `test/main/updater.test.ts`

**Interfaces:**
- Consumes: `UpdateState` from Task 1.
- Produces:
  ```ts
  /** The part of electron-updater's AppUpdater this module uses; tests pass a fake EventEmitter. */
  export interface UpdaterBackend extends EventEmitter { checkForUpdates(): Promise<unknown>; quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void; logger: unknown }
  export interface UpdaterHooks { onState(s: UpdateState): void; onManualResult(level: 'info' | 'error', text: string): void }
  export class Updater {
    constructor(backend: UpdaterBackend, hooks: UpdaterHooks)
    state(): UpdateState
    check(manual: boolean): void    // no-op unless state is 'idle'
    start(intervalMs: number): () => void  // checks now and every intervalMs; returns stop()
    install(): void                 // backend.quitAndInstall(true, true); only when 'ready'
  }
  export function fileLogger(file: string): { info(m: unknown): void; warn(m: unknown): void; error(m: unknown): void; debug(m: unknown): void }
  ```
  Event mapping: `checking-for-update` → `checking`; `update-available` → `downloading`; `update-not-available` → `idle` (+ manual: `onManualResult('info', "You're on the latest version.")`); `update-downloaded` → `ready`; `error` → `idle` unless already `ready` (+ manual: `onManualResult('error', <message>)`). `onState` fires only on a change. "Manual" means the last check was started with `manual: true`. A rejected `checkForUpdates()` promise is treated like `error` (electron-updater emits and rejects; handle both without double-reporting).

- [ ] **Step 1: Write the failing tests** in `test/main/updater.test.ts` with a fake backend (`new EventEmitter()` plus `checkForUpdates = vi.fn(async () => undefined)`, `quitAndInstall = vi.fn()`):
  - `manual check with nothing new: checking → idle, one info result "You're on the latest version."`
  - `automatic check that fails (offline): back to idle, no manual result` (Review Focus 2)
  - `manual check that fails: one error result with the message`
  - `available → downloading → ready; install() calls quitAndInstall(true, true)`
  - `check() while downloading does nothing` (Review Focus 3: `checkForUpdates` called once)
  - `error after ready keeps ready` (Review Focus 4)
  - `start(): checks at once and on each tick, but not once ready` (Review Focus 5; `vi.useFakeTimers()`, advance 2 intervals)
  - `install() before ready does nothing`
  - `fileLogger appends timestamped lines to the file` (temp dir under `.temp`)

- [ ] **Step 2: Run to verify they fail** — `npx vitest run test/main/updater.test.ts`. Expected: FAIL (module missing).

- [ ] **Step 3: Implement `src/main/updater.ts`** per the Interfaces block. No electron imports in this file (the backend is injected), so it stays unit-testable. `fileLogger` uses `fs.appendFileSync` with an ISO timestamp and level per line, and never throws.

- [ ] **Step 4: Run to verify they pass** — `npx vitest run test/main/updater.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit** — `feat: updater state machine around electron-updater`.

---

### Task 3: Wire the updater into the app and the top bar

**Files:**
- Modify: `package.json` (add dev dependency `electron-updater@^6.8.11`)
- Modify: `src/main/main.ts` (create the updater, menu ctx, `runAction` case, `before-quit` end)
- Modify: `src/preload/left.ts:14` (`UiEvent` gets `'updateReady'`)
- Modify: `src/renderer/topbar.ts` (`onUi`), `src/renderer/left.css` (dot)

**Interfaces:**
- Consumes: `Updater`, `fileLogger` (Task 2); `HelpCtx`, `'update'` (Task 1).

- [ ] **Step 1: Install** — `npm i -D electron-updater@^6.8.11`.

- [ ] **Step 2: Create the updater in `start()` when `app.isPackaged`**: `import updaterPkg from 'electron-updater'; const { autoUpdater } = updaterPkg;` (default import: works bundled or not). Set `autoUpdater.logger = fileLogger(path.join(dataDir, 'update.log'))`. Hooks: `onState` → when `'ready'`, `toChrome('hub:ui', 'updateReady')`; `onManualResult` → `messages.show(level, text)`. Call `updater.start(4 * 60 * 60 * 1000)` after startup finishes. Keep the returned stop function and call it in the `before-quit` cleanup.

- [ ] **Step 3: Menu and action** — `main.ts:275` passes `{ version: app.getVersion(), update: updater?.state() ?? null }`. Add module-level `let restartForUpdate = false` next to `shutdownDone`. `runAction` case `'update'`: if state is `ready`, set `restartForUpdate = true` and `app.quit()`; else `updater?.check(true)`. The manual-check answers go to the hub's own message bar (`messages.show`), not a native message box: the app already shows its messages there.

- [ ] **Step 4: Restart after the hub's own shutdown** — at the end of the `before-quit` handler (`main.ts:558-559`), replace the final `app.quit()` with: `if (restartForUpdate) updater!.install(); else app.quit();`. When the busy-chat prompt is cancelled (the `return` at `main.ts:544`), reset `restartForUpdate = false`. Before relying on this, read `node_modules/electron-updater/out/BaseUpdater.js` `quitAndInstall` and confirm it calls `app.quit()` itself after spawning the installer; `before-quit` then returns early because `shutdownDone` is true. If it does not quit by itself, call `app.quit()` after `install()`.

- [ ] **Step 5: Top bar dot** — `UiEvent` gains `'updateReady'`. In `topbar.ts` `onUi`: on `'updateReady'` add class `update` to the Help button and set its `aria-label` to `Help, update ready`. In `left.css`, `.mb.update` shows a small dot (6px circle, `position: relative` on the button, `::after` at top-right, colour from an existing accent variable in `theme.css`). shortcut: the dot is sent once; a reloaded left panel loses it until the next check.

- [ ] **Step 6: Verify** — `npm run build` succeeds (esbuild bundles electron-updater; if it fails, move `electron-updater` to `dependencies` and note why in the commit). `npx tsc -p . --noEmit` is clean. `npx vitest run` passes (the e2e smoke still starts the dev build, where the updater is off).

- [ ] **Step 7: Commit** — `feat: VS Code-style updates: Help menu item, dot, restart after the hub's shutdown`.

---

### Task 4: Package with electron-builder

**Files:**
- Modify: `package.json` (deps, `build` config, `dist` script, `description`, `author`)
- Modify: `.gitignore` (`release/`)
- Modify: `scripts/start.mjs` (dev data dir)
- Create: `scripts/checkPackage.mjs`
- Modify: `test/e2e/smoke.test.ts:41` (`HUB_EXE`)

**Interfaces:**
- Produces: `npm run dist` → `release/MindStack Agent Hub Setup <version>.exe`, `release/latest.yml`, `release/*.blockmap`, `release/win-unpacked/`. Env `HUB_EXE`: smoke test launches this executable with no args instead of `electron .`.

- [ ] **Step 1: Dependencies** — `npm i -D electron-builder@^26.18.0`; move `electron` and `ws` from `dependencies` to `devDependencies` (remove the `dependencies` key if empty).

- [ ] **Step 2: Config** in `package.json`: `"description": "Control Claude Code across all your workspaces from one window."`, `"author": "MindStack s.r.o."`, and `build`:
  ```json
  { "appId": "cz.mindstack.agenthub", "productName": "MindStack Agent Hub", "asar": false,
    "directories": { "output": "release" },
    "files": ["package.json", "dist/**", "assets/icon.ico", "vendor/server/**", "vendor/extensions/**", "vendor/stamp.json"],
    "win": { "target": [{ "target": "nsis", "arch": ["x64"] }], "icon": "assets/icon.ico" },
    "nsis": { "oneClick": true, "perMachine": false },
    "publish": { "provider": "github", "owner": "MindStack-s-r-o", "repo": "Agent-Hub" } }
  ```
  Script: `"dist": "node scripts/vendor.mjs && node scripts/build.mjs && electron-builder --win --publish never && node scripts/checkPackage.mjs"`. `.gitignore` gets `release/`.

- [ ] **Step 3: `scripts/checkPackage.mjs`** — counts files under `vendor/server` and `vendor/extensions` and under `release/win-unpacked/resources/app/vendor/...`; exits 1 listing up to 20 missing relative paths if any differ. Guards against electron-builder's default filters dropping files inside `vendor/server/node_modules`. If it reports missing files, fix the `files` patterns (e.g. negate the default ignores for `vendor/**`) rather than the check.

- [ ] **Step 4: Dev data dir** — in `scripts/start.mjs`, before spawning Electron: `env.HUB_DATA_DIR ??= path.join(process.env.APPDATA, 'Agent Hub Dev')` (comment: the installed app owns `%APPDATA%\Agent Hub`).

- [ ] **Step 5: Smoke test takes `HUB_EXE`** — `const exe = process.env.HUB_EXE;` then `executablePath: exe ?? electronPath`, `args: exe ? [] : ['.']`.

- [ ] **Step 6: Verify** — `npm run dist` succeeds and `checkPackage` passes. `$env:HUB_EXE = "C:\Repos\Agent-Hub\release\win-unpacked\MindStack Agent Hub.exe"; npx vitest run test/e2e/smoke.test.ts` passes. Run the installer once: it installs to `%LOCALAPPDATA%\Programs\` without a UAC prompt, the app starts and Help shows `Version 0.1.0` and `Check for Updates…`; clicking it shows `You're on the latest version.` or an error message (no release exists yet), and `%APPDATA%\Agent Hub\update.log` has lines. Uninstall it afterwards.

- [ ] **Step 7: Commit** — `build: per-user NSIS installer with electron-builder`.

---

### Task 5: CI and CD workflows

**Files:**
- Create: `.github/workflows/ci.yml`, `.github/workflows/release.yml`
- Modify: `test/e2e/crash.test.ts:24` (skip on CI)

- [ ] **Step 1: Skip the crash test on CI** — add `|| !!process.env.CI` to its `describe.skipIf` condition, with a comment: it needs a recent workspace in `~/.claude/projects` and a `claude.exe` start, which a fresh runner does not have.

- [ ] **Step 2: `ci.yml`** — on `pull_request` and `push` to `main`; `runs-on: windows-latest`; `defaults.run.shell: pwsh`; steps: `actions/checkout@v7`, `actions/setup-node@v7` with `node-version: 24` and `cache: npm`, `actions/cache@v6` on `vendor/downloads` keyed `vendor-${{ hashFiles('vendor.json') }}`, `npm ci`, `npm run vendor`, `npm run build`, `npm test`.

- [ ] **Step 3: `release.yml`** — on `push` tags `v*`; `permissions: contents: write`; same setup steps as CI, then:
  1. Tag check: `$v = (Get-Content package.json | ConvertFrom-Json).version; if ("v$v" -ne $env:GITHUB_REF_NAME) { throw "Tag $env:GITHUB_REF_NAME does not match package.json version $v" }`
  2. `npm run build`, `npx electron-builder --win --dir --publish never`, `node scripts/checkPackage.mjs`
  3. Smoke test the packaged app: `$env:HUB_EXE = "$PWD\release\win-unpacked\MindStack Agent Hub.exe"; npx vitest run test/e2e/smoke.test.ts`
  4. `npx electron-builder --win --prepackaged release/win-unpacked --publish always` with `env: GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`.

- [ ] **Step 4: Verify** — `npx vitest run` locally with `$env:CI = '1'` shows the crash test skipped and the rest passing. Validate both YAML files parse (`node -e "..."` with no YAML dependency is not possible; instead push the branch and check that CI runs green on the PR). The release workflow is verified after merge with the first tag (see the hand-off note below).

- [ ] **Step 5: Commit** — `ci: tests on pull requests, draft release on version tags`.

---

### Task 6: Licence and docs

**Files:**
- Create: `LICENSE`
- Modify: `package.json` (`"license": "MIT"`)
- Modify: `README.md`

- [ ] **Step 1: `LICENSE`** — standard MIT text, `Copyright (c) 2026 MindStack s.r.o.`

- [ ] **Step 2: README** — before "How it works", add **Install**: download `MindStack Agent Hub Setup <version>.exe` from the repository's Releases page and run it; no admin needed; the first run shows SmartScreen ("More info" → "Run anyway") because the installer is not signed; updates download by themselves and Help → `Restart to Update` applies them (or the next quit does). Under "Install and run", note that `npm start` keeps its data in `%APPDATA%\Agent Hub Dev`. Add **Releasing**: bump `version` in `package.json` in a PR, merge, tag `vX.Y.Z` on `main` and push the tag, wait for the Release workflow, check the draft release (installer, `latest.yml`, `.blockmap`), publish it. Add **Licence**: MIT for Agent Hub's own code; the bundled VSCodium (MIT) and Claude Code extension (Anthropic's terms) keep their own licences.

- [ ] **Step 3: Verify** — `npx vitest run test/docs` passes (doc tests exist for other pages).

- [ ] **Step 4: Commit** — `docs: install, release and licence`.

---

## Hand-off after the PR merges (needs the developer)

The update path end to end needs real published releases, which are public and outward-facing, so the developer starts it:

1. Tag `v0.1.0` on `main`; the Release workflow makes a draft; publish it; install it.
2. Bump to `0.1.1` in a PR, merge, tag, publish.
3. In the installed `0.1.0`: the Help dot appears; Help shows `Restart to Update`; with a chat working, clicking it shows the busy-chat warning (Cancel keeps the app running); confirming restarts into `0.1.1`. Repeat with a plain quit on another machine or profile. Time the silent install and start the app during it once.
