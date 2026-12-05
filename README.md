# MindStack Agent Hub

A personal desktop window (Electron, Windows) that lists your Claude Code chats from all local
workspaces and shows each one in the real Claude Code VS Code extension. The hub runs a bundled, version-locked
VSCodium web server (with the Claude extension) on `127.0.0.1` and embeds one editor window in which all
chats run, each in its own folder. It has no chat logic of its own: what you read and type is the
extension, on the same session files, so a chat is the same chat in the hub, in normal VS Code and in the
CLI. Your normal VS Code is optional and untouched.

Why: VS Code's Agents window is a separate chat UI that shows thinking unreliably and lacks some of the
extension's commands and settings. Several chats can run at once; the hub won't open a chat that is open
in normal VS Code.

This is a personal tool, not a product. "Claude" and "VS Code" are used only to describe what it works
with.

## Requirements

- Windows 11.
- VS Code is optional: only "Open in VS Code" uses it (found in the per-user or system install, or as
  `code.cmd` on PATH). Without it the hub works and that menu item is hidden.
- Claude Code CLI, logged in. Every chat runs under whatever account the CLI is signed in to.
- Node 24. Nothing else: Python is not needed to build or run it.
- Internet access for `npm run vendor` (first run, and after a pin changes): it downloads the pinned VSCodium
  server and Claude extension into `vendor/`. At run time the hub needs none for the editor itself.

## Install and run

```
npm install
npm start
```

`npm start` runs `scripts/start.mjs`: it builds `vendor/` (`scripts/vendor.mjs`: the pinned VSCodium web server,
the patched Claude extension and the helper extension; a no-op when `vendor/stamp.json` is current), rebuilds
the app with `scripts/build.mjs`, then launches Electron. The first `npm start` therefore downloads the
pinned server and extension (`npm run vendor` by hand does the same). `npm test` runs the tests.

If you ran an earlier version, remove its bridge from your normal VS Code once:
`code --uninstall-extension mindstack.agent-hub-helper`.

### Bumping a pin

The editor is pinned in `vendor.json`:

- `server`: `url` (the VSCodium `reh-web` win32-x64 `.tar.gz` release asset) and `sha256` of that file.
- `claude`: `version`, `dir` (the folder the extension gets in `vendor/extensions/`, named
  `anthropic.claude-code-<version>-win32-x64`; it must follow the new version), `url` (Open VSX `.vsix`)
  and `sha256` of that file.

Get a hash from the release's `.sha256` file (the server), or download the file and run
`Get-FileHash -Algorithm SHA256 <file>`; the vendor build refuses a download whose hash differs.
To update one: change every field above that depends on the version, run `npm run vendor`, then `npm test`,
then the checks marked "on bump" in `docs/verification-2026-12.md`. If a patch in `scripts/patches.mjs` no longer fits, the vendor build
fails with the patch name; fix the patch (the folder patch uses minified names, the others anchor on
text), don't bump around it. `npm run vendor` is a no-op while `vendor/stamp.json` matches the pins, the
helper build, the patch code and the patched extension on disk.

## First run

1. The hub starts the vendored VSCodium server (`vendor\server`), with its extensions copied from
   `vendor\extensions` into `%APPDATA%\Agent Hub\server\extensions-<stamp>`. Nothing is downloaded or
   installed at run time.
2. When you open a folder for the first time, Claude asks its own trust question, once per folder.
   VS Code's workspace trust is off in the hub (decisions.md D19).

## Using it

- **New session**: pick a recent workspace (taken from your existing chats) or Browse, and a new chat
  opens in the right pane, in that folder. All chats share one editor window; the chat panel has no way
  to start or open another chat itself (New session, Session history, Fork and similar are removed).
- **Attach**: pick existing chats from `~\.claude\projects` (multi-select). The list only holds chats you
  started here or attached; it is not filled with history.
