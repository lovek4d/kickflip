# A moved Slack ask keeps its sender and thread

An ask filed from Slack carries its sender, permalink and thread in `routed {via: 'slack', by, link, slack}`, and every Slack behaviour reads them there: who the thread shows wrote it, the reply that posts into the thread, the later replies copied onto the task and the status reaction. `ask move` (and `handoff` of a New ask) copies them to the ask on the new board, as passing a routed ask on already does. Without them the new board read the ask as the owner's own words and had no thread to answer in.

No pointer is stored for the thread. Each board follows the threads of its own asks that still have a card, and the move drops the first board's card, so the first board stops following and replying as the new one starts.

The new board has read nothing in the thread, so it copies every reply since the `@kickflip` message, including any the first board had copied onto the card the move dropped.
