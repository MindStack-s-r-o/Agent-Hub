# Ponytail Board in the File menu

Marked **(owner)**: decided by the owner. Marked **(call)**: a call made while writing this, open to correction.

## Why

The ponytail plugin keeps a local "board" page with cost, agent time and tokens of every task. Its only button for it
lives in ponytail's band, which does not show in the VS Code chat panel, so a hub user has no way to open it.

## Goals

- File menu gains **Ponytail Board** **(owner)**, between Attach Existing Chats… and Exit:

  ```
  New Session…            Ctrl+N
  Attach Existing Chats…
  ─────────
  Ponytail Board
  ─────────
  Exit
  ```

- It shows only when the board file exists; otherwise it is left out, not greyed out, as everywhere else in the hub's
  menus **(owner)**, and the File menu looks as it does today.
- It opens the file in the default browser (`shell.openPath`), as ponytail itself does (`cmd /c start`).

## Non-goals

- Open Terminal and Open Folder in VS Code in the File menu: both are on the chat's right-click menu, and Open Folder in
  VS Code also stays as the top-bar button **(owner)**.
- A ponytail icon or top-bar button; a separate "Open" menu (considered, see Approaches).
- Embedding the board in the hub, rebuilding it, or watching for it to appear.

## Approaches

- **File menu (picked, owner).** One item in an existing menu; no new top-bar name, and the menu can never be empty.
- **New "Open" menu** with the board, Open Terminal and Open Folder in VS Code. More visible, but every top-bar name is
  listed in several places (`BarName`, `toBarBoxes`, the top bar, shortcuts), and with no chat on screen and no ponytail
  it would drop down empty.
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

## Left to the builder

- `menuBar('file', …)` takes a `board` flag; main computes it in `openMenu` and handles a new `ponytailBoard` action.
- The `ponytailBoard` action ignores `Target` and works the path out in main (the renderer can send any action).
  `shell.openPath` returns an error string rather than rejecting: pass a non-empty result to the existing `fail`.
- A `menus.test.ts` case for the File menu with the flag on and off, and a test for the path resolution (XDG set, XDG
  empty, HOME vs USERPROFILE, lowercase names).
