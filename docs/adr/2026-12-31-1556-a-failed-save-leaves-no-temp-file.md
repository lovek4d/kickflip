# A failed save leaves no temp file

lovek4d/kickflip#2272. Amends [The hub sweeps dead writers' temp files at boot](2026-11-17-2230-the-hub-sweeps-dead-writers-temp-files-at-boot.md), which left alone the temp files named by a random id.

A save writes a temp file and renames it over the file. One that failed between the two, on a full disk, left the temp file, and a board whose state can't be saved tries again on each check, so they piled up. Nothing removed one with a random name.

## Decision

- **A save that fails removes its temp file.**
- **The hub's sweep at boot also takes a temp file with a random name that is a minute old**, as a hub that died mid-save leaves. Such a name says nothing of its writer, and another process may be writing it, which takes moments.

## What it costs

- A hub that starts again within that minute leaves the file to its next start.

## Considered

- **Taking every one at boot**: a board's server or a command writing at that moment would lose its save.
- **Putting the writer's pid in the name**: the files already left would stay.
