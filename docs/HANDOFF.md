# Handoff 2: Agent Hub — build done, hands-on testing next (2026-12-04)

Previous handoff (design brief): `C:\Users\lprochazka3\Documents\claude-chat-hub-HANDOFF.md` (outside the repo).

## Where things are

- Repo: `C:\Repos\Agent-Hub` (remote `MindStack-s-r-o/Agent-Hub`). **Nothing pushed.**
- Branches: `design/agent-hub-spec` (spec + plan), `feat/agent-hub` (everything, checked out). There is
  no `main` yet — the repo started empty, so the first merge will create it.
- All 12 plan tasks are implemented. 157 tests pass (`npm test`), including an end-to-end smoke test that
  starts the real app + serve-web and checks clean shutdown.
- Read first: `docs/overview.md` (what/why), `docs/decisions.md` (all decisions D1–D18), `README.md`
  (run, data, patch), spec `docs/superpowers/specs/2026-12-04-agent-hub-design.md`, plan
  `docs/superpowers/plans/2026-12-04-agent-hub.md`.

## What it is (one paragraph)

Electron app that lists your hub-owned Claude Code chats grouped by workspace and shows each in the real
Claude Code extension, running inside your own VS Code started as `code serve-web` (127.0.0.1 + token).
A helper extension (ours, in the embedded and your normal VS Code) opens/creates/closes chats; "Open in
VS Code" hands a chat over without it ever being open twice. The hub's copy of the Claude extension is
patched to restore dictation and live streaming (disabled in remote windows).

## Next steps, in order

1. **Hands-on test** — the checklist is `docs/verification-2026-12.md` (10 checks; fill in pass/fail).
   Run: PowerShell → `cd C:\Repos\Agent-Hub; npm install; npm start` (start.mjs builds the helper vsix if
   missing, builds, launches Electron without `ELECTRON_RUN_AS_NODE`). First start: licence dialog,
   server download (~1 min). Riskiest item: **do the chat iframes load in the right pane** (check 1) —
   views.ts has only been type-checked, never run against real VS Code webviews. Also unverified in a real
   app: seeding of the embedded user settings, `will-frame-navigate` covering main-frame navigations,
   diffs with `workbench.editor.showTabs: single`, the helper in your normal VS Code.
2. **Fix what fails** — one fix per real defect, with a test where the code is testable.
3. **Final whole-branch review** (most capable model) — superpowers SDD
   `references/final-review.md`. Point it at the deferred-minor list in the ledger (21 items) and at:
   data files in `%APPDATA%\Agent Hub` are **not** restricted to the user (spec said user-only; the
   token file and hub.json matter most).
4. **Finish the branch** (`superpowers:finishing-a-development-branch`): decide merge vs PR, push.
   Ask before pushing — the remote is the MindStack org repo.
5. **Planned: embedded editor rework** — one window for all chats, VSCodium prepared at build (D20), no bridge in your normal VS Code. Design: `docs/superpowers/specs/2026-12-05-single-window-design.md` (approved 2026-12-05; plan next).

## Process state (if you continue with superpowers subagent-driven-development)

- Ledger: `C:\Repos\Agent-Hub\.superpowers\sdd\2026-12-04-agent-hub\progress.md` (git-ignored, local).
  It has the pre-flight table, every task's commits/review result, rulings R1–R8, and 21 deferred
  minors. Task briefs/reports/review diffs are in the same folder; shared prompts:
  `common-implementer.md`, `common-reviewer.md`, `common-rereviewer.md`.
- Last task commit: Task 11 `a885cf1`; then `e3b1ed1` README + checklist, `6461634` docs.
- Owner preference (saved in Claude memory): implementers may run on Sonnet; reviews on the main model
  (Opus for security-sensitive work).

## Rulings made during the build (details in decisions.md / ledger)

R1 helper uses `ws` (sends no Origin header; hub rejects Origin) · R2 helper connection logic in
`helper/src/client.ts` (testable without VS Code) · R5 serve-web stopped with `taskkill /T /F` (graceful
kill can't stop the windowless process) · R6 domain-separated handshake MACs (fixed a reflection attack)
· R7 "Back to the hub" also triggers on `openIn==='vscode'` (spec over plan) · R8 stale `openIn` flag
with nothing running and no VS Code window → open in hub.

## Environment gotchas

- Shells launched from a Claude Code session carry `ELECTRON_RUN_AS_NODE=1` and `CLAUDE*` variables;
  unset `ELECTRON_RUN_AS_NODE` before launching Electron by hand. The app itself rebuilds a clean env.
- Run vitest from a cwd spelled `C:/Repos/Agent-Hub` (uppercase drive); `c:` makes every file fail.
- serve-web's server build is cached in `~\.vscode\cli\serve-web\<commit>\`; a VS Code update triggers a
  new download on the next hub start.

## Leftovers to clean up when done

- `C:\Repos\agent-hub-spikes\` — throwaway spikes (Electron shell, spike helper, a serve-web data dir with
  a patched Claude extension). The spike server was stopped; delete the folder when no longer needed.
- Your normal VS Code has the scratch folder `C:\Repos\agent-hub-spikes\ws-test` marked trusted (from
  spike 4); remove it from Manage Workspace Trust if you like.
- `~\.claude\projects\c--Repos-agent-hub-spikes-ws-test\` holds the spike's test chats ("pong", counting).

## Known limitations / open questions

- Personal tool: no installer, no Marketplace publishing; VS Code Server licence for public use not
  reviewed. Naming (Agent Hub vs MindStack Agents) open.
- Depends on undocumented Claude extension internals (command args, registry files, the two patch
  sites); updates may break the patch (then the hub holds the old version back).
- Memory: ≈280 MB per open workspace view + ≈250 MB per running chat; views stay alive with no limit.
- Not verified: sending in an other-org chat under the current login (expected to work).
