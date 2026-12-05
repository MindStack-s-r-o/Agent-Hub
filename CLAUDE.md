# Agent Hub

## Workflow

- Base branch: main
- Protected branches: main
- PR title scopes: none; the history uses `type: summary`, e.g. `fix: menus open at once instead of after up to a second`
- Check before PR: `npm run build`, then `npm test` (run from PowerShell; vitest fails under Git Bash)
