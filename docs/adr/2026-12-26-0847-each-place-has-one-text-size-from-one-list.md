# Each place has one text size, from one short list

lovek4d/kickflip#2119. Extends [a message's footer is one font size](2026-12-24-0345-a-messages-footer-is-one-font-size.md) to every place.

## Context

The owner: "Live status should strictly have one font size. Everywhere should have a strict font size for its placement", then: "Footers can stay 11px, to fit the footer. It’s more that a placement of any text should not have different text be different sizes", and: "Either 11px or 12px for the live status tho".

The styles used about twenty sizes, some half a pixel apart, because each part picked its own. A running script's line was 13px beside a 12px link, and a banner 13.5px beside a 13px button.

## Decision

- **One place, one size.** Words, numbers, links and buttons that share a line or a row are one size, in every state. Two places may differ.
- **A live status is 12px, and 11px in a message's footer.** The text beside it is its size.
- **These are places of their own:** a title or name beside or above the rest, what is typed in a field, a boxed label or badge (badges side by side match), a button's key hint, a big number, and an icon.
- **A code word is its sentence's size.** A block of code is 12px.
- **A heading whose place names no size is the size of the text around it**, never the browser's own, which is on no list.
- **One list.** `base.css` names every size, and each style takes one by name:

| Name | Size | For |
|---|---|---|
| `--size-small` | 11 | a message's footer, counts, badges, key hints, small group headings |
| `--size-status` | 12 | a live status, hints, labels, code and logs |
| `--size-control` | 13 | buttons and the lines beside them |
| `--size-body` | 14 | body text, messages, a task's title |
| `--size-field` | 16 | a field; under 16 an iPhone zooms in as it takes focus |
| `--size-title` | 16 | a sheet's, a window's or a board's title |
| `--size-icon` | 16 | an icon typed as a character, such as ✕ |
| `--size-headline` | 20 | a question, Host load's numbers, a loading or down page's line, a larger icon |
| `--size-display` | 46, 56 on a desktop | the PIN |

- **Two tests hold it.** `shared/text-sizes.test.mjs` refuses a size written as a number anywhere in `board/public` or `hub`. `board/place-size.test.mjs` draws each place that used to mix sizes, in its states, and fails on a second size. A new place with several kinds of text joins its table.

## Where the list lives

In `base.css`, not `shared/colors.css`: every page of the app, and every page kept from before the stylesheets were split, loads `base.css`, while a kept page and many tests' pages load no `colors.css` and would lose every size. The hub's down page and its sign-in page load no `base.css`, so `shared/text-sizes.mjs` reads the list out of it for them.

## Considered

- 12px for every live status, a message's footer included: the owner kept the footer at 11px, to fit it.
- `board/visual-shell.html`, the page an agent fills to draw an answer, keeps its own article sizes. It is a document, not a screen of the app.
