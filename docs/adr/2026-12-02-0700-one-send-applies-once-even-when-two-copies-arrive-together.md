# One send applies once, even when two copies arrive together

The sendId check, the board read and the event append have awaits between them, so two copies of one send that overlapped both passed the check and both applied: a doubled message, request, bump, answer set, New task ask event or prototype round.

The events route now holds each sendId in flight (a Map of promises, `sendsInFlight`) from before the recorded check until the send is written or refused. A second copy waits for the first, then finds the send recorded and answers as recorded. The hold is released in a `finally`, so a refused or failed send frees its id for a retry. An answer set is held under its first answer's sendId, as `recordedSend` already reads it.

Script Run keeps its own `scriptTaps` guard, which is keyed by the offer's id and refuses rather than waits.
