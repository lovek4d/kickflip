# A root GLOSSARY.md is the repo's glossary

A repo that keeps its glossary in a root `GLOSSARY.md` got a task to write `CONTEXT.md` on each new board (lovek4d/kickflip#1662). Amends [onboarding cards cover only what the repo lacks](2026-11-16-1100-onboarding-cards-cover-only-what-the-repo-lacks.md).

- **What counts.** A file named `CONTEXT.md` or `GLOSSARY.md` at the root of main's tree (`board/main-tree.mjs`). `CONTEXT.md` wins when both are there.
- **Onboarding.** Either file leaves the glossary part out of the tasks, and the ADR task names the file the repo has. A repo with neither is asked to write `CONTEXT.md`.
- **Briefs.** A planner, research or reviewer brief names the file the repo has as it is written, else `CONTEXT.md`.

Considered: counting a `GLOSSARY.md` below the root, such as one per app. A brief names one file for the whole repo, so only a root one does.
