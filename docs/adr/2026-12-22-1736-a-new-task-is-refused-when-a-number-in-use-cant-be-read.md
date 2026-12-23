# A new task is refused when a number in use can't be read

Status: accepted, 2026-12-22 (lovek4d/kickflip#1887). Follows [a failed read never counts as an empty file](2026-12-22-1406-a-failed-read-never-counts-as-an-empty-file.md).

## Context

A new task's number is one past the highest the board holds: in its item files, their `last_task` and the Done archive, found through its settings. These were read with `readJSON`, which falls back on any failed read. One failed read could give a new task a number already in use, and two tasks would share one name, thread and notes.

## Decision

`nextTaskId` takes only "no such file" as none. Any other failed read, of the settings, the waves folder, an item file or the Done archive, refuses with the file's name, and nothing is filed. A file that doesn't parse reads as before.

`readJSON` and `itemSources` take an optional `failed` for this. Every other reader passes none and still falls back.
