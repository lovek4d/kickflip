# A stop the hub chose restarts with no timer

A board server the hub stops itself (entry change, code restart, hung restart) starts again on the first reconcile after its old child has exited, its group has drained and its port is free. Those checks are the wait; the exit no longer sets a backoff step, and the 1.5 s `nextStart` the stop used to set is gone (the exit always overwrote it with the 1 s backoff, so it never applied).

The backoff stays for a crash, where it rate-limits a server that dies at start.
