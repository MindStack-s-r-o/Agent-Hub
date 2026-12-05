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
- All of V1–V8 (Agents-window look).
- Resuming `sdk-py` and `sdk-cli` chats (D23). Attach hides `sdk-cli` chats until one is verified.

## Undecided

- Should the hub delete the stale `~\.claude\ide\*.lock` files that the forced server stop leaves behind (D26)? That would
  break D10 (never write to `~\.claude`), so for now they stay.
- The licence review for redistributing the VSCodium server and the Open VSX extension (D2). This only matters once the hub
  is shared beyond personal use.

## Planned features

- [A terminal in the chat's folder](chat-terminal.md)
