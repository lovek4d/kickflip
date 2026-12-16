# Our posts are told by their recorded ids, never by the signature

[One hub-wide record of our own posts](2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md) kept a Slack fallback:
a message whose ts was never noted was still ours when it was the owner's and its last line was a signature
(`isSignedOff`). That read meaning out of a post's text, which
[Workflow logic reads stored fields, never free text](2026-12-15-1538-workflow-logic-reads-stored-fields-never-free-text.md)
rules out, and it decided for any post whose ts went unrecorded, not only old ones.

## Decision

- **Slack goes by the noted ts alone.** `isOurs` drops the fallback; `isSignedOff`, its list of past sign-off emoji
  (`slack.json` `sign_off_past`) and the `claude_kickflip` allowance go with it. The signature is words for people and
  decides nothing. A message we posted with no noted ts reads as the owner's, a bug to fix where the post is noted.
- **The ts is noted first.** The poll's `recordSends` notes each posted message's ts in its own step, before the send's
  record, so a record that throws still leaves the message known as ours. Before, both sat in one `try` and a throwing
  record skipped the note, a gap the fallback used to cover.
- **GitHub keeps `CLAUDE_MARK`.** The board writes the marker itself and it is there the moment the post is, so it
  has no race; noting ids would bring back the race the Linear record closed by noting before it posts.
- **The double-signature refusals stay.** `review post` (`board/asks.mjs`) and `pr comment` (`board/pr-comments.mjs`)
  refuse words that already end with the signature, since the board adds it. They check what an agent hands in and
  decide nothing about who wrote a post read back.
- **A re-handed Slack send is still looked for by its text.** A send handed again carries `since` only because a call
  lost its answer, and then the poll never learned the message's ts, so there is no recorded id to find it by. The
  connector's text match from
  [A Slack send handed again is looked for before it posts](2026-12-10-1215-a-slack-send-handed-again-is-looked-for-before-it-posts.md)
  stays the guard against a double post there.

Gaps that stay:

- A Slack message the hub posted before it began noting ts now reads as the owner's if a reader meets it again, such
  as a reply copied from a Slack-filed task's thread. Readers read after a mark, so only a post newer than that mark
  and older than the record can be met.

Amends [One hub-wide record of our own posts](2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md) and
[A blank line sets the signature apart](2026-12-16-1100-a-blank-line-sets-the-signature-apart.md).
