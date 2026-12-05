# A terminal in the chat's folder

Status: planned, not designed yet. Captured 2026-12-06 from a discussion with the owner; nothing is built, and nothing here
is decided until the open questions below are answered.

## Idea

From a chat, open a terminal already in that chat's folder (its worktree, for a chat in a git worktree, D34), the way
Ctrl+` opens one in VS Code. The terminal is the embedded VSCodium's own one, shown in the hub window.

## Why

Running a command where a chat works (`npm test`, `git status`, a dev server) today means "Open Folder in VS Code" first.
That is the same detour the hub exists to remove.

## What we already know

- **It reverses part of D30.** Every terminal and panel command is in the command filter (`docs/lockdown.md` section 3,
  `src/main/embeddedSetup.ts`), and the key allow list drops Ctrl+` and Ctrl+J (`lockdown.md` section 4). The stated
  reason, "a shell as you, outside Claude's permission prompts", is weak for a personal tool where the owner types the
  commands. What D30 really protects is that nothing inside the editor can open controls behind the hub's back. A terminal
  that only the hub opens keeps that. Shipping this needs a new decision entry that amends D30, and updated rows in
  `lockdown.md`.
- **The panel already works in the layout.** Claude's auto-mode setup opens a terminal through the API today
  (`lockdown.md`, "Left on purpose"). It shows below the chat, and closing it leaves the chat as it was.
- **The working directory needs the helper.** The one window is empty (no folder), so VS Code's default cwd is no use. The
  helper extension already acts for the hub per chat folder, so it can call `vscode.window.createTerminal({ cwd, name })`
  on a new hub-to-helper message.
- **The shortcut belongs to the hub.** The key allow list drops Ctrl+` inside the editor, so the key would be a hub shortcut
  like Ctrl+N, plus an entry in the chat's menu or the top bar.
- **One window, one panel.** Every chat shares the one editor window, so every chat's terminals share one terminal panel.
  If nothing is done about it, chat A's terminals show while chat B is on screen. This is the main design question.
- **Reload Editor ends every terminal**, the same way it already ends every `claude.exe` (D30). Quit and Archive don't
  count busy terminals today.

## Open questions (the owner's)

1. **When you switch from chat A to chat B, what happens to A's terminal?** Either terminals belong to a chat and wait for
   you (a dev server keeps running, and the helper shows only the selected chat's terminals and hides the panel for a chat
   with none), or a terminal is a quick, throwaway one for running a command. This decides most of the build.
2. Should Quit, Archive and Reload Editor warn about a terminal that is still running something, as they do for a busy chat?

## Approaches considered so far

- **VSCodium's terminal, opened through the helper** (the owner's idea, and the leading one). The terminal comes for free
  (shell integration, links, theme). Costs: the D30 amendment, the per-chat panel handling, and terminals lost on reload.
- **An external terminal at the chat's folder** (`wt -d <folder>`, like "Open Folder in VS Code"). A few lines, and the
  lockdown is untouched. But the terminal opens outside the hub window. This is the fallback if the in-window terminal
  turns out too costly.
- **A terminal of the hub's own** (xterm.js and node-pty in its own view). It would survive Reload Editor, but it adds a
  native dependency that must be rebuilt for Electron, plus a new view and theming, for what VSCodium already has. Not
  worth it unless surviving a reload matters a lot.

## Next step

Answer the open questions, then brainstorm the full design (pick the approach, write the D30 amendment) before any code.
