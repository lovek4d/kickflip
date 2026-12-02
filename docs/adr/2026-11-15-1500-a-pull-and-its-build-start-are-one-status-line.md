# A pull and its build start are one status line

The pull wrote "Pulled in: an implementer slot was free." and the build start it launched then wrote "Moved to In Progress: a build started": one event, two lines in an append-only thread.

The pull's line is now the move, "Moved to In Progress: slot available" (hub-lines.mjs `pulled`), and a build start whose card's last thread line is that pull writes no move line (store.mjs). A build started any other way (the owner's Build, a resume, a land handed back) still writes its own move line, and every other move keeps its why. Lines already in threads are not rewritten.

## Amended: the line follows the move

The pull used to write its line first and then start the build, so the thread claimed "Moved to In Progress" before the card moved, and a start the board refused left the claim with the card still in Todo. The pull's start now moves the card and then writes the pull's line (cards.mjs `pulled`, set through runs.mjs startBuilder from the pull's `io.pull`): the line is never before its move, and a refused start writes only its refusal. A launch that fails after the move puts the card back in Todo with its reason (runs.mjs abandonLaunch). The build's own check-in finds the card already In Progress and writes no line.
