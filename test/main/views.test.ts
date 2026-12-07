import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BaseWindow: class {}, WebContents: class {}, WebContentsView: class {}, shell: {},
  session: { fromPartition: () => ({ protocol: { handle: () => {} }, webRequest: { onBeforeRequest: () => {} }, setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, on: () => {} }) },
}));
const { ViewManager } = await import('../../src/main/views.js');

function manager(executeJavaScript: (script: string) => Promise<unknown>, withView = true) {
  const window = { contentView: { on: () => {} } };
  const vm = new ViewManager({ window, origin: 'http://127.0.0.1:1', serverDir: '', token: 'T' } as never);
  if (withView) (vm as unknown as { view: unknown }).view = { webContents: { isDestroyed: () => false, executeJavaScript } };
  return vm;
}

afterEach(() => { vi.useRealTimers(); });

describe('ViewManager.panelVisible', () => {
  it('is null without an editor page', async () => {
    expect(await manager(async () => true, false).panelVisible()).toBeNull();
  });

  it('answers what the page says, and a page script that is false without a workbench', async () => {
    expect(await manager(async () => true).panelVisible()).toBe(true);
    expect(await manager(async () => false).panelVisible()).toBe(false);
    let script = '';
    await manager(async (s) => { script = s; return false; }).panelVisible();
    expect(script).toContain("?.classList.contains('nopanel') === false"); // undefined (no workbench) is not "visible"
  });

  it('is null when the script throws or the page does not answer within a second', async () => {
    expect(await manager(async () => { throw new Error('gone'); }).panelVisible()).toBeNull();
    vi.useFakeTimers();
    const p = manager(() => new Promise(() => {})).panelVisible();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toBeNull();
  });
});
