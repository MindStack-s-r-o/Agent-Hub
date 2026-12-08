# Ponytail Board in the File menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Ponytail Board" item in the File menu, shown only when ponytail's `board.html` exists, that opens it in the default browser.

**Architecture:** A pure function in `src/main/paths.ts` turns an environment into the board's path, copying ponytail's own lookup. Main keeps the registry environment it already builds at startup, checks the file when the File menu opens, passes a `board` flag to `menuBar`, and handles a new `ponytailBoard` action with `shell.openPath`.

**Tech Stack:** TypeScript, Electron (`shell.openPath`), vitest.

**Spec:** `docs/superpowers/specs/2026-12-08-ponytail-board-design.md`

## Global Constraints

- Label exactly `Ponytail Board`; action id exactly `ponytailBoard`.
- File menu order: `New Session…`, `Attach Existing Chats…`, `|`, `Ponytail Board`, `|`, `Exit`. Without the board: unchanged (`New Session…`, `Attach Existing Chats…`, `|`, `Exit`).
- Path formula, copied from ponytail 5.3.3 (`hooks/band/register.tsx`, `home`, `ledgerDir`): `XDG_CONFIG_HOME ?? ((HOME ?? USERPROFILE) + '/.config')`, then `/ponytail/band/board.html`. `??`, not `||`: an empty value counts as set.
- Resolve against the env `buildCleanEnv()` returns, never `process.env` or `os.homedir()`. Names are matched case-insensitively.
- The action ignores its `Target` and works the path out in main.
- Run `npm test` from PowerShell at `C:\` (Git Bash and a lowercase `c:\` cwd break vitest).

## Review Focus

1. Hub started from Git Bash, whose `process.env.HOME` is `/c/Users/...`: the item still shows, because only the registry env is used. Pinned by the Task 1 test that passes an env without HOME; confirmed by hand in Task 2 Step 7.
2. Env names in another case (`UserProfile`, `xdg_config_home`): still found. Task 1 test.
3. `XDG_CONFIG_HOME` set but empty: the path follows ponytail (`\ponytail\band\board.html`, the drive root), not the home folder. Task 1 test.
4. Neither HOME nor USERPROFILE: no path, item hidden, no crash. Task 1 test.
5. Board deleted between opening the menu and clicking: an error message, not silence. Task 2 Step 3 re-checks the file in the action; checked by hand in Step 7.

---

### Task 1: Board path from an environment

**Files:**
- Modify: `src/main/paths.ts`
- Test: `test/main/paths.test.ts` (new)

**Interfaces:**
- Produces: `export function ponytailBoard(env: Record<string, string>): string | undefined` in `src/main/paths.ts`. Returns a Windows path (backslashes), without checking it exists; `undefined` when XDG_CONFIG_HOME, HOME and USERPROFILE are all missing.

- [ ] **Step 1: Write the failing tests** in `test/main/paths.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { ponytailBoard } from '../../src/main/paths.js';

