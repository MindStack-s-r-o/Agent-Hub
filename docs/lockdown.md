# What the hub switches off in the embedded editor, and why

The embedded VSCodium is only the surface the chat lives on. The hub switches off everything that lets you operate or
break the editor. This page lists each switch, how it works and where it lives, so a later change can make an informed
choice. D19, D21, D24 and D30 are in [decisions.md](decisions.md).

There are three layers against clicks and keys, each for what it can reach:

1. **Hidden chrome** (section 1). The buttons that open VS Code's screens are not drawn. This is the main guard against
   clicks. Some screens open without a command (the settings editor through a service call, the editor title label
   through the quick-access picker). They stay closed only because their surfaces are hidden. Do not un-hide any of them.
2. **The key allow list** (section 4). It closes the keyboard paths, including ones the command filter does not list. Ctrl+Alt chords with a digit or punctuation pass as AltGr, so the command filter covers the one terminal command they reach.
3. **The command filter** (section 3). It refuses commands from every route, so it covers extension calls, toolbar
   buttons in panels an extension shows, and notification buttons.

A test (`test/docs/lockdown.test.ts`) fails when a filtered command or a hidden Claude or Codex command is missing from this page.
Settings and keys are listed by hand: keep them in step with the code.

## 1. Hidden chrome (`MACHINE_SETTINGS`)

Machine settings are a file written before the editor server starts. They override the user layer. Only settings with no
scope (window default) work here; application-scoped ones go to the user seed (section 2).

| Feature | How it's off | Where | Why | What you lose / how to get it back | Decision |
|---|---|---|---|---|---|
| Activity bar | `workbench.activityBar.location: hidden` | `src/main/embeddedSetup.ts` | Its icons open Explorer, Search, Extensions and the like | No view switcher. Remove the key | D21 |
| Status bar | `workbench.statusBar.visible: false` | `embeddedSetup.ts` | It shows and opens Restricted Mode, language and notification pickers | No status line. Remove the key (and see D19: Restricted Mode is off anyway) | D19 |
| Layout control and command center | `workbench.layoutControl.enabled: false`, `window.commandCenter: false` | `embeddedSetup.ts` | The command center is a search box that opens Quick Open | No title-bar search. Remove the keys | D30 |
| Tabs, editor title actions, breadcrumbs | `workbench.editor.showTabs: none`, `workbench.editor.editorActionsLocation: hidden`, `breadcrumbs.enabled: false` | `embeddedSetup.ts` | A tab or a title button could close, split or move a chat | A chat can only be closed from the hub's menu. Remove the keys | D21 |
| Empty-editor shortcut hints | `workbench.tips.enabled: false` | `embeddedSetup.ts` | Under the logo they list Show All Commands, Open File and Open Folder, which the hub switches off | The logo shows alone. Remove the key | — |
| Secondary side bar | `workbench.secondarySideBar.defaultVisibility: hidden` | `embeddedSetup.ts` | A second place a chat could open | Remove the key | D24 |
| Built-in AI features | `chat.disableAIFeatures: true` | `embeddedSetup.ts` | VSCodium's own chat is not wanted next to Claude | Remove the key | D1 |
| Claude's location and onboarding | `claudeCode.preferredLocation: panel`, `claudeCode.hideOnboarding: true` | `embeddedSetup.ts` | Chats open as editor panels the hub controls, with no first-run screens | Remove the keys | D21 |
| Codex opening on start | `chatgpt.openOnStartup: false` | `embeddedSetup.ts` | The extension opens a chat in its sidebar when the editor starts. That is also its own default; the machine file pins it so a user setting cannot turn it on | Remove the key | D24 |
| Terminal tab list and panel dock | `terminal.integrated.tabs.enabled: false`, `workbench.panel.defaultLocation: bottom` | `embeddedSetup.ts` | The panel holds the active chat's terminal only; the tab list would show the others, and a changed dock would move the panel over the chat | One terminal at a time in the panel. Remove the keys | D40 |
| One theme pair | `window.autoDetectColorScheme: true`, `workbench.preferredDarkColorTheme` and `workbench.preferredLightColorTheme` set to Dark+ / Light+, `workbench.colorTheme: Dark+` | `embeddedSetup.ts` | The left panel copies those two themes at build time, so the whole app looks like one UI | No other theme. Change the names here and the theme files read by `scripts/build.mjs` together | D30 |

## 2. User-settings seed (`USER_SETTINGS_SEED`)

The hub writes these into the editor's user settings on every start (a hidden view does it, D27). They are
application-scoped, so the machine file would ignore them. The seed is best effort: it is skipped if it times out or if
`settings.json` is not plain JSON. Nothing in the editor can open `settings.json` any more, which shrinks that risk.

