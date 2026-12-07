import { BaseWindow, WebContents, WebContentsView, session, shell, type Event as ElectronEvent, type Input } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mergeUserSettings } from './embeddedSetup.js';
import { RADIUS, panelBounds, zoomFactor, type Rect } from './layout.js';
import { allowPermission, classifyNavigation, isAllowedSubframe, isBlockedKey, mapCdnRequest, shouldCancelSocket, viewUrl } from './viewSecurity.js';

// New with the VSCodium server: its IndexedDB state must not mix with what VS Code 1.149 wrote into 'persist:agent-hub'.
export const PARTITION = 'persist:agent-hub-codium';
const DB = 'vscode-web-db', STORE = 'vscode-userdata-store';
const SETTINGS_KEY = '/User/settings.json';

const SEED_TIMEOUT_MS = 20_000;
const PANEL_TIMEOUT_MS = 1000;
// The panel's own switchers (terminal list, dropdown, split button, view tabs) would reach another chat's terminal or panel view; the command filter cannot hide buttons.
const PANEL_CSS = [
  '.part.panel>.title>.title-actions .switch-terminal', '.part.panel>.title>.title-actions .monaco-dropdown-with-primary',
  '.part.panel>.title>.title-actions li.action-item:has(.codicon-split-horizontal)', '.part.panel>.title>.composite-bar-container',
].join(',') + '{display:none!important}';

