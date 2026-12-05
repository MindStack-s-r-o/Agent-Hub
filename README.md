# Agent Hub

A personal desktop window (Electron, Windows) that lists your Claude Code chats from all local
workspaces and shows each one in the real Claude Code VS Code extension. The hub runs your installed VS
Code as `serve-web` on `127.0.0.1` and embeds it. It has no chat logic of its own: what you read and type
is the extension, on the same session files, so a chat is the same chat in the hub, in normal VS Code
and in the CLI.

Why: VS Code's Agents window is a separate chat UI that shows thinking unreliably and lacks some of the
extension's commands and settings. Several chats can run at once; a chat lives in the hub or in normal VS
Code, never both.

This is a personal tool, not a product. "Claude" and "VS Code" are used only to describe what it works
with.

## Requirements

- Windows 11.
- VS Code installed for the current user (`%LOCALAPPDATA%\Programs\Microsoft VS Code`), with `code` on PATH.
- Claude Code CLI, logged in. Every chat runs under whatever account the CLI is signed in to.
- Node 24.
- Internet access for `npm run vendor` (first run, and after a pin changes): it downloads the pinned VSCodium
  server and Claude extension into `vendor/`. At run time the hub needs none for the editor itself.

## Install and run

```
npm install
npm start
```

`npm start` runs `scripts/start.mjs`: it builds `vendor/` (`scripts/vendor.mjs`: the pinned VSCodium web server,
the patched Claude extension and the helper extension; a no-op when `vendor/stamp.json` is current), rebuilds
the app with `scripts/build.mjs`, then launches Electron. `npm test` runs the tests.

## First run

1. The hub starts the vendored VSCodium server (`vendor\server`), with its extensions copied from
   `vendor\extensions` into `%APPDATA%\Agent Hub\server\extensions-<stamp>`. Nothing is downloaded or
   installed at run time.
2. When you open a folder for the first time, Claude asks its own trust question, once per folder.
   VS Code's workspace trust is off in the hub (decisions.md D19).

## Using it

- **New session**: pick a recent workspace (taken from your existing chats) or Browse, and a new chat
  opens in the right pane.
- **Attach**: pick existing chats from `~\.claude\projects` (multi-select). The list only holds chats you
  started here or attached; it is not filled with history.
- **Select** a chat to show it. Chats you switch away from keep running; a dot marks busy ones.
- Right-click a chat: **Archive / Unarchive** and **Detach** only change the hub's list (the chat itself
  is untouched; archiving does not stop a running chat). **Copy session ID**.
- **Open in VS Code**: moves the chat to a window of your normal VS Code and closes it in the hub. The
  first time, the hub offers to install its helper extension (`mindstack.agent-hub-helper`) into your
  normal VS Code, and asks for consent before doing so. Selecting the chat in the hub moves it back.
  If a chat is already running in normal VS Code or a terminal, the hub tells you instead of opening a
  second copy.
- Quitting while a chat is working asks for confirmation. On quit the hub stops the editor server's process
  tree.

## Where data lives

`%APPDATA%\Agent Hub\`:

- `state.json`: the hub's chat list, archive flags, the server port, preferences.
- `server\`: the embedded editor's data and settings, and `extensions-<stamp>\` (a copy of `vendor\extensions`;
  folders of older stamps are removed on start).
- `serve.log`: log of the editor server (`tkn=` redacted).
- `token`: the server's connection token (new each start). `electron\` is Electron's own profile.

The hub only reads `~\.claude` (chat files and the running-chat registry). It never writes there.

## The Claude extension patch

The extension turns two features off when it detects a remote VS Code (which the embedded one is). The two
checks are changed once, at vendor time (`scripts/patches.mjs`, run by `npm run vendor`), in the copy under
`vendor\extensions`; the original is kept as `extension.js.orig`. Your normal VS Code is never patched.

1. Dictation: removes the `env.remoteName` test from `isSpeechToTextEnabled()`, so the mic button and
   Ctrl+D work.
2. Streaming: sets `includePartialMessages` to always on, so replies stream instead of arriving at the end.

There is no update check: the extension version is pinned in `vendor.json`.

## Security notes

- `serve-web` and the helper channel listen on `127.0.0.1` only. `serve-web` always uses a connection
  token file; there is no tokenless mode.
- Tokens are 32 random bytes, regenerated on every start, compared in constant time, and `tkn=` is
  redacted from logs and the status line. The helper channel rejects connections that carry a browser
  `Origin` header and requires mutual authentication.
- Child processes get an environment rebuilt from the registry, not the hub's own, and are started
  without a shell.
- Workspace trust is off in the embedded VS Code (D19): the hub only opens folders you picked, and Claude
  keeps its own trust prompt. Don't point the hub at a repo you don't trust.
- The hub's data files are in your user profile; it does not tighten their permissions beyond that.

## Known limitations

- Personal tool: no installer, no other-machine setup, no review of the VS Code Server licence for
  redistribution.
- The Claude extension's commands, session files and registry are undocumented and may change. An
  extension update can break the patch or the hub's chat detection; the hub then shows a notice rather
  than failing silently.
- Memory: about 280 MB per workspace view plus about 250 MB per running chat.
- Windows only.

Manual check list: `docs/verification-2026-12.md`. Design: `docs/superpowers/specs/2026-12-04-agent-hub-design.md`.
