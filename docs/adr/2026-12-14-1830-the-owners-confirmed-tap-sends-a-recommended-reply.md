# The owner's confirmed tap sends a recommended reply

Superseded in its Retry and in what a post with no answer leaves by [A change sent again runs once and never undoes a newer one](2026-12-26-1400-a-change-sent-again-runs-once-and-never-undoes-a-newer-one.md): a send goes again by itself where it can't post twice, and the footer always asks before it sends.

[A message that wants the owner's answer gets a private recommended reply](2026-12-08-2330-a-message-that-wants-the-owners-answer-gets-a-private-recommended-reply.md)
drew the orchestrator's recommended reply with Copy and Open message, and the board posted it nowhere: the owner
copied it to the message by hand. The owner (12/14): "drop the copy and open message on the suggested replies for an
external message (e.g. gh reply). the footer should instead offer sending: '5:55 pm · Private · send external message
<up right arrow>'".

- **The footer sends it.** Copy and Open message are gone. The reply's footer reads "<time> · Private · send external
  message ↗" (`board/public/ui-threads.js`). The tap opens the page's confirm (`dialogs.js`): "Send to
  <GitHub|Slack|Linear>", whose message it answers, and the words, which can't be edited here; Cancel or Send.
- **It goes as the owner's words, unsigned.** The owner read and confirmed them as their own reply, so the model-words
  signature ([Only a Slack post with a model's words is signed](2026-12-14-1632-only-a-slack-post-with-a-models-words-is-signed.md))
  doesn't apply.
- **Each place's existing writer, noted as ours.** `board/recommend.mjs` `sendRecommend`, from the page's
  `recommend-send`, an owner-only event that records no event: GitHub through the PR comment API
  (`hub/pr-report.mjs` `postToPR`), in the message's inline thread or on the PR's conversation, carrying only the
  `<!-- claude-bridge -->` marker; Linear through the client's `postComment`, which notes it; Slack through the hub's
  send queue (`hub/slack-queue.mjs`), whose poll posts it within the minute and notes it. So no poll hears it back as
  the owner's ([One hub-wide record of our own posts](2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)). Each
  goes through the one seam for a task's posts
  ([Every outgoing post of a task goes through one seam](2026-12-09-0855-every-outgoing-post-of-a-task-goes-through-one-seam.md)),
  so a failure is a red line until a later send goes. `pr comment` and `pr reply` still refuse a comment that names no
  kickflip: this is the owner's send, not the orchestrator's.
- **Its state is stored on the recommendation.** `sent: {at, url}`, or `failed` with why, and `sending` only for a
  Slack one while the hub's queue holds it, since the queue's record or drop always settles it. A GitHub or Linear post
  is in flight only in the board server's memory, which refuses a second Send while it awaits; a server that dies
  mid-post leaves the reply open, to Send again, rather than stuck reading sending with no Retry or Don't send. The page
  reads sending… from the tap until the board answers. The line's footer reads it each build (`board/recommend-state.mjs`):
  "Private · sending…", "Sent to <place> ↗" linking the post ("Private" drops), or "Private · not sent · Retry", whose
  Retry sends the same words without the confirm again. A sent recommendation is off the card's Action needed and Next,
  and the owner's later message there leaves it, so its line keeps reading Sent. One cleared, dismissed or
  replaced reads "Private · not posted" and sends no more.
- **The footer turns it down too.** The owner (12/16): "In the footer: send external message ↗ · Don't send". While the
  reply is open, or after a failed send, the footer's last part is "Don't send", which posts `recommend-dismiss` with
  no confirm and waits until the board answers. It takes the place of the cross beside the card's Action needed, which
  is gone. A sending or sent reply offers no "Don't send".
- **The footer's words are shorter, and send is orange.** The owner (12/18): "Send external message on external
  message drafts should just show “send <up right arrow>” and it should be blue. “skip” for replacing don’t send". Then
  (12/18): "Actually make it orange instead of blue, to align with action needed/next of reply". The open footer reads
  "Private · send ↗ · skip", and after a failed send "Private · not sent · Retry · skip". "send ↗", its arrow too, takes
  the `--color-notice` orange of Action needed and Next's Reply (`.link-text.send-tap`, `board/public/style.css`):
  orange marks what the owner acts on now. "skip" and Retry keep the footer's grey. The taps, their confirm and their
  events are unchanged; where this record says "Don't send" or "send external message" above, the footer now reads skip
  and send ↗.
- **Left out.** Editing the words before sending.
