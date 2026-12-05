# One look, no editor controls — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The hub shows the embedded VSCodium in a pinned Dark 2026 / Light 2026 theme, gives the left panel and window
the same colors with an in-app System / Light / Dark switch, and makes VS Code's own controls unreachable, with
"Reload editor" as the replacement recovery and `docs/lockdown.md` as the inventory of everything switched off.

**Architecture:** Colors are copied from the bundled theme JSONs at build time into `dist/renderer/theme.css` (CSS
variables named like VS Code's) and `dist/theme.json` (window backgrounds). `nativeTheme.themeSource` drives
`prefers-color-scheme` in both views, so VSCodium (`window.autoDetectColorScheme`) and the panel follow one switch.
Lockdown has three layers: hidden chrome (settings), a key allow list in the editor view's `before-input-event`, and
VS Code's built-in `commands.filters` setting.

**Tech Stack:** Electron (BaseWindow, WebContentsView, nativeTheme), TypeScript, esbuild, vitest, plain `.mjs` build
scripts.

**Spec:** `docs/superpowers/specs/2026-12-05-theme-and-lockdown-design.md` (read it; this plan argues from it).

## Global Constraints

- Theme names exactly `Dark+` and `Light+` (amended from Dark 2026 / Light 2026, spec section 7); theme files `vendor/server/extensions/theme-defaults/themes/dark_plus.json` and `light_plus.json`.
- CSS variable names: `--vscode-` + token with `.` replaced by `-` (e.g. `sideBar.background` → `--vscode-sideBar-background`).
- `left.html` CSP stays `default-src 'none'; script-src 'self'; style-src 'self'`: theme colors come from a file, never inline.
- Application-scoped settings (`commands.filters`, `window.menuBarVisibility`) go in `USER_SETTINGS_SEED`, never `MACHINE_SETTINGS`.
- Theme pref values exactly `'system' | 'light' | 'dark'`; default `'system'`; unknown stored values read as `'system'` and never make the state corrupt.
- Busy confirm text exactly: `` `${n} chat${n === 1 ? ' is' : 's are'} still working. Reloading the editor stops ${n === 1 ? 'it' : 'them'}.` ``, buttons `['Reload', 'Cancel']`.
- Context menu label exactly `Reload editor`.
- Run tests with `npx vitest run <path>`; the full suite is `npm test`.

## Review Focus

1. Czech QWERTZ: Ctrl+Shift+Z is physical `KeyY` with `key: 'Z'` and must pass (redo); physical `KeyZ` with `key: 'Y'` plus Ctrl+Shift is Debug Console and must drop. Test in Task 4.
2. A stored `prefs.theme` of `'blue'`, `42` or missing reads as `'system'` and the state loads with its sessions intact. Test in Task 2.
3. Reload while a chat is busy and the owner cancels: nothing reloads. Reload while an open is in flight waits its turn in the editor queue. Tests in Task 5.
4. A bundle update that drops a theme token or renames a filtered command fails the build or the tests, not the running app. Tests in Tasks 1 and 3.
5. A new disabled command added without a `docs/lockdown.md` row fails the tests. Test in Task 6.

---

### Task 1: Theme tokens to CSS, left panel uses them

**Files:**
- Create: `scripts/theme.mjs`, `scripts/theme.d.mts`
- Modify: `scripts/build.mjs`, `src/renderer/left.html`, `src/renderer/left.css`
- Test: `test/scripts/theme.test.ts`

**Interfaces:**
- Produces: `resolveTheme(file: string): Record<string, string>`; `THEME_TOKENS: string[]`; `FALLBACKS: { dark: Record<string, string>; light: Record<string, string> }`; `themeCss(dark: Record<string,string>, light: Record<string,string>): string` (throws `Error` naming `dark`/`light` and every missing token); `windowBackgrounds(dark, light): { dark: string; light: string }` (from `editor.background`). Build output: `dist/renderer/theme.css`, `dist/theme.json` = `{ "dark": "#…", "light": "#…" }`.

- [ ] **Step 1: Write the failing tests** in `test/scripts/theme.test.ts`:
  - `resolveTheme follows include chains, child over parent`: write three JSONs to a temp dir (`c.json` includes `./b.json` includes `./a.json`), `a` sets `x: '#111'`, `y: '#111'`, `b` sets `y: '#222'`, `c` sets `z: '#333'` → `{ x: '#111', y: '#222', z: '#333' }`.
  - `themeCss names variables like VS Code and puts dark and light in media queries`: output contains `@media (prefers-color-scheme: dark)`, `@media (prefers-color-scheme: light)`, `--vscode-sideBar-background:` and `color-scheme: light dark`.
  - `themeCss throws on a missing token and names it`: dark without `focusBorder` → throws matching `/dark.*focusBorder/`.
  - `themeCss uses a fallback for a missing token`: dark without `widget.shadow` → contains `--vscode-widget-shadow: #0000005C`.
  - `describe.skipIf(!existsSync('vendor/server/extensions/theme-defaults/themes/2026-dark.json'))('bundled 2026 themes')` → `themeCss(resolveTheme(dark), resolveTheme(light))` does not throw.

- [ ] **Step 2: Run** `npx vitest run test/scripts/theme.test.ts` — Expected: FAIL, cannot find `scripts/theme.mjs`.

- [ ] **Step 3: Implement `scripts/theme.mjs`** (+ `theme.d.mts` in the style of `scripts/patches.d.mts`).
  `THEME_TOKENS` (spec section 2 table): `sideBar.background`, `sideBar.foreground`, `descriptionForeground`,
  `sideBar.border`, `list.hoverBackground`, `button.secondaryBackground`, `button.secondaryForeground`,
  `button.secondaryHoverBackground`, `button.border`, `button.background`, `button.foreground`, `button.hoverBackground`,
  `charts.green`, `quickInput.background`, `widget.border`, `widget.shadow`, `focusBorder`, `editor.background`.
  `FALLBACKS = { dark: { 'widget.shadow': '#0000005C' }, light: {} }`. `include` paths resolve relative to the including
  file; plain `JSON.parse` (the 2026 chain parses).

- [ ] **Step 4: Run** `npx vitest run test/scripts/theme.test.ts` — Expected: PASS (5 tests, or 4 + skipped without vendor).

- [ ] **Step 5: Wire the build.** In `scripts/build.mjs`, before copying renderer files: if the 2026 theme files are
  missing, throw `Error('vendor/ is missing the theme files. Run "npm run vendor" first.')`; otherwise write
  `dist/renderer/theme.css` and `dist/theme.json` from the two resolved themes.

- [ ] **Step 6: Restyle the panel.** `left.html`: `<link rel="stylesheet" href="theme.css">` before `left.css`.
  `left.css`: drop the `:root` color block and every hex color; map per spec section 2 (`--bg` → `sideBar.background`,
  `--fg` → `sideBar.foreground`, `--dim` → `descriptionForeground`, `--line` → `sideBar.border`, `--hover` →
  `list.hoverBackground`; buttons → secondary tokens + `1px solid var(--vscode-button-border)`; `.primary` → primary
  tokens; `.dot` → `charts.green`; `.tag` border → `descriptionForeground`; `dialog` → `quickInput.background`,
  `widget.border`, `box-shadow` with `widget.shadow`; `dialog::backdrop` stays `rgba(0,0,0,.5)`). Add
  `:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }`.

- [ ] **Step 7: Verify** `npm run build` succeeds and `dist/renderer/theme.css` plus `dist/theme.json` exist;
  `npx vitest run` passes. `grep -n '#[0-9a-fA-F]\{3,8\}' src/renderer/left.css` prints nothing.

- [ ] **Step 8: Commit** (include the spec and this plan, not yet committed):
  `git add scripts/theme.mjs scripts/theme.d.mts scripts/build.mjs src/renderer/left.html src/renderer/left.css test/scripts/theme.test.ts docs/superpowers/specs/2026-12-05-theme-and-lockdown-design.md docs/superpowers/plans/2026-12-05-theme-and-lockdown.md`
  then `git commit` with a message saying the panel's colors now come from the bundled 2026 themes at build time.

### Task 2: System / Light / Dark switch

**Files:**
- Create: `src/shared/theme.ts`
- Modify: `src/shared/types.ts:2`, `src/main/main.ts` (`registerIpc`, `createWindow`, `start`), `src/preload/left.ts`, `src/renderer/left.html`, `src/renderer/left.ts`, `src/renderer/left.css`
- Test: `test/shared/theme.test.ts`, `test/main/state.test.ts`

**Interfaces:**
- Consumes: `dist/theme.json` (Task 1).
- Produces: `type ThemePref = 'system' | 'light' | 'dark'`; `toThemePref(v: unknown): ThemePref`; `nextThemePref(p: ThemePref): ThemePref` (system → light → dark → system); `HubState['prefs']['theme']?: ThemePref`. Preload: `hub.getTheme(): Promise<ThemePref>`, `hub.setTheme(p: ThemePref): Promise<ThemePref>`. IPC: `hub:getTheme`, `hub:setTheme`.

- [ ] **Step 1: Write the failing tests.**
  `test/shared/theme.test.ts`: `toThemePref` returns the value for the three valid strings and `'system'` for `'blue'`,
  `42`, `undefined`, `null`; `nextThemePref` cycles `system→light→dark→system`.
  `test/main/state.test.ts`: `loads a state whose prefs.theme is unknown without treating it as corrupt`: write
  `{"port":null,"sessions":[<one valid session>],"prefs":{"theme":"blue"}}`, load → sessions length 1 and no
  `state.json.bad-1` file.

- [ ] **Step 2: Run** `npx vitest run test/shared/theme.test.ts test/main/state.test.ts` — Expected: theme tests FAIL (module missing); the state test passes already (it pins the "don't add a throwing check" rule).

- [ ] **Step 3: Implement** `src/shared/theme.ts`; add `theme?: ThemePref` to `HubState['prefs']` in `src/shared/types.ts`.

- [ ] **Step 4: Run** the same tests — Expected: PASS.

- [ ] **Step 5: Wire main.** In `start()`, between `StateStore.load` and `createWindow()`:
  `nativeTheme.themeSource = toThemePref(state.state.prefs.theme)`. In `createWindow()`: read `dist/theme.json` once
  (fall back to `'#1e1e1e'`/`'#ffffff'` if unreadable, with a `console.warn`), set `backgroundColor` from
  `nativeTheme.shouldUseDarkColors`, and on `nativeTheme.on('updated')` call `win.setBackgroundColor(...)`. In
  `registerIpc()`: `handle('hub:getTheme', 'system', () => toThemePref(state.state.prefs.theme))` and
  `handle('hub:setTheme', 'system', async (v: unknown) => { … })`: reject values that `toThemePref` would not return
  unchanged (`throw new Error('Invalid theme')`), then set `nativeTheme.themeSource`, `state.setPref('theme', p)`,
  `await state.save()`, return `p`.

- [ ] **Step 6: Wire the panel.** Preload: `getTheme`, `setTheme`. `left.html`: a third header button
  `<button id="theme" type="button" class="icon"></button>` after Attach. `left.ts`: on load `getTheme()`, render;
  click → `setTheme(nextThemePref(current))`, render the returned value. Render sets text to `◐` / `☀` / `☾` for
  system / light / dark and both `aria-label` and `title` to `Theme: System` / `Theme: Light` / `Theme: Dark`.
  `left.css`: `header button.icon { flex: none; width: 28px; padding: 5px 0; }`.

- [ ] **Step 7: Verify** `npm test` passes and `npm run build` succeeds.

- [ ] **Step 8: Commit** with a message saying the theme switch is in the panel header, saved in state.json, and drives both views.

### Task 3: Pinned theme, menu bar, command filter; drop the keybindings seed

**Files:**
- Modify: `src/main/embeddedSetup.ts`, `src/main/views.ts` (seed loop, imports), `test/main/embeddedSetup.test.ts`
- Create: `test/main/commandFilters.test.ts`

**Interfaces:**
- Produces: `COMMAND_FILTERS: Record<string, 'off'>` (exported from `embeddedSetup.ts`, used by Task 6's doc test); `USER_SETTINGS_SEED['commands.filters'] === COMMAND_FILTERS`.
- Removes: `CLOSE_UNBINDINGS`, `mergeUserKeybindings`, `KEYBINDINGS_KEY` (`views.ts`).

- [ ] **Step 1: Write the failing tests** in `test/main/embeddedSetup.test.ts` (delete the whole `mergeUserKeybindings` describe and its imports):
  - `pins the 2026 theme pair and follows the color scheme`: `MACHINE_SETTINGS` has `'window.autoDetectColorScheme': true`, `'workbench.preferredDarkColorTheme': 'Dark 2026'`, `'workbench.preferredLightColorTheme': 'Light 2026'`, `'workbench.colorTheme': 'Dark 2026'`.
  - `seeds the application-scoped lockdown settings`: `USER_SETTINGS_SEED` has `'window.menuBarVisibility': 'hidden'`, `'extensions.ignoreRecommendations': true`, `'commands.filters': COMMAND_FILTERS`; `MACHINE_SETTINGS` has neither `window.menuBarVisibility` nor `commands.filters`.
  - `filters the palette, settings, extensions and terminal doors`: `COMMAND_FILTERS` has `'off'` for `workbench.action.showCommands`, `workbench.action.openView`, `workbench.action.openSettings`, `workbench.view.extensions`, `workbench.action.terminal.new`, `workbench.action.terminal.newLocal`, `workbench.action.terminal.split`, `revealInExplorer`; every value is `'off'`.
  - `leaves what the hub and Claude need`: no key of `COMMAND_FILTERS` is `workbench.action.closeSidebar`, `workbench.action.closePanel`, `workbench.action.focusFirstEditorGroup`, `workbench.action.reloadWindow`, `workbench.action.terminal.selectAll`, `workbench.action.terminal.copySelection`, `claude-vscode.editor.open`.
  `test/main/commandFilters.test.ts`: `describe.skipIf(!existsSync(WORKBENCH))('filtered commands exist in the bundle')` with `WORKBENCH = 'vendor/server/out/vs/code/browser/workbench/workbench.js'`; for each id, assert the workbench source or the Claude extension's `extension.js` (glob `vendor/extensions/anthropic.claude-code-*/extension.js`) contains `"${id}"`; failure message names the id.

- [ ] **Step 2: Run** `npx vitest run test/main/embeddedSetup.test.ts test/main/commandFilters.test.ts` — Expected: FAIL (`COMMAND_FILTERS` not exported).

- [ ] **Step 3: Implement.** In `embeddedSetup.ts`: add the four theme keys to `MACHINE_SETTINGS`; add
  `COMMAND_FILTERS` with every id in spec section 4a, grouped by door with one comment line per group; the
  Extensions-view group lists every id the bundle registers that opens the view (find them:
  `grep -o 'workbench\.extensions\.action\.[A-Za-z]*' vendor/server/out/vs/code/browser/workbench/workbench.js | sort -u`,
  keep the ones that show or focus the view, plus `installVSIX` and `disableAll`). Add `'window.menuBarVisibility'`,
  `'extensions.ignoreRecommendations'`, `'commands.filters'` to `USER_SETTINGS_SEED`. Delete `CLOSE_BINDINGS`,
  `CLOSE_UNBINDINGS`, `mergeUserKeybindings`. In `views.ts`: the seed loop handles only `[SETTINGS_KEY, 'settings.json',
  mergeUserSettings]`; remove `KEYBINDINGS_KEY` and the import.

- [ ] **Step 4: Run** the same tests — Expected: PASS. Then `npm test` — Expected: PASS.

- [ ] **Step 5: Commit** with a message saying the theme pair is pinned, the menu bar hidden, the editor's command doors filtered, and the redundant keybindings seed removed.

### Task 4: Key allow list

**Files:**
- Modify: `src/main/viewSecurity.ts:26-30`, `test/main/viewSecurity.test.ts:49-71`
- Unchanged call site: `src/main/views.ts` (`before-input-event` → `isBlockedKey(input)`; Electron's `Input` already carries `key` and `meta`).

**Interfaces:**
- Produces: `isBlockedKey(input: { type: string; control: boolean; alt: boolean; shift: boolean; meta: boolean; key: string; code: string }): boolean` (true = drop).

- [ ] **Step 1: Replace the `isBlockedKey` tests** with a table test. Helper `k(code, key, mods)` defaulting `type: 'keyDown'`, all modifiers false. Must pass (false): `k('KeyA','a')`, `k('KeyA','A',{shift})`, `Enter`, `Shift+Enter`, `Escape`, `Tab`, `Shift+Tab`, `ArrowUp`, `PageDown`, `Backspace`, a dead key `k('Equal','Dead')`, Ctrl+`KeyC`/`KeyV`/`KeyX`/`KeyA`/`KeyZ`/`KeyY`/`KeyD`/`KeyF`, Ctrl+`Backspace`, Ctrl+`ArrowLeft`, Ctrl+Shift+`ArrowRight`, Ctrl+Shift+`Home`, Ctrl+Shift+Z as `k('KeyZ','Z',{control,shift})`, **QWERTZ redo** `k('KeyY','Z',{control,shift})`, AltGr `k('KeyV','@',{control,alt})`, AltGr dead `k('Digit2','Dead',{control,alt})`, Alt+Enter, any `type: 'keyUp'` (e.g. F1 keyUp), `type: 'char'`.
  Must drop (true): `F1`, `F5`, `Shift+F10`, Ctrl+Shift+`KeyP`, Ctrl+`KeyP`, Ctrl+`Comma`, Ctrl+`Backquote`, Ctrl+`KeyK`, Ctrl+`KeyJ`, Ctrl+`KeyR`, Ctrl+`KeyW`, Ctrl+`F4`, Ctrl+`KeyN`, Ctrl+`Tab`, Ctrl+`PageDown`, Ctrl+Shift+`KeyX`, Ctrl+Shift+`KeyC`, Ctrl+Shift+`KeyD`, **QWERTZ Debug Console** `k('KeyZ','Y',{control,shift})`, Ctrl+Alt+`ArrowLeft` (`key: 'ArrowLeft'`), Alt+`KeyY`, Alt+`KeyF`, Meta+`KeyA`.

- [ ] **Step 2: Run** `npx vitest run test/main/viewSecurity.test.ts` — Expected: FAIL on the newly allowed/dropped rows.

- [ ] **Step 3: Implement** the rule from spec section 4. Letters are judged by the typed character when it is a Latin
  letter, else by the physical key (non-Latin layouts):
  ```ts
  const letter = /^[a-z]$/i.test(input.key) ? input.key.toLowerCase() : input.code.startsWith('Key') ? input.code.slice(3).toLowerCase() : null;
  ```
  Non-letter keys are judged by `code` (`Enter` and `NumpadEnter` both count as Enter). Only `keyDown` is ever
  dropped. Meta held → drop. Allowed sets: Ctrl (no Shift): letters `a c v x z y d f`, codes Backspace, Delete, the four
  arrows, Home, End, Enter; Ctrl+Shift: letter `z`, the same non-letter codes; Ctrl+Alt: `key.length === 1 || key === 'Dead'`;
  Alt (no Ctrl, Shift optional): Enter only; no Ctrl/Alt/Meta: anything except `F1`–`F12`. Replace the doc comment
  above the function with one line per rule's reason (spec section 4).

- [ ] **Step 4: Run** `npx vitest run test/main/viewSecurity.test.ts` — Expected: PASS.

- [ ] **Step 5: Commit** with a message saying the editor view now lets through only typing and the chat's own shortcuts.

### Task 5: "Reload editor" in the chat context menu

**Files:**
- Modify: `src/main/hub.ts` (`HubDeps.views`, new method), `src/main/views.ts` (`ViewManager.reload`), `src/main/main.ts:99-106`
- Test: `test/main/hub.test.ts`

**Interfaces:**
- Produces: `HubDeps.views: { show(): void; reveal(): void; reload(): void }`; `ViewManager.reload(): void` (`this.view?.webContents.reload()` when the view exists and is not destroyed); `Hub.reloadEditor(): Promise<'reloaded' | 'cancelled'>`, run through `this.serial(EMBEDDED, …)`.

- [ ] **Step 1: Write the failing tests** in `test/main/hub.test.ts` (add `reload: () => { d.reloaded++; }` and `reloaded: 0` to the fake `d`):
  - `reloads the editor at once when no chat is busy`: `registry = [run(10, S, CWD)]` → `await hub.reloadEditor()` is `'reloaded'`, `d.reloaded === 1`, confirm not called.
  - `asks before reloading over busy chats, and Cancel keeps the editor`: two busy chats in pid 10 → confirm called with `'2 chats are still working. Reloading the editor stops them.'`, `['Reload', 'Cancel']`; returning 1 → `'cancelled'`, `d.reloaded === 0`; returning 0 → `'reloaded'`, `d.reloaded === 1`.
  - `uses the singular for one busy chat`: one busy chat → message `'1 chat is still working. Reloading the editor stops it.'`.
  - `waits for an open in flight before reloading`: start `hub.selectSession(S)` with the helper's `open` held on a deferred promise, call `hub.reloadEditor()`, assert `d.reloaded === 0`, release the open, await both, assert `d.reloaded === 1`.

- [ ] **Step 2: Run** `npx vitest run test/main/hub.test.ts` — Expected: FAIL (`reloadEditor` not a function).

- [ ] **Step 3: Implement** `Hub.reloadEditor` (uses `busySessions()`, `this.d.ui.confirm`, `this.d.views.reload()`) and
  `ViewManager.reload`. In `main.ts`'s context menu, after "Copy session ID", add
  `{ type: 'separator' }, { label: 'Reload editor', click: act(() => h.reloadEditor()) }`.

- [ ] **Step 4: Run** `npm test` — Expected: PASS.

- [ ] **Step 5: Commit** with a message saying the chat menu can reload the editor, asking first over busy chats, since the palette's reload is gone.

### Task 6: Lockdown inventory and docs

**Files:**
- Create: `docs/lockdown.md`, `test/docs/lockdown.test.ts`
- Modify: `scripts/patches.mjs:112` (export `HIDDEN_COMMANDS`), `scripts/patches.d.mts`, `docs/decisions.md` (new D30; D21 palette sentence and D27 "(Ctrl+R)" amended), `docs/verification-2026-12.md` (check 11 and new checks), `docs/overview.md` ("Where to read more")

**Interfaces:**
- Consumes: `COMMAND_FILTERS` (Task 3), `HIDDEN_COMMANDS: string[]` (short names; full id is `claude-vscode.<name>`).

- [ ] **Step 1: Write the failing test** `test/docs/lockdown.test.ts`: reads `docs/lockdown.md`; `every filtered command is documented`: each key of `COMMAND_FILTERS` appears in it as `` `${id}` `` (backticked); `every hidden Claude command is documented`: each `` `claude-vscode.${n}` `` for `n` of `HIDDEN_COMMANDS` appears.

- [ ] **Step 2: Run** `npx vitest run test/docs/lockdown.test.ts` — Expected: FAIL (file missing / `HIDDEN_COMMANDS` not exported).

- [ ] **Step 3: Export** `HIDDEN_COMMANDS` from `patches.mjs` and declare it in `patches.d.mts`.

- [ ] **Step 4: Write `docs/lockdown.md`** — title "What the hub switches off in the embedded editor, and why". One
  section per mechanism, in this order: hidden chrome (`MACHINE_SETTINGS`), user-settings seed (`USER_SETTINGS_SEED`
  incl. trust D19), command filter (`COMMAND_FILTERS`, D30), key allow list (`isBlockedKey`, D21/D30), navigation guards
  (`classifyNavigation`, D21), Claude extension patches (`patches.mjs`: hidden commands, removed keybindings, editor-title
  buttons, removed views, walkthroughs, chat CSS buttons; D24), helper cleanup on hello (`helper/src/extension.ts`).
  Each section is a table: Feature | How it's off | Where (file) | Why | What you lose / how to get it back | Decision.
  Every filtered and hidden command id appears backticked. End with "Left on purpose": Claude's auto-mode terminal,
  reload through Claude's own `reloadWindow`, the first-run seed gap (spec 4a).

- [ ] **Step 5: Update the other docs.** `decisions.md`: add **D30. One look, no editor controls — owner** under a new
  `## Theme and lockdown (2026-12-05)` heading before `## Open items`: pinned pair + build-time tokens + in-app switch,
  three lockdown layers, "Reload editor", why not self-heal, link to `lockdown.md` and the spec. In D21 mark "The
  palette (F1) stays usable by design: …(recoverable by selecting the chat)." as superseded by D30. In D27 replace
  "(Ctrl+R)" with "(Reload editor in the chat menu)". `verification-2026-12.md`: check 11 uses "right-click a chat >
  Reload editor"; add checks: palette keys (F1, Ctrl+Shift+P, Ctrl+P, Ctrl+Shift+X, Ctrl+Shift+C) do nothing; the theme
  button cycles and both views follow live, and Windows' mode change is followed in System; Czech typing incl. AltGr
  `@`, Ctrl+D dictation, copy/paste, Shift+Enter/Alt+Enter newline; Claude's settings buttons do nothing (note any error
  toast); auto-mode setup's terminal toolbar has no working new/split/profile button. Each "Result: not yet run."
  `overview.md`: add `- [lockdown.md](lockdown.md) — everything the hub switches off in the embedded editor, and why.`

- [ ] **Step 6: Run** `npm test` — Expected: PASS.

- [ ] **Step 7: Commit** with a message saying the lockdown inventory exists and a test keeps it in step with the code.

### Task 8: Switch the pair to Dark+ / Light+ (spec section 7), and doc fixes from the Task 6 review

Runs after Task 6, before Task 5.

**Files:**
- Modify: `scripts/theme.mjs` (`FALLBACKS`), `scripts/build.mjs` (theme file names), `src/main/embeddedSetup.ts` (`MACHINE_SETTINGS` theme names), `test/scripts/theme.test.ts`, `test/main/embeddedSetup.test.ts`, `docs/lockdown.md`, `docs/decisions.md`, `docs/verification-2026-12.md`

**Interfaces:**
- Unchanged signatures (`resolveTheme`, `themeCss`, `windowBackgrounds`, `FALLBACKS` shape `{ dark, light }`). Build reads `dark_plus.json` and `light_plus.json`.

- [ ] **Step 1: Update the failing tests.** `embeddedSetup.test.ts`: the theme test expects `'workbench.preferredDarkColorTheme': 'Dark+'`, `'workbench.preferredLightColorTheme': 'Light+'`, `'workbench.colorTheme': 'Dark+'`. `theme.test.ts`: the bundled-themes test resolves `dark_plus.json` / `light_plus.json` (skip if absent) and asserts `themeCss` does not throw, plus `--vscode-sideBar-background: #252526` (dark) and `--vscode-button-background: #007ACC` (light) appear.

- [ ] **Step 2: Run** `npx vitest run test/scripts/theme.test.ts test/main/embeddedSetup.test.ts` — Expected: FAIL.

- [ ] **Step 3: Fill `FALLBACKS`** for every `THEME_TOKENS` entry Dark+ / Light+ lack (resolve both chains to list them), using the registry defaults from `vendor/server/out/vs/code/browser/workbench/workbench.js` per spec section 7. Values already read from the bundle: `sideBar.background` `#252526`/`#F3F3F3`; `foreground` `#CCCCCC`/`#616161` (→ `sideBar.foreground`, `button.secondaryForeground`); `descriptionForeground` dark = `foreground` at alpha .7 = `#CCCCCCB3`, light `#717171`; `list.hoverBackground` `#2A2D2E`/`#F0F0F0`; `button.background` `#0E639C`/`#007ACC`; `button.foreground` `#FFFFFF`; `charts.green` `#89D185`/`#388A34`; `focusBorder` `#007FD4`/`#0090F1`; `editorWidget.background` `#252526`/`#F3F3F3` (→ `quickInput.background`); `widget.shadow` dark `#0000005C`; `sideBar.border`, `button.border`, `widget.border` → `transparent`. Compute and confirm in the bundle: `button.secondaryBackground` (`h_` — check which token `h_` is), `button.secondaryHoverBackground` (`kv(h_,.2)` dark, light form in the bundle), `button.hoverBackground` (`kv(Uf,.2)` dark, `Zu(Uf,…)` light), `widget.shadow` light. One comment line above `FALLBACKS`: source and rule (spec 7). Change `build.mjs` to the `_plus` files and its error message stays the same. Change the four theme values in `MACHINE_SETTINGS`.

- [ ] **Step 4: Run** the same tests — Expected: PASS. `npm run build` succeeds; `dist/theme.json` is `{"dark":"#1E1E1E","light":"#FFFFFF"}` (case as in the theme file).

- [ ] **Step 5: Docs.** Replace Dark 2026 / Light 2026 with Dark+ / Light+ in `docs/lockdown.md`, D30 and any new verification check, and mention the registry fallbacks in D30 (one sentence). Task 6 review fixes: in D21 mark "the seeded user keybindings unbind the Ctrl+K close chords …" as superseded by D30 (the allow list drops Ctrl+K/Ctrl+W/Ctrl+F4; the seed was removed); same for verification check 10's keybindings sentence; `lockdown.md` section 1 `chat.disableAIFeatures` row cites `2026-12-04-agent-hub-design.md`, not D21; section 4 AltGr row says ASCII digits and punctuation pass too.

- [ ] **Step 6: Run** `npm test` — Expected: PASS. Commit with a message saying the editor and panel now use Dark+ / Light+ with VS Code's registry defaults filling the colors those themes leave out.

### Task 7: Check in the real app

**Files:** none unless a check fails (then fix in the owning task's files and note it in `verification-2026-12.md`).

- [ ] **Step 1:** `npm start`. Run the checks added in Task 6 and check 11; record each result with date in `verification-2026-12.md`.
- [ ] **Step 2:** Confirm the theme keys take effect from the machine file (spec "Left to the builder"). If they don't, move them to `USER_SETTINGS_SEED`, update the Task 3 test, rerun.
- [ ] **Step 3:** Trigger Claude's auto-mode setup once; click every control in the terminal toolbar; record what opens. Right-click the empty editor area; record what the menu offers. Any new door that a command id closes goes into `COMMAND_FILTERS` and `lockdown.md`; anything else goes into `lockdown.md` "Left on purpose" and the handover.
- [ ] **Step 4:** `npm test`, then commit the results with a message saying which checks pass in the real app and what remains.
