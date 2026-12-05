import { BaseWindow, WebContents, WebContentsView, session, shell } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mergeUserSettings } from './embeddedSetup.js';
import { folderKey } from '../shared/paths.js';
import { allowPermission, classifyNavigation, isAllowedSubframe, mapCdnRequest, viewUrl } from './viewSecurity.js';

// New with the VSCodium server: its IndexedDB state must not mix with what VS Code 1.149 wrote into 'persist:agent-hub'.
const PARTITION = 'persist:agent-hub-codium';
const DB = 'vscode-web-db', STORE = 'vscode-userdata-store', KEY = '/User/settings.json';

const SEED_TIMEOUT_MS = 20_000;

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
  // New views stay hidden until reveal(): otherwise you watch VS Code boot, apply the hub layout and open the chat.
  private loading = new Set<string>();

  constructor(private o: { window: BaseWindow; origin: string; serverDir: string; token: string; left: number; onSwitchFolder: (folder: string) => void }) {
    const ses = session.fromPartition(PARTITION);
    // Chat iframes (https://<hash>.vscode-cdn.net) are answered from the server's own files (R6): the CDN's copy does not fit
    // VSCodium. Partition-wide, so every other https request goes on to the network. No webRequest rule may cancel vscode-cdn
    // before this runs.
    const preDir = path.join(o.serverDir, 'out', 'vs', 'workbench', 'contrib', 'webview', 'browser', 'pre');
    ses.protocol.handle('https', async (req) => {
      const r = mapCdnRequest(req.url);
      if (r.kind === 'other') return ses.fetch(req, { bypassCustomProtocolHandlers: true }); // the partition's own session: net.fetch would use the default one's cookies and cache
      if (r.kind === 'file') {
        try { return new Response(await fs.readFile(path.join(preDir, r.name)), { headers: r.headers }); } catch { /* missing file: 404 */ }
      }
      return new Response('not found', { status: 404 });
    });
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
    for (const [k, { view }] of this.views) view.setVisible(k === key && !this.loading.has(k));
    this.layout();
  }

  reveal(folder: string): void {
    const key = folderKey(folder);
    if (this.loading.delete(key) && this.currentKey === key) this.views.get(key)?.view.setVisible(true);
  }

  destroyAll(): void {
    for (const { view } of this.views.values()) this.destroy(view);
    this.views.clear();
    this.loading.clear();
    this.currentKey = null;
  }

  private newView(extra: { backgroundThrottling?: boolean } = {}): WebContentsView {
    return new WebContentsView({ webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, ...extra } });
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
  // Bounded by SEED_TIMEOUT_MS so a stalled seed can never keep the first view from loading.
  private seed(): Promise<void> {
    this.seeded ??= (async () => {
      const view = this.newView({ backgroundThrottling: false }); // never attached to the window
      this.guardView(view.webContents, null);
      let timer: NodeJS.Timeout | undefined;
      try {
        const wc = view.webContents;
        await Promise.race([
          (async () => {
            await wc.loadURL(`${this.o.origin}/?tkn=${this.o.token}`);
            const existing = await wc.executeJavaScript(idbScript(READ_OP)) as string | null;
            const merged = mergeUserSettings(existing);
            if (merged === null) console.warn('settings seeding skipped: existing settings.json is not plain JSON');
            else await wc.executeJavaScript(idbScript(writeOp(merged)));
          })(),
          new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('seeding timed out')), SEED_TIMEOUT_MS); }),
        ]);
      } catch (err) {
        console.warn('settings seeding failed:', redact(String(err))); // best effort: the view still loads
      } finally {
        clearTimeout(timer);
        if (!view.webContents.isDestroyed()) view.webContents.close();
      }
    })();
    return this.seeded;
  }

  // Navigation guards shared by the workspace views (folder set: acts on the verdict) and the seed view (null: only blocks).
  private guardView(wc: WebContents, folder: string | null): void {
    wc.on('will-frame-navigate', (e) => {
      if (!e.isMainFrame) { if (!isAllowedSubframe(e.url, this.o.origin)) e.preventDefault(); return; }
      const nav = classifyNavigation(e.url, this.o.origin, folder ?? '');
      if (nav.action === 'allow') return;
      e.preventDefault();
      if (folder !== null) this.act(nav, e.url);
    });
    wc.setWindowOpenHandler(({ url }) => {
      if (folder !== null) this.act(classifyNavigation(url, this.o.origin, folder), url);
      return { action: 'deny' };
    });
  }

  private create(key: string, folder: string): void {
    const view = this.newView();
    const wc = view.webContents;
    this.views.set(key, { folder, view });
    this.loading.add(key);
    this.o.window.contentView.addChildView(view);
    this.guardView(wc, folder);

    this.seed()
      .then(() => wc.loadURL(viewUrl(this.o.origin, this.o.token, folder)))
      .catch((err) => { if (!wc.isDestroyed()) console.warn('view load failed:', redact(String(err))); });
  }

  private act(nav: ReturnType<typeof classifyNavigation>, url: string): void {
    if (nav.action === 'switchFolder') this.o.onSwitchFolder(nav.folder);
    else if (nav.action === 'external') void shell.openExternal(url); // classify only returns external for http(s)
  }
}
