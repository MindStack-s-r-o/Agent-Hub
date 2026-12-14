# Manual verification

Run `npm start` and go through each check. Checks marked **on bump** are repeated after every change to a pin in
`vendor.json` (README, "Bumping a pin"). Run each in light and dark where the step touches colours.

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

2. First open after a cold start (nothing selected since the hub started) works: the chat shows its history
   without a second click.

3. An `sdk-ts` chat (a transcript written by the SDK, not by the extension) resumes with its history, in
   its own folder.

4. New Session in a scratch folder: the new chat's transcript lands under that folder's project directory
   (`~\.claude\projects\<folder-key>\`), the item appears in the list with the AI title and the Claude icon, and the first
   message streams.

4a. The New Session dialog (D41). Ctrl+N: the chat on screen's folder is selected, typing filters and selects the first
    match, Up/Down move (down to Browse…, where Enter opens the folder picker), Enter starts. A folder's "+": that folder is
    selected and Enter starts at once, also for a folder whose new chat is still starting. Browse… selects the
    folder picked without starting; a cancelled Browse keeps the selection. Codex is greyed out and cannot be picked, with
    the mouse or the arrow keys. Tab stays inside the dialog; Esc and a click outside close it.

5. The trust prompt: Claude's own trust question names that chat's folder (not the hub's, not the home
   folder), once per folder. No VS Code "Restricted Mode" prompt appears.

6. Streaming and dictation. Replies stream while they are written (not all at once at the end); the mic
   button is visible and Ctrl+D dictation of a Czech plus an English sentence lands in the input.
   **On bump.**

7. Copy a code block from a reply; paste it into the input (Ctrl+V) and into another app.

8. Ask Claude to edit a file: the diff opens and you can get back to the chat (there is no tab bar, so
   select the chat in the hub's list again).

9. A second chat keeps running while you look at the first; the busy dot in the list is correct.

## No way inside the editor opens a chat

10. In the chat panel: the New session button is not there (Session history is, D46: checks 34 to 41); the message actions
    menu has no Fork items; typing `/` lists no New session, Resume session or Open Claude in Terminal.
    A chat in a git worktree shows no "This session is in worktree" banner.
    Ctrl+N and Ctrl+Shift+T do nothing, and Ctrl+Shift+Esc opens no Claude panel or editor action
    (Windows Task Manager is the OS; ignore it). Ctrl+W, Ctrl+Shift+W and Ctrl+F4 do nothing, also
    with focus inside the chat. AltGr combinations still type characters. The command palette is off (check 20). The sidebar, secondary sidebar
    and the Sessions view do not exist; the editor-title buttons are gone. "Rewind code to here" and
    `/clear` still work. **On bump.**

## Session history and panel switches (D46)

These checks were added later, so they are numbered after the last existing check (33).

Checks 34 to 41 were not run in the app when written: they confirm what was read from the bundle.

34. A hub chat whose folder is a clone of the cloud session's repo: Session history > Cloud > pick a session. The panel
    shows the copy; the hub lists it, highlights it, its title is right; the previous chat's row turns Stopped once idle;
    no second panel after Reload Editor or a hub restart.

35. The same with a local pick, then switch back (Session history, the first chat); then Stop each chat in turn: only
    that chat ends (Task Manager: only its `claude.exe`).

36. Leave a chat while it is working: it finishes its turn and then ends, with no "Needs you" mark. Select it in the hub's
    list while it still works: the notice "That chat is still finishing its turn in its panel. Select it again when it is
    done." shows, no extra panel stays open, and the screen shows the chat the panel shows. Repeat with two left chats in
    one panel (leave a draft in the middle one): the screen still shows the chat the panel shows.

37. Pick a chat that is open in another hub panel from Session history: the hub selects it.

38. Opening the Cloud tab adds no row (compare `~\.claude\sessions` before and after: the cloud reader processes must not
    appear as chats; if they do, filter them in capture).

39. "Different repository" > Open folder does nothing visible; Continue here works. A cloud session with a branch runs
    `git checkout` in the chat's folder: other hub chats in that folder share that checkout.

40. `/clear` and the chat's "Clear session" both move the screen to the new chat; `/clear` also hands the terminal over;
    New session still binds its row. New session, then a history pick before typing, shows the picked chat. `/clear`, then
    a history pick, shows the picked chat. Select a stopped chat and click New session at once, and click New session while
    the hub is still restoring chats: the screen shows the new chat each time.

41. Which look the hub's panels run (`data-look` on the panel body): the extension's switch-back rules differ by look.
    **On bump.**

## Reload, quit, start

11. Reload the editor (View > Reload Editor; if a chat is working it asks first; Ctrl+R and F1 do nothing in this app), then select the chats from check 1 again: each re-opens in
    its own folder. After a reload, the hub puts back on its own every chat that was running, the one showing last.

12. Quit with chats from several folders running: the busy-chat warning appears; after quitting, no
    `claude.exe` and no `node.exe` from `vendor\server` remain (`Get-Process claude -ErrorAction
    SilentlyContinue` and `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object
    ExecutablePath -like '*vendor\server*'` both print nothing). Stale `~\.claude\ide\*.lock` files may remain (decisions.md D26); that is
    not a failure.

13. The hub starts and works with VS Code uninstalled or `code` off PATH: no error, the "Open Folder in VS Code"
    button and menu items are simply missing.

14. Attach an existing chat, including one from the other org (every row has the Claude icon; typing "claude" filters by it): it opens with history and sending works
    under the current login. Archive, Unarchive and Detach behave. Restart the hub: the list, archive
    flags and port are unchanged, and no restored Claude tabs reappear uninvited.

14a. Unknown and unavailable agents (D41). With the hub quit, edit a scratch `state.json`: set one chat's `agent` to
     `"gemini"` and another's to `"codex"` (with `attention: true`). Start the hub: the gemini row shows the plain ring,
     greyed, with `Unknown agent "gemini"` in its tooltip; neither row opens when selected (a message says the agent is
     not supported, or that Codex sessions are not available yet), neither shows the attention flag, and Archive and
     Detach work on both. Quit: `state.json` still has both agents as written.

## Your normal VS Code

15. With VS Code installed: "Open Folder in VS Code" on a chat opens its folder there, closes nothing in the hub
    and starts no chat in VS Code. Selecting a chat that is open in VS Code shows the message "This chat is open
    elsewhere. Close it there, then select it again." and does not open it. A chat running in a terminal shows "This chat is
    also running elsewhere; opening it here too may conflict." and opens. A chat opened in both gets one message, "This chat
    is open both here and elsewhere. Close it in one of them to avoid conflicting edits."

16. A bridge from an earlier run (`code --list-extensions` shows `mindstack.agent-hub-helper`) does not
    take over the hub's chats when a VS Code window opens. Remove it once:
    `code --uninstall-extension mindstack.agent-hub-helper`.

## The bundle

17. `npm run vendor` on a clean checkout (no `vendor/`) downloads every pin (the server, the Claude extension and the
    Codex extension), passes the hash checks and ends with a stamp; `vendor\extensions` holds both extensions, the
    Codex one with `bin\windows-x86_64\codex.exe`. A second run prints "up to date". **On bump** (hashes and patches).
    On a Codex bump, also list the DLL imports of every `.exe` and `.dll` under the extension's `bin\windows-x86_64`
    (`dumpbin /dependents`, or `objdump -p`): only Windows system DLLs and API sets, apart from the voice DLLs in
    `codex-resources\voice\bin`, which may import `vcruntime140.dll` because they ship it there. A `VCRUNTIME140`,
    `VCRUNTIME140_1` or `MSVCP140` import anywhere else means the README must list the VC++ runtime as a prerequisite
    (26.51209.41427 needs none).

17b. Codex stays idle (D42). Start the hub and open a Claude chat, with Codex never used: Task Manager shows no
     `codex.exe` under the hub's server, the extension host log shows no "Activating Codex extension", and the Codex
     home is unchanged (compare a listing with sizes and modification times of `%USERPROFILE%\.codex`, or of
     `CODEX_HOME`, from before and after; on a machine without one, no `.codex` folder appears). Then have Claude open
     and edit a `firestore.rules` file in the chat's folder: still no `codex.exe`, no activation line, and the Codex home
     unchanged (lockdown.md section 7). New Session still shows Codex as "Coming soon", and Attach lists no Codex chats
     even when the Codex home has some. **On bump.**

17c. The extensions run from the app's own folder (D22). The first start after an update (or a fresh vendor build):
     the editor starts with no setup step, and a minute later `%APPDATA%\Agent Hub\server` (`%APPDATA%\Agent Hub Dev\server`
     for a dev build) holds no `extensions-*` or `extensions` folder (the copies earlier versions made are deleted: about
     300 MB for a released version, 1.6 GB after a dev or pre-release build with Codex).
     `<install folder>\resources\app\vendor\extensions\extensions.json` (the repo's `vendor\extensions` in a dev
     build) lists both extensions at the pinned versions, and `Get-Process claude | Select-Object Path` shows
     `claude.exe` under that `vendor\extensions`. Restart to Update while a Claude chat is working, and once more with
     a plain quit: the installer window shows no "cannot be closed" or "Can't rename" message, the new version starts,
     `extensions.json` lists the new versions, and Claude chats open. After a dev run, `npm run dist`:
     `release\win-unpacked\resources\app\vendor\extensions` has no `extensions.json`, `.obsolete` or
     `extension.*.compiled`.

18. Task Manager while a chat runs: no VS Code agent host or `copilot-runtime.exe` under the hub's
    server.

19. Right-click a chat that is open and choose Stop: its panel goes away and the chat's `claude.exe` ends (Task Manager, or the
    process tree under the hub's server node); the chat stays in the list and selecting it opens it again with its history.
    Stop on a working chat asks "This chat is still working. Stopping it ends what it is doing." first; Cancel leaves it running. Detach on an
    open chat closes it first (from the menu: the same question when busy; with the Delete key: one confirm that adds "It is
    still working; detaching stops it." when busy). Quitting with a working chat still asks, also for one you detached.
    The command palette is off (D30), so there is no other way to close a panel.

## Theme and lockdown (D30)

20. The palette keys do nothing: F1, Ctrl+Shift+P, Ctrl+P, Ctrl+Shift+X, Ctrl+Shift+C (no palette, no Quick Open, no
    Extensions view, no terminal), with focus in the chat and with focus outside it. **On bump.**

21. View > Theme switches System, Light, Dark. The sidebar, the top bar, the editor and the window background
    follow live, with no restart, and the choice is still there after a restart. In System, switching Windows' app mode
    (Settings > Personalization > Colors) flips all four too.

22. Typing in the chat still works: Czech characters including AltGr `@`, `{` and `€`, Ctrl+D dictation, copy and paste
    (Ctrl+C, Ctrl+V), Shift+Enter and Alt+Enter for a newline.

23. Claude's settings buttons (the ones that call "open settings") do nothing. Note whether an error toast shows.

24. Claude's auto-mode setup opens a terminal. Its toolbar has no working new, split or profile button; closing the
    terminal leaves the chat as it was.

## Chat terminal (D40)

Needs live chats in the hub. Use a chat in a plain folder and one in a git worktree; check 25 uses `npm run dev` or any
long-running command.

25. Open and switch. In a chat running in the hub, press Ctrl+` (or Open Terminal in its row menu): a terminal opens at the
    bottom of the editor area in that chat's folder (`pwd` shows it; in the worktree chat, the worktree). Run `npm run dev`
    in it. Select chat B: B's panel shows no terminal and no trace of A's output. Select A again: the terminal is back with
    the dev server still running. The panel shows only the terminal: no terminal list, no "+", split or profile picker, no
    Problems/Output/Debug Console/Ports strip.

26. Hide and end. Ctrl+` (also with focus inside the terminal) and the panel's × hide the panel and keep the terminal
    running; Ctrl+` shows it again. Hide it in A, switch to B and back: it is still hidden. Show it in A, switch to B and
    back: it is showing, and the chat still has the keyboard. The kill button (or `exit`) ends the terminal and hides the
    panel; it never shows another chat's terminal. Ctrl+` then opens a fresh one.

27. Stop, Archive and Detach. With an idle terminal they close it without a question about it. With a command running in
    it (`npm run dev`), each asks first and names the terminal (alone, or with the chat if that is working too); Cancel
    changes nothing; confirming ends the terminal's process (Task Manager). The same for a chat that is not running in
    the hub but still has a terminal. Archive Stopped Sessions on a folder skips a chat whose terminal runs a command.

28. Reload Editor with `npm run dev` running in a terminal: it asks first ("... terminals are running a command"), and
    afterwards the `node.exe` of the dev server is gone (Task Manager) and no old terminal comes back in any chat.
    Quit with a busy terminal asks the same and leaves no `node.exe` or shell from the hub's server behind (check 12).

29. `/clear` in a chat that has a terminal: the chat keeps its `claude.exe` and gets a new row; the old terminal is closed
    (its dev server ends) and the new row has a fresh terminal in the same folder, showing if the old one was showing.

30. Layouts. On a Czech keyboard layout Ctrl+` is Ctrl+; and opens the terminal; on a Hungarian layout it is the key that
    types `0` and it opens the terminal without resetting the zoom. Ctrl+Shift+` does nothing. In the terminal Ctrl+R and
    Ctrl+L do nothing (only the chat's keys work there, D40); typing, Enter, Tab, arrows, Ctrl+C (copy with a selection,
    else interrupt) and Ctrl+V work.

31. Nothing else reaches a terminal. In the panel's "…" menu and the terminal's right-click menu there is nothing that
    switches, creates or moves a terminal or shows another panel view. Neither `claude` nor
    `claude -p "wait 30 seconds then say hi"` run in a hub terminal adds a chat to the list (D11), and Quit asks about
    them as a busy terminal, not as a chat. Open Terminal is missing from the row menu of a stopped chat, and Ctrl+`
    does nothing in a chat that has not started yet.

32. Claude's auto-mode setup terminal (check 24) still works, shares the panel and closes as before.

33. View > Close Open Files (D31). Open a memory file and a long tool output from a chat, switch to another chat: both
    still show beside it. Close Open Files closes them; the chat and its terminal stay. With an Edit waiting for
    permission (in a chat, and from a `claude` typed in a hub terminal), Close Open Files leaves the diff and Accept still
    works. Type into a memory file without saving, then Close Open Files: the save prompt appears, and opening another
    chat while it is up still works.

## Agents-window look (D32, D33)

V1. Menus, pickers and messages over the editor. With a chat open, open File, View and Help (click, then move across the
    names; Alt+F / Alt+V / Alt+H), New Session (Ctrl+N), Attach Existing Chats, a row's right-click menu and a message. Each
    draws over the editor. A click outside closes it, Esc closes it, and afterwards the chat's input has the keyboard
    again. With nothing showing, a click on the chat reaches the chat (the overlay takes no clicks).

V2. Theme switch while running (View > Theme, and Windows' app mode in System). The top bar, Windows' caption buttons,
    the sidebar and the panel's frame all change together, without a restart.

V3. Zoom in and out (Ctrl+= and Ctrl+-, then Ctrl+0), also with a menu open. The panel stays lined up: it starts right
    below the top bar and after the sidebar, with equal margins at the right and bottom, and its corners match the frame.
    The zoom is still there after a restart.

V4. Archive on a working chat (asks "This chat is still working. Archiving stops it."; Cancel changes nothing; Archive
    shows "Stopping…" and then moves it, and nothing is on screen if it was showing), an idle chat in the hub (stopped, then
    moved) and a stopped chat (moves at once, no spinner). The archived chat is not opened. Unarchive moves it back without
    opening it; a click on an archived row unarchives and opens it.

V5. A click during start: start the hub and click a saved session at once. The row spins ("Opening…"), the panel area says
    "Starting the editor…", and the chat opens when the editor is ready, once. Clicking a second row meanwhile opens only
    the second.

V6. A 200-character title and a long folder path: the row, the folder row and the top bar cut them with an ellipsis, and the
    tooltip shows the full text. Nothing pushes the sidebar wider than 300 px.

V7. A message while typing in the chat (for example selecting a chat that is open in VS Code, check 15): the
    message appears bottom right, the text typed so far stays, and typing goes on without a click. Error messages stay until
    closed.

V8. Copy and paste in the dialog's and picker's inputs (Ctrl+C, Ctrl+V, Ctrl+X, Ctrl+A, Ctrl+Z in the New Session and Attach filters), with the
    hub's application menu gone.
