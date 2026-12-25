# A launch made before its task closed starts nothing

A task can close while an agent launched for it has yet to check in. It then worked for nothing: its hand-back was harmless, but its time and usage were spent.

`builder start`, every agent's check-in, is refused when the run's launch was made before the task's stored close (`closed_at`). The refusal tells the agent the task is closed, to stop and to write nothing. It closes the run, gives the task's thread no line, and reads an archived task where it lies.

The launch, not the check-in, is what is judged: a session's launch or resume, else the dispatch, both kept on the run's record. A reopen keeps `closed_at`, so a launch from before the close stays refused while one made after it is taken, as is one made on a Done task on purpose. An agent whose record holds no launch, such as a session's own agent with no dispatch and no earlier open run, has nothing to compare and is taken.

A dispatch is not refused: it is a new launch.
