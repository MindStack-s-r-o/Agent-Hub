# Codex home fixture

A small `CODEX_HOME` for the Codex read path (`src/main/codexRollout.ts`, `src/main/codexIndex.ts`). It has the real
directory layout: `sessions/YYYY/MM/DD/rollout-*.jsonl`, `archived_sessions/` and `session_index.jsonl`.

## How it was made

On 2026-12-13, the real Codex CLI 0.177.4 generated these files. That is the version bundled in the `openai.chatgpt`
26.51209.41427 extension. The Linux x64 build from the npm package `@openai/codex@0.177.4-linux-x64` was used, unpacked
with no install scripts run. It ran against a local mock of the Responses API, so no OpenAI account and no real model
were used, and the replies are canned ("Mock reply #N …"). The approval policy was `never`. `TZ=Asia/Tokyo` was set so
that local time and UTC are easy to tell apart.

The VS Code chats were made through `codex app-server`, launched the way the extension launches it:
`CODEX_INTERNAL_ORIGINATOR_OVERRIDE=codex_vscode` and `clientInfo {name: "VS Code", title: "Codex Extension"}`. That is
why their source is `vscode` and their originator is `codex_vscode`. The exec chat was made with `codex exec`.

| File | Chat |
|---|---|
| `sessions/2026/12/13/rollout-2026-12-13T21-37-51-01a26f68-d6ba-….jsonl` | `codex exec`, one turn: source `exec`, originator `codex_exec` |
| `sessions/2026/12/13/rollout-2026-12-13T21-37-59-01a26f68-f584-….jsonl` | Two turns, then named with `thread/name/set`, then resumed in a new app-server for a third turn |
| `sessions/2026/12/13/rollout-2026-12-13T21-38-03-01a26f69-0454-….jsonl` | Interrupted with `turn/interrupt`: it ends with `turn_aborted` |
| `sessions/2026/12/13/rollout-2026-12-13T21-38-03-01a26f69-06f4-….jsonl` | An HTTP 500, then `response.failed` (both `task_complete` with an `error`), then a normal turn |
| `sessions/2026/12/13/rollout-2026-12-13T21-38-35-01a26f69-8224-….jsonl` | App-server killed mid-turn: the turn has no closing record |
| `archived_sessions/rollout-2026-12-13T21-38-04-01a26f69-0834-….jsonl` | One turn, then `thread/archive` (Codex moved the file here) |
| `session_index.jsonl` | Written by `thread/name/set`. It holds only explicitly named threads (here, from the CLI run; the extension also sets its generated titles this way) |

The filename time (`21-37-59`) is the local time of `thread/start` (UTC+9). Every record's `timestamp` is UTC with a
`Z`. The two differ by nine hours on purpose.

## What was changed

Only machine-specific absolute paths, replaced consistently:

- the chat folders: `…/codex-work/demo` became `C:\Repos\demo` and `…/codex-work/other` became `C:\Repos\other`, also
  inside `<environment_context>` text and in `file://` URIs (`file:///C:/Repos/demo`);
- the generated home's skills root became `C:\Users\dev\.codex\skills\.system`.

Ids, timestamps, ordinals, record order and record shapes are as Codex wrote them. Nothing personal was in the files.
These were Linux runs, so the shell commands Codex ran are still `/bin/bash -lc …`.

Left out to keep the fixture small: the run's shell tool-call chat. Left out because the hub never reads them:
`config.toml`, the SQLite databases, the writer locks and every other file Codex keeps in its home. Codex produced no
`.jsonl.zst`, so the tests compress one on the fly.
