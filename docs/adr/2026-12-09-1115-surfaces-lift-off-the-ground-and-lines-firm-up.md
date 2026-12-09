# Surfaces lift off the ground and lines firm up

[Dark mode is OLED black, with surfaces a step closer to it](2026-12-08-1500-dark-mode-is-oled-black-with-surfaces-a-step-closer-to-it.md) is amended: its panel and line values, and the surfaces derived from them, are replaced by these.

The owner found the surface too close to the background and asked for a higher-contrast line. Four prototype rounds settled, in shared/colors.css:

- Dark, take A of the native-dark prototype: `--bg #000000` (unchanged); `--panel #0b0b0d; --line #1d1d21; --chip #101012; --band #0e0e10; --accent-soft #0e1117; --claude #13100d`. The derived surfaces keep their old offsets from the panel.
- Light, iOS grouped: `--bg #f2f2f7; --panel #ffffff; --line #c6c6c8; --chip #e8e8ef; --band #e9e9f0; --accent-soft #e5edfa; --claude #f4eadf`. The derived light values are offsets from the new ground, picked by the prototype.

Text, muted and the status colours are unchanged. The owner also looked at iOS's own dark grouped set (panel #1c1c1e, line #38383a) and kept the smaller dark lift.
