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
   message streams. (A Codex chat: X1.)

4a. The New Session dialog (D41). Ctrl+N: the chat on screen's folder is selected, typing filters and selects the first
    match, Up/Down move (down to Browse…, where Enter opens the folder picker), Enter starts. A folder's "+": that folder is
    selected and Enter starts at once, also for a folder whose new chat is still starting. Browse… selects the
    folder picked without starting; a cancelled Browse keeps the selection. Codex can be picked, with
    the mouse and the arrow keys, when its card reads "OpenAI"; a card that reads "Starting…" (before the editor's helper has
    connected) can be picked too and the chat starts when the helper is there. The failed and missing cards: X14. Tab stays inside the dialog; Esc and a click outside close it.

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

14. Attach an existing chat, including one from the other org (a Claude row has the Claude icon; typing "claude" filters by it; Codex chats: X5): it opens with history and sending works
    under the current login. Archive, Unarchive and Detach behave. Restart the hub: the list, archive
    flags and port are unchanged, and no restored Claude tabs reappear uninvited.

14a. Unknown agents (D41). With the hub quit, edit a scratch `state.json`: set one chat's `agent` to `"gemini"`, with
     `attention: true`. Start the hub: the row shows the plain ring, greyed, with `Unknown agent "gemini"` in its tooltip;
     it does not open when selected (a message says the agent is not supported), shows no attention flag, and Archive and
     Detach work. Quit: `state.json` still has the agent as written. (A saved Codex chat while Codex is missing or failed:
     X14.)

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
     unchanged (lockdown.md section 7). New Session offers Codex and Attach lists the Codex home's chats (reading
     the rollouts starts no `codex.exe` and changes nothing in that home): still no `codex.exe`, no activation line, no change
     in the Codex home. **On bump.**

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

## Codex chats (D42 to D45, D47)

The Codex checks use this PC's Codex home, which the hub only reads (the owner's real one, signed in, with Codex's Windows
sandbox set up), or a scratch `CODEX_HOME` set for the dev hub only (X7). Never write there by hand. The checks marked **on
bump** are repeated after every change to the Codex pin, together with the pin's spikes S2, S3, S4 and S6 (spec). X17 and X18 are
checks 17b and 17c above. These checks were written from the spec and the code: none has been run in the app yet.

X1. **On bump.** New Session, Codex, in a scratch folder. The row shows the OpenAI icon and "New chat" and a Codex chat tab
    opens in that folder. After the first message the row binds (`state.json` has `agent: "codex"` for it), gets a title (Codex's
    own name for the chat, else the first prompt) and the reply streams. A chat closed with its tab before the first message
    leaves no row and no rollout. In a Codex home whose Windows sandbox is not set up, Codex's own banner "Finish Windows setup
    to continue" shows in the chat: it does not stop a read-only chat from sending; its Continue asks for UAC and runs Codex's
    setup, which the hub neither runs nor undoes.

X2. **On bump.** Two Codex chats in one folder, one in another folder, and one Claude chat, all running. After approving the
    command, `pwd` in each Codex chat shows its own folder; each row binds to its own chat (its own title). Nothing appears
    under `Documents\Codex`.

X3. **On bump.** States. A long task shows Working. A command approval (Codex's card "Allow ChatGPT to run this command?", Deny
    with Esc, Allow once with Enter) shows Needs you until answered. Switching to another chat while a task finishes gives the
    attention flag (Needs you) until the chat is viewed. A forced API error shows Error and keeps it until the next message
    starts. Quit while it works, then start the hub: the chat reopens and is flagged.

X4. Stop on a working Codex chat asks "This chat is still working. Stopping it ends what it is doing."; Cancel changes nothing;
    Stop closes its tab at once, the row reads Stopped, the work stops (no more writes to its rollout, which ends with
    `turn_aborted`), other Codex chats keep running, and no `codex.exe` ends (Task Manager: still one). `codex resume <id>` in
    a console then fails with "already has an active writer" for about 60 s (Codex unloads the thread then) and works after.
    Note whether selecting the chat again in the hub right away works. Archive, Archive Stopped Sessions, Unarchive and Detach
    behave as for Claude.

X5. Attach lists Codex chats from the editor extension and the CLI, with titles and ages (one older than 7 days among them),
    next to Claude's; no `codex exec`, sub-agent or `--yolo` chats; typing "codex" filters. An attached chat opens with its
    history in its folder and continues. With a corrupt rollout in a scratch `CODEX_HOME` copy the picker says "Some older Codex
    chats could not be read." and still lists the rest.

X6. Handover (D44). A chat open in desktop VS Code's Codex (its thread loaded there) is refused: "This chat is open elsewhere.
    Close it there, then select it again." `codex resume <id>` running in a console warns, "This chat is also running
    elsewhere; opening it here too may conflict.", and opens. A chat that Codex left a lock file for after a kill opens with no
    message. Open in the hub first, then in VS Code: VS Code's Codex shows its own "already has an active writer" error and the
    hub says nothing. Restart the hub with such a chat open elsewhere: it is not reopened and says nothing.

