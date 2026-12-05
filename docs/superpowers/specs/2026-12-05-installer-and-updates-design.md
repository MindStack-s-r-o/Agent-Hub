# Installer, self-update and CI/CD

## Why

Agent Hub runs only from source today (`npm start`). Colleagues should install it from one `.exe` and get new versions
without doing anything, so a pin bump (a new Claude extension) reaches everyone.

## Goals

- A Windows installer anyone can run without admin rights.
- The installed app updates itself from GitHub Releases.
- Every pull request and push to `main` runs the build and the tests on Windows; a release needs them green.
- A version tag builds the installer, tests the packaged app and puts it in a release (CD).

Non-goals: code signing, a portable exe, MSIX/Store, macOS/Linux, Windows notifications, update settings (VS Code's
`update.mode`).

Anti-goals: an update that needs admin rights or a UAC prompt; an update that installs while chats are running.

## Approaches

Discussed with the developer on 2026-12-05:

- **NSIS per-user + electron-updater from GitHub Releases** (picked). Installs to `%LOCALAPPDATA%\Programs`, no admin,
  silent updates. Works unsigned (SmartScreen warning on first install only).
- MSIX: needs a trusted signing certificate (none yet), and its container redirects AppData writes for the app and,
  likely, the processes it starts (`claude.exe`, VSCodium's `node.exe`, VS Code).
- Portable single exe: unpacks the ~3,900 files of `vendor/` to `%TEMP%` on every start, and electron-updater cannot
  update it.
- Per-machine NSIS: every update needs admin.

## Design

### Packaging (electron-builder)

- Dev dependencies: `electron-builder`. `electron` and `ws` move to dev dependencies (electron-builder refuses
  `electron` in dependencies; `ws` is already bundled into `dist/main.js` by esbuild). `electron-updater` is bundled the
  same way, so the package ships no `node_modules`. Import it as the default export
  (`import updater from 'electron-updater'`), which works whether or not esbuild bundles it.
- Config in `package.json` under `build`: `appId` `cz.mindstack.agenthub`, `productName` `MindStack Agent Hub`,
  `directories.output` `release` (electron-builder's default `dist/` is where esbuild writes the app itself; `release/`
  goes in `.gitignore`), `win.target` `nsis` (x64), `win.icon` `assets/icon.ico`, `nsis.oneClick: true`,
  `nsis.perMachine: false`.
- `asar: false`: `vendor/server/node.exe` is spawned from `app.getAppPath()` (`src/main/main.ts:445`), and Windows
  cannot run a program from inside an asar archive. With asar off every path in the app stays as it is.
- Files shipped: `package.json`, `dist/**`, `assets/icon.ico`, `vendor/server/**`, `vendor/extensions/**`,
  `vendor/stamp.json`. Not `vendor/downloads` (the 270 MB of source archives). The packaged app is tested in CD (below),
  because electron-builder's default filters may drop files inside `vendor/server/node_modules`.
- Data the app writes at run time is under `%APPDATA%\Agent Hub` (server data dir and extensions copy:
  `src/main/serveWeb.ts:40`, `src/main/extensionsDir.ts`), so the updater can overwrite the install folder.
- `publish`: GitHub, `MindStack-s-r-o/Agent-Hub` (public, so the app needs no token to read releases).
- `npm run dist`: vendor, build, `electron-builder --win`.
- Dev and installed builds side by side: `scripts/start.mjs` sets `HUB_DATA_DIR` to `%APPDATA%\Agent Hub Dev` when it is
  not set. Otherwise both share one data folder and one single-instance lock, and each start deletes the other's
  179 MB extensions copy (`src/main/extensionsDir.ts:30-35`). The developer's current dev state stays in the old folder.

### Self-update (electron-updater), the way VS Code does it

The developer asked for VS Code's behaviour: it checks and downloads by itself, and the user restarts when it suits
them.

- Only when `app.isPackaged`. After startup, and every 4 hours (the hub stays open for days):
  `autoUpdater.checkForUpdates()`. It downloads in the background. No Windows notification (it would need
  `AppUserModelId` setup and repeat every 4 hours).
- The Help menu (`menuBar('help')` in `src/shared/menus.ts`) gets, above Toggle Developer Tools:
  - a header with the running version (`Version 0.2.0`);
  - one update item whose label follows the updater: `Check for Updates…` → `Checking for Updates…` →
    `Downloading Update…` → `Restart to Update`. Clicking it while checking or downloading does nothing.
  - In the dev build (`!app.isPackaged`) the update item is left out.
- When an update is downloaded, the Help name in the top bar shows a small dot (sent to the left panel over the
  existing `hub:ui` channel), like VS Code's badge on the gear.
- `Check for Updates…` clicked by hand answers in a message box when there is nothing new ("You're on the latest
  version.") or the check fails (the error). Automatic checks never show anything.
- `Restart to Update`: `autoUpdater.quitAndInstall(true, true)` (silent, start again after). It goes through the hub's
  own `before-quit` shutdown, so the busy-chat warning still applies; Cancel there leaves the update ready.
- If the user never clicks it, the update installs silently at the next normal quit (`autoInstallOnAppQuit`, the
  default), after the shutdown kills the server tree. Then the app does not restart itself.
- `autoUpdater.logger` writes to `update.log` in the data dir (`console` goes nowhere in a packaged GUI app), so a
  colleague stuck on an old version can be diagnosed.

### Tests (`.github/workflows/tests.yml`)

- On pull requests and pushes to `main` (Actions minutes are free for this public repo on standard runners).
  `windows-latest`, Node 24, shell `pwsh` (vitest fails under Git Bash).
- `npm ci`, `npm run vendor` (with `vendor/downloads` cached, keyed on `hashFiles('vendor.json')`), `npm run build`,
  `npm test`.
- `test/e2e/crash.test.ts` is skipped when `CI` is set: it needs a recent workspace from `~/.claude/projects` and a
  `claude.exe` start (`test/e2e/crash.test.ts:56-66`), which a fresh runner does not have. `smoke.test.ts` runs.

### CD (`.github/workflows/release.yml`)

- Starts when a Tests run on `main` (a push, not a pull request) finishes successfully (`workflow_run`), so the full test
  suite gates every release; works on the commit Tests passed on (`workflow_run.head_sha`). Developer's choice,
  2026-12-05: a merged version bump releases, no manual tag. A first job (ubuntu) reads the version and releases only
  if it is `x.y.z` and higher than every `v*` tag (`sort -V`); otherwise it stops. Then, same setup as Tests:
  1. (No tag check: the workflow makes the tag.)
  2. `electron-builder --win --dir` (unpacked app in `release/win-unpacked`).
  3. Run `smoke.test.ts` against `release/win-unpacked/MindStack Agent Hub.exe` (the test takes the executable from an
     env var, defaulting to the source tree as now). This checks the shipped files, not the source tree.
  4. `electron-builder --win --prepackaged release/win-unpacked --publish always` with
     `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}` and `contents: write`: the tested app is what ships.
  5. Release notes (developer's choice, 2026-12-05): into an empty draft description only, a fixed install header
     plus GitHub's generated notes (`releases/generate-notes`: PRs merged since the previous `v*` tag). The person
     publishing edits them. No CHANGELOG file.
  6. Tag the commit `v<version>` and push the tag, last: a failed run leaves no tag, so the next push or a re-run
     (or the next successful Tests run on `main`) retries; the tag pins the draft to the tested commit (publishing a draft without one tags whatever `main` is
     then). A tag pushed with `GITHUB_TOKEN` starts no workflow.
- It uploads the installer, `latest.yml` and the `.blockmap` (differential downloads) to a **draft** release
  (electron-builder's default). A person publishes the draft; installed apps see only published releases. This is the
  release gate.
- Release process: bump `version` in `package.json` in a PR, merge, check the draft, publish it.

### Docs

README: an "Install" section (download from Releases, SmartScreen "More info → Run anyway") and a "Releasing" section.

## Known costs and risks

- The installer is roughly 250–300 MB (the Claude extension alone is 179 MB). Updates are differential, but a Claude
  pin bump still downloads most of the extension.
- Unsigned: SmartScreen warns on first install, and electron-updater cannot check the publisher of an update; integrity
  rests on HTTPS and the SHA-512 in `latest.yml`.
- Locked files: the server runs with the install folder's `vendor\server` as its working folder
  (`src/main/serveWeb.ts:37`). Shutdown kills the tree, but a failed kill is only logged (`src/main/main.ts:557`). A
  surviving process would make the silent install fail to replace files. Verified by hand once (below), not guarded in
  code.
- A release that fails to start: the updater starts right after the window is created, before anything that can
  fail, so a check runs and an update downloaded in an earlier run installs on quit. But the error box blocks and the
  app quits after it, so a fast failure can cut a first download short; such users may need to reinstall by hand.
- The silent install runs after the window is gone, with no sign of progress. Starting the app during it can start a
  half-replaced install. Verified by hand once, not guarded in code.

## Licence

The developer confirmed on 2026-12-05: Agent Hub is published under MIT, and the CEO approves publishing the releases.
A `LICENSE` file (MIT, MindStack s.r.o.) is added, and `package.json` gets `"license": "MIT"`. MIT covers Agent Hub's
own code only: the README says the bundled VSCodium (MIT) and Claude Code extension keep their own licences.

## Verification

- `npm run dist`, then install the result on a clean user profile: starts, opens a chat.
- Publish a test release `vX.Y.Z`, install `vX.Y.Z-1`: the Help dot appears, Help shows `Restart to Update`, clicking
  it restarts into the new version (Help shows its version). Repeat with a plain quit instead: the update installs, the
  next start is the new version. `update.log` shows the checks. Time the install, and start the app during it once.
- `Check for Updates…` on the latest version shows the message box.
- Tests green on the PR; after the merge, Release produces a draft with the three files and the tag.

## Left to the builder

- The exact cache step and Node setup in the workflows.
- How the smoke test takes the packaged executable (env var name).