const redact = (s: string) => s.replace(/tkn=[^&\s"']*/g, 'tkn=***');

// Runs in the workbench page. Polls until VS Code itself has created the database (never create it here: an empty
// db at version 1 would break VS Code's own upgrade), then applies `op` to the store.
const idbScript = (op: string) => `(async () => {
  for (let i = 0; i < 300; i++) {
    if ((await indexedDB.databases()).some((d) => d.name === ${JSON.stringify(DB)})) {
      const db = await new Promise((res, rej) => { const r = indexedDB.open(${JSON.stringify(DB)}); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      if (db.objectStoreNames.contains(${JSON.stringify(STORE)})) {
        const store = db.transaction(${JSON.stringify(STORE)}, 'readwrite').objectStore(${JSON.stringify(STORE)});
        const call = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        try { return await (${op})(store, call); } finally { db.close(); }
      }
      db.close();
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('vscode-web-db not ready');
})()`;

const readOp = (key: string) => `async (store, call) => { const v = await call(store.get(${JSON.stringify(key)})); return v ? new TextDecoder().decode(v) : null; }`;
const writeOp = (key: string, json: string) => `async (store, call) => { await call(store.put(new TextEncoder().encode(${JSON.stringify(json)}), ${JSON.stringify(key)})); return true; }`;

export class ViewManager {
  private view: WebContentsView | null = null;
  private seeded: Promise<void> | null = null;
  private seedId: number | null = null; // the seed view's webContents id while it exists
  // The view stays hidden until reveal(): otherwise you watch VS Code boot, apply the hub layout and open the chat.
  private loading = false;

  /** bounds: the window's content rectangle; zoomLevel: the hub's zoom; side: the sidebar's width in CSS px; onKey: sees every key before the editor does (the hub's shortcuts). */
  constructor(private o: { window: BaseWindow; origin: string; serverDir: string; token: string; bounds: () => Rect; zoomLevel: () => number; side: () => number; onKey: (e: ElectronEvent, input: Input) => void; beforeLoad: () => void }) {
    const ses = session.fromPartition(PARTITION);
    // Chat iframes (https://<hash>.vscode-cdn.net) are answered from the server's own files (R6): the CDN's copy does not fit
    // VSCodium. Partition-wide, so every other https request goes on to the network. No webRequest rule may cancel vscode-cdn
    // before this runs.
    const preDir = path.join(o.serverDir, 'out', 'vs', 'workbench', 'contrib', 'webview', 'browser', 'pre');
    ses.protocol.handle('https', async (req) => {
      const r = mapCdnRequest(req.url);
      if (r.kind === 'other') return ses.fetch(req, { bypassCustomProtocolHandlers: true }); // the partition's own session: net.fetch would use the default one's cookies and cache
      if (r.kind === 'file') {
        try { return new Response(await fs.readFile(path.join(preDir, r.name)), { headers: r.headers }); } catch (err) { console.warn('chat page file not served:', r.name, (err as Error).message); /* then 404 */ }
      }
      return new Response('not found', { status: 404 });
    });
    // ws/wss only: https (the vscode-cdn answers above) must not be touched by a webRequest rule.
    ses.webRequest.onBeforeRequest({ urls: ['ws://*/*', 'wss://*/*'] }, (d, cb) => cb({ cancel: shouldCancelSocket(d.webContentsId, this.seedId) }));
    ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(allowPermission(permission, details.requestingUrl, o.origin)));
    ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => allowPermission(permission, requestingOrigin, o.origin));
    // Electron shows its native save dialog when only dialog options are set; setting the path asynchronously would be too late.
    ses.on('will-download', (_e, item) => item.setSaveDialogOptions({ defaultPath: item.getFilename() }));
    o.window.contentView.on('bounds-changed', () => this.layout()); // also when the menu bar settles, which fires no 'resize'
  }

  show(): void {
    if (!this.view) this.create();
    this.view!.setVisible(!this.loading);
    this.layout();
  }

  reveal(): void {
    if (this.loading && this.view) { this.loading = false; this.view.setVisible(true); }
  }

  /** Uncovers the hub's own panel behind the editor; the next show() brings the editor back. */
  hide(): void { this.view?.setVisible(false); }

  /** The editor page, while it exists. */
  contents(): WebContents | null { return this.view && !this.view.webContents.isDestroyed() ? this.view.webContents : null; }

  /** Whether the editor's bottom panel is showing (the chat terminal lives there); null: no editor page, or the check failed. */
  async panelVisible(): Promise<boolean | null> {
    const wc = this.contents();
    if (!wc) return null;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        wc.executeJavaScript("document.querySelector('.monaco-workbench')?.classList.contains('nopanel') === false") as Promise<boolean>,
        new Promise<null>((r) => { timer = setTimeout(() => r(null), PANEL_TIMEOUT_MS); }), // runs inside the editor queue: a hung page must not block it
      ]);
    } catch { return null; } finally { clearTimeout(timer); }
  }

  /** Gives keyboard focus to the editor page. */
  focus(): void { this.contents()?.focus(); }

  reload(): void {
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.reload();
  }

  destroy(): void {
    if (this.view) this.destroyView(this.view);
    this.view = null;
    this.loading = false;
  }

  private newView(extra: { backgroundThrottling?: boolean } = {}): WebContentsView {
    return new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, ...extra } });
  }

  private destroyView(view: WebContentsView): void {
    this.o.window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  /** Window resize or zoom change: the panel's rectangle, corner radius and page zoom follow. */
  relayout(): void { this.layout(); }

  private layout(): void {
    if (!this.view) return;
    const level = this.o.zoomLevel();
    this.view.setBounds(panelBounds(this.o.bounds(), zoomFactor(level), this.o.side()));
    this.view.setBorderRadius(Math.round(RADIUS * zoomFactor(level)));
    const wc = this.view.webContents;
    if (!wc.isDestroyed() && wc.getZoomLevel() !== level) wc.setZoomLevel(level);
  }

  // Once per run, before the view loads. Bounded by SEED_TIMEOUT_MS so a stalled seed can never keep the view from loading.
  private seed(): Promise<void> {
    this.seeded ??= (async () => {
      const view = this.newView({ backgroundThrottling: false }); // never attached to the window
      this.guardView(view.webContents, false);
      this.seedId = view.webContents.id;
      let timer: NodeJS.Timeout | undefined;
      try {
        const wc = view.webContents;
        await Promise.race([
          (async () => {
            await wc.loadURL(`${this.o.origin}/?tkn=${this.o.token}`);
            for (const [key, name, merge] of [[SETTINGS_KEY, 'settings.json', mergeUserSettings]] as const) {
              const merged = merge(await wc.executeJavaScript(idbScript(readOp(key))) as string | null);
              if (merged === null) console.warn(`seeding skipped: existing ${name} is not plain JSON`);
              else await wc.executeJavaScript(idbScript(writeOp(key, merged)));
            }
          })(),
          new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('seeding timed out')), SEED_TIMEOUT_MS); }),
        ]);
      } catch (err) {
        console.warn('settings seeding failed:', redact(String(err))); // best effort: the view still loads
      } finally {
        clearTimeout(timer);
        this.seedId = null;
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
    })();
    return this.seeded;
  }

  // Navigation guards shared by the editor view (act: opens external links) and the seed view (only blocks).
  private guardView(wc: WebContents, act: boolean): void {
    wc.on('will-frame-navigate', (e) => {
      if (!e.isMainFrame) { if (!isAllowedSubframe(e.url, this.o.origin)) e.preventDefault(); return; }
      const nav = classifyNavigation(e.url, this.o.origin);
      if (nav.action === 'allow') return;
      e.preventDefault();
      if (act) this.openExternal(nav, e.url);
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (act) this.openExternal(classifyNavigation(url, this.o.origin), url);
      return { action: 'deny' };
    });
  }

  private create(): void {
    const view = this.newView();
    const wc = view.webContents;
    this.view = view;
    this.loading = true;
    this.o.window.contentView.addChildView(view);
    this.guardView(wc, true);
    // Zoom is applied per page: before the first navigation entry it does nothing, so apply it again once each load finishes (also after a reload).
    wc.on('did-finish-load', () => {
      const l = this.o.zoomLevel(); if (wc.getZoomLevel() !== l) wc.setZoomLevel(l);
      wc.insertCSS(PANEL_CSS).catch((e) => console.warn('panel css failed', e)); // injected CSS is lost on reload
    });
    wc.on('before-input-event', (e, input) => { this.o.onKey(e, input); if (isBlockedKey(input)) e.preventDefault(); });

    this.seed()
      .then(() => {
        this.o.beforeLoad(); // the seed view is gone: from now on the editor's bridge may connect
        return wc.loadURL(viewUrl(this.o.origin, this.o.token));
      })
      .catch((err) => { if (!wc.isDestroyed()) console.warn('view load failed:', redact(String(err))); });
  }

  private openExternal(nav: ReturnType<typeof classifyNavigation>, url: string): void {
    if (nav.action === 'external') void shell.openExternal(url); // classify only returns external for http(s)
  }
}
