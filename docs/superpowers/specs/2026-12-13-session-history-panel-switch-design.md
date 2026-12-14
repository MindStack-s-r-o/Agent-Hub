# Session history in the chat, with the hub following panel switches

Facts about the Claude extension below were read from the pinned, patched 2.1.345 bundle
(`vendor/extensions/anthropic.claude-code-2.1.345-win32-x64`, minified; anchors quoted, offsets omitted) by a recon pass
with adversarial checks and a second-opinion review. None of it was run in the app; the manual checks at the end confirm it.

Marked **(owner)**: decided by the owner. Marked **(call)**: a call made while writing this, open to correction.

## Why

The owner wants to resume claude.ai cloud sessions (Claude Code on the web) inside the hub. The extension does this
only from its **Session history** list (Cloud tab): `/teleport` does not exist in the chat panel, and the hub hides the
history button (D24). Showing the button again is the way in **(owner)**. Picking a session there switches the panel to
another chat, which the hub today does not notice, so the hub must follow it without breaking anything **(owner)**.

## Goals

- The chat's **Session history** button is visible again; its Cloud tab resumes a cloud session into the chat's panel,
  and its Local tab switches the panel to another chat of the same folder (call: both tabs, see Approaches).
- When a panel switches from chat A to chat B, the hub follows within a second: B is in the list (added if new), B is the
  chat on screen, and B's terminal (not A's) is the one the panel shows.
- One live chat per panel **(owner: approach A)**: A's `claude.exe` ends once A has nothing in progress.
- Stop, Archive, Detach, file links, attention marks, Quit/Reload warnings and restore stay correct across a switch.
- `/clear`, New session and the terminal hand-over that `/clear` already does keep working unchanged.

## Non-goals

- `/teleport` or `/resume` in the chat's slash menu (call: `/resume` stays dropped; the button is the one way in).
- The "New session" button in the chat: stays hidden (D24).
- A hub-side cloud session browser.
- Several live chats per panel (approach B).

## Anti-goals

- Stopping one chat kills another without asking (today's Stop disposes the whole panel).
- The hub shows A as on screen (highlight, terminal, file links, attention) while the panel shows B.
- A chat left in a panel keeps running unseen with no row and no way to stop it from the hub.
- Asking the user about a chat they just left on purpose (call, from the review).

## What the extension does today (recon)

- A history pick switches the **same panel** (webview: `W=…else e.activeSession.value=me`). The new chat starts its own
  process (`launch_claude` with `resume`, new pid). The chat left behind keeps its channel and process in the panel's
  background; the webview ends it only when it is an unused blank chat (`endUnusedProcess`).
- Cloud pick (`O` → `fetchTeleportData` → `finalizeTeleport`): the host saves a copy under a **new local id** in the panel
  folder's project dir (`saveSession`, every line `cwd:this.projectRoot`, `remoteSourced:!0`, no `entrypoint`), then the
  panel shows that copy. The copy may instead be an existing one (`existingCopyId`, `openExistingLocalSession`). A
  cancelled teleport can still leave a copy on disk. A cloud session whose repo differs from the folder's `origin`
  shows a "Different repository" dialog (Open folder / Continue here / Cancel); the Cloud tab shows only with a
  claude.ai login (`authMethod==="claudeai"`).
- Picking a chat already shown in another panel sends `open_in_editor` with its id, which the hub stubs to a no-op, so
  nothing happens.
- The host's `setupPanel` report callback (`onSessionStateChanged`) gets every `update_session_state`: a non-farewell
  report re-keys `sessionPanels` to the new id (`x0`, then `this.panelLastReportedSession.set(e,y);`), and the chat that
  left sends a farewell, with `panelNoLongerHosts` when the new chat has no id yet (that branch deletes
  `panelLastReportedSession` for the panel). Reports repeat on every state or title change.
- Disposing a panel ends every channel in it (`retireComms` → `shutdown`).
- The panel's folder (`this.cwd`, from the hub's folder hook in `setupPanel`) never changes after creation.

## What breaks in the hub today if the button is simply shown

- `showing` (`src/main/hub.ts`) stays A; the sidebar, `openTerminal`, `rememberPanel`, file links (`linkWorktree` falls
  back to `showing`), attention (`track()` treats A as viewed) and restore (`lastShown`) follow A.
