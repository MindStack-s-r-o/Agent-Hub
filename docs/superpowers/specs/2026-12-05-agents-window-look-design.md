# The hub looks and behaves like the VS Code Agents window

Date: 2026-12-05. Status: draft for approval.
Wireframe (approved; v11): [2026-12-05-agents-window-look-wireframe.html](2026-12-05-agents-window-look-wireframe.html).
Open it in a browser after `npm run vendor`; it loads VS Code's icon font from `vendor/`.

## Why

The hub's right side is the real Claude Code extension in a VS Code editor. The left side is our own panel: two big
buttons, uppercase workspace labels, a green dot, modal dialogs squeezed into 300 px, native Windows menus and a one-line
footer that cuts off errors. The two halves look like two apps. The owner wants the whole window to feel like the
**VS Code Agents window** (the owner's reference, not the plain editor), and wants every click to show that it's being
worked on.

## Goals

1. The window frame looks like the Agents window: a top bar with the hub's own menus, a sessions sidebar, and the chat
   in a rounded panel with a margin. No activity bar, no status bar, no search.
2. The session list reads like the Agents window's: "New Session" and "Attach Existing Chats" rows on top, a
   **Sessions** list grouped by folder with two-line rows, a collapsed **Archived** group at the end (also grouped by
   folder). Grouping is always by folder.
3. Every click shows feedback within 0.1 s, and progress if the work takes longer (see Loading).
4. Common actions are hover buttons; the rest is in right-click menus drawn in VS Code's style, grouped, with key hints.
5. Errors appear as messages bottom-right with the button that fixes them, not in a footer.
6. Works in the light and the dark theme. Everything, the top bar included, follows the theme, as the Agents window
   does: the top bar is light in the light theme. Colours come from the pinned theme pair through `theme.css`
   (see Theme tokens).

## Non-goals

- **The chat's content.** Everything inside the chat panel (header, messages, input) is the extension's. The hub draws
  nothing inside it: only the frame around it and short-lived things on top of it (pickers, menus, messages).
- Agents-window parts with nothing behind them in the hub: Automations, Customizations, Create PR, run and layout
  buttons, the right-hand tool strip, diff counts on rows, search.
- A resizable or hideable sidebar. It is always shown and stays 300 px wide (`LEFT_WIDTH`); no sidebar toggle, no
  Ctrl+B. The wireframe's gripper between sidebar and panel is decoration; leave it out.
- A choice of grouping. Sessions are always grouped by workspace folder (the Agents window's "group by time" is not
  wanted).
- The Agents window's "Done" naming. Archive / Unarchive / Archived and Detach keep their names and meaning.
- Our own confirm dialogs. "Stop a working chat?" and "Quit anyway?" stay native message boxes.
- A badge on the Windows taskbar icon.
- New behaviour in the editor or the extension (lockdown, patches, helper protocol stay as they are).

## Anti-goals

- Anything that covers the extension when nothing is open: the overlay layer must not exist on screen, or must not take
  clicks, unless a picker, menu or message is showing.
- A spinner or progress line that never ends. Every progress has an end: done, or an error message.
- Flicker on quick actions (progress shown for work that finishes in under ~0.3 s).

## Constraints

- Electron 45 `BaseWindow` with `WebContentsView`s. Checked in the Electron 45 docs: `titleBarStyle: 'hidden'` with
  `titleBarOverlay` (Windows draws its own minimise / maximise / close; `setTitleBarOverlay` changes their colours),
  `view.setBorderRadius()`, and `addChildView` re-adding a view to put it on top. A view's corner cut-out still takes
  clicks.
- The session-states work (spec `2026-12-05-session-states-design.md`, plan `2026-12-05-session-states.md`) is being
  built in the same tree right now. This design uses its five states and its Stop rule and does not repeat them. It
  lands after that work.
- Another change in the tree adds a backdrop view (the engraved logo where the editor goes until the first chat shows,
  `src/renderer/backdrop.*`). This design keeps that idea: the area behind the editor panel shows the logo, or
  "Starting the editor…" during start (see Loading).
- The editor view drops every key not on its allow list (lockdown section 4). Ctrl+N is dropped today.
- Every IPC handler answers only the left panel (`handle()` checks the sender). A new view that sends IPC needs its own
  explicit, minimal surface, validated again in main.
- Renderers stay sandboxed with a strict CSP; no new dependencies. Icons: VS Code's codicon font, which the vendored
  server already ships (`vendor/server/out/media/codicon.ttf`); the build copies it into `dist/renderer/`.

## Approaches

- **A. Restyle only the left panel.** Cheapest, but pickers and messages stay inside 300 px, and there's no top bar. It
  stays "a sidebar next to an editor". Rejected: the owner wants the whole window to feel like the Agents window.
- **B. The hub draws the Agents-window frame around the editor (chosen).** The hub draws the top bar, the sidebar and
  the panel frame; pickers, menus and messages are drawn in a layer stacked over the editor. This keeps the editor's
  lockdown as it is.
- **C. Put the list inside the embedded editor** as a real side view of our helper extension. Pixel-exact, but it
  undoes D21/D30 (activity bar, side bar, status bar and keys are off on purpose), and the list would appear only once
  the editor has booted. Rejected.

The owner chose B through the wireframe rounds. v1 copied VS Code itself. v2 dropped the activity bar and search and put
the gear in the top bar. v3 re-based everything on the Agents window. v4 left the chat content alone. v5 went back to Archive and Detach, kept
folder grouping inside Archived and removed the grouping choice. v6 removed the sidebar toggle. v7 added VS Code's
scrollbar. v8 made Archive stop a running chat and never open it. v10 put the VS Code button next to the folder name. v11 replaced
Electron's default menu bar and the gear with a hub-drawn File / View / Help menu bar (owner's choice, option B).

