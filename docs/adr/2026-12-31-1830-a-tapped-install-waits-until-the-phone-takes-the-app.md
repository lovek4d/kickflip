# A tapped Install waits until the phone takes the app

Status: accepted (owner, lovek4d/kickflip#2292)

## Context

Install was a plain link. iOS tells a page nothing about an install, so a tap showed no sign it had registered, and on a slow connection each further tap queued another install prompt. The board does see the phone ask for the install's files: the manifest, then the app.

## Decision

- **A tapped Install is disabled, with a spinner beside its word,** and opens its link once.
- **The board notes when it last began serving an install's manifest and its app file,** says the stream's `grew` as one goes out, and answers their ages at `api/installs`. Ages, not times, so the device's clock and the host's needn't agree.
- **The button comes back** once the app file has gone out since the tap; with only the manifest, 10 seconds after it, since a Cancel on the prompt sends nothing; with neither, after 30 seconds, saying the phone didn't ask for the app. An install whose files aren't under the board's `installs/` comes back after 10 seconds.
- **The wait is the device's own,** kept while the page lives: never saved, synced or sent later. It holds through a repaint and through closing and reopening the sheet.
- **A link marked `data-install` is how a page opens an install,** wherever it draws one.
- Another device installing the same build at the same moment isn't told apart, which only brings the button back early.

## Considered

- **A fixed wait.** It is too short on a slow connection and needlessly long on a fast one.
- **Polling while it waits.** The stream already tells the page to look, and the two time limits look once more as they end.
