# Manual verification, December 2026

Run `npm start` and go through each check. Record the result and a note.

1. New session in a scratch folder: VS Code trust prompt once, Claude trust prompt once, send a message,
   the reply streams, and the item appears with the AI title.

   Result: [ ] pass [ ] fail — notes:

2. The mic button is visible; Ctrl+D dictation of a Czech plus English sentence lands in the input.

   Result: [ ] pass [ ] fail — notes:

3. Copy a code block from a reply; paste it into the input (Ctrl+V) and into another app.

   Result: [ ] pass [ ] fail — notes:

4. Ask Claude to edit a file: the diff opens, and you can get back to the chat (tab bar `single`).

   Result: [ ] pass [ ] fail — notes:

5. A second chat in the same workspace keeps running while you look at the first; the busy dot is correct.

   Result: [ ] pass [ ] fail — notes:

6. Attach an existing chat (including one from the other org): it opens with history and sending works
   under the current login.

   Result: [ ] pass [ ] fail — notes:

7. Archive, Unarchive and Detach behave. Restart the hub: the list, archive flags and port are unchanged,
   and no restored Claude tabs reappear uninvited.

   Result: [ ] pass [ ] fail — notes:

8. Open in VS Code (first time installs the helper with consent): the chat opens in the right normal VS
   Code window and is closed in the hub. Select it again in the hub: it moves back.

   Result: [ ] pass [ ] fail — notes:

9. Quit while a chat is working: a warning appears. After quitting, no `code-tunnel.exe` or `claude.exe`
   from the hub remain.

   Result: [ ] pass [ ] fail — notes:

10. Task Manager: no VS Code agent host or `copilot-runtime.exe` under the hub's server.

    Result: [ ] pass [ ] fail — notes:
