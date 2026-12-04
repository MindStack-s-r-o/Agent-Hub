import { BaseWindow, WebContentsView, session, shell } from 'electron';
import { mergeUserSettings } from './embeddedSetup.js';
import { folderKey } from '../shared/paths.js';
import { allowPermission, classifyNavigation, isAllowedSubframe, viewUrl } from './viewSecurity.js';

const PARTITION = 'persist:agent-hub';
const DB = 'vscode-web-db', STORE = 'vscode-userdata-store', KEY = '/User/settings.json';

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

const READ_OP = `async (store, call) => { const v = await call(store.get(${JSON.stringify(KEY)})); return v ? new TextDecoder().decode(v) : null; }`;
const writeOp = (json: string) => `async (store, call) => { await call(store.put(new TextEncoder().encode(${JSON.stringify(json)}), ${JSON.stringify(KEY)})); return true; }`;

export class ViewManager {
  private views = new Map<string, { folder: string; view: WebContentsView }>();
  private currentKey: string | null = null;
  private seeded: Promise<void> | null = null;
  private lastNav = { url: '', t: 0 };

  constructor(private o: { window: BaseWindow; origin: string; token: string; left: number; onSwitchFolder: (folder: string) => void }) {
    const ses = session.fromPartition(PARTITION);
    ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(allowPermission(permission, details.requestingUrl, o.origin)));
    ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => allowPermission(permission, requestingOrigin, o.origin));
    // Electron shows its native save dialog when only dialog options are set; setting the path asynchronously would be too late.
    ses.on('will-download', (_e, item) => item.setSaveDialogOptions({ defaultPath: item.getFilename() }));
    o.window.on('resize', () => this.layout());
  }

  has(folder: string): boolean { return this.views.has(folderKey(folder)); }
  current(): string | null { return this.currentKey && this.views.get(this.currentKey)!.folder; }

  show(folder: string): void {
    const key = folderKey(folder);
    if (!this.views.has(key)) this.create(key, folder);
    this.currentKey = key;
    for (const [k, { view }] of this.views) view.setVisible(k === key);
    this.layout();
  }

  destroyAll(): void {
    for (const { view } of this.views.values()) this.destroy(view);
    this.views.clear();
    this.currentKey = null;
  }

  private newView(): WebContentsView {
    return new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  }

  private destroy(view: WebContentsView): void {
    this.o.window.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  private layout(): void {
    const cur = this.currentKey && this.views.get(this.currentKey);
    if (!cur) return;
    const { width, height } = this.o.window.getContentBounds();
    cur.view.setBounds({ x: this.o.left, y: 0, width: Math.max(0, width - this.o.left), height });
  }

  // Only the first view of a run needs it; every later view reuses the already seeded IndexedDB of the shared partition.
  private seed(): Promise<void> {
    this.seeded ??= (async () => {
      const view = this.newView(); // never attached to the window
      try {
        const wc = view.webContents;
        await wc.loadURL(`${this.o.origin}/?tkn=${this.o.token}`);
        const existing = await wc.executeJavaScript(idbScript(READ_OP)) as string | null;
        await wc.executeJavaScript(idbScript(writeOp(mergeUserSettings(existing))));
      } catch (err) {
        console.warn('settings seeding failed:', redact(String(err))); // best effort: the view still loads
      } finally {
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
    })();
    return this.seeded;
  }

  private create(key: string, folder: string): void {
    const view = this.newView();
    const wc = view.webContents;
    this.views.set(key, { folder, view });
    this.o.window.contentView.addChildView(view);

    const guard = (e: { url: string; preventDefault(): void }, isMainFrame: boolean) => {
      if (!isMainFrame) { if (!isAllowedSubframe(e.url, this.o.origin)) e.preventDefault(); return; }
      const nav = classifyNavigation(e.url, this.o.origin, folder);
      if (nav.action === 'allow') return;
      e.preventDefault();
      // will-navigate and will-frame-navigate both fire for the main frame; act on one of them only.
      const now = Date.now();
      if (e.url === this.lastNav.url && now - this.lastNav.t < 500) return;
      this.lastNav = { url: e.url, t: now };
      this.act(nav, e.url);
    };
    wc.on('will-navigate', (e) => guard(e, true));
    wc.on('will-frame-navigate', (e) => guard(e, e.isMainFrame));
    wc.setWindowOpenHandler(({ url }) => {
      this.act(classifyNavigation(url, this.o.origin, folder), url);
      return { action: 'deny' };
    });

    this.seed()
      .then(() => wc.loadURL(viewUrl(this.o.origin, this.o.token, folder)))
      .catch((err) => { if (!wc.isDestroyed()) console.warn('view load failed:', redact(String(err))); });
  }

  private act(nav: ReturnType<typeof classifyNavigation>, url: string): void {
    if (nav.action === 'switchFolder') this.o.onSwitchFolder(nav.folder);
    else if (nav.action === 'external') void shell.openExternal(url); // classify only returns external for http(s)
  }
}
