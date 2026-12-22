# Git output is capped at 256 MiB

`spawnSync` and `execFile` stop a child at 1 MiB of output unless told otherwise, and a file list or a diff grows with the repo. The affected-tests step reads the repo's whole file list, so on a large repo `builder done` failed before it tested or pushed.

`board/git.mjs` caps its output at 256 MiB, and `board/affected.mjs` runs git through it. The cap reserves no memory: only what git prints is held.

A git that fails to spawn or overruns the cap reports Node's own error, since it leaves no status and its stderr doesn't say why.
