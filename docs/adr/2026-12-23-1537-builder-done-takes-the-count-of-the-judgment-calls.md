# Builder done takes the count of the judgment calls

A builder sent its `builder call`s and its `builder done` in one go. The calls failed on a quoting mistake, the done went through with none, and the build went straight to landing. The late `builder call` was refused with "run builder start first", and the builder's `builder start` reopened the record, which the land read as the task being sent back: a build that passed every test didn't land.

So:

- The done that takes `--summary` (a build's own) also takes `--calls <n>`, how many judgment calls the build recorded, 0 for none. It refuses without it, and refuses when the count isn't the number of unverified calls on the record, leaving the record open. A count catches one failed call out of several, which a "no calls" flag would not. A resumed build counts the calls still unverified from before.
- `builder call` on a build that has handed back says to put the call in the last message.
- The builder's own `builder start` is refused while its handed-back build is being checked, waits to land or is landing, so a land is never cancelled that way. A start that takes up a launch of the board's, a `builder resume` and a send-back are as before.

Left out: holding a land for a call that comes late. With the count checked at `builder done`, the case that needed it is gone.