## Design

### Window and views

- The window becomes frameless with `titleBarStyle: 'hidden'` and `titleBarOverlay` (height 36, colours from the
  theme). Its colours follow theme changes (`nativeTheme` `updated`, as the window background already does).
- **Chrome view** (today's left view, grown): covers the whole window. It draws the top bar, the sidebar, and the area
  behind the editor panel (the backdrop logo, or "Starting the editor…").
- **Editor view** (unchanged inside): bounds = the panel rectangle, which is 36 px from the top, 8 px from the right and
  bottom, and starts after the sidebar plus an 8 px gap. Rounded with `setBorderRadius(8)`.
- **Overlay view**: one more view, transparent background, added last so it's on top. It holds the pickers, menus and
  messages. Bounds:
  - while a picker or menu is open: the whole window (a click outside closes it, as in VS Code);
  - while only a message is showing: just the message's rectangle;
  - otherwise: hidden.

  When it closes, focus goes back to the view that had it.
- Top-bar drag: the strip is a drag region, its buttons are not.

### Top bar (36 px)

Left to right:
1. The app icon, then a menu bar drawn by the hub: **File**, **View**, **Help** (see Menu bar).
2. Centre: the folder of the chat on screen, plain text with a folder icon. Its tooltip is the full path. Not clickable,
   not a search box. Right after it, the "Open Folder in VS Code" button (`vscode` icon). The button is hidden when VS
   Code isn't installed (like today's menu item), and hidden with the folder when no chat is on screen.
3. Windows' own window buttons (`titleBarOverlay`).

### Menu bar

It replaces Electron's default application menu. Today that menu is File (Exit), Edit (undo, clipboard), View (reload,
developer tools, zoom, full screen) and Window, checked in the running app on 2026-12-05. It also replaces the gear from
earlier wireframes. It's drawn like VS Code's own top bar: text menu names, drop-downs in the overlay.

| Menu | Items |
|---|---|
| File | New Session… (Ctrl+N) · Attach Existing Chats… \| Exit |
| View | Theme: System / Light / Dark (checked list, the same `prefs.theme` as today) \| Zoom In (Ctrl+=) · Zoom Out (Ctrl+-) · Reset Zoom (Ctrl+0) \| Reload Editor |
| Help | Toggle Developer Tools (Ctrl+Shift+I) |

- Behaviour as in VS Code. Click a name to open its menu. While one is open, moving the pointer over another name
  switches to it. Esc or a click outside closes it. Alt shows the mnemonics, and Alt+F / Alt+V / Alt+H open a menu from
  anywhere in the window.
- **Exit** goes through the normal quit path, so the "chats are still working" warning applies.
- **Zoom** applies to the whole window: the chrome view, the overlay and the editor view together. The zoom level is
  saved in `prefs`.
- **Reload Editor** moves here from the row menu and keeps its confirm.
- **Toggle Developer Tools** opens the tools for the hub's own chrome view; it's there for debugging the hub.
- The Edit menu is not kept. Copy and paste keys in text fields don't depend on it on Windows. Verify this in the
  spike.