| Feature | How it's off | Where | Why | What you lose / how to get it back | Decision |
|---|---|---|---|---|---|
| Workspace trust | `security.workspace.trust.enabled: false` | `embeddedSetup.ts` | In Restricted Mode Claude is disabled, and the status bar that shows it is hidden. Claude keeps its own trust prompt | A folder's `.vscode` settings and tasks can run programs when the hub opens it. Remove the key | D19 |
| Automatic tasks | `task.allowAutomaticTasks: off` | `embeddedSetup.ts` | With trust off, a repo's `runOn: folderOpen` task would run unasked | Remove the key | D19 |
| Extension updates | `extensions.autoUpdate: off`, `extensions.autoCheckUpdates: false` | `embeddedSetup.ts` | The Claude extension is version-pinned and patched at build time; an update would drop the patches | Updates only by bumping the pin in `vendor.json` | D22 |
| Welcome page | `workbench.startupEditor: none` | `embeddedSetup.ts` | A welcome editor beside the chat | Remove the key | D21 |
| Menu bar | `window.menuBarVisibility: hidden` | `embeddedSetup.ts` | Menus run commands (some not on the filter) | No menus. Remove the key | D30 |
| Extension recommendations | `extensions.ignoreRecommendations: true` | `embeddedSetup.ts` | A recommendation toast has an install button | Remove the key | D30 |
| Command filter | `commands.filters` = `COMMAND_FILTERS` | `embeddedSetup.ts` | See section 3 | See section 3 | D30 |

First run: if the very first seed fails, that one run has no filter. Later runs keep what the hub's browser storage
already holds and rewrite it.

## 3. Command filter (`COMMAND_FILTERS`)

