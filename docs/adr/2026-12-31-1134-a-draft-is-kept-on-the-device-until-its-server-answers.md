# A draft is kept on the device until its server answers

Superseded by [What you change goes straight into the device's copy](2026-12-31-2130-what-you-change-goes-straight-into-the-devices-copy.md): a draft's record stays on the device once its server has answered, and only its unsent mark goes. The one sender, its retries and its quiet stand. A refused change stays in its box on this device, and one for a board that is closed waits for it to open again.

lovek4d/kickflip#2251. Amends [composer drafts live on the server](2026-11-18-1200-composer-drafts-live-on-the-server.md)
(how a save is sent), [every choice is kept before it's confirmed](2026-12-26-0712-every-choice-is-kept-before-its-confirmed.md)
(what a page takes while a change is unanswered) and [every form keeps what you typed](2026-12-26-1900-every-form-keeps-what-you-typed.md)
(its own retry goes). Extends [a failed send retries by itself](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)
to drafts.

A reply's box, a form and a question each saved their drafts their own way, and each kept a failed save in the page
alone. With no signal, a reload lost what was typed. A message sent offline came back in its box, ready to be sent twice:
the save that emptied its draft failed once, and nothing tried it again.

## Decision

- **One sender for every draft** (`board/public/draft-sends.js`), which the three savers hand each change to.
- **A change is kept in the browser's storage as it is made**, before the pause in typing that sends it, and leaves once
  the server has answered for it. A page that opens draws what is kept there over the server's draft, before any answer.
- **An emptied box is a change like any other**: kept and sent as empty, with its time.
- **The shared retries try it**, each try with the time limit of any send, on a clock of its own, as the sender outlives
  every view. All go at once when the board or the network is back.
- **It is quiet**, as [a read mark is](2026-12-31-1113-a-read-mark-goes-by-the-shared-retries-and-one-rule-says-what-is-unread.md):
  no red line, no X, no banner, and it holds no other send. The words are in their box.
- **A draft's changes wait as one, merged by field**, the newest of each by the device's clock. So a late save undoes
  nothing newer, and a page takes another device's change to one field while its own change to another is unanswered.
- **A refused save is dropped**, its words staying in their box, as is one for a board that was removed. Neither could
  ever be taken.
- **A page that is being left sends every change in a request that outlives it**, beside a try that may not. Running a
  draft twice does no harm.
- **Tabs share the storage.** A write joins what another tab left, and an answer removes only the changes it answers.
- A secret is no draft, so none is ever kept here.

## Considered

- **`changes.send`**, the settings' sender. A second change to a setting replaces the first whole, where a draft's
  fields merge.
- **An entry in the board's outbox.** It draws a line, holds the task's later sends and belongs to one board, where a
  form can be the hub's.
