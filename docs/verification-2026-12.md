# Manual verification, December 2026

Run `npm start` and go through each check. Record the result and a note. Checks marked **on bump** are
repeated after every change to a pin in `vendor.json` (README, "Bumping a pin"). Results below are from one smoke run on
2026-12-05 (Playwright, scratch data dir), after the rename to "MindStack Agent Hub". The wording of the steps follows the
Agents-window look (D32); the Result lines of checks 11 to 21 record what was seen with the earlier window (Close, "Open in VS Code",
the panel's theme button, footer text), and have not been re-run. Checks V1 to V8 at the end are new and not yet run.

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

   Result: pass — 2026-12-05, smoke run, Playwright. Scratch chats in projA and projB (new sessions): `pwd` answered `/c/Repos/Agent-Hub/.temp/smoke/projA` and `.../projB`; selecting A again after B showed A's full history and a second `pwd` still gave projA (shots 11, 70, 71). Driven by real clicks in the list; prompts typed with Playwright keyboard. (Not run on the owner's real chats: the brief forbids prompts there.)

2. First open after a cold start (nothing selected since the hub started) works: the chat shows its history
   without a second click.

   Result: pass — 2026-12-05, smoke run, Playwright. Fresh data dir, Attach dialog (real clicks), then the first and only click on the sdk-ts chat after a cold start showed its history within ~25 s, no second click (shot 03).

3. An `sdk-ts` chat (a transcript written by the SDK, not by the extension) resumes with its history, in
   its own folder.

   Result: pass — 2026-12-05, smoke run, Playwright. `a4126a98` (sdk-ts, c:\Repos\ArguMentor) resumed with its history (its own transcript-dir text is in it; shot 03). Only opened, no prompt sent.