VS Code's `CommandService` refuses any command id that `commands.filters` maps to `"off"`. Every route runs through it:
palette, keybindings, menus, toolbar and notification buttons, and commands an extension sends to the workbench
(Claude's UI included). A command registered in the same extension host (for example a `chatgpt.*` command run from
Codex's webview or the helper) runs without these filters; Codex's own are filtered anyway (below), for the routes that do reach the workbench. Claude's "open settings" buttons call
`workbench.action.openSettings`, so they now do nothing (an error toast may show; patching Claude's UI to hide them is
out of scope).

The list is the exported const `COMMAND_FILTERS` in `embeddedSetup.ts`. Ids are grouped by the door they close.
The guard that every id still exists in the bundle is a vitest test (`test/main/commandFilters.test.ts`), not part of the build, and it skips when `vendor/` is absent: after a bundle bump run `npm test`.

| Feature | How it's off | Where | Why | What you lose / how to get it back | Decision |
|---|---|---|---|---|---|
| Command palette and every quick-access opener: `workbench.action.showCommands`, `workbench.action.quickOpen`, `workbench.action.quickOpenView`, `workbench.action.openView`, `workbench.action.quickOpenWithModes`, `workbench.action.showAllEditors`, `workbench.action.showAllEditorsByMostRecentlyUsed`, `workbench.action.showEditorsInActiveGroup`, `workbench.action.openPreviousEditorFromHistory`, `workbench.action.gotoLine`, `workbench.action.gotoOffset`, `workbench.action.gotoSymbol`, `workbench.action.showAllSymbols`, `workbench.action.quickTextSearch`, `workbench.action.quickOpenTerm`, `debug.startFromConfig`, `workbench.mcp.browseResources` | filter `off`, plus the key allow list | `embeddedSetup.ts` | Typing `>` in any picker turns it into the palette, which can disable or uninstall the hub's extensions and leave the hub on "Starting the editor..." | No palette, no Quick Open, no go-to. Remove the ids | D30 |
| Settings, keybindings and themes: `workbench.action.openSettings`, `workbench.action.openSettings2`, `workbench.action.openSettingsJson`, `workbench.action.openGlobalSettings`, `workbench.action.openApplicationSettingsJson`, `workbench.action.openRawDefaultSettings`, `workbench.action.openGlobalKeybindings`, `workbench.action.openGlobalKeybindingsFile`, `workbench.action.openDefaultKeybindingsFile`, `workbench.action.selectTheme`, `workbench.action.selectIconTheme`, `workbench.action.selectProductIconTheme` | filter `off` | `embeddedSetup.ts` | Settings could undo the seed or the theme pin; the left panel only matches the pinned pair | Claude's settings buttons do nothing. Remove the ids | D30 |
| Extensions view: `workbench.view.extensions`, `workbench.extensions.action.focusExtensionsView`, `workbench.extensions.action.installExtensions`, `workbench.extensions.action.showRecommendedKeymapExtensions`, `workbench.extensions.action.showLanguageExtensions`, `workbench.extensions.action.showRecommendedExtensions`, `workbench.extensions.action.showPopularExtensions`, `workbench.extensions.action.recentlyPublishedExtensions`, `workbench.extensions.action.installedExtensions`, `workbench.extensions.action.listBuiltInExtensions`, `workbench.extensions.action.extensionUpdates`, `workbench.extensions.action.showEnabledExtensions`, `workbench.extensions.action.showDisabledExtensions`, `workbench.extensions.action.showExtensionsForLanguage`, `workbench.extensions.action.showExtensionsWithIds`, `workbench.extensions.action.listWorkspaceUnsupportedExtensions`, `workbench.extensions.action.showRecommendedExtension`, `workbench.extensions.action.installVSIX`, `workbench.extensions.action.disableAll` | filter `off` | `embeddedSetup.ts` | Disabling or removing the helper or Claude extension breaks the hub in a way that survives a restart | No way to manage extensions in the app. Remove the ids | D30 |
| Terminal and panel: `workbench.action.terminal.new`, `workbench.action.terminal.newLocal`, `workbench.action.terminal.split`, `workbench.action.terminal.newWithProfile`, `workbench.action.terminal.newInActiveWorkspace`, `workbench.action.terminal.newWithCwd`, `workbench.action.terminal.selectDefaultShell`, `workbench.action.terminal.toggleTerminal`, `workbench.action.terminal.focus`, `workbench.action.createTerminalEditor`, `workbench.action.createTerminalEditorSide`, `workbench.action.createTerminalEditorSameGroup`, `workbench.action.terminal.newInNewWindow`; and, to keep the panel to the active chat's terminal (D40), the ones that pick, move or kill another terminal or show another panel view: `workbench.action.terminal.switchTerminal`, `workbench.action.terminal.focusNext`, `workbench.action.terminal.focusPrevious`, `workbench.action.terminal.focusAtIndex1`, `workbench.action.terminal.focusAtIndex2`, `workbench.action.terminal.focusAtIndex3`, `workbench.action.terminal.focusAtIndex4`, `workbench.action.terminal.focusAtIndex5`, `workbench.action.terminal.focusAtIndex6`, `workbench.action.terminal.focusAtIndex7`, `workbench.action.terminal.focusAtIndex8`, `workbench.action.terminal.focusAtIndex9`, `workbench.action.terminal.focusTabs`, `workbench.action.terminal.join`, `workbench.action.terminal.joinActiveTab`, `workbench.action.terminal.unsplit`, `workbench.action.terminal.splitActiveTab`, `workbench.action.terminal.moveToEditor`, `workbench.action.terminal.moveIntoNewWindow`, `workbench.action.terminal.attachToSession`, `workbench.action.terminal.detachSession`, `workbench.action.terminal.killAll`, `workbench.action.movePanelToSecondarySideBar`, `workbench.action.movePanelToSidePanel`, `workbench.action.positionPanelBottom`, `workbench.action.positionPanelLeft`, `workbench.action.positionPanelRight`, `workbench.action.positionPanelTop`, `workbench.action.nextPanelView`, `workbench.action.previousPanelView`, `workbench.action.output.toggleOutput`, `workbench.action.problems.focus`, `workbench.actions.view.problems`, `workbench.panel.markers.view.focus` | filter `off` | `embeddedSetup.ts` | A terminal is a shell as you, outside Claude's permission prompts. `newLocal` is VS Code's default entry and is kept on the list on purpose. `newInNewWindow` is Ctrl+Shift+Alt+` in the bundle, a chord the key filter lets through as AltGr (section 4). `workbench.action.togglePanel` is allowed: it is the panel's × button, and it only shows or hides the panel. `workbench.action.terminal.kill`, `workbench.action.closePanel` and `workbench.action.toggleMaximizedPanel` stay allowed too. The Ports view has no filterable id in the bundle (its focus command is built from the view id at run time); `nextPanelView` and `previousPanelView` above and the panel's hidden view tabs keep it out of reach | No terminal you can open from the editor: the hub opens the chat's one terminal through the helper (D40). Claude's auto-mode setup still shows one (see "Left on purpose"). Remove the ids | D30, D40 |
| Other views: `workbench.view.explorer`, `revealInExplorer`, `workbench.view.search`, `workbench.view.scm`, `workbench.view.debug`, `workbench.debug.action.toggleRepl`, `workbench.action.toggleSidebarVisibility`, `workbench.action.toggleAuxiliaryBar` | filter `off` | `embeddedSetup.ts` | The hub shows chats only; `revealInExplorer` is one Claude calls | No file tree, search, source control or debug. Remove the ids | D30 |
| Walkthroughs: `workbench.action.openWalkthrough` | filter `off` | `embeddedSetup.ts` | A walkthrough's buttons reach commands the hub hides | Remove the id | D24 |
| Codex's commands: `chatgpt.implementTodo`, `chatgpt.openSidebar`, `chatgpt.openCommandMenu`, `chatgpt.newCodexPanel`, `chatgpt.addToThread`, `chatgpt.addFileToThread`, `chatgpt.newChat`, `chatgpt.dumpNuxState`, `chatgpt.resetNuxState`, `chatgpt.continueOnWindows` | filter `off`, on top of the hidden palette entries (section 7) | `embeddedSetup.ts` | Every command the vendored `out/extension.js` registers or contributes. The palette entries are hidden at build time, but a key, a menu or another extension reaches the command itself. The hub opens Codex chats with `vscode.openWith`, so nothing of its own runs one. A test (`test/main/commandFilters.test.ts`) scans the extension for `registerCommand("chatgpt.…")` and its manifest's commands and fails when one is not on the list, so a Codex bump that adds one fails here | Codex's own sidebar, add to chat and Continue on Windows entries do nothing. Remove the ids | D24 |
| Sign-in's trusted-domain modal: `workbench.action.manageTrustedDomain` | filter `off` | `embeddedSetup.ts` | Codex's sign-in opens auth.openai.com, which the editor first asks to trust; the modal's "Configure Trusted Domains" button runs this command and would open the trusted-domains list (a settings-like editor). The modal's other buttons stay | The button does nothing; Open or Cancel still work. Remove the id | D24 |

Not filtered on purpose: `workbench.action.closeSidebar` and `workbench.action.closePanel` (the helper's cleanup, section 8),
`workbench.action.togglePanel` (the panel's ×), `workbench.action.terminal.kill`, `workbench.action.toggleMaximizedPanel`,
`workbench.action.focusFirstEditorGroup`, the editor-group and diff commands Claude uses, and
`workbench.action.reloadWindow` (Claude calls it in three places, and a reload is recoverable, D27).

## 4. Key allow list (`isBlockedKey`)

The editor view drops a keystroke before VSCodium sees it unless it is on the allow list. Only key-down is judged;
key-up and character events pass. The list also covers keys typed inside the chat's frame (D21).

| Feature | How it's off | Where | Why | What you lose / how to get it back | Decision |
|---|---|---|---|---|---|
| Typing, Enter, Esc, Tab, arrows, Home/End, PageUp/PageDown, Backspace, Delete (also with Shift) | allowed | `src/main/viewSecurity.ts` | The chat needs them | n/a | D30 |
| AltGr characters (Czech `@`, `{`, `€`, dead keys) | allowed: Ctrl+Alt with a single character that is not an ASCII letter (non-ASCII characters, ASCII digits and punctuation pass too), or `Dead` | `viewSecurity.ts` | A Ctrl+Alt+letter would be a VS Code chord (Ctrl+Alt+B toggles the side bar), and a layout with no AltGr mapping reports the base letter | Ctrl+Alt+arrows and Ctrl+Alt+letter chords drop. A Ctrl+Alt chord with a digit or punctuation key cannot be told from AltGr and passes; the one such chord the bundle binds to a terminal, Ctrl+Shift+Alt+`, runs `workbench.action.terminal.newInNewWindow`, which the command filter refuses | D21, D30 |
| Alt+Enter | allowed | `viewSecurity.ts` | Newline in the chat input | Every other Alt chord drops (Alt+Y, menu mnemonics) | D30 |
| Alt+F4, Alt+Space | allowed | `viewSecurity.ts` | Windows' own close and system menu; neither is bound in the workbench. Dropping Alt+F4 would stop it closing the hub | n/a | D30 |
| Chat shortcuts: Ctrl+A/C/V/X/Z/Y/D/F, Ctrl+arrows, Home, End, Backspace, Delete, Enter; Ctrl+Shift+Z and Ctrl+Shift with the same movement keys | allowed | `viewSecurity.ts` | Select all, copy, paste, cut, undo, redo, dictation (Ctrl+D), find in the chat | Ctrl+Shift+X (Extensions), C (terminal), D (Run and Debug), Y (Debug Console) drop | D30 |
| F1-F12 | dropped | `viewSecurity.ts` | F1 is the palette | Nothing the chat uses | D30 |
| Meta (Windows key) chords | dropped | `viewSecurity.ts` | Reaches VS Code commands | Nothing | D30 |
| The hub's own shortcuts: Ctrl+N, Ctrl+` (open, show or hide the chat's terminal, D40), Ctrl+= / Ctrl+- / Ctrl+0, Ctrl+Shift+I, Alt+F / Alt+V / Alt+H | run as hub actions (New Session, zoom, developer tools of the hub's own view, open a menu) before the allow list, in every view; the key is then consumed and never reaches the editor | `src/main/shortcuts.ts` (`hubShortcut`), `src/main/main.ts` (`hubKey`) | The hub has no application menu any more (`Menu.setApplicationMenu(null)`), so these keys cannot be menu accelerators; Ctrl+N was dropped by the allow list before | The allow list itself is unchanged. Key repeats are ignored; Ctrl+Alt is left to AltGr. Remove a shortcut from `hubShortcut` | D32 |
| Everything else: Ctrl+P, Ctrl+Shift+P, Ctrl+K chords, Ctrl+J, Ctrl+Tab, Ctrl+PageUp/PageDown, Ctrl+R, Ctrl+W, Ctrl+F4, Ctrl+, | dropped | `viewSecurity.ts` | Palette, Quick Open, close chords, panel toggle (Ctrl+J), editor switching behind the hub's back, reload, close and new editor | Reload Editor has its own menu item in View (D30), and View > Close Open Files closes the editors the chat opens (D31). Ctrl+N and Ctrl+` are hub shortcuts (row above), not dropped. To allow a key, add it to `CTRL_LETTERS` or `CTRL_CODES` | D21, D30 |

The rule is a pure function with a table test (`test/main/viewSecurity.test.ts`). The old seeded Ctrl+K unbindings in
`keybindings.json` are gone: with Ctrl+K and Ctrl+W dropped they were redundant. Entries an earlier run already wrote stay and are harmless.

## 5. Navigation guards (`classifyNavigation`)

| Feature | How it's off | Where | Why | What you lose / how to get it back | Decision |
|---|---|---|---|---|---|
| Opening a folder or workspace from inside the window | The main frame may load only the empty-window URL (`ew=true`); same-origin URLs with `folder=`, `workspace=` or `payload=` are denied | `src/main/viewSecurity.ts` (`classifyNavigation`, `FORBIDDEN_PARAMS`) | Claude's "open folder" flow would turn the one window into a folder window with no folder per chat (D23) | Folders open only through the hub. Edit `FORBIDDEN_PARAMS` | D21 |
| Links to other origins | opened in the system browser, not in the view | `viewSecurity.ts` | The view must stay on the editor | n/a | D21 |
| Other URL schemes | denied | `viewSecurity.ts` | Only http(s) is ever expected | n/a | D21 |

A reload is a main-frame navigation to the same empty-window URL, so the guard allows it. That is how "Reload editor" works.

## 6. Claude extension patches (`scripts/patches.mjs`)

Applied to the pinned extension at build time (`npm run vendor`). A patch that no longer matches fails the build; it does
not skip silently. The hub opens chats; a chat opened from inside the editor would lack a folder (D23) or be unknown to
the hub (D24).

| Feature | How it's off | Where | Why | What you lose / how to get it back | Decision |
|---|---|---|---|---|---|
| Hidden commands (palette entries `when: false`): `claude-vscode.editor.open`, `claude-vscode.editor.openLast`, `claude-vscode.primaryEditor.open`, `claude-vscode.window.open`, `claude-vscode.sidebar.open`, `claude-vscode.terminal.open`, `claude-vscode.newConversation`, `claude-vscode.reopenClosedSession`, `claude-vscode.sessionsView.newSession`, `claude-vscode.insertAtMention`, `claude-vscode.openWalkthrough` | `patchPackageJson`, list `HIDDEN_COMMANDS` | `scripts/patches.mjs` | They open or start a chat outside the hub. (The hub's own helper still calls `claude-vscode.editor.open` itself.) | Remove a name from `HIDDEN_COMMANDS` (the palette is gone anyway, so this only affects other callers) | D24 |
| Keybindings that open or start a chat (Alt+K and the like) | removed from the manifest, list `KEYBINDINGS_REMOVED` | `patches.mjs` | Same as above | Remove a name from the list | D24 |
| Editor-title buttons that open Claude in a new tab | removed, list `EDITOR_TITLE_REMOVED` | `patches.mjs` | Same | Remove a name from the list | D24 |
| Sessions list, sidebar and secondary sidebar chat | views removed, list `REMOVED_VIEWS` | `patches.mjs` | The sidebar chat is built from workspace folders, so it bypasses the folder hook | Remove a view id | D24 |
| Walkthroughs | `contributes.walkthroughs` deleted | `patches.mjs` | Their buttons reach `claude-vscode.editor.open` | n/a | D24 |
| "New session" button in the chat | hidden by CSS, list `CHAT_SELECTORS` (the build fails if a selector no longer exists) | `patches.mjs` | It opens a chat from inside the editor | Remove the selector | D24 |
| "Session history" button in the chat | **shown**: not in `CHAT_SELECTORS`; `REQUIRED_SELECTORS` fails the build if it is gone. Its picks switch the panel in place and the hub follows (rows below) | `patches.mjs` | The one way to resume a cloud session | Add `button[aria-label="Session history"]` to `CHAT_SELECTORS` (the hooks below then go unused) | D46 |
| Fork items, slash commands New session, Resume session and Open Claude in Terminal | removed from the chat's script (`WEBVIEW_DROPS`) | `patches.mjs` | Same; `/resume` reopens the history list | Remove an entry | D24 |
| Worktree banner ("Open worktree") | never shown: its condition is replaced with `!1` (`WEBVIEW_DROPS`) | `patches.mjs` | Its button asks for a new editor window, which the hub blocks; Open in VS Code opens the worktree (D34) | Remove the entry | D24 |
| `new_conversation_tab` request | handler returns an empty response | `patches.mjs` | Same | Remove the name from `HANDLERS` | D24 |
| `open_in_editor` request | with a chat id: hands that chat (the teleported copy's id) to the hub (`globalThis.__agentHubOpenChat`, `OPEN_CHAT`), which selects it if it holds it; without one (a new chat): answers and does nothing (`OPEN_NEW`) | `patches.mjs`, `src/main/hub.ts` (`openChat`) | A chat picked from history that is open in another panel must bring that panel forward, not start a second process; a new chat opened from the editor lacks a folder (D23) | Remove `OPEN_CHAT` and `OPEN_NEW` | D46, D24 |
| `open_folder` and `open_folder_in_new_window` requests (the "Different repository" dialog's Open folder) | answer "nothing opened" at once (`FOLDER_DIALOGS`, two literal stubs) | `patches.mjs` | They would open a folder picker or window the hub does not manage (the navigation guard, section 5, blocks the result anyway) | Remove the entry | D46, D21 |
| Which chat each panel shows (the report callback's `panelLastReportedSession.set`) | the host reports `(new chat, chat left, left still has a channel)` to the hub on every change of a panel's chat (`globalThis.__agentHubPanelSession`, helper message `panelSession`); only UUID ids, with a per-panel map of its own (`__agentHubPanelLast`); a throwing hook is caught | `patches.mjs` (`PANEL_SESSION`), `helper/src`, `src/main/hub.ts` (`panelSession`) | A history pick switches the panel to another chat in place; without the report the hub would show the wrong chat, Stop the wrong one and restore both | Remove `PANEL_SESSION` (and hide the history button again) | D46 |
| A chat its panel left (webview) | the webview's own `endIdleProcess` ends it once idle with an empty prompt box (`END_LEFT_INS` at `END_LEFT_ANCHOR`); retried 5 times, 3 s apart while the host still sees it busy; a chat that is active again is never ended | `patches.mjs` | One live chat per panel: a left chat must not run on unseen | Remove the patch (left chats then run until stopped or the panel closes) | D46 |
| End one chat of a panel; the "held elsewhere" panel | `globalThis.__agentHubEndChat(id)` closes that chat's channels in its panel's comms and answers `ended`, `none` or `current` (it refuses the chat the panel shows now); `__agentHubHeldElsewhere(id)` is true when the extension refused to switch a panel back and opened a "held elsewhere" panel; `__agentHubCopy(id)` resolves a teleported copy's id | `patches.mjs` (`END_CHAT`), helper command `endChat` and the `open` answer `{ held }`, `src/main/hub.ts` (`stop`, `selectSession`) | Stop of a left chat must end only that chat; the hub closes the extra panel when a switch back is refused | Remove `END_CHAT` (Stop then closes the whole panel) | D46 |
| File links in a chat (`open_file` request) | `openFile` hands the resolved path, the link as sent and the panel's session to the hub (helper global `__agentHubOpenFile`), which opens desktop VS Code with `code <chat folder or its worktree> -g file:line` (D34); VS Code missing shows a warning | `patches.mjs` (`patchOpenFile`), `src/main/hub.ts` (`openFile`) | The embedded editor would open the file in a split beside the chat that the hub cannot close | Links open in VS Code, not here. Settings, memory files and plans still open in the embedded editor. Remove `patchOpenFile` | D31, D34 |

"Rewind code to here" and `/clear` stay.

## 7. Codex extension patches (`scripts/patchesCodex.mjs`)

The Codex extension (`openai.chatgpt`) is in every build (D42). Its manifest is patched (spec C7), its `out/extension.js`
gets splices that report to the helper (C1, C2, C4, F26), and its `webview/index.html` gets a style (C4). Codex
depends on the helper extension, so the helper is active before Codex runs anything, also when a restored chat tab
activates Codex at start. With the manifest patch alone Codex never activates on its own, so `codex.exe` does not run
until the hub opens a Codex chat. A listed entry that is missing fails the build, and so does a command, keybinding,
menu entry, view or any other contribution point the patch does not know (VS Code derives activation events from many
of them: languages, authentication, chatParticipants, languageModelTools, ...; only `commands`, `configuration`,
`customEditors` and `menus` are kept, list `KEPT_CONTRIBUTIONS`). A pin bump that adds one must be reviewed.

| Feature | How it's off | Where | Why | What you lose / how to get it back | Decision |
|---|---|---|---|---|---|
| Hidden commands (palette entries `when: false`): `chatgpt.implementTodo`, `chatgpt.openSidebar`, `chatgpt.openCommandMenu`, `chatgpt.newCodexPanel`, `chatgpt.addToThread`, `chatgpt.addFileToThread`, `chatgpt.newChat`, `chatgpt.dumpNuxState`, `chatgpt.resetNuxState` | `patchCodexPackageJson`, list `HIDDEN_COMMANDS` | `scripts/patchesCodex.mjs` | They open the sidebar or start a chat outside the hub. `newCodexPanel` is hidden here and also filtered (section 3): the hub opens new chats with `vscode.openWith`, so nothing of its own runs it | Move a name to `KEPT_COMMANDS` | D24 |
| Ctrl+N (`chatgpt.newChat`) | keybinding removed, list `KEYBINDINGS_REMOVED` | `patchesCodex.mjs` | Starts a chat in the sidebar | Remove the name from the list | D24 |
| Codex sidebar and secondary sidebar (chat home and list) | views and their containers removed, list `REMOVED_VIEWS` | `patchesCodex.mjs` | They list chats and start new ones in a folder the hub did not pick | Remove a view id | D24 |
| Editor-title Codex button, "Add to Codex Chat" in the editor and tab menus, "New chat" in the sidebar's menu, the native sessions view's new-session button | menu entries removed, `MENUS_REMOVED` | `patchesCodex.mjs` | They open the sidebar or start a chat | Remove an entry | D24 |
| Native chat-sessions list | `contributes.chatSessions` and `enabledApiProposals` deleted | `patchesCodex.mjs` | It lists Codex chats in the editor's own chat view; the extension guards both proposed-API calls | n/a | D24, D42 |
| Codex dictation companion | `extensionPack` (`openai.codex-audio`) deleted | `patchesCodex.mjs` | It is not vendored, and nothing is installed from the network | No Codex dictation | D42 |
| Activation on start and on a `vscode://` link | `activationEvents` (`onStartupFinished`, `onUri`) emptied, list `ACTIVATION_EVENTS` | `patchesCodex.mjs` | Activation starts `codex app-server` at once, which creates and migrates the databases in the Codex home (or creates `~\.codex`) for every user, Codex used or not. Only the implicit events of its commands and chat tab remain (the `.rules` language is gone too: next row), which nothing in the editor triggers until the hub runs one | n/a | D10, D42 |
| `.rules` files (language `codex-rules` and its grammar) | `contributes.languages` and `contributes.grammars` deleted, list `LANGUAGES_REMOVED` | `patchesCodex.mjs` | VS Code adds the implicit activation event `onLanguage:codex-rules` for a language with a configuration, so opening any `*.rules` file (Firestore's included, also when Claude reads one before an edit) activated Codex: `codex app-server` started, the databases in the Codex home were created and OpenAI was contacted | No highlighting of Codex's `.rules` files | D10, D42 |
| "Implement with Codex" CodeLens above TODO comments (`chatgpt.commentCodeLensEnabled`) | setting's default set to `false`, list `SETTINGS_OFF` | `patchesCodex.mjs` | Clicking it runs `chatgpt.implementTodo` through `executeCommand`, past the hidden palette entry | Remove the name from the list | D24 |
| Helper dependency | `extensionDependencies: ['mindstack.agent-hub-helper']` (`HELPER_EXTENSION`) | `patchCodexPackageJson` | The helper has removed `AGENT_HUB_*` from the environment and installed `__agentHubCodex` before Codex spawns `codex.exe` or calls `register`. Any other dependency fails the build | Codex does not start without the helper | C7 |
| Activation report (`register`) | splice after `let G=new sH(j,q);` calls `__agentHubCodex.register({connection, views})` | `patchCodexExtensionJs`, list `EXTENSION_ANCHORS` | The helper learns the app-server connection (notifications, its own requests such as Stop) and the views | Nothing | C2 |
| Per-panel wrappers (`forPanel`) | `appServerManagers`, `projectCatalog`, `workspaceRoots` and `applicationState` in `registerAppHostSessionForWebview` go through `__agentHubCodex.forPanel(panel, name, original)`, which may return a replacement | `patchesCodex.mjs` | The panel's manager shows which thread each chat started (C2), and the project, roots and state give each panel the folder the hub chose, so a chat can send in the hub's empty window (C1, D23) | A panel the hub did not open keeps the original | C1, C2 |
| Chat tab by document URI (`editor`) | head of `resolveCustomEditor` calls `__agentHubCodex.editor(uri, webviewPanel)` | `patchesCodex.mjs` | Ties the panel to the folder the helper opened it for | Nothing | C1, C2 |
| Requests that open or restart things (`refuse`) | `open-vscode-command`, `navigate-in-new-editor-tab` and `codex-app-server-restart` ask `__agentHubCodex.refuse(webview, message)` first, and skip the case when it returns `true` | `patchesCodex.mjs` | The webview can run any command (`open-vscode-command`, whose only sender in this build is "New chat"; the command filter does not cover commands run from the extension host), open a chat in a new tab, or reload the whole hub editor. A `navigate-in-new-editor-tab` to `/local/<id>` (Recent chats, Branch in new chat, the fork offer) is answered with the hub's `openChat` and the host opens nothing (the helper's `refuse`, D47); any other one shows "Codex chats open from the hub's list, not from inside a chat."; a restart request goes to Reload Editor | Whatever the hook refuses | C4, D24, D47 |
| Helper token in the spawn environment | the environment `GKe` builds for `codex.exe` drops every `AGENT_HUB_*` variable (any case) | `patchesCodex.mjs` | Codex's commands inherit it (F26); a backstop, as the helper removes the variables first | Nothing | F26, S14 |
| "New chat" control in the chat | hidden by CSS: a `<style id="agent-hub">` before `</head>` of `webview/index.html` hides `[aria-label=…]` for message id `header.newChatTitle`, in the English text and in every translation catalog of `webview/assets` (read at build time). The build fails when an id is in fewer than 10 catalogs | `hideStyle`, list `HIDDEN_CONTROLS` | It starts a chat from inside the editor (Recent chats and Branch in new chat stay shown: their picks open through the hub, D47). The webview's labels are translated, so English selectors alone would miss | Remove an entry from `HIDDEN_CONTROLS` | C4, D24 |

The splices write `out/extension.js.orig` and `webview/index.html.orig` beside the patched files; a re-run patches the
originals. An anchor that is not found exactly once, or a result that does not parse, fails the build.

The chat tab itself (custom editor `chatgpt.conversationEditor`) stays; the build fails if it is gone or if a second
custom editor appears.

## 8. Helper cleanup on hello (`helper/src/extension.ts`)

| Feature | How it's off | Where | Why | What you lose / how to get it back | Decision |
|---|---|---|---|---|---|
| Restored side bar, bottom panel, auxiliary bar, terminals and chat tabs | On the first hello of a window, the helper runs `workbench.action.closeSidebar`, `workbench.action.closePanel` and `workbench.action.closeAuxiliaryBar`, disposes every terminal (revived ones from before a reload or a crash) and closes every chat tab | `helper/src/extension.ts` (`onHello`; the Claude tabs in `helper/src/agents/claude.ts`, the Codex ones below) | VS Code restores the last layout; the hub shows chats only when it asks. The auxiliary bar is where a Codex view would sit | Nothing. A failure is logged, not fatal | D21, D27, D40 |
| Restored Codex chat tabs | The same hello calls `codex.onHello`, which first closes every Codex chat tab (`closeTabs`: the custom editors of type `chatgpt.conversationEditor`) | `helper/src/agents/codex.ts` | A reload or a crash restores the tabs of the last window, which the hub did not place and which would show a chat the list does not know | Nothing; the hub reopens what it was showing (D27) | D27, D42 |
| Threads those tabs loaded | Still in `onHello`, once the app-server connection exists, the helper lists the loaded threads (`thread/loaded/list`, paged) and unsubscribes (`thread/unsubscribe`) each one the hub did not place; it never starts the app-server, so a window where Codex never ran does nothing, and nothing at hello activates Codex (D45) | `helper/src/agents/codex.ts` (`onHello`) | A thread a restored tab left loaded keeps running and counting in the Codex app-server with no chat in the hub to stop it | Nothing. The ids are only logged as a count, never the replies | D45 |
| Close Open Files keeps Codex's chats and panels | The helper's Close Open Files closes every editor except Claude's chats, terminal editors and the tabs `isCodexTabInput` accepts: webview and custom editors whose type holds `chatgpt.conversationEditor` (a Codex chat) or `chatgpt.panelView` (Codex's Diff, Plan and Settings panels; VS Code prefixes webview types, so it matches by substring). Hello closes only the chat editors, not those panels | `helper/src/extension.ts` (`keepTab`), `helper/src/agents/codex.ts` (`isCodexTabInput`) | A file the model opened for the chat is closed with Close Open Files; a Codex chat or one of its panels is the chat itself | Nothing | D42 |

## Left on purpose

- **Claude's auto-mode terminal.** Its setup opens a terminal through the API (`createTerminal(...).show()`) to run its own
  setup. The filter can't stop that, and blocking it would break the feature. The terminal appears, its create, split and
  profile buttons are filtered, and closing it leaves the chat as it was. It shares the panel with the chat terminals (D40)
  and the next chat switch hides it, as it does any panel that is not that chat's own terminal.
- **Reload through Claude's own `workbench.action.reloadWindow`.** Claude calls it in three places, and a reload is
  recoverable: the hub re-opens the chat that was showing (D27). It is not filtered.
- **The first-run seed gap.** The command filter and the menu-bar setting live in the best-effort seed. If the very first
  seed fails, that one run has neither. The next run rewrites them.

## Recovery: "Reload editor"

With the palette gone, a stuck editor is reloaded from the hub's **View** menu: **Reload Editor** (D30). If any chat is working it asks first, because a
reload ends every `claude.exe`. With nothing open there is nothing to be stuck on. Once the editor is back, the hub reopens every chat
that was running, the one on screen last (D27).
