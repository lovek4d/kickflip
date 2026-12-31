# The board's answers go in brotli

The board server compressed its text with gzip. Syncing everything an open task shows adds to the first load, and the owner asked whether brotli could compress it.

**Measured on a copy of kickflip's own board (431 tasks, 119 open), each the median of 15 runs (101 for the small one), alone on the host:**

| Answer (raw) | gzip 6 | brotli 4 | brotli 5 |
|---|---|---|---|
| First draw (1.09 MB) | 140 KB, 6.8 ms | 126 KB, 3.2 ms | 114 KB, 6.5 ms |
| Sync, open tasks (2.96 MB) | 811 KB, 42 ms | 750 KB, 16 ms | 704 KB, 30 ms |
| Sync, Done tasks (7.79 MB) | 1,511 KB, 68 ms | 1,327 KB, 29 ms | 1,250 KB, 56 ms |
| One thread line (11 KB) | 2,377 B, 0.05 ms | 2,375 B, 0.06 ms | 2,192 B, 0.07 ms |

- **Every text answer goes in brotli at level 5 where the browser takes it, else in gzip** (`board/compress.mjs`): 13 to 26% smaller on the large answers, and quicker. A small change gains 5 to 8%.
- **The change stream stays uncompressed**, since a compressed event stream waits in the compressor.

Considered:
- level 4: about twice as quick, and 6 to 11% bigger on the large answers, which a phone pays for on every first load.
