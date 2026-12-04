# Agent Hub — overview

## What it is

Agent Hub is a personal Windows desktop app (Electron) that puts the Claude Code chats you work on, from
all your local workspaces and both of your Claude accounts, into one window:

- **Left panel:** your chats grouped by workspace, plus an Archived group. New session, Attach existing
  chat, Archive/Unarchive, Detach, Open in VS Code.
- **Right pane:** the selected chat, shown and driven by the **real Claude Code VS Code extension**. The
  hub runs your own installed VS Code as a local web server (`code serve-web`, loopback only, with a
  token) and shows it inside the window, reduced to a chat-only look.

The hub has no chat logic of its own. What you read and type is Anthropic's extension, working on the same
session files (`~\.claude\projects\…\<id>.jsonl`) as VS Code and the CLI, so a chat is the same chat
everywhere.

## Why it exists

VS Code's Agents window is a separate chat UI on top of Claude Code, and it falls behind the extension:

- thinking and output don't show reliably;
- slash commands and settings the extension has (e.g. effort/ultracode) are missing;
- it sometimes misreads `.claude` folders;
- its sessions don't line up with the normal extension's (a chat in one isn't visible in the other).

Agent Hub keeps the one-window overview the Agents window gives you but shows the real extension, so it
can't drift. Success means: everything the extension does in normal VS Code (streaming, thinking,
commands, settings, dictation, diffs) works in the hub; several chats run at once; and a chat moves
between the hub and normal VS Code without ever being open in two places.

## How it fits together

```
Agent Hub (Electron)
├─ left panel (HTML/TS)            list, pickers, context menu
├─ main process
│  ├─ state.json                   which chats the hub owns, archive flags, port
│  ├─ session index (read-only)    ~\.claude\projects (titles, folders) + ~\.claude\sessions (running/busy)
│  ├─ serve-web                    your VS Code as a web server on 127.0.0.1:<fixed port>, own data dir
│  ├─ helper channel               authenticated WebSocket on 127.0.0.1
│  └─ views                        one Electron WebContentsView per workspace, kept alive
├─ embedded VS Code (serve-web)
│  ├─ Claude Code extension        Anthropic's, from the Marketplace; hub copy patched (dictation, streaming)
│  └─ Agent Hub helper extension   ours; opens/creates/closes chats on the hub's request
└─ your normal VS Code
   └─ Agent Hub helper extension   installed with your consent, used for "Open in VS Code"
```

Shared between the hub and your normal VS Code: everything in `~\.claude` (chats, login, Claude
settings). Separate: VS Code settings, extensions and open tabs.

## What it deliberately is not

- Not a public product yet (no installer, no Marketplace publishing) — personal tool first.
- Not account-aware: chats run under whatever the Claude CLI is signed in to (`/login` switches).
- Not a history browser: the list holds only chats started in the hub or attached by you.
- Never writes to `~\.claude`, never patches or reconfigures your normal VS Code.

## Where to read more

- [decisions.md](decisions.md) — every design decision and why, including what we tried and rejected.
- [Design spec](superpowers/specs/2026-12-04-agent-hub-design.md) — the full design, spike evidence,
  flows and security rules.
- [Implementation plan](superpowers/plans/2026-12-04-agent-hub.md) — the 12 build tasks.
- `README.md` — requirements, running it, data locations, the extension patch.
