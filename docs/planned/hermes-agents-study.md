# Study: running Hermes agents in the hub

What it would take for the hub to list, start, resume and show the state of **Hermes Agent** chats next to its
Claude Code chats. Hermes Agent is Nous Research's open-source (MIT) agent; this study read the 0.19.0 source from PyPI
and its README on 2026-12-10. The Hermes docs site was not reachable from the study's sandbox, so everything below
comes from the source and README, not the docs. No hub code was changed.

## Summary

- **It is feasible.** Hermes now runs natively on Windows: a PowerShell installer puts it under `%LOCALAPPDATA%\hermes`.
  It keeps every session in one SQLite file, resumes any session by id from its terminal UI, and speaks ACP (Agent
  Client Protocol, an open JSON-RPC protocol between editors and coding agents).
- **The main decision is about the product, not the code.** The README, the overview and D1 describe a hub *for Claude
  Code* that shows *the real Claude extension*. Hermes has no extension of that standing. Adding it changes what the hub
  is, so the owner has to decide it first.
- **Recommended path (option A):** run Hermes' own terminal UI in the chat's terminal (the D40 machinery) and read
  Hermes' session file to list and attach chats. This keeps D1's rule (show the agent's own UI, never a chat UI of our
  own) and reuses most of what the hub already has. Its cost: for Hermes chats the hub sees only Stopped and Idle
  (running), not Working or Needs you, because Hermes writes no live status to disk by default.
- **Rough size of option A:** medium, comparable to the chat terminal feature (D40), plus one new reader for Hermes'
  session file. Most of the work is making the hub's Claude-only parts (session index, ids, states, open/stop) aware
  of a second kind of chat.

## What Hermes provides

| Topic | What 0.19.0 does | Where in the source |
|---|---|---|
| Windows | Native Windows is called "fully supported" in the README; install with `iex (irm https://hermes-agent.nousresearch.com/install.ps1)`. The installer brings its own Python (the package needs 3.11 to 3.13), Node, uv, ripgrep and FFmpeg. A separate MSIX package also exists. | `README.md` |
| Data folder | `%LOCALAPPDATA%\hermes` on native Windows (`~/.hermes` elsewhere); `HERMES_HOME` overrides it. | `hermes_constants.py` (`get_hermes_home`) |
| Sessions | One SQLite database, `<home>\state.db`, in WAL mode. Table `sessions` has `id`, `source` (`cli`, `acp`, `telegram`, …), `title`, `cwd`, `git_repo_root`, `git_branch`, `started_at`, `ended_at`, `message_count`, `model`; table `messages` has the transcript. | `hermes_state.py` |
| Session ids | Terminal sessions: `YYYYMMDD_HHMMSS_<6 hex>`. ACP sessions: UUID v4. | `cli.py` ~4100, `acp_adapter/session.py` |
| When a session row appears | The terminal UI makes its id at start and writes the row only when the session is created in the database (not at launch). The source is `HERMES_SESSION_SOURCE`, default `cli`. | `cli.py` ~7240 |
| Open-session registry | `<home>\runtime\active_sessions.json` lists the pid and session id of each open terminal/gateway session, **but only when `max_concurrent_sessions` is set in Hermes' config**. Without it nothing is written. ACP sessions never register. | `hermes_cli/active_sessions.py` |
| Resume | `hermes --resume <id or title>` (`-r`), `hermes --continue` (`-c`) for the latest; `--tui` picks the newer terminal UI over the classic one. | `hermes_cli/_parser.py` |
| ACP | `hermes acp` is a stdio JSON-RPC ACP server. It supports new, load, resume, fork, list and cancel for sessions, setting the mode and model, permission requests (allow once / always / deny), usage and title updates. Needs the `[acp]` extra (`agent-client-protocol==0.9.0`). | `acp_adapter/server.py`, `pyproject.toml` |
| Credentials | Hermes' own: `hermes model` / `hermes login`, API keys under its home. The hub's Claude sign-in plays no part. | `README.md` |

## Where the hub is tied to Claude Code today

Every one of these has to learn about a second kind of chat, whichever option is chosen:

