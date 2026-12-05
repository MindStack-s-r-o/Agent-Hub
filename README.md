<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/logo-name-dark.svg">
  <img src="./assets/logo-name.svg" alt="Agent Hub" height="120">
</picture>

# MindStack Agent Hub

Control Claude Code across all your workspaces from one window.

Agent Hub is a Windows desktop app that lists your Claude Code chats from every local workspace and lets
you run several at once, switching between them with one click. It works alongside VS Code: chats are the
same chats you see in VS Code and the CLI, and any chat's folder opens in VS Code from its menu.

The chats are rendered by the Claude Code extension itself, not a look-alike. Agent Hub ships its own
VSCodium (the open-source build of VS Code) and its own copy of the Claude Code extension for it, so you
get everything the extension does: streaming, thinking, slash commands, settings, diffs, dictation.

## What it is, and what it is not

I made Agent Hub as a reaction to VS Code's Agents window, which in my daily use lost messages, did not show
Claude's output as it streams the way the Claude extension and the terminal do, and misreported whether a session
was working or waiting. So the hub doesn't reimplement any of that: the chat you see is the
Claude extension itself, and a session's state comes from Claude Code's own files.

- **Deliberately simple.** Agent Hub has no agent features of its own, unlike agent tools built into editors
  such as VS Code's Agents window. Everything agent-related (models, tools, permissions, memory, slash commands)
  stays with Claude Code. The hub only watches your Claude Code chats across the whole computer, shows their state
  in one place and lets you switch between them. When Claude Code gets a new feature, you get it in the hub
  through the bundled extension, without the hub having to learn it.
- **Not tied to one login.** The hub has no account. Chats run under whatever account `claude.exe` is signed in
  to, and your chat history is Claude Code's local files (`~\.claude`), not something kept by the hub or an
  online account. Switch the login in Claude Code and the chats in the hub carry on under the new one, with
  their history intact. This differs from apps you sign in to with one account, such as the Claude desktop app.

"Claude" and "VS Code" are used only to describe what Agent Hub works with; it is not made by Anthropic
or Microsoft.

