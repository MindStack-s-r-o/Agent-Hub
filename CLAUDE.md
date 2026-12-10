# Agent Hub

## Workflow

- Base branch: main
- Protected branches: main
- Start work: stop and ask if `git status --porcelain` lists anything; otherwise switch to `main`, `git pull --ff-only`, and `git checkout -b <type>/<topic>` (`<type>` a Conventional Commit type, `<topic>` a few kebab-case words)
- PR title scopes: none; the history uses `type: summary`, e.g. `fix: menus open at once instead of after up to a second`
- Check before PR: `core:test-changed` while working; before the PR `npm run build`, then `npm test` (run from PowerShell; vitest fails under Git Bash)
- Test changed: `npm run test:changed -- main`, from PowerShell only (vitest fails under Git Bash); it leaves out `test/e2e/`, which launches the app
- Proactive reviewers: core:time-reviewer (after edits that add or change date or time handling)

### time

- App zone: device (a desktop app: the user sees their own clock)
- Extra time checks: the chat list's ages and dates (`src/shared/listModel.ts`) are on the user's clock; timestamps read from Claude Code's files are instants
