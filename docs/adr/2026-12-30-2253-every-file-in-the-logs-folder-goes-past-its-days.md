# Every file in the logs folder goes past its days but the named ones

Status: accepted (lovek4d/kickflip#2224)

Supersedes [A run's log is named by logName, and a test refuses one made by hand](2026-12-30-1652-a-runs-log-is-named-by-logname.md).
Amends [run logs and land taps keep 7 days, and a live run keeps its log](2026-12-01-2200-run-logs-and-land-taps-keep-7-days-and-a-live-run-keeps-its-log.md),
[every hub log keeps its days from one retention table](2026-12-07-1647-every-hub-log-keeps-its-days-from-one-retention-table.md) and
[the sweep's log names come from the agent kinds](2026-12-26-1055-the-sweeps-log-names-come-from-the-agent-kinds.md).

## Context

Old run logs were deleted by the hub's sweep, as the hub starts and once a day. The logs grow by about 600 MB a day on a
busy host, so a hub that rarely restarts, without the daily run, would keep weeks of them. The sweep also deleted only
the names it knew, so a new kind of log stayed for good unless someone taught it the name.

## Decision

- **Pruned as an agent launches.** `expireLogs` (`board/log-expiry.mjs`) runs from `launchClaimed`
  (`board/headless.mjs`), which every agent launch goes through, and still from the hub's sweep. A launch doesn't wait
  on it, and a prune that fails is logged while the agent runs on.
- **Everything goes but what is named.** A file in `~/.claude/kickflip/logs` goes once last written over 7 days ago, a
  script's log and pid over 30. It stays when it is a site's server log (`<route>.log`, which the sweep trims), a
  host-load file (their writer deletes its own days) or the log a board's live run writes. Folders stay.

## Consequences

- A new kind of log needs no rule, so `shared/log-names.test.mjs` and the lists of log names are gone.
- A file anyone else leaves in that folder goes after 7 days too, as does the server log of a site the manifest no longer
  lists.
- With no daily run and no launch, old logs stay until the hub next starts, and none are written meanwhile.
