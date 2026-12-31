# A minute of swapping holds work, and the reason says the rate

Status: accepted (owner, 12/03 and 12/04). Supersedes the swapping lines and the reason's words of 2026-11-30-2310-memory-thrashing-turns-the-host-busy.md, and amends 2026-11-06-1305-a-busy-host-shows-only-on-the-hub-row-and-the-logo-dot.md. Amended by [the Hub row is one word, and Host load says the rest](2026-12-30-1812-the-hub-row-is-one-word-and-host-load-says-the-rest.md): Host load says the reason, for any cause, and the Hub row none.

Two readings 15 s apart at 200 MB a minute swapped out turned the host busy and one under 50 eased it, so the hold flapped: from 12/02 09:45 to 20:31 UTC it turned on 209 times at a median load of 2.7, and 208 of those ended in a median 30 s, each refusing builds and test runs for a burst of swapping. The reason read "memory thrashing, fseventsd holds 12 GB", which led the owner to take the largest process for the cause.

- **A minute each way**: the hold turns on after a minute of swapping at 200 MB a minute or more, and releases after a minute under 50, 4 readings in a row on the hub's 15 s tick. The owner (12/03): "1min to hold, 1m calm to start". The state file keeps those readings' rates.
- **An unread swap rate counts toward neither line by itself**: a failed `vm_stat` read mid-hold releases nothing, and a swap count that stays unread releases the hold after a minute.
- **Pressure, stalls and load keep their lines**: critical pressure and Linux stalls of 10% hold at once. Swapping that went on under critical pressure holds until it has been calm for a minute. A host busy on load alone is not kept busy by swapping under a minute.
- **The reason says swapping**: "swapping 420 MB/min, memory pressure warn (largest process: fseventsd, 12 GB)", GB from 1 GB a minute. The rate and the pressure are the latest reading's, so during the calm minute the rate reads under 50. Linux has no pressure level and says its memory stalls there; a hold by stalls alone reads "memory stalls 12%". Critical pressure still reads "memory pressure critical". The owner (12/04) picked "Say swapping, with the rate and pressure".
- **The Hub row says it too**: "busy (42m)" and then the reason, while swapping holds work. For any other cause the row reads as before.

Considered: two minutes of swapping to hold, which a replay of the 12/02 readings put at 13 holds against 209; the owner chose one minute.
