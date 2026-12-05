# One look, no editor controls — design

Date: 2026-12-05. Status: draft for owner approval.

## Intent

The embedded VSCodium stops being an editor you can operate and becomes only the surface the chat lives on. The hub
pins one theme pair (light and dark), and the left panel and window use that theme's own colors, so the whole app
reads as one UI. The controls that let you change or break the editor (command palette, Quick Open, settings,
Extensions view, terminal, menus) are not reachable.

Why: the owner wants the app to look like VS Code in both light and dark mode, and the command palette can break the
hub in ways that survive a restart (disabling or uninstalling the helper or Claude extension leaves the hub on
"Starting the editor..."; see the 2026-12-05 conversation). Removing the controls closes that instead of self-healing it.

## Goals

- VSCodium always uses **Dark 2026** in dark mode and **Light 2026** in light mode (the bundle's own defaults,
  `Cl.COLOR_THEME_DARK/LIGHT` in the workbench).
- A theme switch in the app: **System / Light / Dark** (owner, 2026-12-05). System follows Windows' app mode. Any change,
  from the switch or from Windows, flips the editor, the left panel and the window background live, without a restart,
  and the choice survives a restart.
- The left panel's colors are copied from those two theme files, not hand-picked, and stay in step with every bundle
  update.
- No keystroke reaches a VS Code command other than the ones typing and the chat need.
- No menu bar.

## Non-goals

- Letting the owner pick another theme.
- Matching the left panel to high-contrast themes. Windows high contrast still switches VSCodium to its HC theme
  (`window.autoDetectHighContrast` stays on), and Chromium's forced colors apply to the left panel on their own.
- Self-healing disabled or uninstalled extensions (no longer reachable once the controls are gone).

## Anti-goals

- Any chat feature stops working: typing (including Czech AltGr characters), Enter / Shift+Enter, Esc, Shift+Tab,
  history arrows, copy/paste/undo, Ctrl+D dictation.
- The left panel shows wrong or default colors while the editor boots (it must be right from the first frame, D29).
- A bundle update silently drops a color the panel uses.

## Approaches considered (owner picked 1)

1. **Copy the tokens at build time (picked).** `scripts/build.mjs` reads the pinned themes from
   `vendor/server/extensions/theme-defaults/themes/`, follows each `include` chain, and writes `theme.css`. Instant,
   updates with the bundle, and the build fails on a missing token. Tokens that VS Code fills in from code rather than
   the JSON need a value written into the script.
2. Copy from the running editor's page and cache it: always exact, but the first start after an update shows
   fallback colors, and it depends on the workbench's DOM internals.
3. Paste the values into `left.css` by hand: simplest, drifts silently on a bundle update.

Earlier, rejected in conversation: reading the live theme at runtime so any theme matches (B; not needed once the theme
is pinned) and moving the chat list into a VSCodium sidebar (C; the list would wait 6–26 s for the editor and die with
it).

## Design

### 1. Pin the theme pair

Add to `MACHINE_SETTINGS` in `src/main/embeddedSetup.ts`. These settings have no scope (window default), so the machine
layer applies, and it is written to a file before the server starts and overrides the user layer. The user seed would
also work, but it is best effort (20 s timeout, `views.ts:118`) and is skipped whenever settings.json isn't plain JSON
(`views.ts:112`; Claude can open settings.json):

```
'window.autoDetectColorScheme': true,
'workbench.preferredDarkColorTheme': 'Dark 2026',
'workbench.preferredLightColorTheme': 'Light 2026',
'workbench.colorTheme': 'Dark 2026',
```

The web workbench follows `(prefers-color-scheme: dark)` through `matchMedia` with a change listener (confirmed in
`vendor/server/out/vs/code/browser/workbench/workbench.js`). Electron's `nativeTheme.themeSource` drives that media
query in both views. The in-app switch (2a) sets it.

### 2. Generate the left panel's colors

