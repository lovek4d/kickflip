// The pr commands' lines of board.mjs's USAGE, which takes them in place: the commands that read and write a
// task's PRs on GitHub.
export const PR_USAGE = `  pr <file>/<id>   one JSON line per PR on the task, in its order: the PR's repo, state, checks and new events, using
      the board's github-login and the task's gh_since
  pr comment <pr> --body <text> [--answers <id,…>]   posts Claude's words on PR <pr> through gh, a number in the
      board's repo or owner/repo#<n> for a task's PR in another,
  pr reply <pr> <comment id> --body <text>   or replies in that review comment's thread, as the board's github-login
      (else gh's account), ending them with a blank line, the signature, a blank
      line and <!-- claude-bridge -->, the marker pr reads as Claude's own. Refuses words that already carry either.
      Prints the post's url. A reply clears the
      waiting inline comment it answers and the replies in its thread, a review's inline comment alone, the review with
      its last; --answers clears the waiting comments and reviews it names, refusing one not waiting before anything posts. Words go back only to a comment naming
      kickflip: a reply needs one waiting in its thread, --answers every one it names, and a comment with no
      --answers one waiting on that PR
  pr body <pr> --file <md> [--force]   replaces PR <pr>'s description, the only way to edit one. Refuses a blank body,
      a PR it can't read, and one under half the current length unless --force; saves the old body under the task's
      data/pr-bodies and prints its path; keeps the old body's "🤖 Generated with" footer
  pr fixed <file>/<id> <comment id> --verb removed|fixed|added --commit <sha>   posts on a waiting PR comment, anyone's,
      that a pushed commit fixed, where it was written, only "🛹 <verb> in <commit>", the commit linked, and clears its
      wait. A review's inline comment takes it in its thread, by its own id; the review's id serves when one is left.
      In the PR's conversation the verb links the comment. Refuses any other verb and a commit not on the PR's branch
  pr rereview <file>/<id>   on each PR of the task that changed after its newest approval, asks that approver to look
      again in a fixed line naming the head commit, once per head: a PR already asked at its head is skipped. Refused
      when none is left to ask
  pr skip <file>/<id> <comment id> --why <text>   clears a waiting PR comment once handled with no words back (a
      question for the owner, or nothing; a pushed fix takes pr fixed), with a thread line giving what was done. A
      review's inline comment goes by its own id; the review's id clears it whole`;