describe('ponytailBoard', () => {
  it('uses XDG_CONFIG_HOME when set', () => {
    expect(ponytailBoard({ XDG_CONFIG_HOME: 'D:\\cfg', USERPROFILE: 'C:\\Users\\a' })).toBe('D:\\cfg\\ponytail\\band\\board.html');
  });
  it('an empty XDG_CONFIG_HOME counts as set, as in ponytail', () => {
    expect(ponytailBoard({ XDG_CONFIG_HOME: '', USERPROFILE: 'C:\\Users\\a' })).toBe('\\ponytail\\band\\board.html');
  });
  it('falls back to HOME, then USERPROFILE, under .config', () => {
    expect(ponytailBoard({ HOME: 'C:\\h', USERPROFILE: 'C:\\Users\\a' })).toBe('C:\\h\\.config\\ponytail\\band\\board.html');
    expect(ponytailBoard({ USERPROFILE: 'C:\\Users\\a' })).toBe('C:\\Users\\a\\.config\\ponytail\\band\\board.html');
  });
  it('matches names in any case', () => {
    expect(ponytailBoard({ UserProfile: 'C:\\Users\\a' })).toBe('C:\\Users\\a\\.config\\ponytail\\band\\board.html');
    expect(ponytailBoard({ xdg_config_home: 'D:\\cfg' })).toBe('D:\\cfg\\ponytail\\band\\board.html');
  });
  it('no home at all: no path', () => {
    expect(ponytailBoard({ PATH: 'C:\\x' })).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run (PowerShell, at `C:\Repos\Agent-Hub`): `npx vitest run test/main/paths.test.ts`
Expected: FAIL, `ponytailBoard` is not exported.

- [ ] **Step 3: Implement `ponytailBoard`** in `src/main/paths.ts`

Look names up case-insensitively (as `buildCleanEnv` does), build the string with ponytail's template (`${xdg ?? `${home}/.config`}/ponytail/band/board.html`) and return it through `path.win32.normalize`, so the empty-XDG case keeps ponytail's meaning. Keep the file free of electron imports (its header comment says why).

- [ ] **Step 4: Run them to verify they pass**

Run: `npx vitest run test/main/paths.test.ts`
Expected: 5 passed.

- [ ] **Step 5: Commit**

```bash
git add src/main/paths.ts test/main/paths.test.ts
git commit -m "feat: find ponytail's board the way ponytail does"
```

### Task 2: File menu item and action

**Files:**
- Modify: `src/shared/menus.ts:4-7` (`ActionId`), `:13-14` (`HelpCtx`), `:59-60` (`menuBar` file branch)
- Modify: `src/main/main.ts` (import `shell`; module-level env next to `vsCode` at `:72`; assign it at `:489`; `runAction` `:223-275`; `openMenu` `:303`)
- Test: `test/shared/menus.test.ts`

**Interfaces:**
- Consumes: `ponytailBoard(env)` from Task 1.
- Produces: `ActionId` gains `'ponytailBoard'`; `HelpCtx` becomes `{ version: string; update: UpdateState | null; board?: boolean }` (optional, so existing callers and tests stay as they are).

- [ ] **Step 1: Write the failing test** in `test/shared/menus.test.ts`, next to the existing menu bar test

```ts
it('File menu shows Ponytail Board only when the board exists', () => {
  expect(labels(menuBar('file', 'system', { ...dev, board: true }))).toEqual(['New Session…', 'Attach Existing Chats…', '|', 'Ponytail Board', '|', 'Exit']);
  expect(entry(menuBar('file', 'system', { ...dev, board: true }), 'Ponytail Board')).toMatchObject({ id: 'ponytailBoard' });
  expect(labels(menuBar('file', 'system', { ...dev, board: false }))).toEqual(['New Session…', 'Attach Existing Chats…', '|', 'Exit']);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run test/shared/menus.test.ts`
Expected: FAIL on the first `toEqual` (no `Ponytail Board`).

- [ ] **Step 3: Implement the menu and the main wiring**

- `menus.ts`: add the action id and the optional `board` field; the file branch becomes three `groups` with `help.board === true && item('ponytailBoard', 'Ponytail Board')` in the middle one (an empty group leaves no separator).
- `main.ts`:
  - Keep the result of `buildCleanEnv()` at `:489` in a module-level `let childEnv: Record<string, string> | undefined`, beside `vsCode`. Before startup reaches that line the item stays hidden.
  - `const boardFile = () => { const f = childEnv && ponytailBoard(childEnv); return f && fs.existsSync(f) ? f : undefined; }`
  - `openMenu` `:303`: pass `board: boardFile() !== undefined` in the third argument.
  - `runAction`: `case 'ponytailBoard'` ignores `t`, calls `boardFile()`, throws `Error('The ponytail board was not found')` when it is undefined, otherwise `const err = await shell.openPath(file)` and throws `Error(err)` when `err` is non-empty. `runAction`'s callers already route throws to `fail`.

- [ ] **Step 4: Run the menu tests to verify they pass**

Run: `npx vitest run test/shared/menus.test.ts`
Expected: all pass.

- [ ] **Step 5: Build and run the whole suite**

Run (PowerShell, at `C:\Repos\Agent-Hub`): `npm run build`, then `npm test`
Expected: build succeeds, every test passes.

- [ ] **Step 6: Commit**

```bash
git add src/shared/menus.ts src/main/main.ts test/shared/menus.test.ts
git commit -m "feat: Ponytail Board in the File menu when ponytail's board exists"
```

- [ ] **Step 7: Check by hand in the dev hub, started from Git Bash**

- File menu shows `Ponytail Board`; clicking it opens the board in the browser.
- Rename `board.html` away: reopen the File menu, the item is gone and no separator is doubled. Rename it back.
- With the menu open, rename the file away and click the item: an error message says the board was not found. Rename it back.
