# MindStack Agent Hub — overview

## What it is

MindStack Agent Hub is a personal Windows desktop app (Electron) that puts the Claude Code chats you work on, from
all your local workspaces and both of your Claude accounts, into one window:

- **Sidebar and top bar:** the window is drawn in the look of the VS Code Agents window. The top bar has the hub's own
  File / View / Help menus and the folder of the chat on screen with an Open Folder in VS Code button. The sidebar
  has New Session and Attach Existing Chats, then your chats grouped by folder (Sessions), and a collapsed Archived
  group. Archive stops a running chat first and moves it; Unarchive, Detach and Stop are on the row. Each row has a
  small icon of the agent the chat runs on (Claude today; Codex is coming: its extension is already bundled, D42). New
  Session opens a dialog that asks for the workspace and the agent (D41).
- **Chat panel:** the selected chat, shown and driven by the **real Claude Code VS Code extension**. The
  hub runs a bundled VSCodium web server (loopback only, with a token) and shows one editor window inside
  the app, in a rounded panel (36 px below the top, 8 px margins) and reduced to a chat-only look. Every chat runs in
  that one window, each in its own folder. Where the panel goes, the area shows the MindStack mark until the first chat
  opens, or "Starting the editor…" while the editor starts.

The hub has no chat logic of its own. What you read and type is Anthropic's extension, working on the same
session files (`~\.claude\projects\…\<id>.jsonl`) as VS Code and the CLI, so a chat is the same chat
everywhere. Your normal VS Code is optional: it is used for "Open Folder in VS Code", which opens the
chat's folder there, and for file links clicked in a chat, which open at that line in the folder's VS Code window.
Without VS Code a file link only shows a warning.

## Why it exists

VS Code's Agents window is a separate chat UI on top of Claude Code, and it falls behind the extension:

- thinking and output don't show reliably;
- slash commands and settings the extension has (e.g. effort/ultracode) are missing;
- it sometimes misreads `.claude` folders;
- its sessions don't line up with the normal extension's (a chat in one isn't visible in the other).

MindStack Agent Hub keeps the one-window overview the Agents window gives you but shows the real extension, so it
can't drift. Success means: everything the extension does in normal VS Code (streaming, thinking,
commands, settings, dictation, diffs) works in the hub; several chats run at once; and the hub never
opens a chat that is already open in your normal VS Code.

## How it fits together

```
MindStack Agent Hub (Electron)
├─ chrome view (HTML/TS)           the whole window: top bar, menu bar, sessions sidebar, the MindStack mark behind the panel
├─ overlay view (HTML/TS)          transparent, on top: menus, the New Session dialog, the Attach picker, messages; hidden unless one is showing
├─ main process
│  ├─ state.json                   which chats the hub owns, their agent, archive flags, port
│  ├─ session index (read-only)    ~\.claude\projects (titles, folders) + ~\.claude\sessions (running/busy)
│  ├─ Codex reader (read-only)     <Codex home>\sessions rollouts + session_index.jsonl, for Attach; built, but
│  │                               Attach lists Codex chats only once Codex chats can be opened (D42)
│  ├─ editor server                vendored VSCodium web server on 127.0.0.1:<fixed port>, own data dir; runs
│  │                               vendor/extensions in place (no copy, D22)
│  ├─ helper channel               authenticated WebSocket on 127.0.0.1, one connection (newest wins)
│  └─ editor view                  one Electron WebContentsView: the empty editor window, kept alive, shown as the panel
└─ vendor/ (built by `npm run vendor`, pinned in vendor.json)
   ├─ server/                      VSCodium 1.143.17232 reh-web with its own node.exe (letterpress: the MindStack mark)
   └─ extensions/
      ├─ Claude Code extension     Anthropic's 2.1.345 from Open VSX, patched at build time
      │                            (dictation, streaming, folder per chat, no in-editor chat opening)
      ├─ Codex extension           OpenAI's openai.chatgpt 26.51209.41427 from Open VSX, with codex.exe; manifest
      │                            patched (no in-editor chat opening or chat list, no activation events and no
      │                            .rules language, so it never activates and codex.exe does not run); about
      │                            500 MB of the installer (a 465 MB download), 1.3 GB unpacked; no hub chats yet
      └─ MindStack Agent Hub helper   ours; gives each chat its folder, opens/starts chats on the hub's request
```

Your normal VS Code is not part of this; the hub only runs `code <folder>` for "Open Folder in VS Code" and
`code <folder> -g <file>:<line>` for a file link clicked in a chat (D31). For a chat in a git worktree, the folder is
that worktree (D34).

Shared between the hub and your normal VS Code: everything in `~\.claude` (chats, login, Claude
settings). Separate: VS Code settings, extensions and open tabs. A chat that is open in VS Code is not
opened in the hub (and the other way round the hub warns): see decisions.md D17.

## What it deliberately is not

- Not a public product yet (no installer, no Marketplace publishing) — personal tool first.
- Not account-aware: chats run under whatever the Claude CLI is signed in to (`/login` switches).
- Not a history browser: the list holds only chats started in the hub or attached by you. The chat's own Session history
  list (its folder's chats and cloud sessions) is there, and a chat picked from it joins the list (D46).
- Never writes to `~\.claude` or the Codex home (`~\.codex`), never patches or reconfigures your normal VS Code (no
  extension of ours is installed there).

## Where to read more

The docs describe the app as it is now; what is planned but not built lives in `planned/`. Past designs, plans and test
runs are not kept here: git history has them.

- [decisions.md](decisions.md) — every decision that holds today, with its reason and cost.
- [lockdown.md](lockdown.md) — everything the hub switches off in the embedded editor, and why.
- [verification.md](verification.md) — the manual checks.
- [planned/](planned/) — features and open questions not built yet.
- `README.md` — requirements, running it, data locations, the extension patch.
