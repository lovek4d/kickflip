# Working and delivered marks write under the store lock

Amended by [the working marks go, and a handover has one stamp](2026-12-24-0135-the-working-marks-go-and-a-handover-has-one-stamp.md): `markWorking`, `restampWorking` and working.json are gone.

Corrected by [every change to a shared file is an edit](2026-12-22-1251-every-change-to-a-shared-file-is-an-edit.md): `markActedOn` has many writers, one per acting command, and is an edit too.

`markWorking`, `markDelivered` and `restampWorking` read `working.json` or `delivered.json`, changed the copy and wrote it back with no lock, so two marks at once could lose one's events. It was the one lost-update race left among the board's stores.

Each now goes through `editJSON`, the same file lock the other stores take, held from the read to the rename. `restampWorking` shares `working.json` with `markWorking`, so it moves with it. `markActedOn` and the other single-writer stores are left as they were.
