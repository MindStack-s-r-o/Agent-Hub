# Agents-Window Look Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The hub's window looks and behaves like the VS Code Agents window. That means a drawn top bar with File / View / Help
menus, a sessions sidebar, the editor in a rounded panel, VS Code-style menus, pickers and messages, and feedback on
every click. The chat's content stays the extension's.

**Architecture:** Three views stack in a frameless `BaseWindow`:
- the **chrome view** (today's left view, now full-window: top bar, sidebar, the area behind the panel);
- the **editor view** (unchanged inside, bounds = the panel, rounded);
- a transparent **overlay view** for menus, pickers and messages.

Main owns what's on screen, what's opening and every action. Renderers only draw what main sends and send back ids or
indexes. Pure logic lives in small tested modules: list model, menus, layout, shortcuts, messages, overlay lifecycle.

**Tech Stack:** Electron 45 (`BaseWindow`, `WebContentsView`), TypeScript, esbuild, vitest 5, plain DOM renderers, VS
Code's codicon font from `vendor/`.

**Spec:** `docs/superpowers/specs/2026-12-05-agents-window-look-design.md`. The wireframe is next to it
(`…-wireframe.html`, v11). Read both. The spec wins over the wireframe where they differ.

## Global Constraints

- Windows only. No new dependencies. Renderers stay `sandbox: true`, `contextIsolation: true`, `nodeIntegration:
  false`, with a strict CSP. The only CSP addition allowed is `font-src data:`, for the codicon font.
- Run tests from the PowerShell tool: `npx vitest run <file>` (from Git Bash every file fails with "Vitest failed to find
  the runner"). Typecheck: `npx tsc --noEmit -p tsconfig.json`. Build: `npm run build`.
- Another session may leave uncommitted changes in shared files. Never revert or reformat hunks you didn't write. Stage
  only the files your task lists.
- The chat's content is never designed or covered. The hub draws only the frame and short-lived overlays.
- No activity bar, no status bar, no search, no sidebar toggle (Ctrl+B), no grouping choice. Grouping is always by
  workspace folder, the Archived group included.
- Names (exact):
  - top rows **New Session** and **Attach Existing Chats**; the header **Sessions**; the group **Archived**;
  - actions **Archive**, **Unarchive**, **Unarchive and Open**, **Stop**, **Detach**, **Open Folder in VS Code**,
    **Copy Session ID**, **Copy Path**, **Archive Stopped Sessions**, **New Session in <folder>**, **Collapse All**,
    **Expand All**, **Reload Editor**.
- States (from the session-states work, `ChatState`):

  | `ChatState` | Icon | Words |
  |---|---|---|
  | working | codicon `loading`, spinning, `progressBar.background` | "Working" |
  | interaction | filled dot, `list.warningForeground` | "Needs you" |
  | error | codicon `error`, `list.errorForeground` | "Error" |
  | idle | filled dot, `progressBar.background` | "Idle" |
  | stopped | small dot, `descriptionForeground` | "Stopped" |

  Accessible labels are the words.
- Timing: the clicked thing reacts within 100 ms. A progress line or spinner shows only after 300 ms. Info messages close
  after 10 000 ms.
- Sizes: top bar 36 px, sidebar 300 px, gap 8 px, panel radius 8 px, pickers 600 px wide, scrollbar 10 px. All are
  multiplied by the zoom factor.
- Copy (exact):
  - Archive confirm: `This chat is still working. Archiving stops it.`, buttons `['Archive', 'Cancel']`.
  - Delete-key confirm: `Detach '<title>' from the hub? The chat stays on disk.` (plus ` It is still working; detaching stops it.` when the chat is working), buttons `['Detach', 'Cancel']`.
  - Empty sidebar: `No sessions in the hub yet.`
  - Start text: `Starting the editor…`
  - New picker placeholder: `Pick a folder for the new session`.
  - Attach picker placeholder: `Filter chats by title or folder`.

## Review Focus

1. **Clicking a second session while the first is still opening:** the first row's spinner ends, only the last click
   ends up on screen, and the highlight follows it (Task 4: hub test "opening follows the last click").
2. **The overlay never draws or crashes:** the editor must stay clickable. Full-window bounds only after `drawn`, and
   hidden on `render-process-gone` / `unresponsive` (Task 6: overlay tests).
3. **Zoom other than 100 %, or Windows display scaling:** the editor panel must line up with what the chrome view draws
   (Task 3: layout test at zoom 1.44).
4. **A theme switch while the app runs:** the title-bar overlay buttons, the window background and every view follow
   the theme (Task 2: `titleBarColors` test; Task 7: wired to `nativeTheme` `updated`).
5. **Very long titles and folder names:** rows, the top-bar folder and picker rows truncate with an ellipsis instead of
   wrapping or pushing buttons off (Task 8: CSS rule; Task 9: manual check V6).

---

### Task 1: Spike (hard gate, throwaway, no commit)

**Files:**
- Create: `.temp/spike/main.mjs` and `.temp/spike/*.html` (gitignored)

**Interfaces:**
- Produces: a pass/fail line for each check, reported to the owner. Nothing in `src/` changes.

- [ ] **Step 1: Write a throwaway Electron main**

  It opens a `BaseWindow({ titleBarStyle: 'hidden', titleBarOverlay: { color, symbolColor, height: 36 } })` with
  `Menu.setApplicationMenu(null)` and three `WebContentsView`s:
  - a full-window page with a drag strip (`-webkit-app-region: drag`, buttons `no-drag`) and a text input;
  - a panel view at the panel rectangle with `setBorderRadius(8)`, loading any page with a text input;
  - an overlay view with `setBackgroundColor('#00000000')`. Its page draws a 240×120 box and calls back when drawn; main
    then sets full-window bounds. Clicking outside the box closes it and gives focus back to the panel's input.

- [ ] **Step 2: Run it and check each item**

  Run: `npx electron .temp/spike/main.mjs`

  Expected, each one passes:
  1. The overlay draws over the panel view and takes clicks only while shown, and focus returns to the panel input after
     it closes.
  2. The Windows buttons draw; `setTitleBarOverlay` changes their colours; dragging the strip moves the window.
  3. The panel's rounded corners render cleanly.
  4. With the overlay covering the full window, the Windows buttons and the drag strip still work, and overlay content
     over the strip takes clicks.
  5. Ctrl+C / Ctrl+V / Ctrl+Z / Ctrl+A work in the text input with no application menu.

- [ ] **Step 3: Report to the owner and stop if check 1 fails**

  If check 1 fails, stop the plan; the spec says the owner decides. If other checks fail, report and ask before
  continuing.

---

### Task 2: Theme tokens, title-bar colours and the icon font in the build

**Files:**
- Modify: `scripts/theme.mjs`, `scripts/theme.d.mts`, `scripts/build.mjs`
- Test: `test/scripts/theme.test.ts`

**Interfaces:**
- Produces:
  - CSS variables `--vscode-<token>` for the new tokens.
  - `windowColors(dark, light)`, which returns
    `{ dark: { background: string; titleBar: string; titleBarFg: string }, light: { same } }` and is written to
    `dist/theme.json`. It replaces `windowBackgrounds`.
  - `dist/renderer/codicon.css`, copied from `vendor/server/extensions/simple-browser/media/codicon.css`.
  - `titleBarColors(colors, dark: boolean): { color: string; symbolColor: string }`, exported from `scripts/theme.mjs`,
    used by main.

- [ ] **Step 1: Write the failing tests**

```ts
it('emits every new token for both modes', () => {
  const css = themeCss(darkPlus, lightPlus);
  for (const t of ['titleBar.activeBackground', 'titleBar.activeForeground', 'list.activeSelectionBackground',
    'list.inactiveSelectionBackground', 'progressBar.background', 'list.warningForeground', 'list.errorForeground',
    'menu.background', 'menu.foreground', 'menu.selectionBackground', 'menu.selectionForeground', 'menu.separatorBackground',
    'menu.border', 'quickInputList.focusBackground', 'input.background', 'input.border', 'input.foreground',
    'notifications.background', 'notifications.foreground', 'notifications.border',
    'scrollbarSlider.background', 'scrollbarSlider.hoverBackground', 'scrollbarSlider.activeBackground'])
    expect(css.split(`--vscode-${t.replaceAll('.', '-')}:`).length).toBe(3); // dark block + light block
});
it('windowColors carries background and title bar per mode', () => {
  const c = windowColors(darkPlus, lightPlus);
  expect(Object.keys(c.dark)).toEqual(['background', 'titleBar', 'titleBarFg']);
  expect(c.light.background).toBe(lightPlus['editor.background']);
});
it('titleBarColors follows the mode', () => {
  const c = { dark: { background: '#1', titleBar: '#2', titleBarFg: '#3' }, light: { background: '#4', titleBar: '#5', titleBarFg: '#6' } };
  expect(titleBarColors(c, true)).toEqual({ color: '#2', symbolColor: '#3' });
  expect(titleBarColors(c, false)).toEqual({ color: '#5', symbolColor: '#6' });
});
```

  `darkPlus` / `lightPlus` are resolved the way the file's existing tests do it.

- [ ] **Step 2: Run the tests to verify they fail**

  Run: `npx vitest run test/scripts/theme.test.ts`. Expected: FAIL (tokens missing, `windowColors` undefined).

- [ ] **Step 3: Add the tokens to `THEME_TOKENS` and `FALLBACKS`, add `windowColors` and `titleBarColors`, and update `theme.d.mts`**

  For every new token that Dark+ / Light+ don't set, copy VS Code's default from
  `vendor/server/out/vs/code/browser/workbench/workbench.js` (`le("<token>",{dark,light,…})`), following the rule the
  file's comment already states. Delete `windowBackgrounds`.

- [ ] **Step 4: Update the build to copy the icon font and write the new `theme.json`**

  In `build.mjs`: throw `vendor/ is missing codicon.css. Run "npm run vendor" first.` if the file is absent, copy it to
  `dist/renderer/codicon.css`, and write `windowColors(dark, light)` to `dist/theme.json`.

- [ ] **Step 5: Run the tests and the build**

  Run: `npx vitest run test/scripts/theme.test.ts` (PASS), then `npm run build` (exit 0, and `dist/renderer/codicon.css`
  exists).

- [ ] **Step 6: Commit**

```bash
git add scripts/theme.mjs scripts/theme.d.mts scripts/build.mjs test/scripts/theme.test.ts
git commit -m "feat: theme tokens, title-bar colours and the codicon font for the Agents-window look"
```

---

### Task 3: Pure models: list tree, menus and row actions, layout, shortcuts

**Files:**
- Create: `src/shared/listModel.ts`, `src/shared/menus.ts`, `src/main/layout.ts`, `src/main/shortcuts.ts`
- Test: `test/shared/listModel.test.ts`, `test/shared/menus.test.ts`, `test/main/layout.test.ts`,
  `test/main/shortcuts.test.ts`

**Interfaces:**
- Consumes: `HubListItem`, `ChatState`, `ThemePref` (existing).
- Produces:

```ts
// src/shared/listModel.ts
export type Filter = 'all' | 'needs' | 'working';
export type TreeNode =
  | { kind: 'folder'; key: string; name: string; cwd: string; archived: boolean; collapsed: boolean }
  | { kind: 'row'; item: HubListItem }
  | { kind: 'archived'; count: number; collapsed: boolean };
export function buildTree(items: HubListItem[], o: { filter: Filter; collapsed: Set<string>; archivedOpen: boolean }): TreeNode[];
export function stateWords(s: ChatState): string;          // 'Working' | 'Needs you' | 'Error' | 'Idle' | 'Stopped'
export function relTime(ts: number, now: number): string;  // 'now' | 'N min' | 'N hrs' | 'N days' | locale date (>= 7 days)
export function counts(items: HubListItem[]): { needs: number; working: number }; // live (not archived) rows only

// src/shared/menus.ts
export type ActionId = 'open' | 'stop' | 'archive' | 'unarchive' | 'unarchiveOpen' | 'openFolder' | 'copyId' | 'detach'
  | 'newHere' | 'copyPath' | 'archiveStopped' | 'new' | 'attach' | 'collapseAll' | 'expandAll' | 'exit'
  | 'theme:system' | 'theme:light' | 'theme:dark' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'reloadEditor' | 'devtools'
  | 'filter:all' | 'filter:needs' | 'filter:working';
export type MenuEntry =
  | { id: ActionId; label: string; accel?: string; checked?: boolean; button?: 'stop' | 'archive' | 'unarchive' }
  | { separator: true } | { header: string };
export interface MenuCtx { live: boolean; ready: boolean; vsCode: boolean }
export function sessionMenu(c: MenuCtx): MenuEntry[];
export function archivedMenu(c: MenuCtx): MenuEntry[];
export function folderMenu(folderName: string, c: MenuCtx): MenuEntry[];
export function sidebarMenu(): MenuEntry[];
export function filterMenu(current: Filter, n: { needs: number; working: number }): MenuEntry[];
export function moreMenu(): MenuEntry[];
export function menuBar(name: 'file' | 'view' | 'help', theme: ThemePref): MenuEntry[];
export function rowButtons(entries: MenuEntry[]): ('stop' | 'archive' | 'unarchive')[]; // entries with `button`, in menu order

// src/main/layout.ts
export const TOP = 36, SIDEBAR = 300, GAP = 8, RADIUS = 8;
export interface Rect { x: number; y: number; width: number; height: number }
export function panelBounds(content: { width: number; height: number }, zoom: number): Rect;
export const zoomFactor = (level: number): number => 1.2 ** level; // VS Code's step
export const clampZoom = (level: number): number => Math.max(-3, Math.min(5, Math.round(level)));

// src/main/shortcuts.ts
export type Shortcut = 'new' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'devtools' | 'menu:file' | 'menu:view' | 'menu:help';
export function hubShortcut(i: { type: string; control: boolean; alt: boolean; shift: boolean; meta: boolean; key: string; code: string; isAutoRepeat?: boolean }): Shortcut | null;
```

- [ ] **Step 1: Write the failing tests**

```ts
// listModel
const item = (o: Partial<HubListItem>): HubListItem => ({ sessionId: 'id', pendingId: null, cwd: 'C:\\R\\A', workspaceName: 'A', title: 't', lastActivity: 0, archived: false, state: 'stopped', ...o });
it('groups live rows by folder, newest folder first, then one Archived node grouped by folder', () => {
  const t = buildTree([item({ sessionId: '1', cwd: 'C:\\R\\A', lastActivity: 1 }), item({ sessionId: '2', cwd: 'C:\\R\\B', workspaceName: 'B', lastActivity: 5 }),
    item({ sessionId: '3', archived: true })], { filter: 'all', collapsed: new Set(), archivedOpen: true });
  expect(t.map((n) => n.kind === 'row' ? n.item.sessionId : n.kind === 'folder' ? `f:${n.name}:${n.archived}` : `archived:${n.count}`))
    .toEqual(['f:B:false', '2', 'f:A:false', '1', 'archived:1', 'f:A:true', '3']);
});
it('a collapsed folder keeps its node and hides its rows; a closed Archived hides everything under it', () => { /* collapsed: new Set([folderKey('C:\\R\\A')]), archivedOpen: false → no rows under A, no folder nodes after 'archived' */ });
it('a filter keeps only matching live rows and drops the Archived node', () => {
  const t = buildTree([item({ sessionId: '1', state: 'working' }), item({ sessionId: '2', state: 'idle' }), item({ sessionId: '3', archived: true, state: 'working' })], { filter: 'working', collapsed: new Set(), archivedOpen: true });
  expect(t.filter((n) => n.kind === 'row').map((n) => (n as { item: HubListItem }).item.sessionId)).toEqual(['1']);
  expect(t.some((n) => n.kind === 'archived')).toBe(false);
});
it('relTime', () => { expect(relTime(0, 30_000)).toBe('now'); expect(relTime(0, 5 * 60_000)).toBe('5 min'); expect(relTime(0, 3 * 3_600_000)).toBe('3 hrs'); expect(relTime(0, 2 * 86_400_000)).toBe('2 days'); });

// menus
const ctx = { live: true, ready: true, vsCode: true };
const labels = (m: MenuEntry[]) => m.map((e) => 'separator' in e ? '|' : 'header' in e ? `#${e.header}` : e.label);
it('session menu lists every action, Stop only while live, destructive last', () => {
  expect(labels(sessionMenu(ctx))).toEqual(['Open', '|', 'Stop', 'Archive', '|', 'Open Folder in VS Code', 'Copy Session ID', '|', 'Detach']);
  expect(labels(sessionMenu({ ...ctx, live: false }))).not.toContain('Stop');
});
it('before the hub is ready, Stop, Archive, Unarchive and Detach are left out', () => {
  expect(labels(sessionMenu({ ...ctx, ready: false }))).toEqual(['Open', '|', 'Open Folder in VS Code', 'Copy Session ID']);
  expect(labels(archivedMenu({ ...ctx, ready: false }))).toEqual(['Unarchive and Open', '|', 'Open Folder in VS Code', 'Copy Session ID']);
});
it('without VS Code there is no Open Folder item and no double separator', () => {
  expect(labels(sessionMenu({ ...ctx, vsCode: false }))).toEqual(['Open', '|', 'Stop', 'Archive', '|', 'Copy Session ID', '|', 'Detach']);
});
it('archived menu and its button', () => {
  expect(labels(archivedMenu(ctx))).toEqual(['Unarchive and Open', 'Unarchive', '|', 'Open Folder in VS Code', 'Copy Session ID', '|', 'Detach']);
  expect(rowButtons(archivedMenu(ctx))).toEqual(['unarchive']);
  expect(rowButtons(sessionMenu(ctx))).toEqual(['stop', 'archive']);
});
it('menu bar', () => {
  expect(labels(menuBar('file', 'system'))).toEqual(['New Session…', 'Attach Existing Chats…', '|', 'Exit']);
  expect(labels(menuBar('view', 'dark'))).toEqual(['#Theme', 'System', 'Light', 'Dark', '|', 'Zoom In', 'Zoom Out', 'Reset Zoom', '|', 'Reload Editor']);
  expect(menuBar('view', 'dark').find((e) => 'id' in e && e.id === 'theme:dark')).toMatchObject({ checked: true });
  expect(labels(menuBar('help', 'system'))).toEqual(['Toggle Developer Tools']);
});
it('folder, filter, more, sidebar menus', () => {
  expect(labels(folderMenu('Agent-Hub', ctx))).toEqual(['New Session in Agent-Hub', '|', 'Open Folder in VS Code', 'Copy Path', '|', 'Archive Stopped Sessions']);
  expect(labels(filterMenu('needs', { needs: 1, working: 2 }))).toEqual(['#Show', 'All Sessions', 'Needs You (1)', 'Working (2)']);
  expect(labels(moreMenu())).toEqual(['Collapse All', 'Expand All']);
  expect(labels(sidebarMenu())).toEqual(['New Session…', 'Attach Existing Chats…', '|', 'Collapse All']);
});

// layout
it('panel sits under the top bar, after the sidebar and gap, 8px from right and bottom', () => {
  expect(panelBounds({ width: 1400, height: 900 }, 1)).toEqual({ x: 308, y: 36, width: 1084, height: 856 });
});
it('scales with zoom and never goes negative', () => {
  expect(panelBounds({ width: 1400, height: 900 }, 1.44)).toEqual({ x: 444, y: 52, width: 945, height: 836 }); // rounded
  expect(panelBounds({ width: 100, height: 20 }, 1)).toMatchObject({ width: 0, height: 0 });
});

// shortcuts
const k = (o: Partial<Parameters<typeof hubShortcut>[0]>) => hubShortcut({ type: 'keyDown', control: false, alt: false, shift: false, meta: false, key: '', code: '', ...o });
it('maps the hub keys', () => {
  expect(k({ control: true, key: 'n', code: 'KeyN' })).toBe('new');
  expect(k({ control: true, key: '=', code: 'Equal' })).toBe('zoomIn');
  expect(k({ control: true, key: '+', code: 'NumpadAdd' })).toBe('zoomIn');
  expect(k({ control: true, key: '-', code: 'Minus' })).toBe('zoomOut');
  expect(k({ control: true, key: '0', code: 'Digit0' })).toBe('zoomReset');
  expect(k({ control: true, shift: true, key: 'I', code: 'KeyI' })).toBe('devtools');
  expect(k({ alt: true, key: 'f', code: 'KeyF' })).toBe('menu:file');
  expect(k({ alt: true, key: 'v', code: 'KeyV' })).toBe('menu:view');
  expect(k({ alt: true, key: 'h', code: 'KeyH' })).toBe('menu:help');
});
it('ignores repeats, key-up, AltGr and everything else', () => {
  expect(k({ control: true, key: 'n', code: 'KeyN', isAutoRepeat: true })).toBeNull();
  expect(k({ type: 'keyUp', control: true, key: 'n', code: 'KeyN' })).toBeNull();
  expect(k({ control: true, alt: true, key: 'f', code: 'KeyF' })).toBeNull();
  expect(k({ control: true, key: 'c', code: 'KeyC' })).toBeNull();
});
```

  The Ctrl+N mapping uses the same letter rule as `isBlockedKey`: the typed Latin character first, otherwise the
  physical key.

- [ ] **Step 2: Run the tests to verify they fail**

  Run: `npx vitest run test/shared/listModel.test.ts test/shared/menus.test.ts test/main/layout.test.ts test/main/shortcuts.test.ts`

  Expected: FAIL (modules not found).

- [ ] **Step 3: Implement the four modules with the signatures above**

  Menu labels and accelerators exactly as in the tests. Accelerators:
  - Open `Enter`, Detach `Delete`, Unarchive and Open `Enter`;
  - New Session… `Ctrl+N`, Zoom In `Ctrl+=`, Zoom Out `Ctrl+-`, Reset Zoom `Ctrl+0`;
  - Toggle Developer Tools `Ctrl+Shift+I`.

  Separators never lead, trail or double after items are left out. `buildTree` sorts folders by their newest row and
  rows newest first, as `left.ts` does today, and keys folders with `folderKey`.

- [ ] **Step 4: Run the tests to verify they pass**

  Same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/listModel.ts src/shared/menus.ts src/main/layout.ts src/main/shortcuts.ts test/shared/listModel.test.ts test/shared/menus.test.ts test/main/layout.test.ts test/main/shortcuts.test.ts
git commit -m "feat: pure models for the Agents-window look: list tree, menus, panel layout, hub shortcuts"
```

---

### Task 4: Hub: messages with levels, what's on screen and opening, outcomes, Archive stops

**Files:**
- Create: `src/main/messages.ts`
- Modify: `src/main/hub.ts`, `src/shared/types.ts`
- Test: `test/main/messages.test.ts`, `test/main/hub.test.ts`

**Interfaces:**
- Consumes: existing `Hub`, `HubDeps`.
- Produces:

```ts
// src/shared/types.ts
export type MessageLevel = 'info' | 'warning' | 'error';
export interface Showing { sessionId?: string; pendingId?: string }
export interface HubSnapshot { items: HubListItem[]; showing: Showing; opening: string | null; ready: boolean; vsCode: boolean }
export type OpenOutcome = 'opened' | 'refused';
export interface MessageView { id: number; level: MessageLevel; text: string; actions: string[] } // action labels; 'OK' is drawn by the overlay

// src/main/messages.ts
export interface MessageAction { label: string; run(): void | Promise<void> }
export class Messages extends EventEmitter {          // emits 'changed' (MessageView | null)
  constructor(o?: { setTimeout?: typeof setTimeout; clearTimeout?: typeof clearTimeout });
  show(level: MessageLevel, text: string, actions?: MessageAction[]): void; // same text: replaces in place, no stacking; info closes after 10 000 ms
  current(): MessageView | null;
  act(id: number, index: number): void;  // runs the action, then closes; a stale id is ignored
  close(id: number): void;               // a stale id is ignored
}

// src/main/hub.ts (changes)
HubDeps.ui = { notify(level: MessageLevel, text: string, actions?: MessageAction[]): void; confirm(msg: string, buttons: string[]): Promise<number> }; // clear() is removed
Hub.view(): { showing: Showing; opening: string | null };
Hub.selectSession(id): Promise<OpenOutcome>;           // 'refused' when open elsewhere; throws on failure as today
Hub.archive(id): Promise<'archived' | 'cancelled'>;    // stops first when live (confirm when busy), then archives; never opens
Hub.archiveStopped(folder: string): Promise<number>;   // archives this folder's not-archived, not-live sessions; returns how many
Hub.close(id, ask?: { text: string; buttons: [string, string] }): Promise<'closed' | 'none' | 'cancelled'>; // ask defaults to today's Stop text
export function listItem(s: HubSession, m: SessionMeta | null, state: ChatState): HubListItem; // shared by Hub.list and main's pre-hub list
```

- [ ] **Step 1: Write the failing tests**

```ts
// messages.test.ts (fake timers)
it('replaces the same text instead of stacking, keeps the id', () => { const m = new Messages(); m.show('error', 'x'); const a = m.current()!; m.show('error', 'x'); expect(m.current()!.id).toBe(a.id); });
it('a different text replaces the message with a new id', () => { /* show 'x', show 'y' → current().text === 'y', id changed */ });
it('info closes after 10 s, warning and error stay', () => { vi.useFakeTimers(); const m = new Messages(); m.show('info', 'i'); vi.advanceTimersByTime(10_000); expect(m.current()).toBeNull(); m.show('error', 'e'); vi.advanceTimersByTime(60_000); expect(m.current()?.text).toBe('e'); });
it('act runs the action and closes; a stale id does nothing', () => { /* run spy called once; act(staleId, 0) no call */ });

// hub.test.ts. d.ui.notify becomes (level, text) => { notes.push(text); levels.push(level) }; remove clear from the fixture.
it('opening follows the last click and ends when it settles', async () => {
  state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached' });
  let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
  embedded!.call.mockImplementationOnce(async () => { await gate; });
  const a = hub.selectSession(S); const b = hub.selectSession(S2);
  expect(hub.view().opening).toBe(S2);
  release(); await a; await b;
  expect(hub.view()).toEqual({ showing: { sessionId: S2 }, opening: null });
});
it('selectSession answers refused when the chat is open elsewhere, as a warning', async () => {
  registry = [run(99, S, CWD)]; d.hubPids = async () => new Set();
  expect(await hub.selectSession(S)).toBe('refused');
  expect(d.notes.at(-1)).toBe('This chat is open elsewhere. Close it there, then select it again.');
  expect(levels.at(-1)).toBe('warning');
});
it('a chat running outside an editor warns with the elsewhere text and still opens', async () => {
  registry = [run(99, S, CWD, 'idle', 'cli')]; d.hubPids = async () => new Set();
  expect(await hub.selectSession(S)).toBe('opened');
  expect(d.notes.at(-1)).toBe('This chat is also running elsewhere; opening it here too may conflict.');
});
it('archive of a stopped chat archives at once, opens nothing', async () => {
  expect(await hub.archive(S)).toBe('archived');
  expect(state.state.sessions[0]!.archived).toBe(true);
  expect(embedded!.calls).toEqual([]);
});
it('archive of a working chat asks with the archive text, then stops and archives', async () => {
  registry = [run(10, S, CWD, 'busy')]; await hub.refresh();
  const asked: string[] = []; d.ui.confirm = async (m) => { asked.push(m); return 0; };
  expect(await hub.archive(S)).toBe('archived');
  expect(asked).toEqual(['This chat is still working. Archiving stops it.']);
  expect(embedded!.calls.map((c) => c[0])).toEqual(['open', 'closeActive']);
  expect(state.state.sessions[0]!.archived).toBe(true);
});
it('archive cancelled leaves the chat as it was', async () => { /* busy, confirm → 1: 'cancelled', archived false, no closeActive */ });
it('archiving the chat on screen leaves nothing on screen', async () => { /* select S (idle live), archive → view().showing toEqual({}) */ });
it('archiveStopped archives only the stopped ones of that folder', async () => {
  state.addSession({ sessionId: S2, cwd: CWD, origin: 'attached' });
  registry = [run(10, S2, CWD)]; await hub.refresh();
  expect(await hub.archiveStopped(CWD)).toBe(1);
  expect(state.state.sessions.map((s) => s.archived)).toEqual([true, false]);
});
it('a click before the editor is up says nothing (progress is the row and the panel now)', async () => { connected = false; await hub.selectSession(S); expect(d.notes).toEqual([]); });
```

  Update existing tests that read `d.notes` / `d.notice` / `ui.clear` to the new fixture. Their expected texts don't
  change.

- [ ] **Step 2: Run the tests to verify they fail**

  Run: `npx vitest run test/main/messages.test.ts test/main/hub.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `Messages`, and change `Hub` to the interfaces above**

  - `opening` is set when `selectSession` is called (before `serial`) to that id, and cleared in `finally` only if it
    still equals that id.
  - `embedded()` no longer notifies.
  - Notify levels:
    - open elsewhere (entrypoint `claude-vscode`): warning, `This chat is open elsewhere. Close it there, then select it again.`;
    - running outside an editor (any other entrypoint): warning, `This chat is also running elsewhere; opening it here too may conflict.`;
    - open in both: warning, `This chat is open both here and elsewhere. Close it in one of them to avoid conflicting edits.`;
    - these three texts replace today's "VS Code" / "terminal" texts; update the matching assertions in
      `hub.test.ts` (lines ~60, 139, 145) to them;
    - stray panel: info;
    - restore and reopen failures: error.
  - `archive` calls `close(id, { text: 'This chat is still working. Archiving stops it.', buttons: ['Archive', 'Cancel'] })`.
    On `'cancelled'` it returns `'cancelled'`. Otherwise it runs `setArchived(id, true)`.

- [ ] **Step 4: Run the tests to verify they pass**

  Run: `npx vitest run test/main/messages.test.ts test/main/hub.test.ts`, then `npx tsc --noEmit -p tsconfig.json`
  (main.ts errors from the changed `ui` shape are expected until Task 7; note them, don't fix them here).

- [ ] **Step 5: Commit**

```bash
git add src/main/messages.ts src/main/hub.ts src/shared/types.ts test/main/messages.test.ts test/main/hub.test.ts
git commit -m "feat: hub reports what is on screen and opening, answers outcomes, archive stops first; messages get levels"
```

---

### Task 5: The overlay renderer and its preload

**Files:**
- Create: `src/renderer/overlay.html`, `src/renderer/overlay.css`, `src/renderer/overlay.ts`, `src/preload/overlay.ts`
- Modify: `scripts/build.mjs` (bundle `overlay.ts` as an IIFE, the preload as CJS `preload-overlay.cjs`, copy
  `overlay.html` / `overlay.css`)

**Interfaces:**
- Consumes: `MenuEntry` (Task 3), `MessageView`, `SessionMeta`.
- Produces: the overlay page contract that Task 6 drives:

```ts
export type OverlayContent =
  | { kind: 'menu'; menuId: number; anchor: { x: number; y: number }; entries: MenuEntry[] }
  | { kind: 'picker-new'; folders: { cwd: string; lastActivity: number }[] }
  | { kind: 'picker-attach' }
  | { kind: 'none' };
// preload-overlay exposes window.overlay:
{ onShow(cb: (c: OverlayContent, message: MessageView | null) => void): void;
  drawn(box: { width: number; height: number }): void;   // after each paint: size of the message box (0×0 when none)
  pick(menuId: number, index: number): void; dismiss(): void;
  newSession(folder: string): void; browse(): Promise<string | null>;
  attachCandidates(): Promise<SessionMeta[]>; attach(ids: string[]): void;
  messageAction(id: number, index: number): void; closeMessage(id: number): void }
```

  The types go in `src/shared/overlay.ts` so main and renderer share them.

- [ ] **Step 1: Build the page**

  - **Menus:** the VS Code style from the wireframe, opened at `anchor` and kept inside the window. Arrows, Enter, Esc;
    a click outside calls `dismiss()`. Headers and separators can't be selected.
  - **Pickers:** 600 px wide at the top centre. A filter input with the exact placeholders; type-to-filter; arrows and
    Enter.
    - New: "recent folders", then **Browse…**.
    - Attach: a 2 px progress line until `attachCandidates()` resolves, then multi-select rows, `n selected`, and
      **Attach**. Space toggles, Enter attaches.
  - **Message:** bottom-right. Icon by level, the full text, action buttons, **OK** and close. It never calls `focus()`.
  - Every text from data goes in as `textContent`.
  - Scrollbars and theme variables follow the spec's "Scrollbars" section.
  - CSP: `default-src 'none'; script-src 'self'; style-src 'self'; font-src data:`.
  - `drawn()` is called after every content change.

- [ ] **Step 2: Build and typecheck**

  Run: `npm run build` (exit 0, `dist/renderer/overlay.html` and `dist/preload-overlay.cjs` exist), then `npx tsc --noEmit
  -p tsconfig.json`.

- [ ] **Step 3: Commit**

```bash
git add src/renderer/overlay.html src/renderer/overlay.css src/renderer/overlay.ts src/preload/overlay.ts src/shared/overlay.ts scripts/build.mjs
git commit -m "feat: overlay page for menus, pickers and messages"
```

---

### Task 6: OverlayManager (main): bounds, focus, crash safety, index-only answers

**Files:**
- Create: `src/main/overlay.ts`
- Test: `test/main/overlay.test.ts`

**Interfaces:**
- Consumes: `OverlayContent` (Task 5), `MenuEntry` (Task 3), `Messages` (Task 4), `Rect` (Task 3).
- Produces:

```ts
export interface OverlayView {   // the slice of WebContentsView it uses; tests pass a fake
  setBounds(r: Rect): void; setVisible(v: boolean): void; raise(): void; // raise = window.contentView.addChildView(view)
  send(content: OverlayContent, message: MessageView | null): void; focus(): void;
}
export class OverlayManager {
  constructor(o: { view: OverlayView; content: () => { width: number; height: number }; messages: Messages; refocus: () => void });
  showMenu(anchor: { x: number; y: number }, entries: MenuEntry[], run: (id: ActionId) => void): void;
  showPicker(kind: 'picker-new' | 'picker-attach', folders?: { cwd: string; lastActivity: number }[]): void;
  close(): void;                              // also what dismiss() does
  pick(menuId: number, index: number): void;  // runs only entries of the open menu; a stale menuId or a non-action index is ignored
  drawn(box: { width: number; height: number }): void;
  crashed(): void;                            // render-process-gone / unresponsive: hide, forget content
  isOpen(): boolean;
}
```

- [ ] **Step 1: Write the failing tests**

```ts
const fake = () => { const v = { bounds: [] as Rect[], visible: [] as boolean[], sent: [] as unknown[], raised: 0, focused: 0,
  setBounds: (r: Rect) => v.bounds.push(r), setVisible: (x: boolean) => v.visible.push(x), raise: () => { v.raised++; },
  send: (c: unknown) => v.sent.push(c), focus: () => { v.focused++; } }; return v; };
it('a menu takes the full window only after the page says it drew, and raises the view first', () => {
  const v = fake(); const o = new OverlayManager({ view: v, content: () => ({ width: 1000, height: 700 }), messages: new Messages(), refocus: () => {} });
  o.showMenu({ x: 10, y: 10 }, [{ id: 'open', label: 'Open' }], () => {});
  expect(v.raised).toBe(1); expect(v.bounds).toEqual([]);
  o.drawn({ width: 0, height: 0 });
  expect(v.bounds.at(-1)).toEqual({ x: 0, y: 0, width: 1000, height: 700 }); expect(v.visible.at(-1)).toBe(true); expect(v.focused).toBe(1);
});
it('pick runs only an action entry of the open menu, then closes and refocuses', () => {
  const ran: string[] = []; let refocused = 0; const v = fake();
  const o = new OverlayManager({ view: v, content: () => ({ width: 1, height: 1 }), messages: new Messages(), refocus: () => { refocused++; } });
  o.showMenu({ x: 0, y: 0 }, [{ header: 'Theme' }, { id: 'theme:dark', label: 'Dark' }], (id) => ran.push(id));
  const menuId = (v.sent.at(-1) as { menuId: number }).menuId;
  o.pick(menuId, 0); o.pick(menuId + 1, 1); expect(ran).toEqual([]);
  o.pick(menuId, 1); expect(ran).toEqual(['theme:dark']); expect(o.isOpen()).toBe(false); expect(refocused).toBe(1);
});
it('with only a message, bounds are its box bottom-right, and it never takes focus', () => {
  const v = fake(); const m = new Messages();
  const o = new OverlayManager({ view: v, content: () => ({ width: 1000, height: 700 }), messages: m, refocus: () => {} });
  m.show('error', 'boom'); o.drawn({ width: 440, height: 90 });
  expect(v.bounds.at(-1)).toEqual({ x: 1000 - 440 - 16, y: 700 - 90 - 16, width: 440, height: 90 }); expect(v.focused).toBe(0);
});
it('nothing open and no message: hidden', () => { /* close() with no message → visible.at(-1) === false */ });
it('a crash hides it and a later pick does nothing', () => { /* showMenu, drawn, crashed() → visible false; pick(old) runs nothing */ });
```

- [ ] **Step 2: Run the tests to verify they fail**

  Run: `npx vitest run test/main/overlay.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement `OverlayManager`**

  It subscribes to `messages` `'changed'` and re-sends the content. The message box is 16 px from the right and bottom.
  The menu id is a counter. Main never trusts an index outside the open menu.

- [ ] **Step 4: Run the tests to verify they pass**

  Same command. Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/main/overlay.ts test/main/overlay.test.ts
git commit -m "feat: overlay manager: drawn-first bounds, focus handback, crash hiding, index-only menu answers"
```

---

### Task 7: Main: frameless window, layout, zoom, shortcuts, IPC, pre-hub list, progress

**Files:**
- Modify: `src/main/main.ts`, `src/main/views.ts`, `src/preload/left.ts`, `src/shared/types.ts`
  (`HubState.prefs` gains `zoom?: number; collapsed?: string[]`)
- Remove: `src/renderer/backdrop.html`, `src/renderer/backdrop.css` (folded into the chrome view in Task 8; drop them
  from `build.mjs`)

**Interfaces:**
- Consumes: Tasks 2 to 6.
- Produces: the chrome preload API that Task 8 uses:

```ts
// window.hub (src/preload/left.ts)
{ snapshot(): Promise<HubSnapshot>;
  select(sessionId: string): Promise<OpenOutcome | 'failed'>;
  act(id: ActionId, target: { sessionId?: string; folder?: string; confirm?: boolean }): Promise<void>; // row buttons, Enter, Delete (confirm: true)
  openMenu(req: { kind: 'session' | 'archived' | 'folder' | 'sidebar' | 'filter' | 'more' | 'file' | 'view' | 'help';
                  sessionId?: string; folder?: string; filter?: Filter; anchor: { x: number; y: number } }): Promise<void>;
  setCollapsed(keys: string[]): Promise<void>;
  prefs(): Promise<{ collapsed: string[]; theme: ThemePref }>;
  onChanged(cb: () => void): void;
  onProgress(cb: (text: string | null) => void): void;              // start progress line; null when done
  onUi(cb: (a: 'collapseAll' | 'expandAll' | Filter | 'openMenu:file' | 'openMenu:view' | 'openMenu:help') => void): void;
  onAlt(cb: (down: boolean) => void): void }
```

- [ ] **Step 1: Window and views**

  - `Menu.setApplicationMenu(null)` before the window exists.
  - The window: `BaseWindow({ …, titleBarStyle: 'hidden', titleBarOverlay: { ...titleBarColors(colors, dark), height: Math.round(TOP * zoom) } })`.
    On `nativeTheme` `updated`, call `setBackgroundColor` and `setTitleBarOverlay`.
  - The chrome view gets the full content bounds.
  - `ViewManager` takes `bounds: () => Rect` instead of `left`, uses `panelBounds(content, zoomFactor(level))`, and calls
    `setBorderRadius(Math.round(RADIUS * zoom))`.
  - The overlay view is created with `preload-overlay.cjs`, the same navigation guards and window-open denial as the
    chrome view, and `setBackgroundColor('#00000000')`. It's hidden until used, and `render-process-gone` /
    `unresponsive` call `crashed()`.
  - Relayout on `contentView` `bounds-changed`.

- [ ] **Step 2: Zoom and shortcuts**

  - `applyZoom(level)` clamps the level, sets `webContents.setZoomLevel(level)` on the chrome, editor and overlay views,
    re-runs the layout and `setTitleBarOverlay` height, and saves `prefs.zoom`.
  - In `before-input-event` of all three views, run `hubShortcut` first:
    - `new` opens the New picker;
    - `zoom*` calls `applyZoom`;
    - `devtools` toggles the chrome view's devtools;
    - `menu:*` sends `onUi('openMenu:…')`.

    Each `preventDefault`s. The editor view then applies `isBlockedKey` unchanged.
  - Alt key-down / key-up in the editor view sends `onAlt`.

- [ ] **Step 3: IPC**

  - `handle(channel, sender, fallback, fn)` checks `e.sender` against the view it belongs to: `hub:*` the chrome view,
    `overlay:*` the overlay view.
  - On error it calls `messages.show('error', errText(err))` and returns the fallback. `hub:select` returns the fallback
    `'failed'`.
  - **Before the hub exists:**
    - `hub:list` returns `{ items: state.sessions.map((s) => listItem(s, await index.meta(s.sessionId, s.cwd), s.attention ? 'interaction' : 'stopped')), showing: {}, opening: queued, ready: false, vsCode }`;
    - `hub:select` stores the id as the one queued click (the last one wins) and resolves once the hub has run it;
    - `newSession` and `attach` await a `hubReady` promise.
  - `ready` is `!!hub && !!helperServer.get()`.
  - Action table `run(id, target)`:
    - `open` / `unarchiveOpen`: `select`;
    - `stop`: `close`;
    - `archive`: `archive`;
    - `unarchive`: `setArchived(false)`;
    - `detach`: with `confirm`, first the Delete-key confirm (exact copy), then `detach`;
    - `openFolder`: `openInVsCode`, or for a folder target `openFolder(folder)`;
    - `copyId` / `copyPath`: `clipboard`;
    - `newHere`: `newSession(folder)` after `allowedFolder(folder, [...recentWorkspaces, ...sessions], browsed)`;
    - `archiveStopped`: `archiveStopped`;
    - `new` / `attach`: the pickers;
    - `exit`: `app.quit()`;
    - `theme:*`: today's setTheme logic;
    - `zoom*`: `applyZoom`;
    - `reloadEditor`: `reloadEditor()`;
    - `devtools`: as above;
    - `collapseAll` / `expandAll` / `filter:*`: `onUi`.
  - Menus come from the Task 3 builders with `{ live: hub?.isLive(id) ?? false, ready, vsCode: !!vsCode }`.
  - Overlay channels `overlay:pick | dismiss | drawn | newSession | browse | attachCandidates | attach | messageAction |
    closeMessage` map to `OverlayManager` and the existing `allowedFolder` / `resolveAttach` checks.
- [ ] **Step 4: Progress and messages replace `status()`**

  - The `ServeWeb` progress lines and `Starting the editor server...` go to `onProgress(text)`. `onProgress(null)` goes
    where `status('')` was.
  - The server exit becomes `messages.show('error', …)`.
  - Every other `status(errText(e))` becomes `messages.show('error', errText(e))`.
  - Hub `ui.notify` maps to `messages.show(level, text, actions)`.
  - Delete `notice`, `send()` and `hub:status`.

- [ ] **Step 5: Typecheck and run the unit tests**

  Run: `npx tsc --noEmit -p tsconfig.json` (0 errors), then `npx vitest run test/main test/shared test/scripts` (PASS).

- [ ] **Step 6: Commit**

```bash
git add src/main/main.ts src/main/views.ts src/preload/left.ts src/shared/types.ts scripts/build.mjs
git rm src/renderer/backdrop.html src/renderer/backdrop.css
git commit -m "feat: frameless Agents-window frame: layout, zoom, hub shortcuts, overlay IPC, pre-hub list, progress and messages"
```

---

### Task 8: The chrome view: top bar, sidebar, panel area

**Files:**
- Modify: `src/renderer/left.html`, `src/renderer/left.css`, `src/renderer/left.ts`
- Create: `src/renderer/sidebar.ts`, `src/renderer/topbar.ts`
- Modify: `scripts/build.mjs` (inline `assets/mark.svg` into `left.html` at `<!-- mark -->`, as the backdrop did)

**Interfaces:**
- Consumes: `window.hub` (Task 7), `buildTree` / `stateWords` / `relTime` / `counts` (Task 3), `rowButtons` /
  `sessionMenu` / `archivedMenu` (Task 3; buttons come from the same lists as the menus).
- Produces: the screens in the spec and the wireframe.

- [ ] **Step 1: Top bar (`topbar.ts`)**

  - The app icon, then **File** / **View** / **Help**. Click opens the menu via `openMenu({ kind, anchor })`, using the
    name's bottom-left corner as the anchor.
  - While a menu-bar menu is open, hovering another name opens that one. Alt underlines F / V / H (`onAlt` and local
    Alt), and `onUi('openMenu:…')` opens one.
  - The centre shows the folder of `snapshot.showing` (plain text, tooltip = full path), then the `vscode` button
    (`act('openFolder', { sessionId })`), hidden when `!vsCode` or nothing is on screen.
  - A right padding keeps clear of the Windows buttons (`env(titlebar-area-width)`, or 140 px).
  - The strip is `-webkit-app-region: drag`, its controls `no-drag`.

- [ ] **Step 2: Sidebar (`sidebar.ts`)**

  - The **New Session** row (`Ctrl + N` hint) and the **Attach Existing Chats** row call `act('new')` / `act('attach')`.
  - The **Sessions** header has the filter button (orange dot when `counts().needs > 0`, `filter-filled` when a filter
    is on) and "…", both via `openMenu`.
  - (Removed after build: a 2 px line under the header during start read as a border when Windows animations are off;
    the panel's "Starting the editor…" text carries start-up progress.)
  - The tree comes from `buildTree`.
    - **Folder rows:** `folder-opened` / `folder` icon; click toggles collapse (saved with `setCollapsed`); hover shows
      **+** (`act('newHere', { folder: cwd })`); right-click opens the folder menu. Folder rows inside Archived have no
      **+** and no menu.
    - **Session rows:** two lines (icon + title; `stateWords · relTime`), the state colours, and the tooltip
      `title\ncwd\n<words> · last activity <relTime> ago`. Hover buttons come from `rowButtons(menu entries)`.
      Right-click opens the session or archived menu.
  - **Highlight:** the optimistic clicked id while its `select` is pending, otherwise `snapshot.showing.sessionId`.
  - **"Opening…" on line 2** for that id, or `snapshot.opening`. The icon spins after 300 ms.
  - **"Stopping…" for a pending stop, archive or detach of a live row,** until its `act` settles. A not-live archive
    shows nothing extra.
  - The Archived node (`archive` icon, count, chevron) is collapsed by default (not saved), and a click on an archived
    row unarchives and opens it.
  - **Empty state:** `No sessions in the hub yet.` with **New Session** / **Attach Existing Chats** buttons and the line
    that other chats stay where they are.
  - **Keyboard:** `role="tree"` / `treeitem` with `aria-level` and `aria-expanded`. Up/Down move, Left/Right collapse
    or expand, Enter is `select`, Delete is `act('detach', { sessionId, confirm: true })`, Shift+F10 / ContextMenu opens
    the menu, and the focused row scrolls into view.
  - Relative times re-render every 60 s, as today.

- [ ] **Step 3: Panel area and progress line (`left.ts`, `left.css`)**

  - Behind the editor panel (`panelBounds`): the engraved mark (inlined SVG, the backdrop's size and tint).
    - While `!snapshot.ready`: `Starting the editor…` with the latest progress text under it.
    - With no sessions: how to start.
  - A 2 px progress line along the bottom edge of the top bar, across the panel's width. It shows 300 ms after a
    `select` / `newHere` / picker `newSession` call starts, and hides when that call settles.
  - CSS:
    - `codicon.css` is linked, and the CSP is as in Task 5.
    - Every row, folder and the top-bar folder use `white-space: nowrap; overflow: hidden; text-overflow: ellipsis`
      (Review Focus 5).
    - The scrollbar follows the spec: 10 px, no buttons, transparent track, square `scrollbarSlider.*` thumb shown on
      hover, `scrollbar-gutter: stable`.
    - Spinners stop under `prefers-reduced-motion`.
    - Every colour comes from a theme token.

- [ ] **Step 4: Build, then look at it**

  - Run: `npm run build` (exit 0), then
    `node .temp/shot-ui.mjs dark` and `node .temp/shot-ui.mjs light`. These are the screenshot scripts from the
    brainstorm; adjust their selectors to the new DOM.
  - Compare the screenshots with the wireframe. Expected: the layout matches, both themes are readable, and there are no
    console errors.

- [ ] **Step 5: Commit**

```bash
git add src/renderer/left.html src/renderer/left.css src/renderer/left.ts src/renderer/sidebar.ts src/renderer/topbar.ts scripts/build.mjs
git commit -m "feat: chrome view in the Agents-window look: menu bar, sessions sidebar, loading feedback"
```

---

### Task 9: Smoke test, docs and manual checks

**Files:**
- Modify: `test/e2e/smoke.test.ts`, `README.md`, `docs/overview.md`, `docs/lockdown.md`, `docs/decisions.md`,
  `docs/verification-2026-12.md`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Update the smoke test**

  - Wait for `/New Session[\s\S]*Attach Existing Chats/`.
  - `(await panel('window.hub.snapshot()')).items` equals `[]`.
  - `Menu.getApplicationMenu()` is `null`.
  - The chrome view's bounds equal the content bounds.
  - The editor view's bounds equal `panelBounds(content, 1)`; import it from `src/main/layout.ts`.
  - Replace the old "every view ends at the bottom edge" check with these.

- [ ] **Step 2: Run it**

  Run: `npx vitest run test/e2e/smoke.test.ts`. Expected: PASS.

- [ ] **Step 3: Update the docs**

  - **README "Using it":** the new names, menus and shortcuts. "Archive stops a running chat first (it asks when the chat
    is working), then moves it". Errors appear bottom-right.
  - **overview:** the window layout.
  - **lockdown section 4:** one row saying the hub's own shortcuts (Ctrl+N, Ctrl+= / - / 0, Ctrl+Shift+I, Alt+F/V/H)
    run hub actions before the allow list, which itself is unchanged.
  - **README, decisions, verification:** the "open in VS Code" / "running in a terminal" / "open in both" texts
    become the "elsewhere" texts from Task 4.
  - **decisions:** D31 "The window copies the VS Code Agents window (owner)" and D32 "Archive stops a running chat
    (owner)", each with its why, from the spec.
  - **verification:** these manual checks:
    - V1: menus, pickers and messages over the editor.
    - V2: theme switch while running (top bar, Windows buttons, panel).
    - V3: zoom in and out lines the panel up.
    - V4: Archive on working / idle / stopped chats.
    - V5: a click during start opens once the editor is ready.
    - V6: a 200-character title and a long folder truncate.
    - V7: a message while typing in the chat doesn't steal focus.
    - V8: copy and paste in picker inputs.

- [ ] **Step 4: Run the whole suite**

  Run: `npx vitest run` and `npx tsc --noEmit -p tsconfig.json`. Expected: all PASS, 0 errors.

- [ ] **Step 5: Commit**

```bash
git add test/e2e/smoke.test.ts README.md docs/overview.md docs/lockdown.md docs/decisions.md docs/verification-2026-12.md docs/superpowers/specs/2026-12-05-agents-window-look-design.md docs/superpowers/specs/2026-12-05-agents-window-look-wireframe.html docs/superpowers/plans/2026-12-05-agents-window-look.md
git commit -m "docs: Agents-window look in README, overview, lockdown, decisions and manual checks; smoke test follows the new frame"
```
