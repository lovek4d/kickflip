# A drafted text box holds 20,000 characters

A browser refuses a keepalive request whose body is over 64 KB, and the save a draft sends as the page hides is one, so a
draft longer than that was lost on a reload. The New task box allowed 100,000 characters. The owner chose to cap the
boxes so a draft always fits (#1445): "I think 20k char should be plenty for any text box here. Any larger contents pasted
in can paste as an attached txt document, separate task."

- Every drafted text box holds at most 20,000 characters: New task, a thread reply, a question's note and the prototype
  viewer's note. `POST api/drafts` refuses a longer text, on a board and on the hub. At three bytes a character, the most
  UTF-8 takes for one, a full box stays under 64 KB with the draft's other fields.
- The cap, the pause before a save, the save request and the saves as the page hides are one module,
  `board/public/draft-box.js`, which the server's draft route imports for the cap (owner, #1445: "Keep it dry").
- Typing and pasting stop at the cap (`maxlength`, and the Paste chip, which sets the text itself). A box the page fills
  past it, with an unsent message put back before what is typed there or a draft saved before the cap, keeps the whole
  text, so no words are dropped from the screen; its draft saves the first 20,000 characters.

Considered, not taken: keeping an over-limit draft in the browser's local storage at page hide, and sending it as an
ordinary request instead.

The 64 KB is shared by every keepalive request in flight, so several nearly full boxes in a three-byte script hiding at
once can still pass it together.
