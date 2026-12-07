import { configDefaults, defineConfig } from 'vitest/config';

// .worktrees/ holds whole copies of the repo and .temp/ holds scratch files; neither is this checkout's suite.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, '.worktrees/**', '.temp/**'] } });
