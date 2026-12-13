# A terminal in the chat's folder

Builds on `docs/planned/chat-terminal.md` (the earlier discussion); this document replaces its open questions with answers.
Facts about VSCodium below were checked against the bundled 1.143 server (`vendor/server/out`, minified; file names
given, offsets omitted) by reading the code, not by running it; the manual checks at the end confirm them.

Marked **(owner)**: decided by the owner. Marked **(call)**: a call made while writing this, open to correction.

## Why

Running a command where a chat works (`npm test`, `git status`, a dev server) today means "Open Folder in VS Code" first:
the same detour the hub exists to remove. The owner wants VS Code's Ctrl+` experience inside the hub window.

## Goals

- From a chat, open a terminal that starts in that chat's folder, or in its git worktree when the chat is in one (D34).
- The terminal belongs to the chat **(owner)**. Switching to another chat keeps it running out of sight; switching back
  shows it again. A dev server started in chat A keeps serving while you work in chat B.
- One terminal per chat **(owner)**.
- The terminal is VSCodium's own integrated terminal **(owner)**, docked at the bottom of the hub's editor area **(owner)**.
- Only the selected chat's terminal is ever visible: no terminal tab list, no way to pick another chat's terminal **(owner)**.
- Stop, Archive and Detach of a chat also end its terminal **(owner)**.
- Stop, Archive, Detach, Reload Editor and Quit warn when a terminal is running a command, the way they already warn about
  a working chat **(owner)**.

## Non-goals

- More than one terminal per chat; split terminals; terminals in the editor area or a new window.
- Choosing a shell. The terminal uses VSCodium's default profile (PowerShell on Windows); the profile picker and settings
  stay blocked.
- Full shell keyboard **(owner: "option 1")**: the terminal gets exactly the keys the chat gets today. Works: typing,
  Enter, Tab, Esc, arrows (↑ for history), Home/End, PageUp/Down, Ctrl+C (copy with a selection, else interrupt),
  Ctrl+V (paste), Ctrl+A/X/Z/Y/D/F, Ctrl+arrows/Backspace/Delete. Dropped as today: Ctrl+R, Ctrl+L, Ctrl+W/U/K/E/B and
  other Ctrl/Alt chords. Loosening the key filter while the terminal has focus is a possible later change, not this one.
- A terminal surviving Reload Editor or a hub restart.
- A terminal for a chat that has no session id yet (a new chat still starting): Ctrl+` does nothing then **(call)**.
- The other panel views (Problems, Output, Debug Console, Ports): the panel shows the terminal only.

## Anti-goals

- Anything inside the editor that can open a terminal or a panel behind the hub's back. Only the hub opens terminals
  (through the helper).
- Chat A's terminal (or its output) on screen while chat B is selected.
- A terminal process left running with no chat in the list that leads to it, including after Reload Editor.
- (Deferred by the owner, see "Helper token": terminals inheriting the helper channel's port and token.)

## Approaches

- **A. VSCodium's terminal, opened through the helper extension (picked by the owner).** Shell integration, links,
  theme and copy/paste come for free. Costs: a decision that amends D30, per-chat show/hide on every switch, and the
  hub must end terminals itself on Reload Editor.
- B. An external terminal (`wt -d <folder>`), like Open Folder in VS Code. A few lines and no lockdown change, but it
  opens outside the hub window and cannot follow the selected chat. Ruled out by "the panel follows the chat".
- C. A terminal of the hub's own (xterm.js + node-pty in its own view). Survives Reload Editor, but needs a native module
  rebuilt for Electron, a new view and theming, to redo what VSCodium already has. Ruled out as not worth it.

Keyboard, decided separately: option 1 (same keys as the chat, no key-filter change) over option 2 (full shell keys while
the terminal has focus, which needs the hub to learn where focus is and loosens the key filter).

## Design

### Behaviour

- **Open / toggle:** the chat row's menu gets **Open Terminal** (accelerator Ctrl+`), shown only for a chat running in
  the hub (`ready && live`) **(call: on a stopped row it would first start claude.exe)**. Ctrl+` is a hub shortcut, like
  Ctrl+N, and acts on the chat on screen.
  - The chat has no terminal: create one in its worktree, else its folder, show the panel, focus the terminal.
  - It has one and the panel is hidden: show the panel, focus the terminal.
  - It has one and the panel is showing: hide the panel **(call: VS Code's Ctrl+` toggles; the hub consumes the key
    even inside the terminal, so without this Ctrl+` in the terminal would do nothing)**.
- **Folder:** the worktree is read at the moment of the click (D34, `Hub.worktreeOf`). A chat started in a subfolder of
  its repository opens the matching subfolder of the worktree, as file links do (`linkWorktree`'s `sub` mapping) **(call)**.
- **Switch:** the hub remembers, per chat, whether its panel was showing when you left it (read from the editor page, see
  "Panel visibility"). Switching to chat B shows B's terminal without taking focus from the chat if it was showing when
  you left B (or B's terminal is new), and hides the panel otherwise, or when B has none. A's terminal keeps running.
- **Hide:** Ctrl+` or the panel's own × hides the panel; the terminal keeps running, and the hidden state is remembered
  for that chat.
