// [A read finds an archived task where it lies](../docs/adr/2026-12-25-1610-a-read-finds-an-archived-task-where-it-lies.md)
// What the code now running is part of, by name: a command ("item set", commands.mjs runCommand), a request ("POST
// /api/x", rebuild-stats.mjs askedBy) or one of the server's own checks ("Lane settle", board-pass.mjs). A command a
// request runs reads as the command.
import { AsyncLocalStorage } from 'node:async_hooks';

/** @type {AsyncLocalStorage<string>} */
const scope = new AsyncLocalStorage();
/** @template T @param {string} name @param {() => T} fn @returns {T} */
export const inCause = (name, fn) => scope.run(name, fn);
// → the name, or undefined outside all of them
export const causeNow = () => scope.getStore();
