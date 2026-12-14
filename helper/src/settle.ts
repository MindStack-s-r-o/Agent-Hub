// No `vscode` import here so vitest can load it.
/** Runs every step in order, one after the other; a step that throws or rejects is logged and never skips the ones after it. */
export async function settleEach(steps: (() => unknown)[], onError: (e: unknown) => void): Promise<void> {
  for (const step of steps) {
    try { await step(); } catch (e) { onError(e); }
  }
}
