# The prototype pages take the app's file list

Status: accepted, 2026-12-23 (#1915)

Amends [The prototype template loads every script app.html does](2026-11-07-1100-the-prototype-template-loads-every-app-script.md)
on how it gets them.

## Context

`prototype.html` and `prototype-stage.html` each repeated `app.html`'s list of stylesheets and scripts by hand, and a
test only checked that the script copies matched. The server already fills both pages in.

## Decision

The templates hold `{{appStyles}}` and `{{appScripts}}`, which `board/prototype-page.mjs` fills from `app.html`, parsed
by `hub/bundle.mjs` `listedFiles`. The scripts `app.html` marks `data-late` are among them, in its order: a prototype
page has no shell to load them later. The files are linked one by one, by name beside the page, as before.

## Consequences

A stylesheet or script added to `app.html` reaches both prototype pages with no other edit.

## Considered

Linking the app's bundles: the hub alone builds them, and `render-check.mjs` serves the stage without a hub.
