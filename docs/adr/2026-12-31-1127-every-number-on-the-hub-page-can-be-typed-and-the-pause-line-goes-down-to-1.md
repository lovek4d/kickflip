# Every number on the hub page can be typed, and the pause line goes down to 1

lovek4d/kickflip#2253, 2026-12-31. Amends [the pause line is any whole number from 50 to 100](2026-12-30-2103-the-pause-line-is-any-whole-number-from-50-to-100.md), [how long a session can be and still resume is a hub setting](2026-12-30-1905-how-long-a-session-can-be-and-still-resume-is-a-hub-setting.md) and [a usage bar turns orange by twice the buffer left or 10% left](2026-12-30-2213-a-usage-bar-turns-orange-by-twice-the-buffer-or-10-percent-left.md). The owner: "Also apply to the other settings in the hub page with -+ controls, and reduce minimum to 1 instead of 50 for usage".

## Decision

- **Every number between − and + on the hub page is a box to type in**: Pause work at, Maximum tasks in progress and Resume agents up to. All three take, save and refuse a typed number the same way, and a box takes its unit, % or k, typed or left out.
- **Resume agents up to is any whole number from 50 to 500**, in thousands of tokens. − and + still go to the next multiple of 25.
- **`pauseAt` is any whole number from 1 to 100.** 100 is still Off.
- **A step stops at the lowest and highest**: − from 5 goes to 1, and + from 1 goes to 5.
- **The near band starts twice the buffer under 100, and no sooner than halfway to the line**, rounded up: at 20% for a 40% line. Twice the buffer alone is zero or less for a line of 50 or lower, which would cut tasks in progress and turn every bar orange before any usage. Lines of 67 and above start where they did. The bars' colour follows the same start (`nearFrom`, `hub/usage.mjs`).
