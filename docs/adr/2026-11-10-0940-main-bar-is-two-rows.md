# Main's bar is two rows

Superseded in part by commit 64b483e6: the bar is one row, the name then the commit on the left, the state and Visit (or Install) on the right, and the commit wraps under the name only when it doesn't fit. The state words stay as below.

Main's bar keeps each control in its own steady place. Row 1 is the repo's owner/name with Visit (or Install) right-justified. Row 2 is branch@sha of the commit being served, its age as muted text from `BoardUI.lasted`, and the refresh icon, with Updating… (spinner) or Update failed right-justified, and nothing when ready.

- The state words are the same with no old server to replace: always Updating… and Update failed.
- Capitalized to match the cards' Visit and Install badges, per the owner's answer on card #501.
- Update failed stays the red button that opens main's build log.
