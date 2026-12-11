# Study: running Hermes agents in the hub

What it would take for the hub to list, start, resume and show the state of **Hermes Agent** chats next to its
Claude Code chats. Hermes Agent is Nous Research's open-source (MIT) agent; this study read the 0.19.0 source from PyPI
and its README on 2026-12-10 and 2026-12-11. The Hermes docs site was not reachable from the study's sandbox, so
everything below comes from the source and README, not the docs. No hub code was changed.

## Summary

- **Reliability decides it.** The hub exists because VS Code's Agents window lost messages and showed a status that was
  not the real one. Any route that repeats the Agents window's design is out, however convenient.
- **ACP is ruled out.** ACP (Agent Client Protocol) has the same shape as the Agents window: an adapter converts the
  agent's events and a separate client draws them. Hermes' ACP adapter already shows the same kind of loss: Hermes cannot
  ask you a question over it, and reopening a chat replays history "best-effort". Options B and C below are rejected.
- **The only reliable route is Hermes' own terminal UI** in the chat's terminal (option A). The hub relays no messages,
  so it cannot lose any. Its cost is status: the hub can be certain only of running or stopped. Working and Needs you
  are possible from an event stream Hermes' own terminal UI emits, but that stream is best-effort and internal, so it
  could only ever be a hint (see "Status for option A").
- **The main decision is still about the product.** The README, the overview and D1 describe a hub for Claude Code.
  Adding Hermes changes that, so the owner decides it first, and decides whether running/stopped is enough.

## Why the Agents window loses messages and status

From VS Code's own documentation (sources at the end): a separate process, the Agent Host, loads Anthropic's Claude Agent
SDK. An adapter inside it "maps sessions, tools, permissions, and subagents into AHP" (Agent Host Protocol, Microsoft's
session format), and the host "translates them into durable, display-ready state". VS Code's own chat UI draws that
state.

Between Claude and the screen there are two conversions owned by Microsoft. Whatever the adapter does not convert, or
converts late, does not show, and the status is the adapter's reading of events rather than something Claude reports.
That is the failure D1 names: the Agents window's problems "all come from being a separate chat UI". The hub avoids it
by showing Claude's own extension and taking status from the registry `claude.exe` writes itself (D35): nothing in
between converts or relays it.

