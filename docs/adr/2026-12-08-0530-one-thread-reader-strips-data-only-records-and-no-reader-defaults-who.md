# One thread reader strips data-only records, and no reader defaults who

Every reader of a thread file that reads it as speech, status or state goes through cards.mjs `readThreadLog`, which drops the data-only RECORDS (audit records and wait ends). Only `readRecords`, `appendRecord` and a thread's move read the file whole.

A wait's end is folded into its wait line as `over: true` by the reader, so `waitsOver` (hub-lines.mjs) needs no raw record.

No reader defaults a missing `who` to the orchestrator: a record carries none, and a line without one speaks as no one. This is why a record changes no unread count, turn, answer, check or ask state.