X7. Sign-in from a scratch `CODEX_HOME` (set in the dev hub's environment only): the Codex chat asks to sign in; its link opens
    the system browser (the editor first asks to trust auth.openai.com; "Configure Trusted Domains" does nothing) and the login
    completes (8.5 s in the spike). With an existing login nothing is asked. With port 1455 taken it falls back to 1457; with
    both taken, Codex shows its own error.

X8. **On bump.** No way inside the editor starts a Codex chat outside the hub: no New chat control, Ctrl+N does nothing, no
    palette, no Codex sidebar or secondary sidebar, no native chat-session view; Codex's "restart app server" control, if it
    shows, goes to Reload Editor (which asks when a chat is busy). Recent chats and Branch in new chat open only through the hub
    (X19 to X22).

X9. **On bump.** Click absolute and relative file links in Codex chats in two different folders. Each file opens in desktop
    VS Code at the linked line, if present, with no embedded split. With VS Code absent, the hub shows its missing-editor
    warning. Reveal in Explorer still opens the file manager.

X10. Close Open Files keeps Codex chats, Codex's Diff, Plan and Settings panels and a Codex approval that is waiting.

X11. Reload Editor and Quit ask about a busy Codex chat, including one whose row was archived or detached (a busy thread
     counts listed or not). After Reload Editor the Codex chats that were running reopen, the one showing last.

X12. The chat terminal works for a Codex chat (D40): Ctrl+` opens a terminal in the chat's folder, and Stop, Archive and Detach
     end it with the same questions as for Claude. Nothing in a Codex chat switches the chat in place.

X13. The hub does not modify the Codex home: list it (files, sizes, modification times) before and after a hub session in which no
     Codex chat was started, but Attach was opened and a chat held elsewhere was selected (the lock read). Nothing changes, and
     no `thread-writer-locks` file is made, held or deleted by the hub.

X14. Card states. Take the Codex extension out of the built app's `vendor\extensions` (or a build without it): the card reads
     "Not in this build" and the hint "No agent is ready" appears only when Claude is unusable too. Before the editor has
     connected the cards read "Starting…". Rename the bundled `codex.exe`: the card reads "Could not start" with the reason as
     its tooltip, Start refuses Codex, a saved Codex chat says "Codex could not start: <reason>" when selected and restore leaves
     it closed. Remove the `__agentHubCodex` `register` call from the patched `out/extension.js` (then `npm run vendor` puts it
     back): opening a Codex chat fails after about 20 s with "Codex started without the hub's hooks". End `codex.exe` while a
     Codex chat is open: "Codex stopped working: <reason>. Reload the editor to start it again." with a Reload Editor button,
     once per hub session; Reload Editor brings Codex back.

X15. The installer from `npm run dist` contains the Codex extension with its `codex.exe`, and Codex starts from an installed hub on a
     machine that never had Codex (this also covers the sandbox banner, X1).

X16. Memory. A Claude-only session with Codex vendored but unused against the previous release (D45); then one Codex chat and
     five, against the figures in D5.

X17. Check 17b. X18. Check 17c.

X19. **On bump.** Recent chats, pick a chat that is open in another hub tab (also one started from New Session): the hub
     selects it and brings its tab forward; no second tab opens.

X20. Recent chats, pick a chat the hub does not hold, from another folder: a row is added and the chat opens in that folder
     (`pwd`). A sub-agent chat, if the menu lists one, gives "This Codex chat cannot be opened in the hub."

X21. Recent chats, pick a CLI chat started with `--yolo`: the hub asks "This chat runs with full access and no approvals. Open it
     anyway?"; Cancel opens nothing; Open adds and opens it. A chat open in desktop VS Code is refused and one in a console warns
     (D44), as from the hub's list.

X22. **On bump.** Branch in new chat on a reply: the tab shows the branch, which gets its own row in the same folder and is
     the one selected; the original row reads Stopped, and selecting it opens it in a tab of its own (the branch's tab stays). Note what "View all" in the Recent chats menu shows inside a panel and that its rows behave as in X19 to X21.
     If the folder of a branch is unknown the hub says "That chat could not be opened: its folder is unknown."

X23. Restart with a Codex tab open (D45). Quit with a Claude chat and a Codex chat open, the Codex one showing, then start
     the hub. Codex works at once (the helper activated first, so `register` arrived): both chats reopen, the Codex one ends
     on screen, and it answers; no "open elsewhere" notice appears, and selecting the Codex chat within a minute of the start
     opens it (the editor's restored tab locked it, which the hub must not take for another process). The editor's Developer Tools console (Ctrl+Shift+I
     on the editor) shows no "Codex started without the hub's hooks". Note how long the restored tab's Codex start delays the
     chat. Wait more than 60 s after the start and send again: it answers (Codex unloads an idle thread after 60 s).
     A new Claude chat opened while the Codex chat shows stays in the editor's one group (no split beside it).

X24. In a bound Codex chat, edit the first message, and open a side chat. The row stays on its chat. If either starts a new
     thread, the row follows the panel (`replaces`). A side chat that moves the row is a finding.

X25. Reload Editor with a Codex chat open. The chat reopens and continues. Also Stop a Codex chat, select it again and, more
     than 60 s later, send: it answers and the row stays Idle. If Codex refuses the resume ("already has an active
     writer"), the old `codex.exe` had not exited yet: a finding, to be fixed by waiting for that process to exit (up to 10 s)
     before the reopen.

X26. **On bump.** An unused new chat (D43). New Session, Codex; type a draft without sending it, then select another chat. A click
     on the "New session…" row shows the blank chat again with the draft, in the same tab. Select the other chat again and
     press the row's Close button: the row goes and the other chat stays on screen. Repeat with the blank chat on screen: the
     row goes and "Select a session" shows. Right-click offers Open and Close; Delete closes it too.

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
