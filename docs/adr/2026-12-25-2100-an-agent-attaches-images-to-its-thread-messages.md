# An agent attaches images to its thread messages

lovek4d/kickflip#2079. The owner could attach images to a message and an agent could not, so showing one picture took a whole HTML page.

- **`reply` and `thread` take `--image <path>`, repeatable.** Any agent that may write a thread line has it. The words are still required. `visual add` stays for what needs a page.
- **Stored as the owner's files are.** Each goes through `saveUpload` ([attachments stay on the Mac](2026-10-29-1639-attachments-stay-on-the-mac.md)), and the line or reply keeps `files` in the same shape, drawn by the same `attachments`.
- **Images only, by their bytes.** PNG, JPEG, GIF, WebP, AVIF and HEIC, whatever the file is named. SVG is left out: it is a document that can script, and a page already covers it.
- **A refusal leaves nothing.** Every image is read and checked as the command starts, and stored only after everything else that can refuse the message.
- **A reply's images sit beside its file**, listed in `data/replies/<reply file>.files`. The reply's file stays the words alone, which is what a ticket or Slack gets.
- **They stay on the board.** Slack, GitHub and Linear get the text without its images.
