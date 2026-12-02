# caffeinate outlives the hub, and the next hub takes it over

#1338. Keep awake ran `caffeinate -s -w <hub pid>`, which ended as the hub stopped, and the next hub started another only once it was up. Every land restarts the hub, and on 12/01 and 12/02 the Mac slept in that gap again and again, up to 16 min 30 s, failing lands that were running their tests. A timed caffeinate to bridge the gap was turned down by the owner ("Time sounds hacky"), who chose "caffeinate is the bridge".

- **caffeinate is its own process.** The hub starts `caffeinate -s` detached, with no `-w`, and saves its pid in `~/.claude/kickflip/caffeinate.pid`. A hub that stops leaves it running.
- **The next hub takes it over.** `awake.mjs` `apply()`, as the hub starts and on every tick, reads the saved pid: while `ps` lists it as `caffeinate -s` it starts none, else it starts one. The same read finds one that died, whichever hub started it. A pid can be reused, so a pid whose command is anything else is never signalled.
- **No answer from `ps`** (a heavily loaded Mac) starts and ends nothing; the next tick reads again.
- **Turning Keep awake off and `kickflip uninstall`** end it and drop the saved pid.
- **A hub that never comes back** leaves caffeinate running until the owner ends it. The owner chose this with that stated.

Checked on macOS with a scratch launchd job: a detached `caffeinate -s` outlives the job's own exit and restart, `launchctl kickstart -k` and `launchctl bootout`.