4. New Session in a scratch folder: the new chat's transcript lands under that folder's project directory
   (`~\.claude\projects\<folder-key>\`), the item appears in the list with the AI title, and the first
   message streams.

   Result: pass — 2026-12-05, smoke run, Playwright. New Session in projA (Browse stubbed with a fixed folder): transcript landed in `~\.claude\projects\C--Repos-Agent-Hub--temp-smoke-projA\`; the list row went from "New chat" to the AI title ("Browser automation instructions" for A, "Shell pwd command" for B); the reply streamed (check 6). Real clicks.

5. The trust prompt: Claude's own trust question names that chat's folder (not the hub's, not the home
   folder), once per folder. No VS Code "Restricted Mode" prompt appears.

   Result: pass — 2026-12-05, smoke run, Playwright. Claude's trust dialog (a workbench modal, not inside the chat iframe) named `C:\Repos\Agent-Hub\.temp\smoke\projA` and noted it is part of the repo at C:\Repos\Agent-Hub (shot 10-projA-trust, taken in an earlier run's flow; text in smoke-report). After trusting, projB (same repo) did not ask again. Workbench text had no Restricted Mode / workspace-trust prompt.

6. Streaming and dictation. Replies stream while they are written (not all at once at the end); the mic
   button is visible and Ctrl+D dictation of a Czech plus an English sentence lands in the input.
   **On bump.**

   Result: owner-only (partly passed) — 2026-12-05, smoke run, Playwright. Streaming passed: a 250-word reply grew in 13 separate steps over ~9 s (shot 20). The mic button is visible (26x26 px). Ctrl+D dictation of Czech and English needs a real microphone and voice: not run.

7. Copy a code block from a reply; paste it into the input (Ctrl+V) and into another app.

   Result: owner-only — 2026-12-05, smoke run, Playwright. The "Copy code to clipboard" button is there, but this automation session has no usable clipboard: PowerShell `Set-Clipboard`/`Get-Clipboard` fail ("Requested Clipboard operation did not succeed"), Electron's main-process clipboard returns "" after a write, and a Chromium `navigator.clipboard.writeText` that reports success still pastes nothing with Ctrl+V. Not a verdict on the app; re-check by hand.

8. Ask Claude to edit a file: the diff opens and you can get back to the chat (there is no tab bar, so
   select the chat in the hub's list again).

   Result: pass — 2026-12-05, smoke run, Playwright. With the chat on "Manual" mode an edit request showed "Make this edit to ...a.txt?" and opened the diff in a second editor group beside the chat (shot 24-edit-accepted); selecting the chat in the hub's list again put it back on screen. (With the default Auto mode the edit is applied inline and no diff opens.)

9. A second chat keeps running while you look at the first; the busy dot in the list is correct.

   Result: pass — 2026-12-05, smoke run, Playwright. B and A each given a 3000-word essay request: while A was on screen the busy dot showed on B's row, then on both; the hub's own list agreed (shot 72-list-with-busy-dot).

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

    Result: FAIL (first run; fixed, see re-run below) — 2026-12-05, smoke run, Playwright. Passed: New session and Session history exist in the DOM but are display:none; the Message actions menu has only "Rewind code to here" (no Fork); the slash menu lists no New session / Resume session / Open Claude in Terminal; Ctrl+Shift+T and Ctrl+Shift+Esc do nothing; Ctrl+W with a real OS key event in the chat input left the chat open and the key filter prevents Ctrl+W, Ctrl+Shift+W and Ctrl+F4 and lets Ctrl+Alt (AltGr) through; F1 lists none of the open/start commands (only Focus Input, Focus Last Message, Logout, Review Session Changes, Show Logs, Toggle Focus View); sidebar, activity bar, secondary sidebar and panel are 0x0 or hidden; /clear works. FAILED: (a) Ctrl+N opens an "Untitled-N" text editor beside the chat (starts no chat, but is not "does nothing"); (b) the editor-title toolbar still shows Split Editor Right, Unlock Group, **Close (Ctrl+F4)** and More Actions, and clicking Close removes the chat from the pane (select it in the list to get it back); this contradicts "no close button on the chat" (spec A1). Not exercised: real AltGr typing (owner-only), executing "Rewind code to here". Owners: `src/main/embeddedSetup.ts` (machine settings, e.g. hide editor actions) and `scripts/patches.mjs` / keybindings (Ctrl+N).

    Re-run 2026-12-05 (Task 9b, after blocking Ctrl+N / Ctrl+Shift+N in the key filter and setting `workbench.editor.editorActionsLocation: hidden`): pass. (a) Real OS Ctrl+N with focus in the chat input: title, editor groups and webview count unchanged, no new Untitled editor; the key filter prevents Ctrl+N and Ctrl+Shift+N and lets AltGr+N through (emitted `before-input-event`; the real OS Ctrl+Shift+N was refused by Windows with "Access is denied", as in the first run). (b) The editor-title area shows no action labels at all (no Close, Split, Unlock Group, More Actions). Shots 100-chat-no-toolbar, 101-after-ctrl-n; log `.temp/smoke/r20.out`. The old scratch data dir still held the Untitled editors from the first run (hot exit); none was added.

    Re-run 2026-12-05 (Task 7, automated run, Playwright, committed HEAD 12fe2bc, scratch data), the part that needs no chat: pass for
    F1 (see check 20: nothing opens, the key is stopped by the key filter). The editor-title buttons are already covered by the earlier re-run. Owner-only —
    needs a chat: the chat panel's own buttons, the message menu, `/` menu, Ctrl+N and Ctrl+Shift+T with focus in the chat, AltGr typing, F1 listing in a
    palette that is now off (D30, so "lists none of the Claude commands" no longer applies).

    Step added after the final review (M1), not yet run: Ctrl+K, then W (Close All Editors in Group), and Ctrl+K, then U (Close
    Unmodified Editors), with focus in the chat and with a chat busy: the chat stays open and nothing is interrupted
    (superseded by D30: the key allow list drops Ctrl+K, so the chord never reaches the editor; the keybindings seed that unbound
    these chords was removed). Result: not yet run.

## Reload, quit, start

11. Reload the editor (View > Reload Editor; if a chat is working it asks first; Ctrl+R and F1 do nothing in this app), then select the chats from check 1 again: each re-opens in
    its own folder. After a reload, the hub puts back on its own every chat that was running, the one showing last.

    Result (Task 7, Reload editor item): partly pass — 2026-12-05, automated run, Playwright, committed HEAD 12fe2bc, scratch data. One listed
    scratch row (a made-up session id in the scratch `state.json`, never opened; no chat was started). A DOM `contextmenu` on the row ran the real
    `hub:contextMenu` handler (native popup stubbed to capture the template): items were Archive, Close, Detach, Open in VS Code, separator, Copy session
    ID, separator, **Reload editor**. Calling the item's real click handler (no busy chat, so no question) reloaded the editor view (2 `did-start-loading`;
    a marker set in the page before was gone; the workbench was back within 40 s, still Light+, menu bar still absent). Owner-only — needs a chat: the
    busy-chat question and Cancel, selecting the chats again afterwards, "the hub puts that chat back on its own", exactly one helper connection after
    the reload, Ctrl+R doing nothing (not tried). F1 does nothing: see check 20.

    Earlier result for the old wording: pass — 2026-12-05, smoke run, Playwright, with one wording defect (the step has since changed again, to the Reload editor menu item: D30). Ctrl+R (real OS key event, hub window focused) started no page load, so it is not a reload in this app; the view was reloaded with `webContents.reload()`. ~45 s later chat A was back on screen without a click (the hub re-opened it), the helper channel still showed exactly one established connection (also exactly one on a normal start), and selecting B then A re-opened each in its own folder (shots 90, 91). Fix the checklist step or add a reload accelerator.

    Re-run 2026-12-05 (Task 9b, step reworded to F1 > "Developer: Reload Window"): pass. The palette lists "Developer: Reload Window"; Enter started page loads in the view (10 `did-start-loading` events incl. frames); ~40 s later chat A was back without a click (projA and hello-smoke text present), exactly one established connection to the helper port, and selecting B then A re-opened each in its own folder (shots 102-palette-reload, 103-after-reload, 104-A-again; log `.temp/smoke/r20.out`).

12. Quit with chats from several folders running: the busy-chat warning appears; after quitting, no
    `claude.exe` and no `node.exe` from `vendor\server` remain (`Get-Process claude -ErrorAction
    SilentlyContinue` and `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object
    ExecutablePath -like '*vendor\server*'` both print nothing). Stale `~\.claude\ide\*.lock` files may remain (decisions.md D26); that is
    not a failure.

    Result: pass — 2026-12-05, smoke run, Playwright. With chats in projA and projB working, Quit showed "2 chats are still working. Quit anyway?"; answering Cancel kept the hub running and the window visible; answering Quit exited in ~3.7 s; afterwards no `claude.exe` other than the two that were running before (18460, 25908: the owner's VS Code and this session) and no `node.exe` from `vendor\server` remained. Every other run ended the same way (also checked after each run).

13. The hub starts and works with VS Code uninstalled or `code` off PATH: no error, the "Open Folder in VS Code"
    button and menu items are simply missing.

    Result: pass — 2026-12-05, smoke run, Playwright. Started with PATH stripped of VS Code, `LOCALAPPDATA`, `ProgramFiles`, `ProgramFiles(x86)` and `ProgramW6432` pointed at an empty folder (process-local): the hub started, the list rendered, a chat opened, and the context menu was Archive / Detach / Copy session ID with no "Open in VS Code".

14. Attach an existing chat, including one from the other org: it opens with history and sending works
    under the current login. Archive, Unarchive and Detach behave. Restart the hub: the list, archive
    flags and port are unchanged, and no restored Claude tabs reappear uninvited.

    Result: pass (partly not exercised) — 2026-12-05, smoke run, Playwright. Attach dialog (real clicks): attached a CTS chat from another folder, it opened with its history (no prompt sent in it). Archive, Unarchive and Detach worked through a real right-click (the native popup replaced by a stub that records the template; the real handlers ran). After a restart state.json had the same port (63599), the same sessions and the same archive flag, and the list was back within ~3 s (it reads "No chats yet" for the first ~2 s of startup); after the first click only that one chat's panel existed (no restored Claude tabs). Not exercised: a chat "from the other org" (none identifiable) and sending in an attached real chat (brief forbids); sending under the current login did work in the scratch chats.

## Your normal VS Code

15. With VS Code installed: "Open Folder in VS Code" on a chat opens its folder there, closes nothing in the hub
    and starts no chat in VS Code. Selecting a chat that is open in VS Code shows the message "This chat is open
    elsewhere. Close it there, then select it again." and does not open it. A chat running in a terminal shows "This chat is
    also running elsewhere; opening it here too may conflict." and opens. A chat opened in both gets one message, "This chat
    is open both here and elsewhere. Close it in one of them to avoid conflicting edits."

    Result: pass (one part not exercised) — 2026-12-05, smoke run, Playwright. "Open in VS Code" on a projA chat opened "Welcome - projA - Visual Studio Code", the hub kept all 10 chats and its view, and no new session appeared in `~\.claude\sessions`. Selecting the owner's live VS Code chat (attached for this) showed "This chat is open in VS Code. Close it there, then select it again." and left the editor view unchanged. Not exercised: the "open in both" notification (needs a chat running in both). The projA VS Code window is still open on the owner's machine; I closed nothing.

16. A bridge from an earlier run (`code --list-extensions` shows `mindstack.agent-hub-helper`) does not
    take over the hub's chats when a VS Code window opens. Remove it once:
    `code --uninstall-extension mindstack.agent-hub-helper`.

    Result: skipped: not applicable on this machine — 2026-12-05, smoke run, Playwright. `code --list-extensions` shows anthropic.claude-code, mhutchie.git-graph, ms-dotnettools.csdevkit, ms-dotnettools.csharp, ms-dotnettools.vscode-dotnet-runtime, prisma.prisma: `mindstack.agent-hub-helper` is not installed, so there is nothing to take over and nothing to uninstall. Nothing was installed or removed.

## The bundle

17. `npm run vendor` on a clean checkout (no `vendor/`) downloads both pins, passes the hash check and
    ends with a stamp; a second run prints "up to date". **On bump** (hashes and patches).

    Result: skipped (second half seen) — 2026-12-05, smoke run, Playwright. Not re-run on a clean checkout (the brief says not to delete the existing vendor/; on bump). `node scripts/vendor.mjs` on the existing vendor/ printed "vendor/ is up to date (stamp b473b895...)".

18. Task Manager while a chat runs: no VS Code agent host or `copilot-runtime.exe` under the hub's
    server.

    Result: pass — 2026-12-05, smoke run, Playwright. Process tree under the hub's server node while a chat was open: conhost, one `node.exe` extension host with `claude.exe` (and its MCP children), and a fileWatch `node.exe`. No agent host and no `copilot-runtime.exe` under it (one copilot-runtime.exe exists on the machine, outside the hub's tree).

19. Right-click a chat that is open and choose Stop: its panel goes away and the chat's `claude.exe` ends (Task Manager, or the
    process tree under the hub's server node); the chat stays in the list and selecting it opens it again with its history.
    Stop on a working chat asks "This chat is still working. Stopping it ends what it is doing." first; Cancel leaves it running. Detach on an
    open chat closes it first (from the menu: the same question when busy; with the Delete key: one confirm that adds "It is
    still working; detaching stops it." when busy). Quitting with a working chat still asks, also for one you detached.
    The command palette is off (D30), so there is no other way to close a panel.

    Re-run 2026-12-05 (Task 7, automated run, Playwright, committed HEAD 12fe2bc, scratch data): only the "no other way" sentence could be checked
    without a chat: F1 and the other palette keys open nothing (check 20). Close, reopen, the busy question and Detach are owner-only — need a chat.

    Result: pass (Close, reopen, second Close) - 2026-12-05, final-fix run, Playwright (`.temp/smoke/close1.mjs`, scratch data dir, the
    native menu stubbed to capture its template and then calling the real Close handler). One scratch chat: after select one `claude.exe`
    under the hub's Electron main process; after Close none; after selecting it again a new one; after the second Close none; the list
    kept all 10 rows; the app quit in ~3.6 s and left no `node.exe` of the hub's server (two other `claude.exe` on the machine belong to other sessions). Not run: the busy confirm, Detach and quit-with-detached.

## Theme and lockdown (D30)

20. The palette keys do nothing: F1, Ctrl+Shift+P, Ctrl+P, Ctrl+Shift+X, Ctrl+Shift+C (no palette, no Quick Open, no
    Extensions view, no terminal), with focus in the chat and with focus outside it. **On bump.**

    Result: partly pass (focus outside the chat; with focus in the chat owner-only — needs a chat) — 2026-12-05, automated run, Playwright, committed HEAD 12fe2bc,
    scratch data. Editor view made visible, focused, window restored. `webContents.sendInputEvent` DOES go through `before-input-event` (a listener
    attached in the run saw all 6 keyDowns, `defaultPrevented` true for each). Layer 1, key filter: F1, Ctrl+Shift+P, Ctrl+P, Ctrl+Shift+X, Ctrl+Shift+C and
    Ctrl+` were all stopped; afterwards no `.quick-input-widget`, Extensions viewlet or terminal was visible, panel and sidebar still hidden. Layer 2, command
    filter alone: all `before-input-event` listeners removed from the editor view so the keys reached the page (a capture `keydown` listener in the page logged
    every one), same six keys: still no quick input, Extensions view or terminal. Positive control: in the same state Ctrl+Shift+M and Ctrl+Shift+U (not
    filtered) opened the panel with Problems / Output and Ctrl+N opened an Untitled editor, so synthetic keys do run workbench commands. (Those control
    effects are visible in `shots/editor-*.png`; they exist only because the key filter was removed for the control.) Evidence: scratch `shots/` and
    `r1.out.txt` under `...\scratchpad\task7`. Not run: the real OS keyboard (synthetic input only), and the chat-focused variant.

21. View > Theme switches System, Light, Dark. The sidebar, the top bar, the editor and the window background
    follow live, with no restart, and the choice is still there after a restart. In System, switching Windows' app mode
    (Settings > Personalization > Colors) flips all four too.

    Result: pass, except the Windows app-mode flip (not run) — 2026-12-05, automated run, Playwright, committed HEAD 12fe2bc, scratch data. Windows' app
    mode was Dark. Start: label "Theme: System", glyph ◐, `nativeTheme.themeSource` system. Clicking `#theme` in the panel cycled System, Light, Dark,
    System (labels, glyphs ◐ ☀ ☾), and each state, ~2.5 s after the click and without a restart:
    System (OS dark): panel `--vscode-sideBar-background` #252526, window background #1E1E1E, workbench `vs-dark` + `dark_plus`;
    Light: #F3F3F3, #FFFFFF, `vs` + `light_plus`; Dark: #252526, #1E1E1E, `vs-dark` + `dark_plus`. `nativeTheme.themeSource` followed
    (system, light, dark, system). This also answers Task 7 step 2: the machine-file theme keys DO take effect (the workbench switched live between Dark+
    and Light+ with no user-settings entry for them), so nothing moves to `USER_SETTINGS_SEED`. Persistence: chose Light, state.json
    `prefs.theme: "light"`, quit, started again with the same data dir: label "Theme: Light", themeSource light, panel #F3F3F3, window #FFFFFF, workbench
    `vs` + `light_plus`. Not run: switching Windows' app mode (it would flip the owner's live desktop theme): owner-only.
    Test-tool trap: Playwright's `_electron` forces `prefers-color-scheme: light` in every page it attaches to, so with a plain launch the panel and editor
    stayed light whatever `nativeTheme` said (window background did follow). The run cleared it with `page.emulateMedia({ colorScheme: null })`; this is
    not an app defect. Visual (shots `panel-Dark.png`, `panel-Light.png`, `panel-cycle-1.png` for System, `editor-Dark.png`, `editor-Light.png`,
    `panel-*-dialog.png`): the three glyphs render as plain monochrome text glyphs, not color emoji; the theme button keeps the same 28 px box and place in
    all three states. Dialog and footer text are readable in both themes; measured contrast: dark 8.6-9.5:1 (alpha ignored; ≈5.4:1 with the 0.7
    alpha); light 5.6:1 for titles and 5.05:1 for buttons, but the light footer, empty-list text and time stamps
    (`descriptionForeground` #717171 on #F3F3F3, 11-13 px) were 4.4:1, just under WCAG AA 4.5:1 (a note, not a failure of this check). The fix wave
    changed the light fallback to #686868: 5.02:1 on the panel and 4.55:1 on the hover color, computed, not re-run. In dark, the
    button background (#2A2D2E) is barely distinguishable from the panel (#252526), so the buttons are mostly seen by their text.
    Also from this run: the seeded user settings in the workbench's IndexedDB (`/User/settings.json`) hold `window.menuBarVisibility: "hidden"`,
    `extensions.ignoreRecommendations: true` and `commands.filters` with 70 `off` entries; no `.menubar` element is displayed (display none, height 0),
    also after the editor reload.

22. Typing in the chat still works: Czech characters including AltGr `@`, `{` and `€`, Ctrl+D dictation, copy and paste
    (Ctrl+C, Ctrl+V), Shift+Enter and Alt+Enter for a newline.

    Result: owner-only — needs a chat (Czech and AltGr typing, Ctrl+D dictation with a microphone, clipboard) — not run, 2026-12-05, automated run.
    The key filter's unit test covers the allow list; nothing was typed into a chat.

23. Claude's settings buttons (the ones that call "open settings") do nothing. Note whether an error toast shows.

    Result: owner-only — needs a chat (Claude's own settings buttons live in the chat panel) — not run, 2026-12-05, automated run.

24. Claude's auto-mode setup opens a terminal. Its toolbar has no working new, split or profile button; closing the
    terminal leaves the chat as it was.

    Result: owner-only — needs a chat (the auto-mode setup is triggered from Claude's own panel) — not run, 2026-12-05, automated run. Task 7
    step 3 (terminal toolbar, right-click on the empty editor area with a chat) is therefore still open.

## Agents-window look (D32, D33)

Not yet run. Run each in light and dark where the step touches colours.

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

V8. Copy and paste in the pickers' inputs (Ctrl+C, Ctrl+V, Ctrl+X, Ctrl+A, Ctrl+Z in the New Session and Attach filters), with the
    hub's application menu gone.