- B is adopted by capture as a quiet `created` row (new hub pid, unknown id) but is never put on screen; `cleared()`
  does not fire (it needs the same pid).
- Stop of A: `__agentHubPanel(A)` is undefined after the re-key, the helper's fallback re-opens A (the extension flips
  the panel back), then disposes the panel, ending B too. Stop of B disposes the panel and kills a busy A without asking.
- `OPEN_FILE_SID` gives no id while the panel holds two channels.
- Both A and B stay `open`, so a restart reopens both, in two panels.

## Approaches

- **A. Panel hook, one live chat per panel (picked by the owner).** A patch reports "this panel now shows B, it left A,
  A is alive or not" to the hub; the hub moves the screen to B; A's process ends when A is idle. Every hub rule keeps
  assuming one panel = one chat.
- B. Panel hook, several live chats per panel. The hub would need a panel → chats model; Stop, terminals, attention and
  restore all reworked. Rejected: much larger for the gain of a chat working on unseen.
- C. No patch, infer the switch from the process registry. Rejected: a new hub process in the same folder looks the
  same as a New session and names no panel.

Scope, decided as calls after the owner picked A: both history tabs (with the hook a local pick is as safe as a cloud
one); a chat that finishes a turn after being left is ended then, not at once and not after a question.

## Design

### 1. Extension patches (`scripts/patches.mjs`)

Each patch anchors on text that must occur exactly once, as today; the build fails when one does not fit.

1. **Show the button.** Drop `button[aria-label="Session history"]` from `CHAT_SELECTORS`. Keep "New session" hidden and
   `slash-resume` dropped.
2. **Panel-session hook (host).** In `setupPanel`'s report callback, keep the hook's **own** per-panel "last chat" (a
   `WeakMap<panel, id>`), updated on both branches, so the `panelNoLongerHosts` branch does not lose the left id
   (review objection 5). On a non-farewell report whose id differs from the panel's last, call
   `globalThis.__agentHubPanelSession?.(newId, leftId, leftAlive)` once, where `leftAlive` is whether the panel's comms
   still holds a channel on `leftId` (`hasChannelOnSession`). The first report of a new panel has `leftId` undefined.
   A cloud pick reports only the local copy (after `finalizeTeleport`), so `newId` is always a local id.
3. **End a left chat when idle (webview).** When the active session changes, a session that is not active and still has
   a channel is ended through the webview's own end path (`endIdleProcess(()=>activeSession!==k)` or the equivalent
   that sends `close_channel`, so the webview's session object stays consistent: review objection 2). `endIdleProcess`
   exists in 2.1.345 (only caller today: `archiveSession`) and already checks `holdsWorkInProcess`, `isProcessIdle`, an
   empty prompt box and that the session is not active; the patch adds the call and its re-check. If it is working
   or waiting (on a turn, a permission prompt or a question), it is ended when that ends, still only if it is not
   active by then. A left chat with a non-empty prompt box is left alone (call: never discard a draft). Switching back
   to the chat cancels its end.
4. **End one chat in a panel (host).** `globalThis.__agentHubEndChat(sessionId)`: finds the comms holding a channel on
   that id and ends it the same way the webview would (closing it with the page told, review objection 2); answers
   `ended`, `none` (no panel holds it) or `current` (refused: that id is the panel's current chat, so a race with the
   user switching back cannot kill the chat on screen). A second global, `__agentHubHeldElsewhere(id)`, tells the
   helper when the extension refused to switch a panel back and opened a "held elsewhere" panel instead.
5. **Chat open in another panel.** `open_in_editor` with a session id (after `resolveTeleportedCopy`) calls
   `globalThis.__agentHubOpenChat?.(id)` instead of doing nothing; the request without an id keeps its current path.
6. **Folder dialogs.** Stub `open_folder` and `open_folder_in_new_window` (the "Different repository" dialog's Open
   folder): reply as if the user cancelled. The editor view's guard already blocks the navigation; this removes the
   folder picker that does nothing.
7. **File links.** `OPEN_FILE_SID` names the panel's current chat (the hook's per-panel last id) instead of "the only
   channel", so links clicked in B are B's even while A is still ending.

### 2. Helper (`helper/src`)