- [Install](#install): to use the hub.
- [Development](#development): to build, test and release it.

## Install

### What you need

- Windows 10 or 11 (tested on Windows 11).
- Claude Code (`claude.exe`), installed and signed in. Every chat runs under whatever account it is signed in to.

That is all. Everything else (the editor and the Claude extension) comes with the installer. VS Code is optional:
only **Open Folder in VS Code** uses it (found in the per-user or system install, or as `code.cmd` on PATH);
without it that button and menu item are hidden.

### Download and install

1. Download **`MindStack-Agent-Hub-Setup-<version>.exe`** from the
   [latest release](https://github.com/MindStack-s-r-o/Agent-Hub/releases/latest) (all versions:
   [Releases](https://github.com/MindStack-s-r-o/Agent-Hub/releases)).
2. Run it. It installs for your user only, into `%LOCALAPPDATA%\Programs\agent-hub`, without admin rights, and
   adds Start menu and desktop shortcuts.
3. The installer is not code-signed, so Windows SmartScreen warns the first time: choose **More info**, then
   **Run anyway**.

### Updates

Updates work like VS Code's: the hub checks for a new version at start and every 4 hours and downloads it by
itself. A dot on **Help** means one is ready; **Help → Restart to Update** installs it and starts the new version
(the usual warning about working chats comes first). If you don't, it installs the next time you quit.
**Help → Check for Updates…** checks right away, and Help shows the version you run.

### Uninstall

Windows Settings → Apps → **MindStack Agent Hub** → Uninstall. Your hub data in `%APPDATA%\Agent Hub` stays (see
[Where data lives](#where-data-lives)); delete that folder by hand to remove it too. Your chats in `~\.claude` are
Claude Code's and are never touched.

If you used a source build from before the installer, remove its bridge from your normal VS Code once:
`code --uninstall-extension mindstack.agent-hub-helper`.

## Using it

The window looks like the VS Code Agents window: a top bar with the hub's own menus, a sessions sidebar on
the left and the chat in a rounded panel. The hub draws everything around the chat; the chat itself is the
extension's. When you open a folder for the first time, Claude asks its own trust question, once per folder
(VS Code's workspace trust is off in the hub, decisions.md D19).

- **New Session** (top of the sidebar, File menu, Ctrl+N): pick a recent folder (taken from your existing
  chats) or Browse, and a new chat opens in the right panel, in that folder. The **+** on a folder row starts
  one in that folder without the picker. All chats share one editor window; the chat panel has no way to
  start or open another chat itself (New session, Session history, Fork and similar are removed).
- **Attach Existing Chats** (sidebar, File menu): pick existing chats from `~\.claude\projects`
  (multi-select, type to filter). The list only holds chats you started here or attached; it is not filled
  with history.
- **Sessions** are grouped by folder, newest first. Each row shows the chat's state (Working, Needs you,
  Error, Idle, Stopped) and the time of its last activity. Click a row to show the chat. Chats you switch
  away from keep running. The filter button next to **Sessions** shows All Sessions, Needs You or Working.
  Folder rows collapse and expand (**Collapse All** and **Expand All** are in the sidebar's **More Actions…** menu;
  **Collapse All** is also in the menu of a right-click on empty sidebar space); **Archived** is the collapsed group at the end.
- Hover a row for **Stop** (only while the chat runs in the hub) and **Archive**. Right-click a row (or press
  Shift+F10) for the full menu: **Open**, **Stop** (ends the chat's `claude.exe`; it asks first when the chat is
  working; the chat stays in the list and opens again with a click), **Archive**, **Open Folder in VS Code**,
  **Copy Session ID**, **Detach** (also the Delete key, which asks first). A folder row's menu has **New Session
  in <folder>**, **Open Folder in VS Code**, **Copy Path** and **Archive Stopped Sessions**.
- **Archive** stops a running chat first (it asks when the chat is working), then moves it into Archived. It
  never opens the chat. **Unarchive** moves it back without opening it; **Unarchive and Open** (Enter, or a click on an
  archived row) unarchives and opens it. **Detach** removes the chat from the list, closing it first when it runs in the hub.
- Menu bar: **File** (New Session, Attach Existing Chats, Exit), **View** (Theme: System / Light / Dark, Zoom In,
  Zoom Out, Reset Zoom, **Reload Editor**, which asks first when a chat is working) and **Help** (the version,
  **Check for Updates…** / **Restart to Update**, Toggle Developer Tools). The theme sets the whole app; System
  follows Windows.
- Shortcuts, anywhere in the window: Ctrl+N (New Session), Ctrl+= / Ctrl+- / Ctrl+0 (zoom, saved),
  Ctrl+Shift+I (developer tools of the hub's own view), Alt+F / Alt+V / Alt+H (open a menu), Esc (close a
  menu, picker or message). In the sidebar: Up / Down, Left / Right (collapse or expand a folder), Enter, Delete.
- The editor has no tabs, no menus, no command palette and no other VS Code controls (the hub switches them off, D30). If
  the editor gets stuck, choose **View > Reload Editor**.
- Errors and warnings appear as a message at the bottom right, with the button that fixes them where there is
  one. Progress ("Starting the editor…") shows in the sidebar and in the panel area, not as a message.
- **Open Folder in VS Code** (next to the folder name in the top bar, and in the row menus; only shown when VS Code is found): runs VS Code's `Code.exe` with its `cli.js` (the same as `code <folder>`) for the chat's folder and
  nothing else; the chat stays in the hub. If you then resume the same chat in VS Code, two Claude
  processes write one session file: close it in one of them. The hub warns once when a chat is open in
  both ("This chat is open both here and elsewhere. Close it in one of them to avoid conflicting edits.").
  Selecting a chat that is already open in another editor says "This chat is open elsewhere. Close it there,
  then select it again." and does not open a second copy; a chat running outside an editor (a terminal, the
  SDK) says "This chat is also running elsewhere; opening it here too may conflict." and opens.
- Quitting while a chat is working asks for confirmation. On quit the hub stops the editor server's process
  tree.

## How it works

The hub runs the bundled, version-locked VSCodium web server (with the Claude extension) on `127.0.0.1`
and embeds one editor window in which all chats run, each in its own folder. It has no chat logic of its
own: what you read and type is the extension, on the same session files, so a chat is the same chat in
the hub, in VS Code and in the CLI. Your normal VS Code is never changed. The hub won't open a chat that
is already open in VS Code.

On start, the extensions bundled with the hub are copied into `%APPDATA%\Agent Hub\server\extensions-<stamp>`.
Nothing is downloaded or installed at run time, except the hub's own updates.

## Where data lives

`%APPDATA%\Agent Hub\` (a development build uses `%APPDATA%\Agent Hub Dev\` instead):

- `state.json`: the hub's chat list, archive flags, the server port, preferences.
- `server\`: the embedded editor's data and settings, and `extensions-<stamp>\` (a copy of the bundled extensions;
  folders of older stamps are removed on start).
- `no-folder\`: an empty folder the hub owns. A chat the hub did not place gets this instead of your home
  folder (and the hub says so).
- `serve.log`: log of the editor server (`tkn=` redacted).
- `update.log`: the updater's checks and downloads (installed app only).
- `token`: the server's connection token (new each start). `electron\` is Electron's own profile.

The program itself is in `%LOCALAPPDATA%\Programs\agent-hub`. The hub only reads `~\.claude` (chat files and the
running-chat registry). It never writes there. The editor server is always force-stopped on quit, so Claude's
`~\.claude\ide\*.lock` files from past runs accumulate; they are harmless and can be deleted by hand while the hub
is closed.

## Security notes

- The editor server and the helper channel listen on `127.0.0.1` only. The server is started with a
  connection token file; there is no tokenless mode.
- Tokens are 32 random bytes, regenerated on every start, compared in constant time, and `tkn=` is
  redacted from logs and messages. The helper channel rejects connections that carry a browser
  `Origin` header and requires mutual authentication.
- Child processes get an environment rebuilt from the registry, not the hub's own, and are started
  without a shell. The editor server (and its extension host) additionally loses every `VSCODE_*` and
  `ELECTRON_*` variable plus `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_CODE_SSE_PORT` (markers of a parent
  session); your own `NODE_*` (for example `NODE_EXTRA_CA_CERTS`) and `CLAUDE_CODE_*` settings stay.
- Workspace trust is off in the embedded VS Code (D19): the hub only opens folders you picked, and Claude
  keeps its own trust prompt. Don't point the hub at a repo you don't trust.
- The hub's data files are in your user profile; it does not tighten their permissions beyond that.
- Installers and updates are not code-signed. An update is checked against the SHA-512 in the release's
  `latest.yml`, both downloaded over HTTPS from this repository's published releases, so whoever can publish a
  release here can ship an update.

## Known limitations

- The installer is not code-signed: SmartScreen warns on the first install (see [Install](#install)).
- The Claude extension's commands, session files and registry are undocumented and may change. Because the
  extension is pinned, an update shows up as a failing `npm run vendor` when you bump (a patch no longer
  fits) or as broken chat detection; it never changes under you at run time.
- Memory: one editor window (all folders) plus about 250 MB per running chat.
- Windows only.

## Development

### What you need

- Windows 10 or 11.
- Node 24 (with npm 11). Python is not needed.
- Git, and internet access for `npm run vendor` (the first run, and after a pin changes): it downloads the pinned
  VSCodium server and Claude extension (about 270 MB) into `vendor/`.
- Claude Code (`claude.exe`), signed in, to use the hub you run.

### Build and run

```
npm install
npm start
```

`npm start` runs `scripts/start.mjs`: it builds `vendor/` (`scripts/vendor.mjs`: the pinned VSCodium web server,
the patched Claude extension and the helper extension; a no-op when `vendor/stamp.json` is current), rebuilds
the app with `scripts/build.mjs`, then launches Electron. The first `npm start` therefore downloads the
pinned server and extension (`npm run vendor` by hand does the same). A development build keeps its data in
`%APPDATA%\Agent Hub Dev`, so it runs next to an installed hub, and has no updater.

npm 11 runs a package's install scripts only when `allowScripts` in `package.json` approves it (electron, esbuild,
vsce-sign). After bumping one of them, approve the new version with `npm install-scripts approve <package>`.

### Tests

`npm run build`, then `npm test` (vitest). Run them from PowerShell: under Git Bash vitest fails to find its runner.
Spell the working directory's drive letter in upper case (`C:\Repos\Agent-Hub`): with a lower-case `c:\` every test file
fails.
The e2e tests start the built app with the vendored server, so they need `npm run vendor` and `npm run build`
first; `test/e2e/crash.test.ts` is skipped on CI (it needs a recent workspace and a signed-in `claude.exe`).

### Build the installer

`npm run dist` builds the installer into `release\` (`MindStack Agent Hub Setup <version>.exe`, `latest.yml` and a
`.blockmap`, which the updater reads) with electron-builder, and checks that every `vendor\` file made it into the
package. `vendor/` is copied into the package as-is by `scripts/afterPack.cjs`. To try the packaged app without
installing it, run `release\win-unpacked\MindStack Agent Hub.exe`; with `HUB_EXE` set to that path,
`npx vitest run test/e2e/smoke.test.ts` smoke-tests it.

### Bumping a pin

The editor is pinned in `vendor.json`:

- `server`: `url` (the VSCodium `reh-web` win32-x64 `.tar.gz` release asset) and `sha256` of that file.
- `claude`: `version`, `dir` (the folder the extension gets in `vendor/extensions/`, named
  `anthropic.claude-code-<version>-win32-x64`; it must follow the new version), `url` (Open VSX `.vsix`)
  and `sha256` of that file.

Get a hash from the release's `.sha256` file (the server), or download the file and run
`Get-FileHash -Algorithm SHA256 <file>`; the vendor build refuses a download whose hash differs.
To update one: change every field above that depends on the version, run `npm run vendor`, then `npm test`,
then the checks marked "on bump" in [docs/verification.md](docs/verification.md). If a patch in `scripts/patches.mjs` no longer fits, the vendor build
fails with the patch name; fix the patch (the folder patch uses minified names, the others anchor on
text), don't bump around it. `npm run vendor` is a no-op while `vendor/stamp.json` matches the pins, the
helper build, the patch code and the patched extension on disk. A pin bump reaches users with the next release.

### The Claude extension patch

The extension in `vendor\extensions` is changed once, at vendor time (`scripts/patches.mjs`, run by
`npm run vendor`); the original `extension.js` is kept as `extension.js.orig`. Your normal VS Code is never
patched. A patch that doesn't fit fails the build.

1. Dictation: removes the `env.remoteName` test from `isSpeechToTextEnabled()` (the editor counts as
   remote), so the mic button and Ctrl+D work.
2. Streaming: sets `includePartialMessages` to always on, so replies stream instead of arriving at the end.
3. Folder per chat: the panel asks the helper extension (`globalThis.__agentHubCwd`) for the chat's
   folder, else the hub-owned `no-folder`; never your home folder.
4. No chat opening from inside the editor: the `new_conversation_tab` and `open_in_editor` handlers do
   nothing, and `package.json` and the chat UI script lose the commands, keybindings, views, buttons and
   slash commands that open or start a chat (decisions.md D24).
5. SDK-written chats are listed. Only an `sdk-ts` chat was verified to resume; Attach still hides `sdk-cli`
   chats (decisions.md D23).

The extension itself never updates: its version is pinned in `vendor.json`.

### Releasing

1. Bump `version` in `package.json` in a pull request (on its own or with the change it ships) and merge it.
2. The merge to `main` runs the Tests workflow (`.github/workflows/tests.yml`, which also runs on every pull
   request). When it passes, the Release workflow (`.github/workflows/release.yml`) checks the version: if it is
   higher than every `v*` tag, it builds and smoke-tests the packaged app, uploads the installer, `latest.yml` and
   the `.blockmap` to a **draft** release, and tags the tested commit `v<version>`. Without a higher version
   nothing is released. If a run fails, no tag is made: fix it in a new pull request, or re-run the job.
3. Check the draft on GitHub and publish it. It has the installer, `latest.yml` and the `.blockmap`, and a
   description the workflow wrote: a short install note and GitHub's list of pull requests merged since the last
   release (so pull request titles are the changelog). Edit it as you like; a re-run never overwrites it. Installed
   hubs see only published releases.

Keep old releases: an update downloads only the changed parts of the installer by comparing with the previous
release's `.blockmap`.

### Docs

- [docs/overview.md](docs/overview.md): what the hub is and how it fits together.
- [docs/decisions.md](docs/decisions.md): every decision that holds today, and why (the installer, updates and
  releases are D36–D39).
- [docs/lockdown.md](docs/lockdown.md): what the hub switches off in the embedded editor.
- [docs/verification.md](docs/verification.md): the manual checks.
- [docs/planned/](docs/planned/): what is planned or still open.

`docs/` describes the hub as it is now; past designs and plans are in git history.

## Licence

Agent Hub's own code is under the [MIT licence](LICENSE). The installer also contains VSCodium (MIT) and the
Claude Code extension, which keep their own licences; the extension is Anthropic's, under Anthropic's terms.
