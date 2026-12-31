# Any press closes a menu, and a scroll keeps the search box's keyboard

Owner (12/26): "Scrolling while search text field is focused should not dismiss focus on that field", and, of the menus
that close by themselves: "Really any tap should close context menus, include that in this task". (lovek4d/kickflip#2178)

## A scroll keeps the search box

A drag on the page used to blur the search field, to put a phone's keyboard away
([A search bar narrows the board as you type](2026-11-17-0613-a-search-bar-narrows-the-board-as-you-type.md)). Nothing
blurs it now: the owner scrolls through the matches and types on. The keyboard goes with its Search key, Esc or the ×.

With the board scrolling under the keyboard, the bar has to stay on it. An iPhone's Home Screen app reads `innerHeight`
as short as the view during a view event that follows a scroll, so measured from it the bar fell behind the keyboard once
the next letter took the results back to their top (seen on a simulated iPhone, iOS 27.3). The bar is measured from
`BoardUI.pageHeight`, which
[an iPhone's Home Screen page goes back](2026-12-26-1057-an-iphones-home-screen-page-goes-back-once-the-keyboard-has-closed.md)
already reads for the same quirk.

## A press outside closes a menu

`popup.js`, [the one seam for menus](2026-11-18-0300-every-popup-opens-through-one-seam.md), heard a tap outside on
`click`, which no scroll ends in. A tap on plain space was not the gap: Safari is said to send no `click` for one, but
on a simulated iPhone (iOS 27.3) the old code closed on it, on the board and on a bare page.

- **The press closes it**, on `pointerdown`, so also as a scroll starts. The press goes on to what it hit, so a button
  under it acts.
- **Outside is outside the popup and what opened it** (`opener`, the anchor unless given), whose own click toggles it.
  The board menu drops from the header's brand but only the name opens it, so the logo closes it; the skill menu lies
  over the box's whole drop zone but only the box opened it, so the attach button closes it.
- **A click still closes it**, for the keyboard's Enter, which presses nothing.
- **A frame's presses reach no listener on this page**, so the window losing its focus to a frame closes it, as
  `prototype-switcher.js` closes its note. An iPhone doesn't always move the focus: a frame with nothing to focus took
  none, and one that already had it says nothing of the next tap, so a tap on plain content in a frame can leave the
  popup open (seen on a simulated iPhone).
- **A scroll closes nothing.** The popup is placed again and follows its button. A finger's scroll has already closed it
  as it landed; a mouse's wheel or a scroll the page makes by itself leaves it open. The task menu's own scroll listener
  is gone.
- **The sidebar's controls on a wide screen close it too**: the exception that left them out (`Popup.keep`) is gone.

A link's hover card opens through the same seam and is no menu; a press elsewhere closes it, as a click did.
