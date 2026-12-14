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
- Codex chats in the app (D43 to D45, D47): the whole "Codex chats" section of verification.md, X1 to X25, has not been
  run. Built and unit-tested, with an end-to-end test over a fake Codex extension, but never driven in the hub with the
  real extension except in the Windows spikes (a throwaway branch). Three questions only a run answers: a restart with a
  Codex tab open (X23), a first-message edit or a side chat moving the row (X24), and Reload Editor racing the old
  `codex.exe` (X25).
- The vendored Codex extension (D42), checks 17, 17b and 17c: `npm run vendor` with three pins on Windows (it was only
  unit-tested against the extension's real `package.json` on Linux, since it needs `tar.exe`), no `codex.exe` running
  and the Codex home untouched by a hub that never used Codex, also after Claude opens a `*.rules` file (the `.rules`
  language that activated Codex is removed; seen fixed on Linux reh-web only).
- The extensions running from the install folder (D22, check 17c), seen on Linux only: that the server writes
  `extensions.json` into `%LOCALAPPDATA%\Programs\agent-hub\resources\app\vendor\extensions` and Claude chats open;
  that Restart to Update and a plain quit install with a Claude chat running (no "cannot be closed"), also on a machine
  where PowerShell's `Get-CimInstance` is blocked, where the installer only looks for `MindStack Agent Hub.exe` by name;
  how long removing the copy a released version left (Claude only, about 300 MB; 1.6 GB only where a dev or pre-release
  build with Codex ran) takes with Defender on, and that the editor stays responsive meanwhile; and the
  name of Claude's compiled-code file on Windows (`extension.none-<node>-x64.compiled` on Linux), which `afterPack.cjs`
  filters by.
- A `claude -p` run in a hub terminal adds no chat (check 31): fixed, and checked against registry files written by
  CLI 2.1.346 on Linux only.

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
- With `extensionsGallery` removed from `product.json`, the reh-web workbench still queried open-vsx.org on Linux and
  wrote gallery metadata into `extensions.json` (D22). Where the address comes from, and whether the hub's editor does
  the same on Windows, is not checked.
- The transcript fallback of new-chat capture (D11) has no process information: a `claude -p` that a hub chat runs
  itself (through its Bash tool) inherits `CLAUDE_CODE_ENTRYPOINT=claude-vscode`, so if the registry misses for longer
  than the scan grace period, its transcript in the same folder could be bound. Such a transcript starts with a
  `derived-from` record with `via: "subprocess"`, which the fallback could skip.
- A length check in `scripts/checkPackage.mjs` (fail when the longest path under `resources\app` grows past today's)
  would catch a Codex bump that brings the install folder's paths closer to Windows' 259-character limit.

## Undecided

- Should the hub delete the stale `~\.claude\ide\*.lock` files that the forced server stop leaves behind (D26)? That would
  break D10 (never write to `~\.claude`), so for now they stay.
- Code signing (D36): signing the builds and setting `win.publisherName` would stop the SmartScreen warning and make the
  updater refuse an update not signed by MindStack. Needs a certificate (for example Azure Trusted Signing) and MindStack's
  company identity verified.

## Planned

- **Codex sessions** (design: `docs/superpowers/specs/2026-12-13-codex-sessions-design.md`, milestones M0–M5).
  - **Release held until M3 ships** (owner, 2026-12-14): the installer already carries Codex (D42, about 500 MB), so no
    release is made until Codex chats are in it. Bump `version` in `package.json` with M3, not before.
  - **Release notes of the version that enables Codex** (the Release workflow's description is GitHub's list of merged pull
    requests under an install header, `.github/workflows/release.yml`; this repository has no CHANGELOG or release-notes
    file, so add the line to that draft before publishing): "An older hub reading the same state.json sends Codex chats to
    Claude." (spec, "Availability", older hubs).
  - Built (M0–M3): a new chat is never bound to another agent's transcript; unknown agents are kept, not read as Claude; the
    Codex extension is vendored in every build and patched (D22, D42, lockdown.md section 7); Codex chats start, bind exactly,
    show the five states, stop, restore and are counted by Quit and Reload (D43, D35, D21); handover (D44); lazy activation
    (D45); Recent chats and Branch in new chat through the hub (D47); Attach lists Codex's chats; the cards show each
    agent's status; the helper's Claude code is its own module.
  - Open: the manual checks (above) and the Codex "on bump" checks after every pin change; S19 (a Codex home last used by a
    newer Codex, then opened by the pinned older `codex.exe`); Codex's Windows sandbox setup on a clean VM (S16: also
    quitting the hub during the setup).
  - M4: file links from Codex chats (C5) and remembering the last agent.
  - M5: the licence and NOTICE texts inside the installer. Missing today: the Apache-2.0 licence and NOTICE of
    `codex.exe` and its helper programs (openai/codex), and ripgrep's licence for `rg.exe`. Shipped with their texts but
    with terms not yet checked: the LGPL-2.1 GStreamer and GLib voice runtime (with opus, zlib, PCRE2, libffi and
    proxy-libintl) in `codex-resources\voice`, and Microsoft's `vcruntime140.dll` there, whose notice says Microsoft's
    runtime terms alone do not grant redistribution (D39).
  - Known and accepted: Codex's elevated `codex-windows-sandbox-setup.exe` runs from the install folder and neither the
    hub's `taskkill` nor the installer can stop it, so an update tried during its short elevated part (about a second;
    the long part runs non-elevated under `codex.exe`) stops at "cannot be closed"; its users, firewall rules and ACLs
    outlive uninstalling the hub (D22, README).
  - **For the owner to confirm:** the size. Codex adds about 500 MB compressed to every installer (from 323 MB to about
    830 MB; the VSIX download itself is 465 MB, and all downloads went from about 270 MB to about 720 MB) and 1.3 GB
    unpacked; each user also keeps a cached installer of about 830 MB in `%LOCALAPPDATA%\agent-hub-updater`, and every
    install unpacks the full payload under `%TEMP%` first. The owner accepted Codex in every build; there is no run-time
    copy any more (D22). Also: whether to leave Codex's own telemetry on once it runs (it is on unless the user's Codex
    config turns it off), and Attach's filter (`source` or `originator`, spec Q6). Paths inside the Codex extension reach
    230 characters in the per-user install folder and 235 while NSIS unpacks it under `%TEMP%` (10-letter user name); the
    259 limit is reached with a profile folder name longer than about 34 characters.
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
