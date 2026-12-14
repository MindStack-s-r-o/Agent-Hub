<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/logo-name-dark.svg">
  <img src="./assets/logo-name.svg" alt="Agent Hub" height="120">
</picture>

# MindStack Agent Hub

Control Claude Code and Codex across all your workspaces from one window.

Agent Hub is a Windows desktop app that lists your Claude Code and Codex chats from every local workspace and lets you
run several at once, switching between them with one click. The chats are the same ones you see in VS Code and
the CLI, rendered by the Claude Code or the Codex extension itself: the hub ships its own VSCodium and its own copy of
each extension, so you get streaming, thinking, slash commands, settings and diffs as they are (dictation in Claude chats).

- **Deliberately simple.** The hub has no agent features of its own. Models, tools, permissions, memory and slash
  commands stay with Claude Code and Codex; the hub only shows your chats and their state in one place.
- **Not tied to one login.** The hub has no account. Chats run under whatever account `claude.exe` is signed in
  to, and the history is Claude Code's local files (`~\.claude`). Codex chats run under the account of your Codex home
  (`~\.codex`, or `CODEX_HOME`); you sign in inside the Codex chat.

"Claude", "Codex" and "VS Code" are used only to describe what Agent Hub works with; it is not made by Anthropic,
OpenAI or Microsoft.

## Install

You need Windows 10 or 11 and a Claude account, a ChatGPT or OpenAI account for Codex chats, or both. Everything else comes
with the installer, the agents too: the Claude extension brings its own `claude.exe` and the Codex extension its own
`codex.exe`. If you already use Claude Code or Codex, the hub shares their sign-in and chats (`~\.claude`, `~\.codex`). VS Code
is optional: only **Open Folder in VS Code** and file links in Claude chats use it.