The test for any Hermes route is therefore: **does the hub show Hermes' own UI, and does status come from Hermes itself
without a conversion layer?**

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
| Terminal UI events | The newer terminal UI (`--tui`) runs a Python backend that emits `turn.start`, `message.complete`, `approval.request`, `clarify.request` and `status.update` to its front end. When `HERMES_TUI_SIDECAR_URL` is set, it also copies every event to that WebSocket (Hermes' dashboard uses this). | `tui_gateway/server.py`, `tui_gateway/entry.py`, `tui_gateway/event_publisher.py` |
| ACP | `hermes acp` is a stdio JSON-RPC ACP server (new, load, resume, fork, list, cancel, mode and model, permission requests). Rejected for the hub; see options B and C. | `acp_adapter/` |
| Credentials | Hermes' own: `hermes model` / `hermes login`, API keys under its home. The hub's Claude sign-in plays no part. | `README.md` |

## Where the hub is tied to Claude Code today

Every one of these has to learn about a second kind of chat:

- **Session index** (`src/main/sessionIndex.ts`, `registry.ts`, `jsonl.ts`): reads `~\.claude\projects` transcripts
  and the `~\.claude\sessions` live registry. Hermes needs a second index over `state.db`.
- **Ids** (`src/main/ipcInput.ts`, the helper handshake, D15): session ids are checked as UUIDs on both sides. Hermes
  terminal ids are not UUIDs, so the check needs a second accepted form.
- **State** (`src/shared/types.ts`, `listModel.ts`, D35): Working and Needs you come from the registry's `busy` /
  `waiting`; Error from `isApiErrorMessage`. Hermes has no equivalent on disk (see "Status for option A").
- **Open, new chat and stop** (`helper/src/extension.ts`, `src/main/newChatCapture.ts`, D11, D21): the helper runs
  `claude-vscode.editor.open`, finds tabs by `claudeVSCodePanel`, and binds a new chat through the Claude registry.
- **Handover** (D17): "open elsewhere" relies on the registry's `entrypoint` and pid.
- **Hub state** (`HubSession` in `src/shared/types.ts`, `state.json`): has no field saying which agent a chat belongs
  to.
- **Product text**: README, `docs/overview.md`, D1, D4 ("whatever the Claude CLI is signed in to").

## Options

### A. Hermes' own terminal UI in the chat's terminal (the only option that passes)

A Hermes chat is a row like any other; its panel is the chat's terminal (D40) running `hermes --tui` (new) or
`hermes --tui --resume <id>` (existing) in the chat's folder, filling the panel instead of sitting under a Claude chat.

- **Passes the test:** it is Hermes' main interface, where questions (`clarify`) and approvals work, and the hub relays
  no messages. Fits D1, D21 (the one editor window), D40 (terminal per chat, already ended by Stop, Archive and Detach)
  and D10 (read only).
- **Listing and Attach:** read `state.db` read-only (title, `cwd` or `git_repo_root`, `started_at`, `message_count`).
- **New chat binding:** the hub cannot pass an id in, and the row appears only once the session is created. Bind by
  "newest `cli` row for this folder started after the hub launched the terminal", or set `HERMES_SESSION_SOURCE` to a
  hub-specific value in the terminal's environment and bind on that (cleaner, but those chats then show a non-`cli`
  source in Hermes' own lists; needs checking). With the event stream below, the session id may come from it directly.
- **Handover (D17):** not enforceable by default, since Hermes records open sessions only when a session cap is set.
  The hub can at most warn when a Hermes session's `messages` grow while the hub isn't running it.
- **Gaps to check:** the keyboard (the TUI needs Ctrl+C, Esc, Tab and arrows; D40 kept the editor's key allow list
  unchanged), how `--tui` renders in VSCodium's xterm.js, and filling the panel with the terminal without loosening the
  lockdown (D30, `lockdown.md`).

### Status for option A

Two levels, and only the first is certain:

1. **Running / Stopped (certain).** Whether the process the hub started in the chat's terminal is alive. This is all the
   hub can promise without help from Hermes.
2. **Working / Needs you (a hint at best).** The hub starts `hermes --tui` with `HERMES_TUI_SIDECAR_URL` pointing at a
   loopback WebSocket of its own (with a token, as D13 and D15) and derives state from the copied events: `turn.start`
   means Working, `approval.request` or `clarify.request` means Needs you, `message.complete` means Idle. These are the
   events Hermes' own UI draws from, so there is no conversion layer; but the copy is weaker than Claude's registry:
   - Hermes' own code calls it "best-effort": it drops events when its queue of 256 is full and fails silently, so a
     lost `message.complete` would leave a chat on Working.
   - It is an internal interface for Hermes' dashboard, not a documented public one, and can change in any release.
   - It carries every message's text, so the hub's listener must accept only its own token and loopback, and never log
     the payloads.
   - Rules the hub would need: a lost or closed stream falls back to Running, never to a stale Working or Needs you; a
     state older than the last `state.db` write for the chat is re-checked; and the docs and UI must not present it as
     being as exact as Claude's.

Whether level 2 is worth having depends on a Windows test: run long, tool-heavy turns and count dropped events. If any
state event is lost in normal use, ship level 1 only.

### B. An ACP client extension inside the embedded editor (rejected)

Vendor `formulahendry.acp-client` (MIT, on Open VSX, lists Hermes) or `joaompfp/hermes-vscode` (MIT, early) and run
`hermes acp` through it. Rejected because it is the Agents window's design: a third-party UI drawing events converted by
Hermes' ACP adapter. The adapter's own source shows the losses:

- **Hermes cannot ask you a question over ACP.** The adapter never connects Hermes' `clarify` tool, so the agent gets
  "Clarify tool is not available in this execution context." and carries on. Needs you for a question never happens.
- **Reopening a chat can lose messages.** History replay on load is "best-effort … partial transcript may be missing".
- **It behaves differently per client.** A change in May 2026 "broke every spec-compliant ACP client" (comment in
  `acp_adapter/server.py`).
- **Some events are dropped by design.** The tool-progress callback forwards only `tool.started`; other event types
  "are silently ignored".

It would also need patches on a small third-party codebase (sidebar webviews, one active agent) to fit D23 and D24.

### C. The hub's own chat UI on ACP (rejected)

The hub spawns `hermes acp` and draws the chat. Rejected twice: it is the custom chat UI D1 rejects, and it rests on the
same ACP adapter as option B, with the same losses.

| | A. Own terminal UI | B. ACP extension | C. Own ACP UI |
|---|---|---|---|
| Shows Hermes' own UI | yes | no | no |
| Questions and approvals | yes | approvals only | approvals only |
| Messages can be lost by a relay | no | yes | yes |
| Status | Running/Stopped certain; Working/Needs you as a hint | from the converted events | from the converted events |
| Verdict | only candidate | rejected | rejected |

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
4. **Open, new, stop.** Helper commands to start a terminal with `hermes --tui` or `hermes --tui --resume <id>` in the
   folder (no shell, clean environment, D14), show it as the chat's panel, and bind a new chat (see option A). Stop,
   Archive and Detach already end the terminal.
5. **States and Quit.** Running/Stopped first. The event listener (level 2) only if the Windows test shows no dropped
   state events. Without it, the Quit and Reload warnings cannot know whether a Hermes chat is working; decide whether
   they warn for every running Hermes chat.
6. **Pickers.** New Session gets an agent choice; Attach lists Hermes `cli` sessions (ACP and gateway sessions belong
   to other front ends).
7. **Security.** Hermes' terminal tool runs commands in a terminal that carries `AGENT_HUB_HELPER_*` (the deferred
   "Helper token" item in `open-items.md`). An agent that runs any command it likes in that environment makes the fix
   more pressing; do it first. The event listener, if built, needs its own token and must not log payloads.
