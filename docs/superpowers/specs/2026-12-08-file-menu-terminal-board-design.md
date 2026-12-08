# Open Terminal, Open Folder in VS Code and Ponytail Board in the File menu

Marked **(owner)**: decided by the owner. Marked **(call)**: a call made while writing this, open to correction.

## Why

The ponytail plugin keeps a local "board" page with cost, agent time and tokens of every task. Its only button for it
lives in ponytail's band, which does not show in the VS Code chat panel, so a hub user has no way to open it. Open
Terminal (Ctrl+`) also has no menu-bar entry today: only the chat's right-click menu shows it. The owner wants the
"open this elsewhere" actions in one place, the File menu, instead of a button in the top bar.

## Goals

- File menu gains **Open Terminal** (Ctrl+`), **Open Folder in VS Code** and **Ponytail Board** **(owner)**, between
  Attach Existing Chats… and Exit:

  ```
  New Session…            Ctrl+N
  Attach Existing Chats…
  ─────────
  Open Terminal           Ctrl+`
  Open Folder in VS Code
  Ponytail Board
  ─────────
  Exit
  ```

- An item that does not apply is left out, not greyed out, as everywhere else in the hub's menus **(owner)**:
  - Open Terminal shows when the hub is ready and the chat on screen runs here (the same condition the right-click
    menu uses: `ready && live`).
  - Open Folder in VS Code shows when a chat is on screen and VS Code was found; it opens that chat's folder, as the
    top-bar button does today.
  - Ponytail Board shows when the board file exists.
- The top bar's **Open in VS Code button is removed** **(owner)**; the folder name of the chat on screen stays. The chat's
  right-click menu keeps its Open Folder in VS Code item, unchanged.
- Ponytail Board opens the file in the default browser (`shell.openPath`), as ponytail itself does (`cmd /c start`).

## Non-goals

- A ponytail icon or top-bar button; a separate "Open" menu (considered, see Approaches).
- Embedding the board in the hub, rebuilding it, or watching for it to appear.

## Approaches

- **File menu (picked, owner).** Two items in an existing menu; no new top-bar name, and the menu can never be empty.
- **New "Open" menu.** More visible, but every top-bar name is listed in several places (`BarName`, `toBarBoxes`, the
  top bar, shortcuts), and with no chat on screen and no ponytail it would drop down empty.
- **Top-bar ponytail button.** A new kind of control in the bar for a plugin most users won't have.

## Detection

Ponytail writes the board to `XDG_CONFIG_HOME ?? (HOME ?? USERPROFILE) + '/.config'`, then `/ponytail/band/board.html`
(ponytail 5.3.3, `hooks/band/register.tsx`, `home` and `ledgerDir`). The hub checks that file exists each time the File
menu opens. Checking the file rather than whether the plugin is installed is deliberate: with ponytail's "Task board"
setting off the plugin is there but the file is not **(call)**.

- **Resolve against the chats' environment, not the hub's.** Ponytail runs inside chats, which main starts with
  `buildCleanEnv()` (the registry environment, `main.ts` startup). The hub's own `process.env` can differ: started from
  Git Bash it inherits `HOME=/c/Users/...`, which would point the check at a path that does not exist and silently hide
  the item. `os.homedir()` is also wrong: it ignores a `HOME`/`XDG_CONFIG_HOME` set in the registry. So: use the env
  `buildCleanEnv()` returns, look names up case-insensitively (it is a plain object, unlike Windows' `process.env`), and
  copy ponytail's `??` exactly, so an empty value counts as set.
- The hub opens the board as ponytail last wrote it, after the latest turn in any chat. Ponytail's own button rebuilds it
  first; the hub does not **(call)**.

## Behaviour to keep

- **Open Terminal toggles**, like Ctrl+` and the right-click item: with the chat's terminal already showing, it hides the
  panel (`hub.openTerminal`). Keep the label and the behaviour as they are.
- Visibility uses the chat the action will act on: `hub.view().showing.sessionId` (a pending new chat has no id, so the
  item is hidden). `ready && live` does not check the helper connection, so a click can rarely do nothing; that matches
  the right-click menu today and is not changed here.

## Left to the builder

- `menuBar('file', …)` takes the two flags; main computes them in `openMenu` and handles a new `ponytailBoard` action.
- The `ponytailBoard` action ignores `Target` and works the path out in main (the renderer can send any action).
  `shell.openPath` returns an error string rather than rejecting: pass a non-empty result to the existing `fail`.
- Removing the button: its markup in `left.html`, its rules in `left.css` (`.vsc`, `#vscode`, the reduced-motion rule
  for `#vscode .lbl`, and the `#where > :not(.vsc)` exception), and its click handler and `hidden` toggle in `topbar.ts`.
- Open Folder in VS Code from the File menu acts on `showing.sessionId`, like Open Terminal. A pending new chat (no id
  yet) does not get the item, unlike the old button, which opened its folder by path **(call)**: a pending chat lasts
  seconds, and the right-click menu covers the rest.
- A `menus.test.ts` case for the File menu with each of the three flags on and off, and a test for the path resolution (XDG set, XDG
  empty, HOME vs USERPROFILE, lowercase names).
