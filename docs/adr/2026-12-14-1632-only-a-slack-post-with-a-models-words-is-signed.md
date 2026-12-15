# Only a Slack post with a model's words is signed

The owner, verbatim: "- written by Claude Opus :claude_kickflip: is not relevant for mechanical messages like PR
digests, only for messages that include actual LLM generated text".

- **Unsigned: what code alone writes.** A reviewer's digest (header and replies) and a PR's link, whether the board
  owes it or `slack link` queues it. Reactions are not messages and never had a signature.
- **Signed: what carries a model's words.** The orchestrator's replies on a Slack-filed task, `slack answer`,
  `slack say` and the router's answer.
- **Signed by default.** A send code alone wrote carries `signed: false`; `slackOwed` (`hub/slack-out.mjs`) signs the
  rest and takes the mark off, so the connector never sees it. A new sender that says nothing is signed.
- **Ours without a signature.** The poll notes each posted message's ts
  ([One hub-wide record of our own posts](2026-12-14-1406-one-hub-wide-record-of-our-own-posts.md)), so an unsigned
  digest or link naming kickflip in the owner's DM is not filed as an ask. The record drops an entry after 30 days,
  and nothing reads that far back: DM intake reads past its newest match, and a day thread is heard for 7 days.

This narrows [Every Slack message ends with a sign-off line](2026-11-12-0400-every-slack-message-ends-with-a-sign-off-line.md).