- **End:** the panel's kill button, or `exit` in the shell, ends the terminal and hides the panel (the helper closes the
  panel when the chat's terminal closes, so VSCodium never brings up another chat's terminal in its place). Ctrl+`
  makes a new one.
- **Stop, Archive, Detach** end the chat's terminal, also when the chat itself is no longer running in the hub.
- **Archive Stopped Sessions** on a folder closes the idle terminals of the chats it archives and skips a chat whose
  terminal is running a command, so it still never stops anything without asking (D33) **(call)**.
- **Reload Editor** closes every terminal before reloading. **Quit** already kills the server tree.
- **`/clear`** gives a chat a new session id and a new row while the same `claude.exe` keeps running. The terminal
  restarts in the same place **(owner)**: the old terminal is closed and the new row gets a fresh one in the same folder,
  shown if the old one was showing. Whatever ran in the old terminal (a dev server) ends; `/clear` is typed in the chat,
  so there is no point at which the hub could ask. The hub spots a `/clear` in its capture: a hub-owned `claude.exe` pid
  that reported chat X last time now reports a new, unknown id Y, and X had a terminal. (`live` is keyed by session id
  today; the capture needs the pid too.)
- **Warnings:** a terminal is *busy* while a command runs in it (shell integration: execution started, not yet ended).
  A terminal whose shell integration has not activated within 5 s of its creation counts as busy for as long as it
  exists (cmd, or PowerShell in Constrained Language Mode), and the helper logs that once **(call)**.
  - Stop / Archive / Detach of a chat (including the Delete key's own dialog in `main.ts`): ask if the chat is working
    **or** its terminal is busy. The text names what would be cut off: the chat, the terminal, or both.
  - Reload Editor and Quit: "N chats are still working and M terminals are running a command." (only the parts that apply).
  - Helper not connected: there are no terminals, so nothing to ask about. Connected but no answer within ~2 s: Quit asks
    "Couldn't check for running terminals. Quit anyway?"; Stop/Archive/Detach/Reload go ahead without the terminal part.

### Helper token (deferred by the owner)

Not part of this feature; recorded in `docs/planned/open-items.md`. What was found, for whoever picks it up:

The hub puts `AGENT_HUB_HELPER_PORT`, `AGENT_HUB_HELPER_TOKEN` and `AGENT_HUB_NO_FOLDER` in the **server's** environment
(`src/main/main.ts:508`). The helper deletes them from the extension host's copy only (`helper/src/extension.ts:33`).
Terminals are started by the server's pty host from the server's environment (`server-main.js`
`_getEnvironment(){return{...process.env}}`, `ptyHostMain.js` `getEnvironment(){return{...process.env}}`), so every
integrated terminal, including Claude's auto-mode setup terminal today, gets the token. A script run there could connect
as the helper, and the newest hello wins (D27).

Proposed fix: `'terminal.integrated.env.windows': { AGENT_HUB_HELPER_PORT: null, AGENT_HUB_HELPER_TOKEN: null,
AGENT_HUB_NO_FOLDER: null }` in `MACHINE_SETTINGS` (null deletes a variable; the server merges this setting into every
terminal's environment). Belt and braces: the helper passes the same nulls in `createTerminal`'s `env`. Also null
`VSCODE_IPC_HOOK_CLI` there, so `codium <file>` typed in the terminal cannot open a split in the embedded editor
**(call; whether the server sets that variable after this merge is a manual check)**. Do not use `strictEnv` (drops PATH).

### Panel visibility

No extension API tells whether the panel is showing (the × click never reaches the extension host). The workbench marks a
hidden panel with the class `nopanel` on its main container (`workbench.js`:
`this.mainContainer.classList.add("nopanel")`). The hub reads it from the editor page it owns
(`webContents.executeJavaScript`, a one-line class check) when it needs to: on Ctrl+`, and when switching away from a chat.
A version bump that renames the class shows up in the manual checks.