- **Session index** (`src/main/sessionIndex.ts`, `registry.ts`, `jsonl.ts`): reads `~\.claude\projects` transcripts
  and the `~\.claude\sessions` live registry. Hermes needs a second index over `state.db`.
- **Ids** (`src/main/ipcInput.ts`, the helper handshake, D15): session ids are checked as UUIDs on both sides. Hermes
  terminal ids are not UUIDs, so the check needs a second accepted form.
- **State** (`src/shared/types.ts`, `listModel.ts`, D35): Working and Needs you come from the registry's `busy` /
  `waiting`; Error from `isApiErrorMessage`. Hermes has no equivalent on disk (see option A).
- **Open, new chat and stop** (`helper/src/extension.ts`, `src/main/newChatCapture.ts`, D11, D21): the helper runs
  `claude-vscode.editor.open`, finds tabs by `claudeVSCodePanel`, and binds a new chat through the Claude registry.
- **Handover** (D17): "open elsewhere" relies on the registry's `entrypoint` and pid.
- **Hub state** (`HubSession` in `src/shared/types.ts`, `state.json`): has no field saying which agent a chat belongs
  to.
- **Product text**: README, `docs/overview.md`, D1, D4 ("whatever the Claude CLI is signed in to").

## Options

### A. Hermes' own terminal UI in the chat's terminal (recommended)

A Hermes chat is a row like any other; its panel is the chat's terminal (D40) running `hermes` (new) or
`hermes --resume <id>` (existing) in the chat's folder, filling the panel instead of sitting under a Claude chat.

- **Fits:** D1 in spirit (the agent's own UI, nothing re-implemented), D21 (same one editor window), D40 (terminal per
  chat, already ended by Stop, Archive and Detach), D10 (read only).
- **Listing and Attach:** read `state.db` read-only (title, `cwd` or `git_repo_root`, `started_at`, `message_count`).
- **New chat binding:** the hub cannot pass an id in, and the row appears only once the session is created. Bind by
  "newest `cli` row for this folder started after the hub launched the terminal", or set `HERMES_SESSION_SOURCE` to a
  hub-specific value in the terminal's environment and bind on that (cleaner, but those chats then show a non-`cli`
  source in Hermes' own lists; needs checking).
- **State:** Idle while the hub's terminal process for the chat lives, else Stopped. Working and Needs you are not
  available. They could be approximated from `messages` (for example, the last row is a user or tool message and is
  recent means Working), but that would be a guess; better to ship without them first.
- **Handover (D17):** not enforceable by default, since Hermes records open sessions only when a session cap is set.
  The hub can at most warn when a Hermes session's `messages` grow while the hub isn't running it.
- **Gaps to check:** the keyboard (the TUI needs Ctrl+C, Esc, Tab and arrows; D40 kept the editor's key allow list
  unchanged), how the classic UI and `--tui` render in VSCodium's xterm.js, and filling the panel with the terminal
  without loosening the lockdown (D30, `lockdown.md`).

### B. An ACP client extension inside the embedded editor

Vendor an ACP client extension next to the Claude one (D22) and run `hermes acp` through it. Candidates:
`formulahendry.acp-client` (MIT, on Open VSX, lists Hermes among its built-in agents) and `joaompfp/hermes-vscode`
(MIT, Hermes-only, early: a few dozen commits, no releases).

- **Fits:** D21 and D22 (a pinned, hash-checked extension).
- **Against:** both show chat in a sidebar webview, while the hub hides sidebars (D24, D30) and runs one chat per
  panel in its own folder (D23). `acp-client` works with one active agent at a time. Each would need patches like the
  Claude ones, on a small third-party codebase, re-fitted on every bump.
- **State:** the extension knows Working and permission prompts, but the hub would have to patch it to report them.
- Only worth a spike if a graphical Hermes chat matters more than the patch upkeep.

### C. The hub's own chat UI on ACP

The hub spawns `hermes acp` itself and draws the chat.

- **Best state:** a running prompt is Working, a permission request is Needs you, all exact.
- **Against:** this is the custom chat UI D1 rejects, with the same "endless catch-up" cost, now for every Hermes
  release. Not recommended unless D1 is reopened.

