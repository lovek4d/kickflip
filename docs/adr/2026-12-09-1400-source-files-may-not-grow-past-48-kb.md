# Source files may not grow past 48 KB; oversized ones only shrink

An agent's read tool stops near 50 KB, so a bigger file is read in pieces and costs more tokens. herdr-core caps its source files at about 32 KB, hard 48 KB.

`shared/source-size.test.mjs` fails any tracked `.mjs`, `.js`, `.cjs` or `.css` file, tests aside, past 48 KB. The files already past it are listed at their current size as a ceiling: they may shrink and not grow. A listed file that falls under 48 KB must leave the list, so it cannot grow back.

Splitting the oversized files happens as tasks touch them, not in one sweep. Tokens saved per read were not measured.
