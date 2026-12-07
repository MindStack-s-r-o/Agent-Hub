import { configDefaults, defineConfig } from 'vitest/config';

// Worktrees under .worktrees/ hold whole copies of the repo; without this every run also runs their tests.
export default defineConfig({ test: { exclude: [...configDefaults.exclude, '.worktrees/**'] } });