1. Download **`MindStack-Agent-Hub-Setup-<version>.exe`** from the
   [latest release](https://github.com/MindStack-s-r-o/Agent-Hub/releases/latest).
2. Run it. It installs for your user only, without admin rights.
3. The installer is not code-signed, so SmartScreen warns the first time: choose **More info**, then **Run anyway**.

The hub updates itself: it downloads new versions in the background and installs them on **Help → Restart to
Update** or the next time you quit.

To uninstall: Windows Settings → Apps → **MindStack Agent Hub**. Your hub data in `%APPDATA%\Agent Hub` stays;
delete it by hand if you want. Your chats in `~\.claude` and `~\.codex` are never touched.

## Using it

- **New Session** (Ctrl+N): pick a workspace folder and an agent, **Claude Code** or **Codex**. An agent that can't
  start says why on its card. Model, effort and permissions are set in the chat itself.
- **Attach Existing Chats**: pick chats you already have, from VS Code or the CLI, to add them to the list.
- Each row shows its chat's state: Working, Needs you, Idle, Error or Stopped. Click a row to switch; the other chats
  keep running. A row's menu has **Stop** (ends what the chat is doing; it reopens when you select it), **Archive**,
  **Detach** (out of the hub, still on disk) and **Open Terminal** (Ctrl+`, in the chat's folder).
- Chats open when you quit reopen at the next start, with the one you were on in front.
- Inside a chat, the agent's own chat history works: a chat you pick there opens as a hub chat. In Codex, **Branch in new
  chat** gives the branch its own row, and the chat it came from reads Stopped. Codex's own **New chat** button is hidden:
  start chats with New Session, so the hub knows their folder.
- If Codex isn't signed in yet, its chat asks you to sign in. Codex may also ask to finish its Windows sandbox setup once
  (see [Known limitations](#known-limitations)).

## How it works

The hub runs the bundled, version-locked VSCodium web server (with the Claude and Codex extensions) on `127.0.0.1` and
embeds one editor window in which all chats run, each in its own folder. A Claude chat's state comes from Claude Code's
own files; a Codex chat's from the Codex process the hub runs for its window, through a patch of the extension. Codex
starts with your first Codex chat, not before. Your normal VS Code is never changed, and the hub won't open a chat that is
already open in another editor (a chat running in a terminal gets a warning).

Data lives in `%APPDATA%\Agent Hub\` (`%APPDATA%\Agent Hub Dev\` for a development build): `state.json` (chat
list and preferences), `server\` (the embedded editor's data), `serve.log`, `update.log`. The hub only reads
`~\.claude` and your Codex home; it never writes there (it reads a Codex chat's lock file once, to tell whether another
process holds the chat).

## Security notes

- The editor server and the helper channel listen on `127.0.0.1` only, with 32-byte tokens regenerated on every
  start and redacted from logs. The helper channel rejects browser `Origin` headers and requires mutual
  authentication.
- Child processes get an environment rebuilt from the registry and are started without a shell.
- Workspace trust is off in the embedded editor (decisions.md D19); Claude keeps its own trust prompt. Don't point
  the hub at a repo you don't trust.
- Installers and updates are not code-signed. Updates are checked against the SHA-512 in the release's
  `latest.yml`, so whoever can publish a release here can ship an update.

## Known limitations

- Windows only.
- The Claude extension's commands, session files and registry are undocumented and may change. The extension is
  pinned, so a change shows up as a failing `npm run vendor` on a bump, never at run time.
- Memory: one editor window plus about 250 MB per running Claude chat. Codex chats share one `codex.exe` (about 100 MB), and
  each further chat adds little.
- Codex's Windows sandbox setup is Codex's own, not the hub's. The first time a Codex chat needs it, Codex's extension shows
  "Finish Windows setup to continue" and, on Continue, asks for administrator rights once. It then leaves two local users
  (`CodexSandboxOffline`, `CodexSandboxOnline`), the group `CodexSandboxUsers`, four Windows Firewall block rules for the
  offline user, and read access for that group on parts of your user profile (a step that takes a few minutes and runs without
  administrator rights). Codex makes the same setup in VS Code and in its CLI, and it stays on the machine after you uninstall
  the hub; the hub neither runs it nor changes it.
- Codex chats that ran with full access (no approvals, no sandbox) are not listed in Attach; they open only from Codex's
  Recent chats, after a question.
- File links in a Codex chat open in the embedded editor, not in VS Code.
- An older hub reading the same `state.json` (the roaming `%APPDATA%\Agent Hub`) sends Codex chats to Claude.

## Development

You need Node 24 (npm 11), Git, and internet access for the first `npm run vendor`, which downloads the pinned
VSCodium server, Claude extension and Codex extension (about 720 MB; unpacked, the Codex extension alone is 1.3 GB)
into `vendor/`.

```
npm install
npm start
```

`npm start` builds `vendor/` if needed (`scripts/vendor.mjs`), builds the app and launches Electron. npm 11 runs
install scripts only for packages approved in `allowScripts` in `package.json`; after bumping one, run
`npm install-scripts approve <package>`.

**Tests:** `npm run build`, then `npm test`. Run them from PowerShell with an upper-case drive letter
(`C:\Repos\Agent-Hub`): under Git Bash, or with `c:\`, vitest fails. The e2e tests need `npm run vendor` first.

**Installer:** `npm run dist` builds it into `release\`. `release\win-unpacked\MindStack Agent Hub.exe` runs the
packaged app without installing it.

**Bumping a pin:** the server and the extensions are pinned in `vendor.json` (URL and `sha256`; each entry of
`extensions` also has `key`, `version`, `dir` and `patcher`). Every build vendors both the Claude and the Codex
extension. Change a pin, run `npm run vendor`, `npm test`, then the "on bump" checks in
[docs/verification.md](docs/verification.md). Each extension is patched at vendor time by its patcher: Claude's by
`scripts/patches.mjs` (dictation, streaming, folder per chat, no chat opening from inside the editor, SDK chats
listed), Codex's by `scripts/patchesCodex.mjs` (folder per chat, a tap on its app-server, no chat opening or chat list from inside the editor); a patch that no
longer fits fails the build with its name: fix the patch, don't bump around it.

**Releasing:** bump `version` in `package.json` in a pull request and merge it. When the tests pass on `main`, the
Release workflow builds and smoke-tests the installer, uploads it to a **draft** release and tags the commit.
Check the draft on GitHub and publish it; installed hubs see only published releases. Keep old releases: updates
download only the changed parts against the previous `.blockmap`.

### Docs

- [docs/overview.md](docs/overview.md): what the hub is and how it fits together.
- [docs/decisions.md](docs/decisions.md): every decision that holds today, and why.
- [docs/lockdown.md](docs/lockdown.md): what the hub switches off in the embedded editor.
- [docs/verification.md](docs/verification.md): the manual checks.
- [docs/planned/](docs/planned/): what is planned or still open.

## Licence

Agent Hub's own code is under the [MIT licence](LICENSE). The installer also contains VSCodium (MIT), the Claude Code
extension and OpenAI's Codex extension (`openai.chatgpt`, with its bundled Codex CLI), which keep their own licences:
the Claude Code extension is Anthropic's, under Anthropic's terms; the Codex extension is OpenAI's, under OpenAI's
terms (<https://openai.com/policies/row-terms-of-use>). The programs bundled in the Codex extension's
`bin\windows-x86_64` keep their own licences: the Codex CLI (`codex.exe`) and the helpers beside it
(`codex-command-runner.exe`, `codex-windows-sandbox-setup.exe`, `codex-code-mode-host.exe`, and
`codex-resources\voice\bin\codex-voice-host.exe`) are built from [openai/codex](https://github.com/openai/codex)
(Apache-2.0, Copyright 2025 OpenAI, with its NOTICE), and `rg.exe` is [ripgrep](https://github.com/BurntSushi/ripgrep)
(MIT or the Unlicense). The voice runtime in `codex-resources\voice` also holds GStreamer and GLib (LGPL-2.1), opus,
zlib, PCRE2, libffi and proxy-libintl, whose licence texts ship beside it in `licenses`, and Microsoft's Visual C++
runtime `vcruntime140.dll`, under Microsoft's terms. The installer does not yet carry the Apache-2.0 licence and NOTICE
of the Codex programs or ripgrep's licence ([docs/planned/open-items.md](docs/planned/open-items.md)). The agent
icons are the Claude and OpenAI marks, their owners' trademarks, used to name their products; their path data comes from
[lobe-icons](https://github.com/lobehub/lobe-icons) (MIT, Copyright (c) 2023 LobeHub), whose notice ships in the app's
renderer bundles.