### Sidebar

- **New Session** row, with a `Ctrl + N` key hint. **Attach Existing Chats** row under it.
- **Sessions** header. It has a filter button and a "…" button.
  - **Filter**: menu "Show": All Sessions / Needs You (n) / Working (n). The icon gets an orange dot while any session
    needs you, and becomes `filter-filled` while a filter is on. The filter is not saved.
  - **"…"**: Collapse All, Expand All.
  - A 2 px progress line sits under the header (used at start, see Loading).
- **Folder rows**: `folder-opened` / `folder` icon and folder name. Click collapses or expands; collapsed folders are
  saved in `prefs`. Hover shows **+** (New Session in this folder, no picker). Order as today: newest activity first.
- **Session rows** have two lines:
  - **Line 1**: state icon, then the title.
  - **Line 2**: state in words, a dot, then the relative time (`Working · 2 min`).
  - **Selection**: the chat on screen has a rounded highlight; keyboard focus adds a focus outline.
  - **Tooltip**: title, full path, then state and last activity.
  - **Hover buttons**: **Stop** (only while the chat is live in the hub, same rule as the session-states spec) and
    **Archive**.
- **Archived** group: last in the list, collapsed by default, shows its count, and is hidden while a filter is on.
  Inside, sessions are grouped by folder the same way, with indented folder rows. Its rows have an **Unarchive** hover
  button. A click unarchives and opens, which is today's behaviour.
- **Empty state** (no sessions): the text "No sessions in the hub yet.", **New Session** and **Attach Existing Chats**
  buttons, and a line saying the other chats stay where they are. The panel area says how to start.

### States (from the session-states spec, look decided here)

| State | Icon (line 1) | Words (line 2) |
|---|---|---|
| Working | `loading`, spinning, blue | "Working", blue |
| Interaction | filled dot, orange | "Needs you", orange |
| Error | `error`, red | "Error", red |
| Idle | filled dot, blue | "Idle" |
| Stopped | small dot, grey (the spec said none; the approved wireframe shows a grey dot) | "Stopped" |
| Being opened or acted on (hub-side) | `loading`, spinning, blue | "Opening…" (for opening) |

Colours come from theme tokens (progress blue, warning orange, error red), not new values. Icons have accessible labels
("Working", "Needs you", "Error", "Idle", "Stopped"). The spinners stop under `prefers-reduced-motion`.

### Names

| Today | New |
|---|---|
| Archive / Unarchive, "Archived (n)" | same names, "Archived". Archive now stops a running chat first (see "What the UI knows") |
| Detach | unchanged: Detach takes the chat out of the hub's management altogether (the chat stays on disk) |
| Close | Stop (session-states spec) |
| Open in VS Code | Open Folder in VS Code |
| New session / Attach | New Session / Attach Existing Chats |

Only labels change; nothing in `state.json` is migrated. README and overview wording follow.

### Menus (drawn in the overlay, VS Code style)

- **Session row** right-click (also Shift+F10 / the menu key on a focused row): Open (Enter) | Stop (only while live) ·
  Archive | Open Folder in VS Code · Copy Session ID | Detach (Delete).
- **Archived row**: Unarchive and Open (Enter) · Unarchive | Open Folder in VS Code · Copy Session ID | Detach (Delete).
- **Folder row**: New Session in <folder> | Open Folder in VS Code · Copy Path | Archive Stopped Sessions.
  (Folder rows inside Archived have no menu.)
- **Empty sidebar area**: New Session… (Ctrl+N) · Attach Existing Chats… | Collapse All.
- **Rule: a row's menu lists every action available for that row in its current state, even ones also reachable another
  way** (click, hover button, top bar). That includes Open and Unarchive and Open. The owner decided this on 2026-12-05.
  The reasons:
  - the menu is the keyboard and screen-reader path to actions (hover buttons need a mouse);
  - it's the one place that shows everything you can do with a row;
  - it teaches the shortcuts.

  One list of row actions drives the hover buttons, the menu and the keys, so the menu and the buttons can't drift
  apart.
- Hidden items are left out, never shown greyed. "Open Folder in VS Code" is left out when VS Code isn't installed.
- Copy Path and Archive Stopped Sessions are new. They are in the approved wireframe.
- "Reload editor" leaves the row menu; it's in View in the menu bar.

### Pickers (overlay, top centre of the window, 600 px)

