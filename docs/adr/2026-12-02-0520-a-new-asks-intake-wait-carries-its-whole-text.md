# A new ask's intake wait carries its whole text

An untriaged ask has no title of its own: its card's title was the ask's
first line, and the orchestrator triaged from that and missed a second
paragraph. The intake wait of an ask now holds the ask's whole text (edits
applied) in its `title`, and the watcher's waits line prints it before the
next step, line breaks as " | ", so a trimmed line loses the step's tail
first. The waits gate's reason no longer recommends cutting a waits line. The wait's opened event carries it too. A title exists once
triage sets one. An agent-added card has no ask text, so its wait keeps its
title.

No skill line says to read the whole ask: the wait already carries it.
