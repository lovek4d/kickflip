# Linear and Slack start off, and only an enabled one that isn't ready shows, in orange

lovek4d/kickflip#1866. The owner: "Linear and slack should be off by default, showing not configured in gray. not ready should always be orange (including the banners on the board) and only after enabling the feature."

A new hub called Claude's Slack connector every minute whether or not its owner uses Slack, and drew a red line on every board once it had failed for 10 minutes. A hub with no Linear key read "not ready" in orange, as if something were wrong.

- **Off until turned on.** Linear's and Slack's Integrations rows start grey, "not configured", with **Set up**, which opens the settings box; once on, the button is **Configure**. Linear is on while a key is saved, so saving one turns it on and Remove turns it off. Slack is on by `slack.json`'s `on`, which **Turn on Slack** and **Turn off** set, one button in one place at the end of the row in Hub › Slack.
- **Slack off is silent.** The hub makes no connector call, so it reads and posts nothing, and no board draws a Slack line. The reactions and signature show only while Slack is on.
- **Just turned on reads "checking", in grey**, until the connector first answers or fails. Turning Slack on forgets how earlier calls went and calls at once.
- **On and not working reads "not ready", in orange, whatever the reason**, a refused Linear key included: on the Integrations row, in the settings box and on Slack's line at the top of every board, which still waits for 10 minutes of failing. That line comes after the red ones. The other lines stay red, and so does GitHub's "rate limited".
- **What needs Slack says it is off and where to turn it on**: "Slack is off (turn it on in Hub › Integrations)", from `hub/slack.mjs` `SLACK_OFF`. That covers the digest time, the reviewer search, a board's Slack link, `slack say`, `post`, `answer` and `link`, a reply to a Slack message, and Send on a recommended reply. A command refuses rather than queue words nobody will see posted.
- **An update turns nothing off that worked.** While `on` is unset, Slack is on if its connector has ever answered (`slack-call.json`'s `answered_at`). A saved Linear key needs nothing.
- **What was queued waits.** Turning Slack off drops no owed send, and turning it on again reads and posts from where it stopped. A call already running when Slack is turned off finishes.

This replaces [A refused integration token reads red](2026-11-15-0745-a-refused-integration-token-reads-red.md) and amends [A red line per hub fault tops every board](2026-12-21-1453-a-red-line-per-hub-fault-tops-every-board.md) and [Linear and Slack keys open in modals from their Integrations rows](2026-11-09-2230-linear-and-slack-keys-open-in-modals-from-their-integrations-rows.md).
