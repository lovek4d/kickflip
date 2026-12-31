# A new site's page links the hub's shared stylesheet

lovek4d/kickflip#2244. The page a new site starts with linked `colors.css` beside itself, but a copied site's server
serves only its own `public/`, which holds none, so it answered 404. The page's corners were square, and it missed the
shared scrollbars and the buttons' no-select rule.

- **It links `/_hub/colors.css`,** which the hub serves without sign-in. No site gets a copy, so every new page takes
  the steps as they are now ([Every corner takes a named radius step](2026-12-26-0920-every-corner-takes-a-named-radius-step.md)).
- **The page's own colours still win,** and its red stays in them
  ([A new page says why a message wasn't sent](2026-12-30-2320-a-new-page-says-why-a-message-wasnt-sent.md)). Opened on
  the site's own port, with no hub in front, the page reads the same with square corners and the browser's scrollbars.

A site already copied keeps its own page.