- **New Session**: a filter input ("Pick a folder for the new session"), then the recent folders (name, path, relative
  time; today's `hub:workspaces`), then **Browse…**. Type to filter, arrows and Enter to pick, Esc to close. The rule
  that only listed or browsed folders are accepted (`allowedFolder`) stays.
- **Attach Existing Chats**: opens at once with an empty list and a progress line under the input while candidates load.
  Then it shows multi-select rows (title, folder, relative time), type to filter, "n selected", and an **Attach**
  button. Space toggles the focused row, Enter attaches.

### Messages (overlay, bottom right)

- Errors and notices that need reading become a message: an icon, the text (never cut off), an optional action
  button, and **OK** / close.
- Messages stay until closed, except plain information, which goes after 10 s. A newer message replaces an older one.
- Progress text ("Starting the editor server…" lines from `ServeWeb`) is no longer a message. It shows in the panel area
  during start (see Loading). Today's `status()` / `ui.notify` / `ui.clear` split into progress (row, sidebar line,
  panel area) and messages.

### Where today's footer text goes

The footer (`<footer id="status">`, fed by `status()` in `main.ts` and `ui.notify` / `ui.clear` in `hub.ts`) is
removed. Every writer moves to one of two places: **progress**, shown where the user is looking, or a **message**
bottom-right.

| Today (source) | Text | New place |
|---|---|---|
| Editor server start (`main.ts`, `status('Starting the editor server...')` and the `ServeWeb` progress lines) | "Starting the editor server…", then the server's progress lines | Progress: the empty panel area shows "Starting the editor…" with the latest progress line under it; the progress line under the Sessions header runs. Both go when start is done (today's `status('')`) |
| A click before the editor is up (`hub.ts` `embedded()`, `notify` / `clear('Starting the editor...')`) | "Starting the editor…" | Progress: the clicked row spins ("Opening…"); the panel area says "Starting the editor…". No message |
| Chat open in another editor with the Claude Code extension (`hub.ts`, entrypoint `claude-vscode`) | "This chat is open in VS Code. Close it there, then select it again." | Warning message, **OK**, new text: "This chat is open elsewhere. Close it there, then select it again." The registry can't tell VS Code from Cursor, VSCodium or a second hub, so the text doesn't name an app (owner). The row's selection goes back |
| Chat running outside an editor (`hub.ts`, any other entrypoint: terminal, SDK) | "This chat is running in a terminal; opening it here too may conflict." | Warning message, **OK**, new text: "This chat is also running elsewhere; opening it here too may conflict." |
| Chat open in both (`hub.ts`) | "This chat is open in both … Close it in one of them …" | Warning message, **OK**, new text: "This chat is open both here and elsewhere. Close it in one of them to avoid conflicting edits." (still shown once per chat, as today: `warnedDual`) |
| A chat with no project folder (`hub.ts`) | "Start new chats from the hub's New session; …" | Info message (closes itself after 10 s) |
| Editor server exit (`main.ts`) | "The editor server stopped (exit N). Restart MindStack Agent Hub." | Error message that stays until closed |
| Any failed action, refresh, save, reopen or restore (`main.ts`: `handle()`, the menu `act()`, `refresh`, `state.save`, `reopenShowing`, `restore`; `hub.ts` stop failure) | The error text | Error message. The failed action's own progress ends at the same moment (see the review rules) |

- `ui.notify(msg)` gains a level (info / warning / error) and an optional action button. `ui.clear` goes away, since
  the only notice it cleared becomes progress.
- The same text arriving again doesn't stack. It replaces the message on screen, so a refresh that fails repeatedly
  shows one message.
- There's no message history (no notification centre). Today's footer keeps only the latest text too.

### Loading

Rule: the clicked thing reacts within 0.1 s. A progress line or spinner follows only if the work is still running after
~0.3 s. Over ~10 s, a message with a progress line appears so it isn't missed.

