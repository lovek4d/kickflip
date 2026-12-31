# Rules for threads, questions and prototypes

Amended by [a skill runs as a reader, and a report that fits a message shows in the thread](2026-12-25-0830-a-skill-runs-as-a-reader-and-a-report-that-fits-a-message-shows-in-the-thread.md): a reader's or a skill's report counts as a message, unread until seen, its one-line link included.

Amended by [a prototype's kit draws none of kickflip's screens](2026-12-31-1030-a-prototypes-kit-draws-none-of-kickflips-screens.md): the kit's screens and fake data are gone, and the Kit rule below lists what is left.

Amended by [a prototype's options are one page](2026-12-31-2340-a-prototypes-options-are-one-page.md): the kit also has `onOption`, and a prototype's listeners last while it is open.

These rules were written only in the glossary. Each was checked against the code and moved here as [a glossary entry says what the word means, and its rules are in decisions](2026-12-25-1600-a-glossary-entry-says-what-the-word-means.md) says, under the word it is about.

### Thread

- An open task shows its thread's newest 3 messages. When its oldest unread message is further back, it shows from that one instead, at most 10 messages. Unread is judged by the read mark as it was when the task opened.
- Builder, status and ask-link lines show among the messages they sit between and don't count toward the 3 or the 10 ([only written messages count toward a thread's last three](2026-11-12-1300-only-written-messages-count-toward-a-threads-last-three.md)).
- Messages that arrive while the task is open add below and hide none.
- "Show more · N previous messages" sits at the top. Each tap adds the 3 messages before, and the button goes when nothing older is left.
- What Show more opened stays through repaints and new messages while the task is open. Closing the task puts it back to 3.
- A message waiting on the orchestrator is not pinned: it shows only where the window reaches it. Only a waiting Run card draws above Show more ([a waiting Run card pins only when Show more would hide it](2026-12-04-2300-a-waiting-run-card-pins-only-when-show-more-would-hide-it.md)).

### Unread message

- These count as unread: the orchestrator's messages and replies, an agent's written answer, a GitHub comment, another board's answer, an outside session's message and the board's red fault lines.
- These never do: the owner's own lines, their submitted answers included, other people's Slack and Linear messages, a builder's summary, and every status, agent and ask-link line that is no fault.
- A task's new open questions count together as one more.
- "New" names an unread message only in the count's words, "N new messages". A New task is an ask nobody has sorted yet.

### Pending message

- When the orchestrator ends its turn with a message it took up still unanswered, the Stop hook's refusal names each one, with its board and task (`reasonsOf` in `hooks-plugin/hooks/watcher-stop.mjs`).

### Owner question

- An open question marked `urgent` has an orange bar in the questions sheet. It shows in the list with the others, not alone.
- Closing a task resolves each of its questions that has an answer, noting "Closed with the task". A close by the orchestrator, a land or a split is refused while a question has no answer yet, naming it. The owner's Done resolves the unanswered ones too, and so does the board's own close of a task no build has started, once its ticket is closed upstream.

### Topic

- A task's questions use the topic `item:<file>/<id>`. A Done task's topic with no open question reads resolved, even while one of its questions is only answered. The reply owed to a set of answers is a wait of its own and stays ([every answer submission waits on the orchestrator's reply under it](2026-12-04-2000-every-answer-submission-waits-on-the-orchestrators-reply-under-it.md)).

### Kit

- An option gets the kit as the second argument of `render(stage, kit)`, from `board/public/prototype-kit.js`: `kit.toast` shows the page's toast, `kit.on` adds a listener that ends when another option shows, and `kit.esc` escapes HTML.
