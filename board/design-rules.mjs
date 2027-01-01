import { fileURLToPath } from 'node:url';

// [Any agent delivers a page, and Visual asks the orchestrator to show it](../docs/adr/2026-12-25-2200-any-agent-delivers-a-page-and-visual-asks-the-orchestrator-to-show-it.md)
// The page an agent copies and fills, styled by the board's own sheets
// (docs/adr/2026-12-21-0505-a-visual-draws-with-the-boards-live-stylesheets.md).
export const VISUAL_SHELL = fileURLToPath(new URL('./visual-shell.html', import.meta.url));
// How a visual reads, the rules Claude's own artifacts follow (agent-briefs.mjs pageStep).
export const DESIGN_RULES = 'Design rules: lead with the answer, the header saying what was decided in one line and two or three sentences under it; one idea per section, each frame captioned with its point; the shell\'s type scale and spacing, body text at 16px and lines no longer than about 70 characters; neutral surfaces with one accent colour, used for what the owner should notice; no gradients, shadows, emoji or decoration that carries no meaning; real content, never lorem ipsum or placeholders; a table for a comparison, a diagram for a flow, a screen for a look; every colour from the board\'s variables, so it reads in the dark and the light theme alike.';
