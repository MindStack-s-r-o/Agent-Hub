# Manual verification, December 2026

Run `npm start` and go through each check. Record the result and a note. Checks marked **on bump** are
repeated after every change to a pin in `vendor.json` (README, "Bumping a pin"). All results are
`pending`: they are filled in by one smoke run after the rename to "MindStack Agent Hub".

Setup for the whole run:

- Start with a scratch data directory: `HUB_DATA_DIR=<scratch folder>` so `%APPDATA%\Agent Hub` is not
  touched. The chats and folders used (checks 1 to 3, 11, 12) are the owner's real ones from
  `~\.claude\projects`, attached into the scratch hub; the hub only reads `~\.claude`.
- Have chats from at least two different folders, one of them written by the SDK (`entrypoint` `sdk-ts` in
  its transcript).
- Exactly one bridge connection per start. The hub logs nothing about it, so count in PowerShell, after the
  first chat has opened (the seed view is closed by then):
  1. The hub's main process is the `electron.exe` under this repo's `node_modules` whose parent is not an
     `electron.exe`: `$e = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" | Where-Object ExecutablePath -like '*Agent-Hub\node_modules*'; $p = ($e | Where-Object { $_.ParentProcessId -notin $e.ProcessId }).ProcessId`.
  2. `Get-NetTCPConnection -State Listen -OwningProcess $p` lists the hub's listening ports: the helper
     channel is the one that is not the editor server's port (that one is owned by `node.exe`, not by
     Electron); take it as `$h`.
  3. `Get-NetTCPConnection -State Established -LocalPort $h` must return exactly one row (the filter on the
     local port drops the extension host's own end of the same connection). It is still one row after a
     reload (check 11).

## Chats in the one editor window

1. Two chats from two different folders, selected one after the other (a chat from the other folder in
   between): in each, ask Claude to run `pwd`. It shows that chat's own folder (a `/c/...` spelling of the drive path counts), and the history loads.
   **On bump.**

   Result: pending — notes:

2. First open after a cold start (nothing selected since the hub started) works: the chat shows its history
   without a second click.

   Result: pending — notes:

3. An `sdk-ts` chat (a transcript written by the SDK, not by the extension) resumes with its history, in
   its own folder.

   Result: pending — notes:

4. New session in a scratch folder: the new chat's transcript lands under that folder's project directory
   (`~\.claude\projects\<folder-key>\`), the item appears in the list with the AI title, and the first
   message streams.

   Result: pending — notes:

5. The trust prompt: Claude's own trust question names that chat's folder (not the hub's, not the home
   folder), once per folder. No VS Code "Restricted Mode" prompt appears.

   Result: pending — notes:

6. Streaming and dictation. Replies stream while they are written (not all at once at the end); the mic
   button is visible and Ctrl+D dictation of a Czech plus an English sentence lands in the input.
   **On bump.**

   Result: pending — notes:

7. Copy a code block from a reply; paste it into the input (Ctrl+V) and into another app.

   Result: pending — notes:

8. Ask Claude to edit a file: the diff opens and you can get back to the chat (there is no tab bar, so
   select the chat in the hub's list again).

   Result: pending — notes:

9. A second chat keeps running while you look at the first; the busy dot in the list is correct.

   Result: pending — notes:

## No way inside the editor opens a chat

10. In the chat panel: the New session and Session history buttons are not there; the message actions
    menu has no Fork items; typing `/` lists no New session, Resume session or Open Claude in Terminal.
    Ctrl+N and Ctrl+Shift+T do nothing, and Ctrl+Shift+Esc opens no Claude panel or editor action
    (Windows Task Manager is the OS; ignore it). Ctrl+W, Ctrl+Shift+W and Ctrl+F4 do nothing, also
    with focus inside the chat. AltGr combinations still type characters. The command palette (F1) lists
    none of the Claude commands that open or start a chat (open in new tab, new conversation, reopen
    closed, open in sidebar, open in terminal, Sessions view, walkthrough). The sidebar, secondary sidebar
    and the Sessions view do not exist; the editor-title buttons are gone. "Rewind code to here" and
    `/clear` still work. **On bump.**

    Result: pending — notes:

## Reload, quit, start

11. Reload the editor (Ctrl+R in the view), then select the chats from check 1 again: each re-opens in
    its own folder. After a reload with a chat showing, the hub puts that chat back on its own.

    Result: pending — notes:

12. Quit with chats from several folders running: the busy-chat warning appears; after quitting, no
    `claude.exe` and no `node.exe` from `vendor\server` remain (`Get-Process claude -ErrorAction
    SilentlyContinue` and `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object
    ExecutablePath -like '*vendor\server*'` both print nothing). Stale `~\.claude\ide\*.lock` files may remain (decisions.md D26); that is
    not a failure.

    Result: pending — notes:

13. The hub starts and works with VS Code uninstalled or `code` off PATH: no error, the "Open in VS Code"
    menu item is simply missing.

    Result: pending — notes:

14. Attach an existing chat, including one from the other org: it opens with history and sending works
    under the current login. Archive, Unarchive and Detach behave. Restart the hub: the list, archive
    flags and port are unchanged, and no restored Claude tabs reappear uninvited.

    Result: pending — notes:

## Your normal VS Code

15. With VS Code installed: "Open in VS Code" on a chat opens its folder there, closes nothing in the hub
    and starts no chat in VS Code. Selecting a chat that is open in VS Code shows "This chat is open in VS
    Code. Close it there, then select it again." and does not open it. A chat opened in both gets one
    "open in both" notification.

    Result: pending — notes:

16. A bridge from an earlier run (`code --list-extensions` shows `mindstack.agent-hub-helper`) does not
    take over the hub's chats when a VS Code window opens. Remove it once:
    `code --uninstall-extension mindstack.agent-hub-helper`.

    Result: pending — notes:

## The bundle

17. `npm run vendor` on a clean checkout (no `vendor/`) downloads both pins, passes the hash check and
    ends with a stamp; a second run prints "up to date". **On bump** (hashes and patches).

    Result: pending — notes:

18. Task Manager while a chat runs: no VS Code agent host or `copilot-runtime.exe` under the hub's
    server.

    Result: pending — notes:
