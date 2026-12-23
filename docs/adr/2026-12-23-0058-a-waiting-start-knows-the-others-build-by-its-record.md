# A waiting start knows the other's build by its record

[Making a worktree never holds the board](2026-12-22-1835-making-a-worktree-never-holds-the-board.md) has a start by the board that waited its turn take the build the other one started. It knew that build by times: the record had started after the second was asked for. A record's `started` is when its start's turn began, and a second start can be asked for long after that, while the first still copies packages. It then started over, and removed the first's new worktree, which held no work yet.

A start now reads the record's `started` when it is asked for, before it waits. A different `started` once its turn comes means another start wrote the record meanwhile, and the open build there is the one to take. Nothing compares times.

A start asked for after the other wrote its record, but before that start's turn ended, reads that record as the one it was asked over, and starts over it.