- `__agentHubPanelSession` → new `HelperToHub` message `panelSession { sessionId, left?, leftAlive }`.
- `__agentHubOpenChat` → new message `openChat { sessionId }`.
- New command `endChat { sessionId }` → `__agentHubEndChat`; answers `ended`, `current` or `none`.
- The `open` command answers `{ held }`: true when the extension opened a "held elsewhere" panel.
- The hub validates every field at the boundary (`isUuid`, booleans), as for `openFile`.

### 3. Hub (`src/main`)

`panelSession { sessionId: B, left: A, leftAlive }`:

- **No `left`** (a new panel) or **`leftAlive` false** (`/clear`, a blank chat the webview ended): A is not marked
  left. Capture keeps binding New session rows (`matchNewChats` → `promote`) and handing `/clear`'s terminal over
  (`cleared()`), exactly as today (review objection 1). The hook never adds a chat itself. The screen still follows
  when the panel on screen moved (plan review): A on screen, or a pending row on screen, or the chat New session just
  bound on screen. This covers "Clear session" (a new process, so `cleared()` does not see it) and a history pick
  straight after New session.
- **`leftAlive` true** (a history pick or teleport; A still runs in the panel):
  - Record A as **left** (in memory): `track()` treats A like `stopping` (no attention when it ends) and keeps its
    `open` false, so restore and Reload do not reopen it in a panel of its own.
  - If A was on screen, B goes on screen: if B is already in the list, `setShowing(B)` and `showTerminalFor(B)` at once
    (as `selectSession` does, unarchiving an archived B); otherwise remember "show B when it arrives" and apply it in
    the capture that adopts B, only if the screen has not moved since. A detached B is un-detached so capture can adopt
    it (the user opened it on purpose).
  - A's terminal stays A's (one terminal per chat); the panel shows B's, or none.
- **A comes back** (`panelSession { B: A, left: B }`): A is no longer left; B becomes left if alive.
- A left chat is forgotten as left once its registry entry is gone.

Which hook reports the hub acts on (call, from the builder check):

- Only those whose `left` is a chat the hub holds, or that arrive while the hub shows a pending row (below). Any other
  report (a stray panel, a chat the hub never held) is ignored; capture adopts B as it would anyway.
- **Pending row, then a history pick** (the user opens New session and goes straight to history): the blank chat has
  no id, so the report has no `left`. An unknown B binds the pending row through capture as today (same folder, hub
  pid). A **known** B never would: when the hub shows a pending row and a report names a known B that the hub did not
  open itself (its own `open` calls are remembered for the duration of the call), drop the pending row and show B.
- **`/clear` precedence:** if `leftAlive` reads true for a `/clear` (the old channel not yet torn down), capture still
  sees the same pid with the new id and runs `cleared()`, which wins: it moves the screen, `panelHidden` and the
  terminal as today, and clears A's left mark. The same pid in the registry always means `/clear`. `cleared()` also
  carries the left chain: a chat left by the old id is now left by the new one, so Stop still names it.
- **"Show B when it arrives"** is keyed by B's id, so it cannot fire for another chat. It is dropped when the user
  selects any chat, and after `PENDING_TTL_MS` (a cancelled teleport whose B never starts).

A left chat's row (call): shows its real state (Working while it finishes its turn, Idle briefly), never gets a
"Needs you" mark from ending, then reads Stopped. The left set lives in memory beside `stopping`; `track()` skips
setting `open` for left chats (keeps it false, like `restoring` keeps it), and the attention rule skips them.

**Selecting a left chat from the hub's list** (call): `selectSession(A)` opens A as today. The extension's own
`createPanel` finds the panel that left A (`panelThatLeftSession`) and switches it back to A instead of opening a
second panel, and the hook then reports `(A, B)`. When the extension refuses to switch back (old look with B working:
`panelMaySwitchTo`), it opens a panel that shows "held elsewhere" rather than a second process; the helper's `open`
answers `held`, and the hub closes that extra panel and leaves the selection on B with the notice "That chat is still
finishing its turn in its panel. Select it again when it is done." Manual check 8 settles which look applies.

`openChat { sessionId }`: if the hub holds that chat, select it (`selectSession`); otherwise ignore.

Stop, Archive and Detach (review objection 4):

