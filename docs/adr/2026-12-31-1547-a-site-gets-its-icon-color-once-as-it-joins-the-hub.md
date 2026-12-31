# A site gets its icon color once, as it joins the hub

Amends [site icons are line icons from a built-in set](2026-10-29-1639-site-icons-are-line-icons-from-a-built-in-set.md).

A site's icon color is the manifest entry's `color`, and `hub/icons.mjs` draws nothing else. As a site joins the hub with no color of its own, it takes the one of the eight icon colors the fewest sites have, at random among equals, and keeps it, through a rename, a close and a move to another host. A color set by hand stands, one outside the eight counting for none of them; clearing it takes a free one again.

`writeManifest` (`hub/boards.mjs`) picks it, inside the manifest's lock: every way of adding a site saves through it, so none can forget, and two sites made at once differ. It colors only a site that is new to the manifest's sites or lost its color, so an entry from before this stays as it is for the `icon-colors` migration, which stores the color each such site showed.

Before, the color was worked out from the route's letters each time it was drawn, so two boards could match while other colors were free, and renaming a board could change its color. The owner chose to keep the eight colors and assign one once, with no shuffle (T-1909).