A small, pure function in `scripts/` (testable like `vendorLib.mjs`): `resolveTheme(file)` loads a theme JSON, follows
`include` (relative to the file) and merges `colors`, child over parent. `themeCss(dark, light, tokens)` writes:

```css
:root { color-scheme: light dark; }
@media (prefers-color-scheme: dark)  { :root { --vscode-sideBar-background: #191A1B; … } }
@media (prefers-color-scheme: light) { :root { --vscode-sideBar-background: …; … } }
```

Variable names follow VS Code's own convention (`.` → `-`, prefix `--vscode-`), so `left.css` reads like webview CSS.

`build.mjs` writes `dist/renderer/theme.css` for both themes and `dist/theme.json` with the two window backgrounds. It
**fails** if a token in the list is missing after resolution and has no entry in the script's fallback map. The
fallback map is keyed by dark/light. Known entry (second-opinion review resolved every token): `widget.shadow` is
missing in Dark 2026; VS Code's code default is black at 36 %, `#0000005C`.

Token list (from what `left.css` uses today):

| left.css today | token |
|---|---|
| `--bg` | `sideBar.background` |
| `--fg` | `sideBar.foreground` |
| `--dim` (group names, times, tags, footer) | `descriptionForeground` |
| `--line` | `sideBar.border` |
| `--hover` | `list.hoverBackground` |
| `button` / `:hover` | `button.secondaryBackground`, `button.secondaryForeground`, `button.secondaryHoverBackground`, `button.border` (Dark 2026's secondary background is `#00000000`, so the border is what outlines the button) |
| `button.primary` / `:hover` (`--accent`) | `button.background`, `button.foreground`, `button.hoverBackground` |
| `.dot` (running) | `charts.green` |
| `dialog` | `quickInput.background`, `widget.border`, `widget.shadow` |
| focus outline (new, `:focus-visible`) | `focusBorder` |
| window background (`dist/theme.json`) | `editor.background` |

`left.html` links `theme.css` before `left.css` (CSP is `style-src 'self'`, so it must be a file, not inline). Every
hardcoded color in `left.css` is replaced by these variables.

### 2a. The theme switch

One Electron setting drives everything: `nativeTheme.themeSource = 'system' | 'light' | 'dark'`. It sets
`prefers-color-scheme` in both views, so VSCodium (section 1) and `theme.css` (section 2) follow on their own, and
`nativeTheme`'s `updated` event repaints the window background (section 3).

- **Where (my call):** a small icon button at the right end of the left panel's header, next to New session / Attach.
  Each click cycles System → Light → Dark. It shows the current mode as an icon (auto / sun / moon), with
  `aria-label` and `title` "Theme: System" etc., so screen readers and hover say what it is. It's always reachable,
  even with an empty list.
- **Saved:** `HubState.prefs.theme` (`src/shared/types.ts:2`, beside `licenseAccepted`), default `'system'`. Applied
  in `main.ts` before the window is created, so the first frame is already right. In the state validator
  (`state.ts`), an unknown value is ignored as `'system'` and never throws: a bad theme value must not make the whole
  state read as corrupt.
- **Wiring:** the existing preload (`src/preload/left.ts`) and `handle()` pattern in `main.ts`. One call `hub:setTheme`
  (validated: one of the three strings) sets `themeSource`, saves the pref and returns the new value. The current value
  comes with the panel's initial state.
- `parseState` never looks inside `prefs` (`state.ts:13`), so the unknown-value-to-`'system'` mapping happens where
  `prefs.theme` is read in `main.ts`; don't add a throwing check to the validator. `start()` loads the state
  (`main.ts:131`) before `createWindow()` (`main.ts:133`); set `themeSource` between them.

### 3. Window background

`main.ts` reads `dist/theme.json` and sets the `BaseWindow` background from `nativeTheme.shouldUseDarkColors`, and
again on `nativeTheme`'s `updated` event. Replaces the hardcoded `#1e1e1e` at `main.ts:111`.

### 4. Lock the keyboard: allow list instead of block list

`isBlockedKey` in `src/main/viewSecurity.ts` becomes an allow rule (keyDown only; key-up and char events pass). A
keyDown is **allowed** when:

- neither Ctrl nor Alt is held and the key is not F1–F12 (all typing, Enter, Esc, Tab, arrows, Home/End, PageUp/Down,
  Backspace, Delete, each also with Shift; dead keys arrive here too);
- Ctrl and Alt are both held **and** `input.key` is a single character that is not an ASCII letter, or `'Dead'` (AltGr on Windows: Czech `@`, `{`,
  `€` and AltGr dead keys; a letter is excluded because a layout with no AltGr mapping reports the base letter, e.g.
  Ctrl+Alt+B toggles the side bar). Ctrl+Alt+arrows (move the chat into another editor group) and other Ctrl+Alt chords drop;
- Alt alone with Enter (newline in the chat input, from Claude's webview);
- Ctrl without Shift, Alt not held, key one of: A, C, V, X, Z, Y, D (dictation), F (find in the chat), Backspace,
  Delete, the four arrows, Home, End, Enter;
- Ctrl+Shift, Alt not held, key one of: Z (redo), the four arrows, Home, End, Enter, Backspace, Delete. **Not** Shift
  with letters in general: Ctrl+Shift+X opens Extensions, Ctrl+Shift+C opens a terminal (`primary:3105`, unconditional
  in this bundle), Ctrl+Shift+D Run and Debug, Ctrl+Shift+Y the Debug Console.

Everything else is dropped before VSCodium sees it: F1 and Ctrl+Shift+P (palette), Ctrl+P, Ctrl+, , Ctrl+`, Ctrl+K
chords, Ctrl+Tab, Ctrl+J (toggles the bottom panel, which shows the terminal tab, even though the chat also uses it for a
newline), Ctrl+PageUp/PageDown (switch editors, so the active chat would change behind the hub's back), Ctrl+R
(reload), Ctrl+W/F4/N (today's list), Alt+anything else (Alt+Y blur, menu mnemonics). It already covers keys typed
inside the chat frame (D21). The rule is a pure function with a table test; Ctrl+Shift+X/C/D/Y, Ctrl+Alt+Left,
Ctrl+J and F1 are in it as must-drop.

With Ctrl+K and Ctrl+W dropped, the Ctrl+K close-chord unbindings that `mergeUserKeybindings` seeds are redundant:
remove `CLOSE_BINDINGS`, `CLOSE_UNBINDINGS`, `mergeUserKeybindings` and the keybindings half of the seed loop in
`views.ts`, with their tests. Unbindings already written to an existing keybindings.json stay; they are harmless.

### 4a. Close the mouse paths: VS Code's own command filter (owner, 2026-12-05)

The workbench's `CommandService.executeCommand` refuses any command whose id `commands.filters` maps to `"off"`
(`this._commandFilters[e]==="off"` → "not authorized"). Every route runs through it: palette, keybindings, menus,
toolbar and notification buttons, and the commands extensions send, including Claude's UI. Claude's settings buttons call
`workbench.action.openSettings` (three call sites in `extension.js`), and `openSettingsJson` once. No patch needed: it is
a VS Code setting.

- **Where:** `USER_SETTINGS_SEED`. `commands.filters` is application-scoped (`scope:1`), so the machine file is
  ignored. The seed rewrites it on every start. Its weak spot (skipped when settings.json isn't plain JSON) shrinks,
  because nothing can open settings.json any more.
- **The list** is a const in `embeddedSetup.ts`, by door:
  - **Palette / Quick Open.** Any quick-access picker turns into the palette when you type `>`, so every opener is
    filtered, not only the palette: `workbench.action.showCommands`, `quickOpen`, `quickOpenView`, `openView`,
    `quickOpenWithModes`, `showAllEditors`, `showAllEditorsByMostRecentlyUsed`, `showEditorsInActiveGroup`,
    `openPreviousEditorFromHistory`, `gotoLine`, `gotoOffset`, `gotoSymbol`, `showAllSymbols`, `quickTextSearch`,
    `quickOpenTerm`, `debug.startFromConfig`, `workbench.mcp.browseResources`.
  - **Settings and keybindings:** `workbench.action.openSettings`, `openSettings2`, `openSettingsJson`,
    `openGlobalSettings`, `openApplicationSettingsJson`, `openRawDefaultSettings`, `openGlobalKeybindings`,
    `openGlobalKeybindingsFile`, `openDefaultKeybindingsFile`, `selectTheme`, `selectIconTheme`, `selectProductIconTheme`.
  - **Extensions:** `workbench.view.extensions` and every other id that opens the view (the review counted 16 more:
    `showEnabledExtensions`, `showDisabledExtensions`, `listBuiltInExtensions`, `focusExtensionsView`,
    `showPopularExtensions`, …; the builder lists them all from the bundle), plus `installVSIX` and `disableAll`.
  - **Terminal and panel:** `workbench.action.terminal.new`, `newLocal` (VS Code's default entry, kept), `split`,
    `newWithProfile`, `newInActiveWorkspace`, `newWithCwd`, `selectDefaultShell`, `toggleTerminal`, `focus`,
    `workbench.action.createTerminalEditor`, `createTerminalEditorSide`, `createTerminalEditorSameGroup`,
    `workbench.action.togglePanel`.
  - **Other views:** `workbench.view.explorer`, `revealInExplorer` (Claude calls it), `workbench.view.search`,
    `workbench.view.scm`, `workbench.view.debug`, `workbench.debug.action.toggleRepl`,
    `workbench.action.toggleSidebarVisibility`, `workbench.action.toggleAuxiliaryBar`.
  - **Walkthroughs:** `workbench.action.openWalkthrough`.

  The ids above are the starting list; the builder confirms each exists in the bundle and adds the doors it finds.
- **Not filtered:** commands the hub needs or that are harmless: `workbench.action.closeSidebar` / `closePanel` (the
  helper's cleanup), `focusFirstEditorGroup`, the editor-group and diff commands Claude uses, and
  `workbench.action.reloadWindow` (Claude calls it in three places; a reload is recoverable, D27).
- **Guard against a bundle update:** a check that fails when an id on the list no longer appears in the bundle's
  `workbench.js` (or the extension's `extension.js` for Claude-side ids) as a quoted string literal. It catches
  renames; it can't prove the command is still registered under that id (some are registered through a constant, such
  as `id:Bv` for `workbench.view.extensions`). It goes where the build already reads vendor files (beside the
  theme-token check in section 2).
- **Three layers, each for what it can reach:**
  1. Hidden chrome (activity bar, status bar, tabs, title actions, command center, layout control, menu bar). This is
     the main guard against clicks: the buttons that open VS Code's screens aren't drawn. Some open screens without a
     command (the settings editor through `preferencesService`, 29 call sites; the editor title label →
     `quickAccess.show()`); they stay closed only because their surfaces are hidden. Don't un-hide any of them.
  2. The key allow list (section 4) closes every keyboard path, including ones not on the filter (Run and Debug,
     editor-group moves).
  3. The command filter covers what the other two can't: extension calls, toolbar buttons in panels an extension
     shows, and notification buttons that run a command.
- **What is left on purpose:** Claude's auto-mode setup opens a terminal through the API
  (`createTerminal(…).show()`, `extension.js:3708`) to run its own setup. The filter can't stop that, and blocking it
  would break the feature. The terminal appears, its create/split/profile buttons are filtered (above), and closing it
  leaves the chat as it was. The builder triggers it once and clicks every control in its toolbar.
- **First run:** the filter lives in the best-effort user seed. If the very first seed fails, that one run has no
  filter; every later run keeps what the hub's browser storage already holds and rewrites it.
- **Effect in Claude's UI:** its "open settings" buttons do nothing. If the refused command shows an error toast, note
  it. Patching Claude's UI to hide the buttons is out of scope.
- Also seed `'extensions.ignoreRecommendations': true`, so no recommendation toast offers an install button.

### 5. No menu bar

Add `'window.menuBarVisibility': 'hidden'` to `USER_SETTINGS_SEED`, not `MACHINE_SETTINGS`: it is application-scoped
(`scope:1` in the workbench), and the editor ignores application-scoped settings in the machine file, as with the
trust setting (`embeddedSetup.ts:12-13`).

### 5a. "Reload editor" in the chat context menu (owner, 2026-12-05)

Today a stuck editor is reloaded with F1 > "Developer: Reload Window" (`verification-2026-12.md:96`; Ctrl+R does
nothing in this app). The palette goes, so the hub offers it instead: the right-click menu on a chat
(`main.ts:99`, `hub:contextMenu`) gets **Reload editor** below the separator.

- It reloads the one editor view (a `reload()` on `ViewManager`, calling `webContents.reload()`). The reload is a
  main-frame navigation to the same empty-window URL, so the navigation guard allows it. The bridge reconnects
  (newest wins) and the hub re-opens the chat that was showing, as D27 already describes for a reload.
- A reload closes every chat panel and ends its `claude.exe`. So, like Quit, it first counts busy chats with
  `hub.busySessions()` (`hub.ts:219`) and, if any, asks through the existing `confirm` ("N chats are still working.
  Reloading stops them.", Reload / Cancel).
- shortcut: only in the chat menu, so with an empty list there is no reload. Nothing is open to be stuck then; add a
  menu on the empty panel if that changes.

Check 11 and the reload paragraph of D27 are reworded to use the menu item.

### 6. Docs

**New `docs/lockdown.md`: what the hub switches off in the embedded editor, and why** (owner, 2026-12-05). One
place listing every feature the hub disables, old and new, so nobody has to piece it together from decisions.md,
`embeddedSetup.ts`, `patches.mjs` and `viewSecurity.ts`. Grouped by mechanism, one row per feature:

| Feature | How it's off | Where | Why | Decision |
|---|---|---|---|---|
| Command palette | `commands.filters` "off" + key allow list | `embeddedSetup.ts`, `viewSecurity.ts` | can disable/uninstall the hub's extensions | D30 |
| … | | | | |

Mechanisms: hidden chrome (machine settings), user-settings seed, `commands.filters`, key allow list, navigation
guards, Claude extension patches (D24 hidden commands, walkthroughs, buttons), helper cleanup on hello. It covers what
exists today (D19, D21, D24) as well as what this design adds. Each row says what you lose and how to get it back
(where to remove it), so a later change can make an informed choice.

Kept in step by a test: every id in the `commands.filters` list and every `HIDDEN_COMMANDS` entry in `patches.mjs`
must appear in `docs/lockdown.md`. Adding a disabled command without documenting it fails the test. Settings and keys
are listed by hand.

`docs/overview.md` links to it under "Where to read more".

New decision **D30** in `docs/decisions.md` (pinned theme pair, token copy, allow list, why not self-heal), and the D21
sentence "The palette (F1) stays usable by design…" marked superseded. Verification steps added to
`docs/verification-2026-12.md`: palette keys do nothing; Windows light/dark switch flips editor, panel and window
live; the chat checks of the anti-goals.

### 7. Amendment (owner, 2026-12-05): Dark+ and Light+ instead of the 2026 pair

The owner chose the classic pair: **Dark+** (`dark_plus.json`, setting value `Dark+`) and **Light+**
(`light_plus.json`, setting value `Light+`). These ids are in the bundle's theme list
(`{id:"Dark+",…path:"./themes/dark_plus.json"}`). This replaces "Dark 2026 / Light 2026" everywhere in this design:
the machine settings (section 1), the build's theme files (section 2), the docs.

Unlike the 2026 themes, Dark+ and Light+ leave most workbench colors to VS Code's built-in defaults (its color
registry). Resolved from the JSON chain, Dark+ lacks 16 of the 18 panel tokens and Light+ lacks 15. So section 2's
fallback map now carries VS Code's registry defaults for those tokens, read once from the bundle's `workbench.js`
(`le("<token>", {dark:…, light:…})`) and written into `scripts/theme.mjs` with a comment naming the source. Derived
defaults are computed the way the registry does: `kv(c, f)` = lighten (HSL `l + l*f`), `Zu(c, f)` = darken, `ki(c, f)`
= transparency (alpha `f`). A token whose default is another token takes that token's value (for example
`sideBar.foreground` → `foreground`, `quickInput.background` → `editorWidget.background`). A `null` default (no
color: `sideBar.border`, `widget.border`, `button.border` via `contrastBorder`) becomes `transparent`. The build still
fails on a token with neither a theme value nor a fallback.

Cost: these fallbacks no longer refresh themselves with a bundle update. That's accepted: Dark+/Light+ and the
registry defaults behind them are long-stable. The owner accepted this on 2026-12-05.

## Constraints

- `left.html` CSP: `style-src 'self'` (theme.css is a file).
- `npm start` runs `vendor.mjs` before `build.mjs`, so the theme files exist when the build reads them. `npm run build`
  alone on a fresh clone fails until `npm run vendor` has run; the error must say so.
- The workbench's `before-input-event` filter sees keys from the chat frame (D21); keep it on the editor view only, not
  the seed view.

## Left to the builder

- The exact Ctrl allow list: check Claude's webview (`vendor/extensions/anthropic.claude-code-*/webview/`) for further
  Ctrl shortcuts the chat handles itself and add them. Its package.json contributes only Alt+Y, Ctrl+Alt+K and
  Ctrl+Alt+F, none needed.
- Which tokens need a fallback value (the script's failure list tells you).
- Confirm each `commands.filters` id against the bundle and add any door the list misses (right-click on the empty
  editor area, notification buttons, Claude's UI). Close new doors with the filter, and report anything the filter can't
  reach (UI that opens a screen through a service call rather than a command) instead of patching.
- Whether `workbench.colorTheme` alongside `autoDetectColorScheme` is needed at all (it is the value used when the
  media query can't decide); keep it if unsure.
- Confirm in the running app that the theme keys take effect from the machine file. If they don't, move them to
  `USER_SETTINGS_SEED`.

## Review

Second-opinion review 2026-12-05: accept with changes, all taken. The Shift rule was narrowed (Extensions and terminal
chords), Ctrl+Alt was limited to AltGr characters, the menu-bar setting moved to the user seed, the theme keys moved to
the machine file, Alt+Enter and Ctrl+F were added, the reload loss was written down (the owner then chose the
"Reload editor" menu item, 5a), and the `widget.shadow` fallback was recorded. Second review 2026-12-05 of the owner's
additions, the in-app theme switch (2a) and the command filter (4a): accept with changes, all taken. Every quick-access
opener is filtered (any picker becomes the palette with `>`), as are the terminal create/split/profile ids, all
Extensions-view ids and `revealInExplorer`. The three layers and what each guards are written down, the bundle-update
guard is described honestly, Claude's auto-mode terminal is recorded as a deliberate leftover, and the prefs-reading
rule is noted. Not taken: a build check that finds every `quickAccess.show(` caller in the minified bundle. It would
be fragile, and with keys allow-listed and the chrome hidden those callers have no way in; the builder checks by hand
instead.
