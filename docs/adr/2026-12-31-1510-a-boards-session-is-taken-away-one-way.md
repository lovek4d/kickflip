# A board's session is taken away one way

lovek4d/kickflip#2261. Exit, close and rename each put together the same steps to stop a board's session: settle a start still pending, refuse a session two boards share, stop the recorded one. Each held its own copy of the refusal, and close stopped only the site owner's session where the others also took one a `starting` record names.

- **One function takes it away.** `takeSession` (`hub/sessions.mjs`) runs those steps under the route's session lock, which the caller holds. A new way to take a session away calls it.
- **The session it checks is the one it stops**: the site owner's, or else the one a `starting` record still names (`sessionOf`). Close stops the latter too.
- **What differs stays with the caller**: an exit takes the session off the board's record and leaves a start mark, a close and a rename keep it recorded, and a rename also stops the watcher.
- **The refusal alone is `refuseSharedSession`**, which Board Settings' rename check reads before any tap.
- **A close refuses a wrong name before it stops anything**, a pending start included, and stops the session before it takes the manifest's lock, so a slow stop holds up no other write.

Considered: taking the session away inside the manifest's lock, as close stopped it. Settling a pending start takes that lock itself, so it would have to stay a separate step in every caller. The session lock is what the hub's wakes, resumes and starts hold, and no session joins a board by itself, so close needs no other lock for the stop.
