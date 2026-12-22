# A handed Slack task takes its thread with it

`handoff` of a sorted task files a new ask on the other board and leaves the first board's task open as a pointer. For a task a Slack request became, that ask showed as the orchestrator's, and the first board kept the thread, so the answer written on the other board never reached the person who asked.

The ask now carries the request: its words and a link to the notes, with its sender, permalink and thread, as [A moved Slack ask keeps its sender and thread](2026-12-22-1157-a-moved-slack-ask-keeps-its-sender-and-thread.md) does for a move. The words are the asker's rather than the task's title, since the new board draws them under the sender's name, and a reply posts only to a message naming kickflip. Being a person's ask, its card waits in New.

A moved ask's card is dropped, which stops the first board on its own. A pointer's card stays, so the first board records the handed ask (`data/slack-threads.json` `handed`, keyed on the ask, so a thread handed back is followed again). From then on it neither follows the thread, reacts in it, nor takes a new reply to it, and its unanswered messages there owe nothing. A reply written before the handoff still posts.

The new board reads on from where the first had, or from just before the oldest reply still unanswered, so what is owed is owed there and answered messages are not asked again. An answered message newer than the oldest unanswered one is copied too.

Only the request the task was filed from goes along. A Slack request folded into the task from another thread stays with the first board.
