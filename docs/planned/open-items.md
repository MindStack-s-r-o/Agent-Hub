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

- **Codex sessions.** The New Session dialog lists Codex as "Coming soon" and every chat records its agent (D41). Still to
  do: starting a Codex chat in the panel, reading its transcripts for Attach and the row states, and making
  `startableAgent` accept it.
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
