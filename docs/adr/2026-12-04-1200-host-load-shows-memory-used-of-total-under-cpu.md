# Host load shows memory used of total under CPU

Status: accepted (owner, 12/04). Amends 2026-11-17-0010-the-load-sheet-accent-follows-busy-and-each-tick-logs-its-rows.md: `busy` says which row holds the host.

Host load showed CPU only, though memory turns the host busy too (2026-11-30-2310-memory-thrashing-turns-the-host-busy.md, 2026-12-04-0305-a-minute-of-swapping-holds-work-and-the-reason-says-the-rate.md). The owner asked for a memory row beside CPU. Of four prototyped takes (swap rate, used of total, a state word with a bar, the biggest process) the owner picked "B. GB used out of total, with a graph".

- **The row**: under CPU, "12.3 GB of 16 GB", then the average and the line over the window CPU shows, following its window tap; either row's window label taps both. The line's dashed mark is the total, as CPU's is the cores. Under the line it says why memory holds the host busy, in the hub's busy reason (with the largest process), else the macOS pressure level, or Linux's memory stalls; nothing when neither is read.
- **Used memory**: macOS counts it as Activity Monitor's Memory Used does, app memory (anonymous pages less purgeable), wired and compressed, from the `vm_stat` the gate already runs; so the file cache macOS keeps in free memory is not used. Linux reads MemTotal less MemAvailable from `/proc/meminfo`. The total is `os.totalmem()`. Without the lines (a kernel without MemAvailable), used is null and the sheet has no memory row.
- **Kept**: each minute's sample keeps `used` beside `load`, so memory history starts empty when this ships and fills over 24 hours. The total is read with each reading, not kept per sample.
- **Each row orange for its own cause**: the owner (12/04) on whether CPU stays orange while only memory holds the host: "No: each row turns orange only for its own cause". `/_hub/machine.json` serves `busy` as `load`, `memory`, `both` or null. Memory holds by its own lines (critical pressure, swapping, Linux stalls). Load holds beside memory from 4× the cores until it is under 3×, as it would alone; the state file keeps `load_high` for that. The host-load log writes the word in place of true.
- **On a phone** the words under each number go under it, so both rows fit beside their lines.

Not here: per-process memory in the groups.
