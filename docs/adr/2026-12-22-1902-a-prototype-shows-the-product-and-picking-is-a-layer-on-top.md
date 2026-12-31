# A prototype shows the product, and picking is a layer on top

Status: accepted (lovek4d/kickflip#1895). Narrows the uses [a visual is a page an agent draws for a thread](2026-11-05-1921-a-visual-is-a-page-an-agent-draws-for-a-thread.md) gave a visual.

Amended by [A prototype is one design unless the owner asks for several](2026-12-30-2350-a-prototype-is-one-design-unless-the-owner-asks-for-several.md): the planner no longer draws several for a real choice it finds.

Amended by [A prototype's versions work as a visual's do](2026-12-31-0750-a-prototypes-versions-work-as-a-visuals-do.md): `--replaces <page>` takes the place of `--follows <topic>`, and a new version draws as one.

Amended by [A prototype's options are one page](2026-12-31-2340-a-prototypes-options-are-one-page.md): the options share one page and its state, and a switch changes only the open part.

A prototype was defined as the options of one owner question: it reached the owner only through a question with a pick, so a design with nothing to choose still had to be picked, and an agent wanting to show the product's screens with no choice drew a visual instead. The owner drew the line differently: a prototype is what the product will look like and how it behaves, one version being the base and several versions with a pick a layer on top; a visual is for data, research or a workflow.

## Decision

- **One version is shown.** `prototype show <task> --topic <topic> [--follows <topic>]` takes a recorded prototype of one take on that task, runs the same render check a question's takes get, and writes a thread line, kind `prototype`, linking `prototype-<topic>.html`. It appends a "Shown prototype" notes section naming the take's file as the design the build follows. It asks nothing: the owner replies with changes or taps Start, and Start is the yes. It never holds the task from going ready.
- **Each version is its own line.** A later version is a new prototype, shown with its own line; an earlier line keeps opening its own version. `--follows` names the task's earlier prototype the new one replaces as the design, and the notes say so, so the build follows the newest shown or picked one for each part of the design.
- **Several versions keep the question.** A prototype of several takes goes to the owner as a question whose url is `prototype-<topic>.html?q=<id>`, with the pick, rounds and gate as before. A question's own Prototype request still draws its next round to pick from.
- **A pick question is a prototype url with `?q=`.** The board reads a question as a prototype round, a pick or a gate only from that url. A bare `prototype-<topic>.html` is accepted on a question only once that prototype was shown on its task, and it only links the page.
- **The planner draws one by default.** It draws several only for a real choice in how the design looks or behaves, each the whole design with only the open part differing, and each open part its own set of versions. A prototype planner that showed one, with no question open, sends the task back to discussing, as a research planner's report does.
- **The viewer has no pager for one take**: no ‹ ›, no arrow keys, no swipe, no pick. A shown page finds its task by its page in the task's prototypes, and the Round pill and its sheet list the shown versions with the rounds, oldest first.
- **A visual never draws the product's screens.** Visuals already on tasks stay.

## Consequences

- The shown versions are read from the thread, which the board already loads, so no new file holds them.
- The prototype records left `board/questions.mjs` for `board/prototypes.mjs`, and the round helpers left `board/domain.mjs` for `board/prototype-rounds.mjs`.
- The task's own page gains no button: the thread's links are where a shown prototype is found.

Considered: a Looks right button to accept a shown version, and a View prototype button on the task. The owner chose Start as the yes and the thread link alone.
