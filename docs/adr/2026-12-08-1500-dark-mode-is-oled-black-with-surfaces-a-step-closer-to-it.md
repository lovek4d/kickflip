# Dark mode is OLED black, with surfaces a step closer to it

[OLED mode turns dark mode's ground pure black](2026-11-12-1700-oled-mode-turns-dark-modes-ground-pure-black.md) is superseded: the OLED toggle, the per-device `hub:oled` key and the `data-oled` head scripts are gone, and dark mode itself is the black ground. A stale `hub:oled` key in a browser is never read. [Dark mode uses a near-black Linear-style palette](2026-11-12-0020-dark-mode-uses-a-near-black-linear-style-palette.md) is amended: its dark values are replaced by these.

The owner asked for the black ground as the normal view and "bringing the surface a little closer to that black", and picked take D of the dark-surfaces prototype. Dark mode in shared/colors.css:

- `--bg #000000; --panel #040405; --line #0e0e10; --chip #09090b; --band #070708; --accent-soft #070a0f; --claude #0c0905`
- Unchanged from OLED: `--text #f2f2f5; --muted #85858f; --accent #6fa8e8; --on-accent #0b0b0e; --ok #3ccf7f; --warn #e3a33a; --bad #f0687f; --purple #ab7df8`. Every text and status colour is 4.5:1 or more on the panel (text 18.34, muted 5.61, status 6.66 or more).
- Surfaces read apart from the ground by a faint line only (line to ground 1.09:1); that is the owner's pick.
- Light mode is unchanged. With the toggle gone, Hub settings has no Appearance section.