| | A. TUI in terminal | B. ACP extension | C. Own ACP UI |
|---|---|---|---|
| Respects D1 | yes | yes | no |
| Working / Needs you | no (Idle/Stopped only) | only with patches | yes |
| New code | medium | medium + patch upkeep | large |
| Upkeep on Hermes updates | low (CLI flags, `state.db` columns) | high (third-party patches) | high (UI) |

## Work for option A

1. **Find Hermes.** Look for `hermes.exe` under `%LOCALAPPDATA%\hermes` and on PATH (as VS Code is found for D25); with
   none, hide everything Hermes and start normally. Do not bundle it: it needs Python, and D22 says Python is never
   needed. The MSIX install may keep its data in a redirected AppData folder (D36 noted the same redirection), so
   check that path before supporting it.
2. **Data model.** Add an agent kind to `HubSession` (`'claude' | 'hermes'`, missing means Claude) and to
   `HubListItem`; accept Hermes ids wherever UUIDs are checked today.
3. **Hermes index.** A read-only reader for `state.db`. Choose the reader: `node:sqlite` if Electron 45's main process
   exposes it, otherwise a WebAssembly SQLite; avoid a native module (D40 rejected node-pty partly for that). Opening a
   WAL database read-only still touches its `-shm` file; decide whether that counts as writing to Hermes' folder
   (the D10 question) or open it as immutable and accept slightly stale reads. Watch the folder for changes as the
   Claude index does.
4. **Open, new, stop.** Helper commands to start a terminal with `hermes` or `hermes --resume <id>` in the folder (no
   shell, clean environment, D14), show it as the chat's panel, and bind a new chat (see option A). Stop, Archive and
   Detach already end the terminal.
5. **States and Quit.** Hermes rows show Idle or Stopped. The Quit and Reload warnings cannot know whether a Hermes chat
   is working; decide whether they warn for every running Hermes chat.
6. **Pickers.** New Session gets an agent choice; Attach lists Hermes `cli` sessions (decide on `acp` and gateway
   ones, which other front ends own).
7. **Security.** Hermes' terminal tool runs commands in a terminal that carries `AGENT_HUB_HELPER_*` (the deferred
   "Helper token" item in `open-items.md`). An agent that runs any command it likes in that environment makes the fix
   more pressing; do it first.
8. **Docs and tests.** A decisions entry, README and overview text, new checks in `verification.md`, unit tests for the
   index over a fixture `state.db`. The e2e tests would need Hermes on the Windows runner or skip without it.

## Owner decisions needed

1. Does the hub stay Claude Code only? (README, overview, D1, D4.)
2. Which option: A, B or C?
3. Require the user to install Hermes (recommended) or bundle it?
4. Does reading `state.db` (touching its `-shm`) fit the "read only" rule, or must the hub open it immutable?
5. Is Idle/Stopped enough for Hermes chats at first, without Working and Needs you?
6. Which Hermes sessions can be attached: terminal only, or ACP and messaging-gateway ones too?

## To verify on a Windows machine before building

- `hermes` and `hermes --tui` in VSCodium's terminal: rendering, resize, Ctrl+C, Esc, Tab, arrows through the key filter.
- Electron 45 main process: `node:sqlite` available, and reading `state.db` while Hermes writes to it.
- Whether `hermes --resume <new id>` can start a fresh session under an id the hub picks (would remove the binding guess).
- Where the MSIX install keeps its data.
- That a session started with a custom `HERMES_SESSION_SOURCE` still resumes and lists normally in Hermes.

## Sources

- Hermes Agent 0.19.0 source distribution from PyPI (`hermes_agent-0.19.0.tar.gz`): `README.md`, `hermes_state.py`,
  `hermes_constants.py`, `cli.py`, `hermes_cli/active_sessions.py`, `hermes_cli/_parser.py`, `acp_adapter/`.
- https://github.com/NousResearch/hermes-agent (README on `main`)
- https://github.com/formulahendry/vscode-acp
- https://github.com/joaompfp/hermes-vscode