8. **Docs and tests.** A decisions entry, README and overview text, new checks in `verification.md`, unit tests for the
   index over a fixture `state.db` and for the state rules over recorded event streams (including a dropped event). The
   e2e tests would need Hermes on the Windows runner or skip without it.

## Owner decisions needed

1. Does the hub stay Claude Code only? (README, overview, D1, D4.)
2. If Hermes comes in: is Running/Stopped enough, or is the best-effort event stream acceptable as a hint for Working
   and Needs you (only after the Windows test)?
3. Require the user to install Hermes (recommended) or bundle it?
4. Does reading `state.db` (touching its `-shm`) fit the "read only" rule, or must the hub open it immutable?

Settled by this study: no ACP, in any form (options B and C).

## To verify on a Windows machine before building

- `hermes --tui` in VSCodium's terminal: rendering, resize, Ctrl+C, Esc, Tab, arrows through the key filter.
- The event copy: with `HERMES_TUI_SIDECAR_URL` set, run long, tool-heavy turns, approvals and questions, and count
  dropped or out-of-order state events; check which event carries the session id.
- Electron 45 main process: `node:sqlite` available, and reading `state.db` while Hermes writes to it.
- Whether `hermes --resume <new id>` can start a fresh session under an id the hub picks (would remove the binding guess).
- Where the MSIX install keeps its data.
- That a session started with a custom `HERMES_SESSION_SOURCE` still resumes and lists normally in Hermes.

## Sources

- Hermes Agent 0.19.0 source distribution from PyPI (`hermes_agent-0.19.0.tar.gz`): `README.md`, `hermes_state.py`,
  `hermes_constants.py`, `cli.py`, `hermes_cli/active_sessions.py`, `hermes_cli/_parser.py`, `acp_adapter/server.py`,
  `acp_adapter/events.py`, `tools/clarify_tool.py`, `tui_gateway/entry.py`, `tui_gateway/event_publisher.py`,
  `tui_gateway/server.py`.
- https://github.com/NousResearch/hermes-agent (README on `main`)
- VS Code, "Introducing the Agent Host": https://code.visualstudio.com/blogs/2026/08/26/agent-host-architecture
  (read from `blogs/2026/08/26/agent-host-architecture.md` in https://github.com/microsoft/vscode-docs)
- VS Code, "Agent Host architecture": https://code.visualstudio.com/docs/agents/concepts/agent-host
- VS Code, "Choose an agent harness": https://code.visualstudio.com/docs/agents/run/agent-harnesses
- https://github.com/formulahendry/vscode-acp
- https://github.com/joaompfp/hermes-vscode