- **Select** a chat to show it. Chats you switch away from keep running; a dot marks busy ones.
- Right-click a chat: **Close** closes the chat's panel in the editor, which ends its `claude.exe` (it asks first when
  the chat is working; the chat stays in the list and opens again with a click). **Archive / Unarchive** only change
  the list (archiving does not stop a running chat). **Detach** removes the chat from the list, closing it first when it
  runs in the hub. **Copy session ID**. **Reload editor** reloads the editor window (asks first when a chat is working).
- The editor has no tabs, no menus, no command palette and no other VS Code controls (the hub switches them off, D30). If
  the editor gets stuck, right-click a chat and choose **Reload editor**.
- The **System / Light / Dark** button in the panel header sets the theme of the whole app; System follows Windows.
- **Open in VS Code** (only shown when VS Code is found): runs VS Code's `Code.exe` with its `cli.js` (the same as `code <folder>`) for the chat's folder and
  nothing else; the chat stays in the hub. If you then resume the same chat in VS Code, two Claude
  processes write one session file: close it in one of them. The hub warns once when a chat is open in
  both. Selecting a chat that is already open in VS Code (or running in a terminal) tells you instead of
  opening a second copy.
- Quitting while a chat is working asks for confirmation. On quit the hub stops the editor server's process
  tree.

## Where data lives

`%APPDATA%\Agent Hub\`:

- `state.json`: the hub's chat list, archive flags, the server port, preferences.
- `server\`: the embedded editor's data and settings, and `extensions-<stamp>\` (a copy of `vendor\extensions`;
  folders of older stamps are removed on start).
- `no-folder\`: an empty folder the hub owns. A chat the hub did not place gets this instead of your home
  folder (and the hub says so).
- `serve.log`: log of the editor server (`tkn=` redacted).
- `token`: the server's connection token (new each start). `electron\` is Electron's own profile.

The hub only reads `~\.claude` (chat files and the running-chat registry). It never writes there. The
editor server is always force-stopped on quit, so Claude's `~\.claude\ide\*.lock` files from past runs
accumulate; they are harmless and can be deleted by hand while the hub is closed.

## The Claude extension patch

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

There is no update check: the extension version is pinned in `vendor.json`.

## Security notes

- The editor server and the helper channel listen on `127.0.0.1` only. The server is started with a
  connection token file; there is no tokenless mode.
- Tokens are 32 random bytes, regenerated on every start, compared in constant time, and `tkn=` is
  redacted from logs and the status line. The helper channel rejects connections that carry a browser
  `Origin` header and requires mutual authentication.
- Child processes get an environment rebuilt from the registry, not the hub's own, and are started
  without a shell. The editor server (and its extension host) additionally loses every `VSCODE_*` and
  `ELECTRON_*` variable plus `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT` and `CLAUDE_CODE_SSE_PORT` (markers of a parent
  session); your own `NODE_*` (for example `NODE_EXTRA_CA_CERTS`) and `CLAUDE_CODE_*` settings stay.
- Workspace trust is off in the embedded VS Code (D19): the hub only opens folders you picked, and Claude
  keeps its own trust prompt. Don't point the hub at a repo you don't trust.
- The hub's data files are in your user profile; it does not tighten their permissions beyond that.

## Known limitations

- Personal tool: no installer, no other-machine setup, no review of the VSCodium server and Open VSX
  extension licences for redistribution.
- The Claude extension's commands, session files and registry are undocumented and may change. Because the
  extension is pinned, an update shows up as a failing `npm run vendor` when you bump (a patch no longer
  fits) or as broken chat detection; it never changes under you at run time.
- Memory: one editor window (all folders) plus about 250 MB per running chat.
- Windows only.

Manual check list: `docs/verification-2026-12.md`. Decisions: `docs/decisions.md`. Design:
`docs/superpowers/specs/2026-12-04-agent-hub-design.md` and, for the single window and the VSCodium bundle,
`docs/superpowers/specs/2026-12-05-single-window-design.md`.
