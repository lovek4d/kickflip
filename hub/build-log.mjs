// What a board's build script printed, read for the try manager (try.mjs). A build script runs tools of the board's own
// choosing, codesign and dev servers among them, which say these two things only in words, so matching them here is an
// exception to the rule that no logic reads printed text
// (docs/adr/2026-12-21-0140-a-commands-result-is-read-from-its-exit-code-and-json.md).

// codesign's error, or a tool's own words, when the host's login keychain is locked.
const KEYCHAIN = /errSecInternalComponent|keychain[^\n]*\blocked\b|\blocked\b[^\n]*keychain/i;
export const keychainLocked = (line) => KEYCHAIN.test(line);

// Whether a serve's log names worktree, as a dev server does when it refuses to run beside the one serving there (next
// dev prints the other server's Dir).
export const namesWorktree = (log, worktree) => log.includes(worktree);
