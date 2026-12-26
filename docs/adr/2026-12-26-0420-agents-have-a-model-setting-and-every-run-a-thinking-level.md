# Agents have a model setting, and every run a thinking level

Status: accepted (lovek4d/kickflip#2121). Amended by [a builder's line starts at its briefing](2026-12-26-0930-a-builders-line-starts-at-its-briefing.md): a build's line names its role, model and level while it runs too.

Amends [Models and land tests are hub settings only](2026-11-18-0800-models-and-land-tests-are-hub-settings-only.md), [One line is an agent's whole run, from its brief to its end](2026-12-26-0230-one-line-is-an-agents-whole-run-from-its-brief-to-its-end.md) and [Every agent resumes where it stopped](2026-12-26-0019-every-agent-resumes-where-it-stopped.md), and makes an exception to [A tap waits for the server to record it](2026-11-03-1850-a-tap-waits-for-the-server-to-record-it.md).

## Context

Hub settings chose the model of builders and of orchestrators, while a grill's, prototype's or reader's was fixed in the code. No setting said how hard any of them thinks, which Claude Code takes as `--effort`. The owner asked for both, with a level for each model.

## Decision

**Agents is a model setting beside Builders and Orchestrators.** It covers grills, readers, prototypes and typed skills: Opus, Auto or Sonnet, Auto until the owner picks. Auto is Sonnet, or the model the orchestrator's brief names, so `item brief --model` goes with every kind of brief. A fixed model wins over a brief's.

**A thinking level is kept for each model of each kind of run**: low, medium, high, xhigh or max. None picked is "default": no `--effort` is passed and Claude Code decides. Dropping a pick removes it from `settings.json` rather than saving a word for it.

**A run keeps the level it started at.** `headless.mjs launchLevel` decides it once, at the launch, from the model the run got, and the run's record keeps it as `effort`, "default" included. A resume passes the record's model and level again, whatever the settings say by then, so it depends on nothing Claude Code keeps with a session. A run from before records kept a level resumes with none passed. A fresh agent that carries on for a stopped planner takes its model and level too. An orchestrator takes a changed level at its next start, as it does a changed model.

**The record's level goes into the run's figures**, so runs at different levels can be compared later.

**An ended run's line names its role, model and level**: "Builder · finished · Sonnet high · notes · 3:12 pm", and "Opus default" where none was picked. A line for a run whose record keeps no level reads as before.

**Board defaults shows a row for each, and a row opens a sheet.** A row is a name and a line of what is set. The sheet has a section for the model and one for each model's level, both always there: the one a fixed model leaves unused says "Not in use now" and still takes a pick.

**A level is picked on rising bars.** They are toggle buttons, at most one pressed. A tap on the picked one drops the pick, which fills every bar grey and reads "default" in grey. A press that moves is a drag: it saves the bar it ends on, once, and never drops the pick. The bars take their steps as a list, so another product's levels fit them.

**Each section saves alone, and its pick shows before the hub answers.** This is the exception to a tap waiting for the server. A finger dragging along the bars needs them to follow it, and a spinner in one section would hold up the next. The heading says Saving… until the hub has the pick on disk, then Saved. One request per section is out at a time, and the newest pick follows it, so the last tap wins. A save that fails shows what the hub holds again with its reason in the section, or in a toast once the sheet has closed.

## Considered

- A Default button beside the bars: tapping the picked bar again does it with nothing more to draw.
- Saving through `HubKit.answers`, as the page's other settings do: it takes one save at a time for the whole page.
- One level per kind of run, whatever its model: the owner wanted them separate.
