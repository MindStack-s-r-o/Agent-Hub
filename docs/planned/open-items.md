# Open items

Things known to be unfinished or undecided. Each one leaves this page when it is done or decided (a decision goes into
[decisions.md](../decisions.md)).

## Not yet verified in the real app

From [verification.md](../verification.md). These need a real chat, a microphone, the clipboard or the owner's own desktop,
which an automated run doesn't have:

- Dictation with Ctrl+D (check 6), copy and paste (7), and Czech/AltGr typing, Shift+Enter and Alt+Enter (22).
- Stop and Detach on a working chat, and Quit after detaching a working chat (19).
- The palette keys with focus inside the chat, using the real keyboard (20).
- The theme following Windows' app mode in System (21).
- Claude's settings buttons (23) and the auto-mode setup's terminal (24).
- The chat terminal (25 to 32): all of it needs live chats, and `/clear`, the Czech and Hungarian Ctrl+` and Task Manager
  checks need the owner's desktop.
- All of V1–V8 (Agents-window look).
- The New Session dialog (4a), the agent icon on rows and in Attach (4, 14), and the 0.1.11 migration of a real
  `state.json` with archived chats (D41). Checked only in unit tests and a browser rendering of the dialog.
- Resuming `sdk-py` and `sdk-cli` chats (D23). Attach hides `sdk-cli` chats until one is verified.
- Unknown and unavailable agents' rows (14a; D41), checked only in unit tests.
- The vendored Codex extension (D42), checks 17, 17b and 17c: `npm run vendor` with three pins on Windows (it was only
  unit-tested against the extension's real `package.json` on Linux, since it needs `tar.exe`), no `codex.exe` running
  and the Codex home untouched by a hub that never used Codex, and how long the first start after an update takes to
  copy the 1.6 GB extensions folder.

- The release and update path end to end (D37, D38). The Release workflow first runs when the installer pull request
  merges: publish the `v0.1.0` draft, install it, release `0.1.1`, then check the dot on Help, Restart to Update with Cancel
  at the busy-chat warning, the restart into `0.1.1`, and a plain quit that installs. Time the silent install and start the
  hub during it once. Check `update.log` for how much of the installer the differential download saved.

## Small fixes

- A failed manual Check for Updates… shows the whole HTTP error (status, body and every response header) in the message
  bar; its first line would do (the rest is in `update.log`).
- `scripts/afterPack.cjs` finds `vendor/` from the current folder; `context.packager.projectDir` would be robust.
- The workflows have no `timeout-minutes`: a hung test run would hold a runner up to the 6-hour default. Some timing
  tests (process listing, file watching) may also flake on GitHub's slower runners.
- A hub that fails to start shows a blocking error box and quits, which can cut a first update download short (D37).

## Undecided

- Should the hub delete the stale `~\.claude\ide\*.lock` files that the forced server stop leaves behind (D26)? That would
  break D10 (never write to `~\.claude`), so for now they stay.
- Code signing (D36): signing the builds and setting `win.publisherName` would stop the SmartScreen warning and make the
  updater refuse an update not signed by MindStack. Needs a certificate (for example Azure Trusted Signing) and MindStack's
  company identity verified.

## Planned

- **Codex sessions** (design: `docs/superpowers/specs/2026-12-13-codex-sessions-design.md`, milestones M0–M5). The
  New Session dialog lists Codex as "Coming soon" until Codex chats work; nothing merged so far makes a Codex chat
  startable or lists one the hub cannot open.
  - Done (M0–M2): a new chat is never bound to another agent's transcript; chats of an unknown agent are kept and shown,
    not read as Claude (D41); helper commands name the chat's agent; the read-only Codex reader for Attach, hidden
    until Codex works; the Codex extension (26.51209.41427) vendored in every build with its manifest patched and its
    activation off (D22, D42, lockdown.md section 7); the README licences (D39). Spike S1 and the static and Linux
    parts of several other spikes are done; the spec's facts register has the results.
  - M3, Codex chats themselves: the activation splice and tap on the extension's app-server connection (C2), each chat
    tab's folder through the panel's project (C1), opening a new chat with `vscode.openWith` on a per-chat new-chat URI
    and an existing one on `openai-codex://route/local/<id>`, binding at the first message, the row states, Stop
    (interrupt, unsubscribe, close the tab), the Quit and Reload counts, handover, the C4 in-chat lockdown, command
    filters for every `chatgpt.*` command, dropping `SHELL` from the server environment, the cards' status line, and
    turning Attach on for Codex. Also left over from M0/M1: Claude's helper code into its own module, the
    `[DEBUG-st0p]` logging, the `Sessions` facade with watch and recent folders, and the time review of
    `codexRollout.ts` and `codexIndex.ts`. Gated on the Windows spikes (S2 activation in the hub's editor, S3 tabs,
    S4–S8 at run time, S10, S13, S14, S16, S17).
  - M4: file links from Codex chats (C5), lazy activation (D45 in the spec), remembering the last agent.
  - M5: the licence and NOTICE texts inside the installer.
  - **For the owner to confirm:** the size. Codex adds about 465 MB to every installer (downloads from about 270 MB to
    about 720 MB) and 1.3 GB unpacked, and D22's run-time copy is now about 1.6 GB, made on the first start after every
    update and kept in the roaming profile. The owner accepted Codex in every build; the size, where the copy lives
    (Roaming or `%LOCALAPPDATA%`), and whether Codex joins the copy before M3 are still to confirm. Also: whether to
    leave Codex's own telemetry on once it runs (it is on unless the user's Codex config turns it off), Attach's filter
    (`source` or `originator`, spec Q6), and the handover rule for a lock that names no holder (Q4). Paths inside the
    Codex extension reach about 241 characters in the per-user install folder, close to Windows' 260 limit.
- **A first message in the New Session dialog.** The helper opens a chat with `claude-vscode.editor.open`; whether its
  second argument puts a prompt in (or sends it) must be checked against the pinned extension before the dialog offers it.

## Deferred

- Integrated terminals inherit the helper token (`AGENT_HUB_HELPER_*` in the server env; Claude's auto-mode terminal and
  chat terminals). Deferred by the owner on 2026-12-07; proposed fix in
  `docs/superpowers/specs/2026-12-07-chat-terminal-design.md`, 'Helper token'.
  A process that takes over the helper channel with the leaked token also receives the terminal commands: real terminals
  would not be closed by Stop or Reload, and a fake `terminals` answer could suppress the busy warnings.
- Unit tests next to the code they test (`src/**/x.test.ts` beside `x.ts`) instead of the mirrored `test/` tree. The owner's
  preference; deferred on 2026-12-08 as churn without a behaviour change. Needs `vitest.config.ts` (now `dir: 'test'`) to
  find them, and the build and packaging to leave `*.test.ts` out. `test/e2e/`, `test/fixtures/` and `test/docs/` would stay.
