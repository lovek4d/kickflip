# What a task needs from the owner reads in a few words

Status: accepted (lovek4d/kickflip#1973). Supersedes in part [a prototype of several takes asks which way you lean](2026-12-24-0815-a-prototype-of-several-takes-asks-which-way-you-lean.md), its wording only.

A task's Next line was worded differently in each place that wrote it: an action's label, Next, the Needs you line and the screen reader's label each said the same thing in their own words, some of them a sentence ("Approved, Merge shows once CI and the merge state allow", "Prototypes ready: which way do you lean?"). The owner: "next should always be tidy and concise, "review prototype" or "review 3 prototypes" etc. "review x questions" and so on".

## Decision

- **One place holds the words**, `board/next-words.mjs`, and every one of those places reads them.
- **Open questions read what to review**: "Review question", "Review 2 questions", "Review prototype", "Review 3 prototypes", and "Review 3 prototypes, 1 question" when both are open. A prototype is counted per option, today's design (the option marked `existing`) left out.
- **The rest are a verb or two**: "Review script", "Run steps, then merge", "Merge", "Start", "Done", "Waiting for CI" (or "Approved, waiting for CI"), "Waiting for the orchestrator".
- **A line that carries its own facts keeps them**: an owner step's words, a stall's reason, why a Merge was refused, a red CI's checks, a reply to an outside message, a draft PR's number.
- **The blue "N open items" mark stays**: it is a count, not the Next line.
- **A prototype question names the choice**, such as "Where should the Scripts button sit?", with no "lean". Its answer informs the task as before.

The orchestrator's own `item set --next` words are free text; its help asks for a few words starting with a verb.
