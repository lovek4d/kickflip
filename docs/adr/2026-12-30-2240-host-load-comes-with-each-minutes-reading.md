# Host load comes with each minute's reading, and opens from the device's copy

Status: accepted (owner, 12/30, lovek4d/kickflip#2215). Amends [the browser's polls ride the change stream](2026-11-15-1921-the-browsers-polls-ride-the-change-stream.md) and [one press-and-hold module, a held Stop on the Host load sheet, and a 1hr to 24hr load window](2026-12-02-0436-one-press-and-hold-module.md). Amended by [a page draws none numbered lower than what it shows](2026-12-31-0717-a-page-draws-none-numbered-lower-than-what-it-shows.md): each reading carries the hub's stamp, and samples dated after the newest reading are dropped.

Host load read the hub only as it opened, and nothing kept the answer, so offline it was an error. The owner: "host load should also sync over on heartbeat, another case of offline first gap". And of its processes: "process list can wait".

- **The stream carries each new minute's reading.** The hub already takes a sample of the host a minute. As a machine check ends, with a page connected, the stream sends `load`: the load, the memory, what holds the host busy, the new sample, and `after`, the time of the sample before it. It makes no `ps` call for it.
- **The page adds it to its own samples** (`board/public/load-copy.js`) and drops those past 24 hours. When `after` isn't the newest sample it has, it asks `/_hub/load.json?since=<newest>` for the ones it missed. The whole 24 hours, about 105 KB (23 KB gzipped), goes only to a device with none, or none that recent.
- **It is part of the background sync,** and is saved with the hub page's own answers, under the same shape.
- **The sheet opens at once from the copy,** online too, and still reads `/_hub/machine.json` as it opens and every 15 seconds. The processes have a place of their own below the top, so the top stays put as they come.
- **The processes are never sent on the stream or saved.** A row holds a command line, and reading them costs the host a `ps`.
- **Out of reach, the sheet is of the reading's time.** It says "As of" that time, its lines end there, and nothing in it counts on. The list's place says it will show once you're back online, so there is no Stop to disable. The same reads for a copy older than two minutes until the hub answers.
- **Out of reach is** a read that got no answer in 20 seconds, or a 502 or higher, which is Tailscale's answer while the hub is down. Before the first read ends, it is what the board's own link says. Any other failed answer keeps the rows and says why where there are none.

## Considered

- **Sending the whole 24 hours after a gap.** Asking since the newest sample is the same request, and a phone wakes to a gap many times a day.
- **Pushing the processes while a page is connected.** Left out by the owner for now.