- Of a **left** chat: `endChat` replaces only the panel close; the existing busy confirm applies, its terminal still
  ends; the panel and the chat on screen are untouched. If `endChat` answers `current` (the user switched back
  meanwhile), fall back to today's path.
- Of the chat on screen while its panel still holds a left chat: the panel is disposed as today, which ends both; the
  confirm also names the left chat when it is working, appended to the chat or terminal wording when those are busy
  too.

Quit and Reload: `busySessions` already lists every busy hub process; a left chat is counted like any other.

### 4. Docs

- New decision **D46** (D43–D45 are reserved by the Codex spec), amending D24: the Session history button is shown, the
  hub follows panel switches with one live chat per panel. Update D24's list.
- `docs/lockdown.md` section 6: the history-button row; new rows for the `open_folder` stubs and the `open_in_editor`
  change.
- `docs/verification.md`: reword check 10 (history button now present); add the manual checks below.
- `docs/overview.md` "Not a history browser": still true for the hub's list; mention the chat's own history list.

### 5. Tests

- `test/scripts/patches.test.ts` and its fixture: each new anchor fits exactly once and is idempotent; the history
  selector is no longer in `CHAT_SELECTORS`; the hook calls the global once per change (not on repeated reports, and
  across the `panelNoLongerHosts` branch).
- `test/main/hub.test.ts` (fixtures `registry`, `hubPids`, `run()`, `conn()`, `sent()`, `onScreen()`):
  - `/clear` unchanged: hook `(B, A, leftAlive:false)` before and after the registry shows the same pid with B →
    `restartTerminal` still sent.
  - New session unchanged: hook `(B, undefined)` → the pending row still binds and is shown.
  - Switch to a new B: hook before capture adopts B and after → B on screen once adopted, A no attention, A not open.
  - Switch to a known, an archived and a detached B.
  - Switch back to A; A's end.
  - Pending row on screen, then a report naming a known B: pending row dropped, B shown. A report whose `left` the hub
    does not hold: ignored.
  - `/clear` with `leftAlive` true: `cleared()` still hands the terminal over and A is no longer left.
  - "Show B when it arrives" expires and does not fire for another chat.
  - Stop of a left chat sends `endChat`, not `close`; Stop of the chat on screen with a busy left chat names both.
  - `openChat` selects a held chat and ignores an unknown one.
- Each new assertion is seen failing once against the unchanged code.

## Manual checks (`docs/verification.md`)

1. In a hub chat whose folder is a clone of the cloud session's repo: Session history → Cloud → pick a session. The
   panel shows the copy; the hub lists it, highlights it, its title is right; the previous chat's row turns Stopped
   once idle; no second panel after Reload Editor or a hub restart.
2. Same with a local pick, then switch back; then Stop each chat in turn: only that chat ends.
3. Leave a chat while it is working: it finishes its turn and then ends; no "Needs you" mark on it.
4. Pick a chat open in another hub panel: the hub selects it.
5. Opening the Cloud tab adds no row (compare `~\.claude\sessions` before and after: the cloud reader processes must
   not appear as chats; if they do, filter them in capture).
6. "Different repository" → Open folder does nothing visible; Continue here works.
7. `/clear` and "Clear session" still hand the terminal over; New session still binds.
8. Which look the hub's panels run (`data-look` on the panel body): the extension's switch-back rules differ by look.

## Left to the builder

- Exact anchors and minified names for patches 2–7, checked against the bundle, and how patch 3 re-checks a left chat
  when its turn ends.
- The message and command names, and where the "show B when it arrives" state lives in `hub.ts`.
- Whether "Clear session" (`createSession`) and typed `/clear` reach the hook with `leftAlive` false; test both.

## Calls made while writing this (open to correction)

- Both history tabs; `/resume` stays dropped; New session stays hidden.
- A left chat that is working is ended when its turn ends; no question; a draft in its prompt box keeps it alive.
- A detached chat picked from history is brought back into the hub.
- Stopping the chat on screen also ends a left chat in the same panel, with a confirm when that one is working.
- The hub acts only on reports about chats it holds (or its pending row); `/clear`'s `cleared()` wins over the hook.
- A left chat's row shows its real state, with no "Needs you" from ending.
- Selecting a left chat in the hub's list switches its panel back; if the extension refuses, the hub keeps B on screen
  and says A is finishing.
