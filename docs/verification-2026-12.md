# Manual verification, December 2026

Run `npm start` and go through each check. Record the result and a note. Checks marked **on bump** are
repeated after every change to a pin in `vendor.json` (README, "Bumping a pin"). Results below are from one smoke run on
2026-12-05 (Playwright, scratch data dir), after the rename to "MindStack Agent Hub".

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

4. New session in a scratch folder: the new chat's transcript lands under that folder's project directory
   (`~\.claude\projects\<folder-key>\`), the item appears in the list with the AI title, and the first
   message streams.

   Result: pass — 2026-12-05, smoke run, Playwright. New session in projA (Browse stubbed with a fixed folder): transcript landed in `~\.claude\projects\C--Repos-Agent-Hub--temp-smoke-projA\`; the list row went from "New chat" to the AI title ("Browser automation instructions" for A, "Shell pwd command" for B); the reply streamed (check 6). Real clicks.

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

    Step added after the final review (M1), not yet run: Ctrl+K, then W (Close All Editors in Group), and Ctrl+K, then U (Close
    Unmodified Editors), with focus in the chat and with a chat busy: the chat stays open and nothing is interrupted
    (the hub seeds `keybindings.json` that unbinds them; Ctrl+K Ctrl+W and Ctrl+K Ctrl+Shift+W too). If you have your own
    keybindings in the hub editor, they are kept. Result: not yet run.

## Reload, quit, start

11. Reload the editor (right-click a chat > Reload editor; if a chat is working it asks first; Ctrl+R and F1 do nothing in this app), then select the chats from check 1 again: each re-opens in
    its own folder. After a reload with a chat showing, the hub puts that chat back on its own.

    Result: pass — 2026-12-05, smoke run, Playwright, with one wording defect (the step has since changed again, to the Reload editor menu item: D30, not yet run). Ctrl+R (real OS key event, hub window focused) started no page load, so it is not a reload in this app; the view was reloaded with `webContents.reload()`. ~45 s later chat A was back on screen without a click (the hub re-opened it), the helper channel still showed exactly one established connection (also exactly one on a normal start), and selecting B then A re-opened each in its own folder (shots 90, 91). Fix the checklist step or add a reload accelerator.

    Re-run 2026-12-05 (Task 9b, step reworded to F1 > "Developer: Reload Window"): pass. The palette lists "Developer: Reload Window"; Enter started page loads in the view (10 `did-start-loading` events incl. frames); ~40 s later chat A was back without a click (projA and hello-smoke text present), exactly one established connection to the helper port, and selecting B then A re-opened each in its own folder (shots 102-palette-reload, 103-after-reload, 104-A-again; log `.temp/smoke/r20.out`).

12. Quit with chats from several folders running: the busy-chat warning appears; after quitting, no
    `claude.exe` and no `node.exe` from `vendor\server` remain (`Get-Process claude -ErrorAction
    SilentlyContinue` and `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object
    ExecutablePath -like '*vendor\server*'` both print nothing). Stale `~\.claude\ide\*.lock` files may remain (decisions.md D26); that is
    not a failure.

    Result: pass — 2026-12-05, smoke run, Playwright. With chats in projA and projB working, Quit showed "2 chats are still working. Quit anyway?"; answering Cancel kept the hub running and the window visible; answering Quit exited in ~3.7 s; afterwards no `claude.exe` other than the two that were running before (18460, 25908: the owner's VS Code and this session) and no `node.exe` from `vendor\server` remained. Every other run ended the same way (also checked after each run).

13. The hub starts and works with VS Code uninstalled or `code` off PATH: no error, the "Open in VS Code"
    menu item is simply missing.

    Result: pass — 2026-12-05, smoke run, Playwright. Started with PATH stripped of VS Code, `LOCALAPPDATA`, `ProgramFiles`, `ProgramFiles(x86)` and `ProgramW6432` pointed at an empty folder (process-local): the hub started, the list rendered, a chat opened, and the context menu was Archive / Detach / Copy session ID with no "Open in VS Code".

14. Attach an existing chat, including one from the other org: it opens with history and sending works
    under the current login. Archive, Unarchive and Detach behave. Restart the hub: the list, archive
    flags and port are unchanged, and no restored Claude tabs reappear uninvited.

    Result: pass (partly not exercised) — 2026-12-05, smoke run, Playwright. Attach dialog (real clicks): attached a CTS chat from another folder, it opened with its history (no prompt sent in it). Archive, Unarchive and Detach worked through a real right-click (the native popup replaced by a stub that records the template; the real handlers ran). After a restart state.json had the same port (63599), the same sessions and the same archive flag, and the list was back within ~3 s (it reads "No chats yet" for the first ~2 s of startup); after the first click only that one chat's panel existed (no restored Claude tabs). Not exercised: a chat "from the other org" (none identifiable) and sending in an attached real chat (brief forbids); sending under the current login did work in the scratch chats.

## Your normal VS Code

15. With VS Code installed: "Open in VS Code" on a chat opens its folder there, closes nothing in the hub
    and starts no chat in VS Code. Selecting a chat that is open in VS Code shows "This chat is open in VS
    Code. Close it there, then select it again." and does not open it. A chat opened in both gets one
    "open in both" notification.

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

19. Right-click a chat that is open and choose Close: its panel goes away and the chat's `claude.exe` ends (Task Manager, or the
    process tree under the hub's server node); the chat stays in the list and selecting it opens it again with its history.
    Close on a working chat asks "This chat is still working. Closing it stops it." first; Cancel leaves it running. Detach on an
    open chat closes it first (same question when busy). Quitting with a working chat still asks, also for one you detached.
    The command palette is off (D30), so there is no other way to close a panel.

    Result: pass (Close, reopen, second Close) - 2026-12-05, final-fix run, Playwright (`.temp/smoke/close1.mjs`, scratch data dir, the
    native menu stubbed to capture its template and then calling the real Close handler). One scratch chat: after select one `claude.exe`
    under the hub's Electron main process; after Close none; after selecting it again a new one; after the second Close none; the list
    kept all 10 rows; the app quit in ~3.6 s and left no `node.exe` of the hub's server (two other `claude.exe` on the machine belong to other sessions). Not run: the busy confirm, Detach and quit-with-detached.

## Theme and lockdown (D30)

20. The palette keys do nothing: F1, Ctrl+Shift+P, Ctrl+P, Ctrl+Shift+X, Ctrl+Shift+C (no palette, no Quick Open, no
    Extensions view, no terminal), with focus in the chat and with focus outside it. **On bump.**

    Result: not yet run.

21. The theme button in the panel header cycles System, Light, Dark. The left panel, the editor and the window background
    follow live, with no restart, and the choice is still there after a restart. In System, switching Windows' app mode
    (Settings > Personalization > Colors) flips all three too.

    Result: not yet run.

22. Typing in the chat still works: Czech characters including AltGr `@`, `{` and `€`, Ctrl+D dictation, copy and paste
    (Ctrl+C, Ctrl+V), Shift+Enter and Alt+Enter for a newline.

    Result: not yet run.

23. Claude's settings buttons (the ones that call "open settings") do nothing. Note whether an error toast shows.

    Result: not yet run.

24. Claude's auto-mode setup opens a terminal. Its toolbar has no working new, split or profile button; closing the
    terminal leaves the chat as it was.

    Result: not yet run.
