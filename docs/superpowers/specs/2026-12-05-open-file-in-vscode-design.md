# File links in a chat open in desktop VS Code

Status: approved 2026-12-05. Short design (small change).

## Why

A file link in a hub chat (Claude's reply, a file chip) today opens the file in the embedded editor, in a new editor
group beside the chat. The hub hides tabs and editor title buttons (`docs/lockdown.md` section 1), so that split cannot be
closed: the chat stays at half width and the opened file is an editable editor the lockdown never meant to offer.
Verified by driving the app on 2026-12-05 (`.temp/drive`, screenshot `03-after-click.png`: two 542 px groups).

The hub is a surface for chats; files belong in the user's own VS Code. So a file link opens desktop VS Code on the
chat's folder, at that file and line.

## Goals

- Clicking a file link opens desktop VS Code with the chat's folder and the file at the linked line.
- If a VS Code window for that folder is already open, that window is used (VS Code's own window choice, see below).
- If VS Code is not installed, the hub shows a warning that opening files needs VS Code.

## Non-goals

- Folder links. They keep doing nothing, as today (`revealInExplorer` is on the command filter). Easy to add later.
- Other things Claude opens beside the chat: edit diffs, plan previews (and links inside them), untitled scratch
  documents, `~/.claude/settings.json`, memory files. They stay in the embedded editor; the unclosable split remains for
  them (separate problem).
- Search or heading targets (`location.searchText`, `location.heading`): the CLI cannot express them, so those links open
  at the top of the file.

## Anti-goals

- Falling back to the embedded split when VS Code is missing or the CLI fails. That is the problem being removed.
- The hub opening a folder it does not already hold a chat for, because a message said so.

## Approaches

| | Route | Trade-off |
|---|---|---|
| A | Patched Claude extension spawns `code` itself | Duplicates the launcher inside minified patch code; the extension host's `VSCODE_*` environment may make the CLI talk to the embedded VSCodium (unverified) |
| B | Patch → helper → helper spawns `code` | Own TypeScript, no protocol change, but a second copy of `findVsCode` and the clean environment in the helper |
| **C (picked)** | Patch → helper → new message → **hub** spawns `code` via the existing `VsCodeCli` | One new message type (~10 lines a side); reuses the tested launcher and `buildCleanEnv()` as they are |

The developer picked C.

## Design

1. **Extension patch** (`scripts/patches.mjs`). `openFile(e,t,n)` has five callers in 2.1.337: the chat's `open_file`
   request, `open_user_settings_file`, `openMemoryFileInEditor` (which also tracks opened memory files), `openPlan`, and
   links inside the plan preview's comments. **Only `open_file` hands off**; the other four keep opening in the embedded
   editor (like diffs, see Non-goals). Two edits:
   - the `open_file` call site `this.openFile(s,r)` passes a marker in the options argument, e.g. `{agentHub:!0}`;
   - inside `openFile`, right after the directory check (where the resolved absolute path `o` and location `t` are
     known), `if(n?.agentHub){globalThis.__agentHubOpenFile?.(o,t?.startLine,this.cwd);return}`. Claude's own path
     resolution (workspace roots, file-search fallback) still runs first. If the global is absent (no helper), nothing
     opens rather than the split. **Superseded for worktrees by D34 (decisions.md):** the call also passes `e` (the link
     as the chat page sent it) and the panel's session id, and the hub resolves relative links of a chat in a worktree
     itself. The file-name search finds nothing in the hub anyway (its window has no folder).
   The global follows the folder-hook precedent (`globalThis.__agentHubCwd`). `this.cwd` is the chat's folder: it is the
   hook's result passed to each panel in `setupPanel`; panels the hub did not place get `AGENT_HUB_NO_FOLDER`
   (`helper/src/folders.ts`), which the hub's folder check turns away. Like every patch, a pattern that stops matching
   fails the build.
2. **Helper** (`helper/src/extension.ts`, `client.ts`). Installs the global and sends a fire-and-forget message, like
   `strayPanel`: `{ type: 'openFile', folder, path, line? }` added to `HelperToHub` in `src/shared/protocol.ts`. Not
   connected: the message is dropped and logged (without the helper no chat shows at all).
3. **Hub** (`src/main/helperServer.ts` validates the shape and emits; `main.ts` / `hub.ts` act):
   - Accepts `folder` only if it is the folder of a chat the hub holds, **pending chats included** (`hub.ts` `pending`),
     compared with `folderKey`.
   - `path` must match `^[A-Za-z]:\\`, contain no other `:` (alternate data streams would be misparsed by `-g`'s
     `:line`), not end in `.code-workspace` (VS Code opens those as a workspace, not as text, even with `-g`), and exist
     as a file. Drive-letter-only also rules out UNC and `\\?\` paths, so the existence check never reaches the network.
     Files outside the chat's folder are allowed: Claude links to files such as its memory files.
   - `line`, when given, is a positive integer.
   - Runs `code <folder> -g <path>:<line>` through `VsCodeCli` (new method next to `openFolder`; `noOption` on both).
   - Folder not held or path refused: warning message "Couldn't open <file name>." plus a log line with the reason.
4. **VS Code missing** (`findVsCode()` returned null; it runs once at start): warning message "Opening files needs VS
   Code. Install it, then restart MindStack Agent Hub." Through `ui.notify`, which the agents-window-look work gives a
   level (warning) and the bottom-right message box (`2026-12-05-agents-window-look-design.md`, Messages). Until that
   lands, plain `ui.notify` (footer). CLI failure: error message with the CLI's error text.
5. **Docs**: `docs/lockdown.md` section 6 gains the patch row; the open-file behaviour is described where folder handover is.

## Window choice: what VS Code does (verified 2026-12-05)

`code <folder>` reuses the window that already shows that folder, or opens a new one (the hub's "Open in VS Code" relies
on this, `src/main/vscode.ts:50`). `-g file:line[:col]` opens the file at that position (VS Code CLI docs).

Checked on this machine with `Code.exe cli.js` and `ELECTRON_RUN_AS_NODE=1`, as `VsCodeCli` runs it, without the
calling shell's `VSCODE_*` variables:

- No window for the folder: a new window opened with the folder and the file, in front.
- A window for the folder open, but another VS Code window (a different folder) last active: the file opened in the
  folder's window, which came to the front. No new window.

Known limit: VS Code reuses only a window showing exactly that one folder. With a parent folder or a multi-root
workspace containing it open, a second window opens. Kept: the developer asked for the chat's workspace, and
`code -g <file>` without the folder would fall back to the last active window when none contains the file.

Not checked: the cursor landing on the given line (the window title shows only the file), and focus when the hub, not
a terminal, is the caller (the hub is the foreground app at the click, which Windows allows to hand focus on).

## Calls made by Claude (developer may override)

- The message names the chat's folder and the hub accepts it only when it matches one of its chats (instead of the hub
  looking the chat up by session id, which the patch site does not readily have).
- Hand-off through a `globalThis` function, as the folder hook does, rather than a registered VS Code command.
- No "Get VS Code" button on the warning (the message box supports one; not asked for).
- Column is not passed: Claude's location carries lines only.

## Left to the builder

- The exact patch anchor in `openFile` and its build-time check.
- Where in `main.ts` / `hub.ts` the handler lives, and its tests (validation table, missing-VS-Code path, CLI failure).
