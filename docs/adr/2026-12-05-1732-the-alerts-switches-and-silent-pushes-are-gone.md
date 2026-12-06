# The Alerts switches and silent pushes are gone

Once [needs-you pushes went](2026-12-05-0250-a-stalled-card-and-an-idle-board-push-and-needs-you-pushes-go.md), nothing read Hub settings' Alerts switches and nothing sent a silent push: both existed only for the board's one live needs-you row.

## Decision

- **No Alerts switches.** Hub settings › Notifications has no Alerts row or sheet, the hub has no `/_hub/settings/alerts` route, and the hub's settings migration drops a stored `alerts` key from settings.json, as it drops `autoRestart`.
- **No silent push.** `hub/push.mjs` `deliver` takes no `silent`, `kickflip push` has no `--silent`, no payload or push log entry carries the flag, and `hub/sw.js` alerts again for every push that replaces one under its tag.
- **The close push stays.** A withdrawn push still closes its notification: the worker shows a silent one under the tag first, which iOS needs of every push, and Apple subscriptions are left out of it ([owner actions follow state](2026-11-15-0800-owner-actions-follow-state-gone-pushes-close-stale-taps-refused.md)).

## What the switches were

Two hub-wide switches, off by default, "Implement needed" and "Merge ready", let a task of that kind joining a board's open live row sound it again (card #1013). The owner chose them hub-wide, behind one Alerts row opening a sheet of toggles, and dropped a third kind, new ticket. Their ADR, "Alerts opt in to sounding the live row as Implement or a merge joins" (11/17), is deleted with them; git holds its text.

This supersedes the silent-update parts of [a board's needs-you pushes are one live row](2026-11-15-1300-a-boards-needs-you-pushes-are-one-live-row.md) and [a falling count pushes nowhere](2026-11-18-1300-a-falling-count-pushes-nowhere-and-the-iphone-gets-only-alerts.md).

## Rejected

- Keeping `--silent` for a later caller: nothing calls it, and a push that shows a notification on Apple can't be silent there anyway.