### Reload Editor and leftover terminals

A page reload does **not** end terminal processes: the web workbench never detaches its ptys on unload, and the pty host
only kills a pty on an explicit shutdown, a detach, or its own exit (`workbench.js` `onUnload` fires shutdown with
reason QUIT; `ptyHostMain.js`). `enablePersistentSessions: false` would only make leftovers invisible to the next
window, so it stays at its default.

- `reloadEditor()`, after the busy question, sends the helper `closeAllTerminals` and waits for its answer (short timeout)
  before `views.reload()`.
- Sweep: on the first hello of each helper process, the helper disposes every terminal in `vscode.window.terminals`
  (revived ones from before a reload, a crash, or a reload the hub didn't start), next to the cleanup it already does.

### Pieces

- **Helper extension (`helper/src/`):** owns `Map<sessionId, vscode.Terminal>` and the busy state. Terminal logic sits
  in a new module (like `folders.ts`) with the `vscode` calls injected, so it can be unit-tested.
  - New commands on the existing hub→helper channel (`src/shared/protocol.ts` `Command`, validated like the others):
    - `terminal { sessionId, folder }`: show and focus the chat's terminal, creating it if missing.
    - `showTerminal { sessionId?, visible }`: show that chat's terminal without focus, or close the panel.
    - `closeTerminal { sessionId }`: dispose that chat's terminal if any.
    - `closeAllTerminals`.
    - `terminals`: `{ sessionId, busy }[]` for every chat terminal. Answered from memory; it must not wait behind a slow
      command in the helper's queue (`client.ts`).
  - The existing `open` command is unchanged. `Hub.stop()` calls `open` on the chat it is about to close, and that must
    not show its terminal; the hub calls `showTerminal` only where a chat ends up on screen.
  - `onDidCloseTerminal`: drop the map entry and busy state; if it was on screen, close the panel.
    `onDidChangeTerminalShellIntegration`, `onDidStartTerminalShellExecution` and `onDidEndTerminalShellExecution`
    maintain busy state (all stable API in the 1.94 typings the helper builds against, implemented in 1.143).
  - The terminal is shown with `Terminal.show(preserveFocus)`, which reaches the terminal services directly, not through
    any filtered command id. The panel is closed with `workbench.action.closePanel`, which is not filtered.
- **Hub (`src/main/hub.ts`):**
  - `openTerminal()` runs inside `serial(EMBEDDED)` and resolves the chat there (not at the keypress, since `showing` can
    change while a switch waits), resolves the folder, calls `terminal` or hides the panel, then focuses the editor's
    WebContents (`views.contents()?.focus()`, and focus-back = editor), since the DOM focus the terminal takes inside the
    page is not keyboard focus while the sidebar or the overlay has it.
  - `showTerminal` after `selectSession`'s `open`, after `newSession`'s `new` (hides the panel), at the end of a restore,
    and after `stop()` for the chat still on screen. Best effort: a failure is logged and never fails the open.
  - `stop()`: the terminal part comes **before** the early `'none'` return, so Stop, Archive and Detach all ask about a
    busy terminal and close it with one change, live or not.
  - Terminal calls use the current helper connection without waiting or revealing the editor (`HubDeps.helpers` gains
    `get`): `inEmbedded()` would pop the editor over the "Select a session" panel and wait up to 45 s for a helper that
    is not there. No connection means no terminals.
  - `busyTerminals()` beside `busySessions()`; Quit (`main.ts`) runs both in `Promise.all`, each with its own catch.
- **Shortcut and menu:** `openTerminal` is both the `Shortcut` and the `ActionId` (`main.ts` runs a shortcut as the
  action of the same name). `hubShortcut` matches `code === 'Backquote' && !shift` **before** the zoom checks (the key
  types `0` on Hungarian layouts and would reset zoom). Ctrl+Shift+` stays dropped. The shortcut's action falls back to
  the chat on screen and returns silently when the hub is not ready or nothing is on screen. Menu item in
  `sessionMenu` only.
- **A `claude` typed in a hub terminal:** its process is under the hub's server, so the capture would adopt it as an
  untitled hub chat (`matchNewChats`). Exclude sessions with entrypoint `cli` from adoption **(call)**. Quit and Reload
  still count it, through the terminal it runs in. (Since narrowed: a `claude -p` registers as `sdk-cli` and was still
  adopted, so capture now takes only entrypoint `claude-vscode`, D11.)
- **Editor settings (`MACHINE_SETTINGS`; all window-scoped, so machine settings apply):**
  - `terminal.integrated.tabs.enabled: false`
  - `workbench.panel.defaultLocation: 'bottom'` (the default; guards against a changed state)
- **Command filter (`COMMAND_FILTERS`):**
  - Remove `workbench.action.togglePanel`: the panel's × is that command, and filtered it does nothing. It only hides
    or shows the panel; Ctrl+J stays dropped by the key filter.
  - Add the ids reachable from the panel's "…" menu and the terminal's context menu that would show, select, create or
    move a terminal or another panel view: `switchTerminal`, focus next/previous/at index, move to editor / new window,
    move panel, `showTabs`, rename/change icon/color if they open pickers, and the Output, Problems, Debug Console and
    Ports views. The builder lists them from `workbench.js` and keeps the kill command.
- **CSS in the editor page:** hide the terminal picker (`.switch-terminal`), the "+"/split controls, and the panel's
  view strip (`.composite-bar-container`), keeping close, maximize and kill. The selectors were derived from
  `workbench.js` / `workbench.css` (verifier's proposal:
  `.part.panel>.title>.title-actions .switch-terminal, .part.panel>.title>.title-actions .monaco-dropdown-with-primary,
  .part.panel>.title>.title-actions li.action-item:has(.codicon-split-horizontal), .part.panel>.title>.composite-bar-container
  {display:none!important}`) and must be confirmed in devtools. The hub has no workbench CSS today (`chatCss` targets
  only Claude's webview); the builder picks where it goes.

### Documents to update

- `docs/decisions.md`: new **D40** amending D30. The hub, only through the helper, opens one terminal per chat; the
  filter still blocks every command that opens, moves or switches a terminal; `togglePanel` is allowed; key filter
  unchanged.
- `docs/lockdown.md`: the terminal/panel row (section 3), Ctrl+` and Ctrl+J (section 4: Ctrl+` is now a hub shortcut,
  Ctrl+J still dropped), the helper hello cleanup (section 7: also disposes terminals), "Left on purpose" (the auto-mode
  terminal now shares the panel). `test/docs/lockdown.test.ts` checks section 3.
- `docs/verification.md`: manual checks below.
- `docs/planned/chat-terminal.md`: delete; drop it from `docs/planned/open-items.md`, and add the deferred helper-token
  leak there ("Helper token" above).

### Testing

- Unit: `hubShortcut` (Backquote with key `` ` ``, `;` (Czech) and `0` (Hungarian) → `openTerminal`, Shift → null);
  `sessionMenu` (live only); the helper terminal module (map, busy rules including the 5 s no-integration rule, close on
  dispose, panel closed when the shown terminal closes, sweep on first hello); hub `stop` asking about a busy terminal
  and closing it for live and non-live chats; `archiveStopped` skipping a busy terminal; Quit/Reload texts and the
  helper-missing/timeout cases; `matchNewChats` ignoring `cli`; `/clear` detection (same pid, new id) closing the old terminal and
  opening one for the new row. Mock
  updates: `HubDeps.helpers` `get`, helper handler stubs for the new commands.
- Manual (`docs/verification.md`): open a terminal in a chat and in a worktree chat; switch A→B→A with
  `npm run dev` in A; × and Ctrl+` toggle, and the hidden state survives a switch; kill or `exit` hides the panel and
  never shows another chat's terminal; Stop/Archive/Detach with idle and busy terminals; Reload Editor with `npm run dev`
  running: the node process is gone afterwards (Task Manager) and no old terminal comes back; `/clear` in a chat with a
  terminal gives the new row a fresh terminal in the same folder; Quit with a busy terminal;
  no picker, tab list or other panel view reachable, including from the "…" and right-click menus; Ctrl+R does nothing;
  Claude's auto-mode terminal still works.

## Left to the builder

- Terminal name and icon (hidden anyway), message wording, menu placement within the row menu.
- The exact command ids to filter and CSS selectors, confirmed in the running editor.
- Where the workbench CSS is injected.
- Helper call timeouts.