| You do | At once | While it takes | When it ends |
|---|---|---|---|
| Click a session | The row is selected, its icon spins, line 2 says "Opening…" | 2 px progress line along the bottom edge of the top bar, over the panel's width (drawn by the chrome view; the panel starts right below it); the previous chat stays visible | The chat's panel is open. On failure or refusal: message, and the selection goes back |
| New Session / folder **+** | The picker opens (from **+**: no picker) | A pending row "New session…" with a spinner in that folder (today's pending item); progress line on the panel | The row gets its real title |
| Attach | The picker opens, empty | Progress line under the picker's input | The list fills in |
| Stop, Archive, Detach | Never opens the chat. Not running: Archive and Detach act at once. Running: the row says "Stopping…" with a spinner (a working chat asks first) | — | The row changes or moves; if it was on screen, nothing is on screen. On failure, a message |
| Unarchive | The row moves back at once | — | — |
| App start | Saved sessions are listed at once | Progress line under the Sessions header; the panel area says "Starting the editor…" with the latest progress line. A session clicked now spins and opens when the editor is ready | Line and text go away |

### Keyboard

- **In the sidebar**: Up/Down move, Left/Right collapse or expand a folder, Enter opens, Delete detaches, Shift+F10
  opens the menu. The list is a `tree` with `treeitem`s for screen readers.
- **Anywhere in the window**: Ctrl+N opens the New Session picker; Ctrl+= / Ctrl+- / Ctrl+0 zoom; Ctrl+Shift+I toggles
  developer tools; Alt+F / Alt+V / Alt+H open the menus; Esc closes the overlay. With the application menu gone, main
  handles these itself in each view's `before-input-event`. The editor view already drops them, so for these keys main
  runs the hub action instead of only dropping them. The lockdown's allow list itself doesn't change.

### Scrollbars

Every scrolling area the hub draws (sidebar, pickers, menus) uses VS Code's scrollbar, not Chromium's default:
- 10 px wide, no arrows, transparent track;
- a square-ended thumb in `scrollbarSlider.background`, `scrollbarSlider.hoverBackground` on hover and
  `scrollbarSlider.activeBackground` while dragged;
- the thumb shows only while the pointer is over the area or it is scrolling, and it overlays the content, so rows don't
  shift when it appears.

### Theme tokens

`THEME_TOKENS` / `FALLBACKS` in `scripts/theme.mjs` grow by the VS Code tokens this design uses:
- `titleBar.activeBackground` / `titleBar.activeForeground` (the top bar, and the `titleBarOverlay` colours, which
  `theme.json` carries for main);
- `list.activeSelectionBackground`, `list.inactiveSelectionBackground`, `list.hoverBackground`;
- `progressBar.background` (the progress line, the "Working" blue);
- `list.warningForeground` ("Needs you") and `list.errorForeground` ("Error");
- `menu.background`, `menu.foreground`, `menu.selectionBackground`, `menu.selectionForeground`, `menu.separatorBackground`,
  `menu.border`;
- `quickInput.background`, `quickInputList.focusBackground`, `input.background`, `input.border`;
- `notifications.background`, `notifications.border`;
- `scrollbarSlider.*` (above).

If a pinned theme lacks one, the build takes VS Code's default, as it does for the others.

### What the UI knows, and when (data the list needs)

- **On screen.** `Hub.showing` becomes part of the list payload. Its fields: the session id, or the pending id of a new
  chat, or nothing. It drives the row highlight, the top-bar folder and whether "Open Folder in VS Code" is enabled.
  - After Stop of the chat on screen, nothing is on screen: the folder text goes blank and the button is disabled.
  - For a pending new chat, the top bar shows its folder.
- **Opening.** Both sides track it:
  - The chrome view marks the clicked row at once (optimistic).
  - The list payload carries the id the hub is opening (a separate field next to `showing`, not a new `ChatState`, so
    the session-states types stay as they are).
  - The mark ends when the payload says it's on screen, or when an error message arrives.
- **Archive stops a running chat, then moves it; it never opens a chat.** This is a change: today archiving only sets
  the flag. The owner decided on 2026-12-05 that the hub should either just move the chat down or stop its Claude
  first and then move it.
  - Not running in the hub: the row moves into Archived at once, with no spinner.
  - Running: Archive runs the same path as Stop (`Hub.close`). A working chat asks first, with the text "This chat is
    still working. Archiving stops it." and the buttons Archive / Cancel. The row says "Stopping…" until the stop
    settles, then moves.
  - If the chat was on screen, nothing is on screen afterwards.
  - Archived rows are therefore always stopped; their only hover button is Unarchive.
  - Unarchive only moves the row back. It does not open the chat. A click on an archived row still unarchives and opens
    it, as today.
  - "Archive Stopped Sessions" on a folder archives only the stopped ones, so it never stops anything.
  - README "Archive / Unarchive only change the list" and the overview change with this.
- **Before the editor is ready.**
  - `hub:list` answers from `state.json` before the hub exists. Rows show Stopped, or "Needs you" where the saved
    attention flag is set.
  - A session click is remembered (its row spins) and is carried out once the hub is ready. Only the last click counts,
    as today.
  - The New Session and Attach pickers open. Their final action waits the same way.
  - Stop, Archive, Unarchive and Detach are left out of the menus until the hub is ready.
  - Startup failure already ends the app with an error dialog (`main.ts`), so no spinner outlives it.
  - If the editor server exits later, a waiting click ends with a message.

### Rules from the design review (second opinion, 2026-12-05)

- **Main owns "on screen" and "opening".** Both go out with the list payload (see above). The chrome view's optimistic
  mark is only a bridge until that payload arrives.
- **Every progress ends when its own IPC call settles,** never on a later list change. To make that possible, actions
  return their outcome instead of swallowing it:
  - opening a chat answers opened / refused / failed (today `handle()` returns the fallback, and the "open in VS Code"
    refusal just returns);
  - Stop answers stopped / cancelled; on cancelled the row returns to normal at once.

  "Opened" means the chat's panel is open in the editor, which is when the helper's `open` resolves. Whether the
  extension has finished drawing is not tracked.
- **The pending "New session…" row.** Its spinner ends when the new chat's panel is open. The row then shows
  "Idle · now" until Claude names it, as the pending item does today.
- **The overlay must never block the editor by accident:**
  - It is re-added with `addChildView` on every open, because the editor view is created later and would otherwise sit
    on top.
  - It gets full-window bounds only after its page says it has drawn the picker or menu.
  - It is hidden on `render-process-gone` and `unresponsive`.
  - Messages never take keyboard focus, so a message can't interrupt typing in the chat.
- **The overlay's IPC is minimal:**
  - Main builds each menu, keeps the actions as closures (as `Menu.buildFromTemplate` does today), and accepts back only
    the index of the item picked in the menu that is open now.
  - The pickers send back a folder or session ids, which main checks again (`allowedFolder`, `resolveAttach`).
  - The overlay gets the same navigation guards, window-open denial, sandbox and CSP as the other views.
- **Electron's application menu is removed** (`Menu.setApplicationMenu(null)`) and replaced by the drawn menu bar.
  Otherwise its default shortcuts (reload, force reload, close window) would act on the chrome and overlay views.
- **Key repeats.** Ctrl+N from the editor view ignores `isAutoRepeat`.
- **Restore on start (session-states spec).** A session the user clicks during start wins. The restore still reopens
  its chats but does not end on `lastShown` once the user has clicked one.
- **The Delete key asks first** ("Detach '<title>' from the hub? The chat stays on disk.", plus " It is still working; detaching stops it." when the chat is working), because it can stop a live
  chat. The Detach menu item asks only when the chat is working, as Stop does.

## Spike first (before the plan's main work)

One throwaway check, about an hour, on this machine:

1. A transparent overlay view over the editor view: does it draw over it, take clicks only where intended, and give
   focus back to the editor's chat input after closing?
2. `titleBarStyle: 'hidden'` + `titleBarOverlay` on the hub's `BaseWindow`: do the Windows buttons draw, does
   `setTitleBarOverlay` follow a theme switch, does the drag region work?
3. `setBorderRadius(8)` on the editor view: do the corners render cleanly over the chrome view?
4. With a full-window view on top (the overlay while a menu is open), do the Windows buttons and the drag strip still
   work? Do clicks on overlay content that sits over the drag strip reach the overlay?
5. Copy, paste, undo and select-all keys in the pickers' text inputs work with no application menu.

The spike is a hard gate. The plan assumes it passes. If check 1 fails, the overlay can't be drawn as designed, and the
owner decides what comes next before any further work. Native menus would still work. Pickers and messages would need
the editor view hidden or moved while they show.

## Left to the builder

- Pixel sizes, spacing and colours within the theme tokens (follow the wireframe).
- How the overlay talks to main: IPC channels, a preload per view, how the chrome view asks for a menu.
- Whether the backdrop view folds into the chrome view or stays its own view behind the panel.
- Where "Reload Editor" confirms (it already has `reloadEditor()` with a confirm).
- Test placement, following `test/main/*` patterns. The renderer has no unit tests today; the e2e smoke test
  (`test/e2e/smoke.test.ts`) looks for the "New session" / "Attach" texts and must follow the new labels.
