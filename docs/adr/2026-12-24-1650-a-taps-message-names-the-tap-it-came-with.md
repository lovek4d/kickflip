# A tap's message names the tap it came with

The owner on lovek4d/kickflip#2011 (12/24): "seeing a duplicate message sending and waiting when clicking done with text in the box".

[Every button under a thread box sends its text](2026-12-17-2330-every-button-under-a-thread-box-sends-its-text.md): a Block, Unblock, Done, Reopen or Cancel with words in the box is one send, which the board records as two things, the owner's message and then the tap's own line. The page drops its copy of a send once the thread holds a line with its `sendId`, and only the tap's line carries that. Until it arrived, about 10 seconds on one Done, the stored message read waiting… beside the page's own copy reading sending….

- **The message carries `saidWith`**, the `sendId` of its tap (`tap-say.mjs` `say`), and the thread passes it to the page (`requests.mjs` `sendOf`).
- **The page draws the rest of the tap.** While the thread holds that message, the pending tap is drawn without its words (`app-threads.js` `unsaid`): the message once, and "Marked done · sending…" below it, with its Retry and X if it fails. X then drops only the tap, and puts no text back in the box.
- **A tap sent again says its words once.** `say` records nothing when the board holds that tap's message already, so a Done that failed after its words were stored can be retried.

Considered: giving the message the tap's `sendId`. The board reads a `sendId` it holds as the whole send recorded (`server.mjs` `recordedSend`), so a retry of a half-recorded Done would answer as recorded and the task would never close.
