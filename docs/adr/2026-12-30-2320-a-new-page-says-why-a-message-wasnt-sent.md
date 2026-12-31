# A new page says why a message wasn't sent

The page a new site starts with (`starter/public/index.html`) ignored a refused `ClaudeSite.send`: the text stayed in
the box and nothing said why.

- **The reason shows under the box**, in red, as "Not sent: " and the server's `{error}`. With no reason to show, it
  says the site is out of reach, or the status the site answered. It goes when the next try starts.
- **The text stays in the box**, and the owner sends it again. The page does not retry by itself: retrying is the
  outbox's, which a board has ([A failed send retries by itself, and an X takes it back](2026-12-26-1045-a-failed-send-retries-by-itself-and-an-x-takes-it-back.md)), and
  this page is a placeholder for each site to replace.
- **Its red is in the page's own palette.** A copied site's server serves only its own `public/`, which holds no
  `colors.css`.

A site already copied keeps its own page.
