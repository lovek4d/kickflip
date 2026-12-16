# A blank line sets the signature apart

The owner asked for a blank line above the signature, so it isn't the line right under a post's words. It changes where the line of [the signature names the model in an italic line](2026-12-10-1519-the-signature-names-the-model-in-an-italic-line.md) sits; its words and emoji stay as they were.

- **One join.** `withSignature` (`hub/slack.mjs`) puts the words, trimmed at their end, a blank line, then the signature. Every signed Slack, GitHub and Linear post goes through it; on GitHub the hidden claude-bridge marker follows the signature, after its own blank line.
- **Readers unchanged.** The signature is still the post's last line (before GitHub's marker), where the refusals of `review post` and `pr comment` look. No reader tells our posts by it ([our posts are told by their recorded ids, never by the signature](2026-12-16-1519-our-posts-are-told-by-their-recorded-ids-never-by-the-signature.md)).
