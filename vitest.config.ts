import { defineConfig } from 'vitest/config';

// Only this checkout's suite: copies under .worktrees/ and scratch files in .temp/ are not tests.
export default defineConfig({ test: { dir: 'test' } });
