# Handoff 3: MindStack Agent Hub — embedded editor rework built, smoke run next (2026-12-05)

Earlier handoffs: the design brief `C:\Users\lprochazka3\Documents\claude-chat-hub-HANDOFF.md` (outside
the repo) and handoff 2 (the first build, 2026-12-04; superseded by this file, in git history).

## Where things are

- Repo: `C:\Repos\Agent-Hub` (remote `MindStack-s-r-o/Agent-Hub`). **Nothing pushed.**
- Branches: `design/agent-hub-spec` (spec + plan), `feat/agent-hub` (everything, checked out). There is
  no `main` yet — the repo started empty, so the first merge will create it.
- Since handoff 2 the embedded editor was reworked (plan
  `docs/superpowers/plans/2026-12-05-embedded-editor-rework.md`, design
  `docs/superpowers/specs/2026-12-05-single-window-design.md`, decisions D20–D27): **one embedded window
  for all chats**, a **version-locked VSCodium + Claude extension bundle patched at build time**, and your
  normal VS Code optional (only "Open Folder in VS Code", which opens the folder and nothing else).
- Read first: `docs/overview.md` (what/why), `docs/decisions.md` (D1–D27; D6, D8, D9 replaced, D17
  rewritten), `README.md` (run, bump a pin, data, patches).

## What it is (one paragraph)

Electron app that lists your hub-owned Claude Code chats grouped by workspace and shows each in the real
Claude Code extension, running in one editor window served by a vendored VSCodium web server
(127.0.0.1 + token, pinned in `vendor.json`, built by `npm run vendor`, which `npm start` runs). A helper
extension of ours, only in that embedded editor, gives each chat its own folder and opens/starts chats on
the hub's request; the Claude extension is patched at build time (dictation, streaming, folder per chat,
no way to open a chat from inside the editor, SDK-written chats resume).

## Next steps, in order

1. **Rename to "MindStack Agent Hub" (plan Task 11): done** (display name only, D28). The data folder
   `%APPDATA%\Agent Hub`, the extension id `mindstack.agent-hub-helper` and the partition stay unless the
   owner says otherwise.
2. **Smoke run: done** (2026-12-05, results in `docs/verification-2026-12.md`; two fails fixed and re-run). Left for the
   owner: dictation and clipboard (checks 6, 7) and the Ctrl+K W/U step of check 10.
3. **Decide**: should the hub delete its own stale `~\.claude\ide\*.lock` files after force-stopping the
   server (D26)? Today it leaves them (D10); they accumulate and can be deleted by hand.
4. **Final whole-branch review** (most capable model) — superpowers SDD `references/final-review.md`. Point
   it at the deferred-minor lists in both ledgers and at: data files in `%APPDATA%\Agent Hub` are **not**
   restricted to the user (the token file and `state.json` matter most).
5. **Finish the branch** (`superpowers:finishing-a-development-branch`): decide merge vs PR, push. Ask
   before pushing — the remote is the MindStack org repo.

## Process state (if you continue with superpowers subagent-driven-development)

- Ledgers (git-ignored, local): `.superpowers\sdd\2026-12-04-agent-hub\progress.md` (first build) and
  `.superpowers\sdd\2026-12-05-embedded-editor-rework\progress.md` (the rework: pre-flight table, task
  results, rulings R1–R23, deferred minors; briefs, reports and review diffs in the same folder).
- Owner preference (saved in Claude memory): implementers may run on Sonnet; reviews on the main model
  (Opus for security-sensitive work).

## Environment gotchas

- Shells launched from a Claude Code session carry `ELECTRON_RUN_AS_NODE=1` and `CLAUDE*` variables;
  `npm start` drops `ELECTRON_RUN_AS_NODE` when it launches Electron. The app rebuilds a clean env for
  its children and strips `VSCODE_*`, `ELECTRON_*`, `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_SSE_PORT` from the editor server's.
- Run vitest from a cwd spelled `C:/Repos/Agent-Hub` (uppercase drive); `c:` makes every file fail.
- `vendor/` is git-ignored and rebuilt by `npm run vendor` when `vendor/stamp.json` doesn't match (pins,
  helper build, patch code, patched `extension.js`). Downloads are cached in `vendor\downloads`.
- After the server is force-stopped on quit, check no `node.exe` from `vendor\server` is left (verification
  check 12).
- Your normal VS Code may still have the old bridge: `code --uninstall-extension mindstack.agent-hub-helper`.

## Leftovers to clean up when done

- `C:\Repos\agent-hub-spikes\` — throwaway spikes (Electron shell, spike helper, the code reading of the
  Claude extension in `re\REPORT.md`, the VSCodium spike in `opt2\`). Delete when no longer needed.
- Your normal VS Code has the scratch folder `C:\Repos\agent-hub-spikes\ws-test` marked trusted (from
  spike 4); remove it from Manage Workspace Trust if you like.
- `~\.claude\projects\c--Repos-agent-hub-spikes-ws-test\` holds the spike's test chats ("pong", counting).

## Known limitations / open questions

- Personal tool: no installer, no Marketplace publishing; the VSCodium server and Open VSX extension
  licences for public distribution are not reviewed. Naming: "MindStack Agent Hub" (Task 11).
- Depends on undocumented Claude extension internals (command args, registry files, the patch sites);
  a bump of the extension pin may need `scripts/patches.mjs` re-fitted (the build then fails by itself).
- Memory: one editor window plus ≈250 MB per running chat.
- Two Claude processes can still write one session file if you resume a chat in VS Code while the hub
  shows it ("Open Folder in VS Code" closes nothing); the hub warns once (D17).
- A chat that is open in VS Code is detected from the registry: after a hub crash the orphaned server's `claude.exe`
  processes (entrypoint `claude-vscode`, no longer under the new server) can be reported as "open in VS Code" until they
  exit; the orphaned server `node.exe` stays and can be ended by hand.
- Smoke run done (2026-12-05, `docs/verification-2026-12.md`): everything passed except owner-only dictation and
  clipboard (6, 7) and the skipped 16, 17. Not verified in the real app: Ctrl+K W/U after the keybindings seed (check 10),
  the Close busy confirm, `sdk-cli` chats, real AltGr typing, the owner's own dictation.
