# An install's address is made when it is used

Status: accepted (owner, lovek4d/kickflip#2312)

## Context

A build's install link and the app file's address inside its `manifest.plist` named the host of the Mac that built it. When the board moved to another Mac, the builds came with it, and their links still asked the old one, which didn't answer.

## Decision

- **The page makes Install's link from its own address** and the build's folder, for a link stored as a path or as a full address under the board's own `installs/`, whatever its host. A link elsewhere opens as stored.
- **The board serves `manifest.plist` with each asset beside it named on the host that was asked,** whatever the file says. The plist is parsed and only those addresses change.
- **A full address of one of the hub's own pages is stored as its path,** from `--install` and from a question's url. The hub's own addresses are this host's and, while the tailnet is on, the tailnet's.
- **Nothing is migrated.** A stored full address is still read, and the builds it names install again without a rebuild.

A question stored with a past host's address keeps it. Those are settled ones, whose links nobody follows.
