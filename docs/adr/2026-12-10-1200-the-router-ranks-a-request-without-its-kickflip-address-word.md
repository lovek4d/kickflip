# The router ranks a request without its kickflip address word

The hub's router ranked a request's raw text, so "kickflip", the word that addresses the hub on Slack, a PR or
Linear, steered the request to boards whose open tasks mention kickflip.

Now Haiku ranks what the request asks past addressing the hub: hub/codeword.mjs `withoutKickflip` drops every
codeword, with its @ or !, a greeting before it (hey, hi, hello) and the punctuation after it. It is built from the
same `NAMED` pattern `namesKickflip` tests, so the codeword has one regex. A request that is then only a GitHub PR or
issue link (bare, in Slack's `<url|label>`, or after Slack intake's "Name: " label) ranks on its repo and title, read
with `gh api repos/<repo>/issues/<n>`, or on its repo alone when gh can't read it.

Only the ranking changes: the ask a board gets keeps the request's whole text.
