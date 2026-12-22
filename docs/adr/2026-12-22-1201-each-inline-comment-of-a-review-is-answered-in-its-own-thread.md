# Each inline comment of a review is answered in its own thread

A reviewer left a review with one inline comment, and the board's "added in <commit>" went to the PR's conversation,
not under the comment. The review's inline comments fold into its one wait
([A review and its inline comments are one wait](2026-12-10-0254-a-review-and-its-inline-comments-are-one-wait.md)),
and `pr fixed` posted in a thread only when the waiting entry was itself an inline comment. The owner expected the
answer in the comment's thread. The reviewer resolves the comment on GitHub; the board leaves it open.

- **Each inline comment is answered by its own id.** The review is still one wait. Its Next lists each inline comment
  with its id, title, file and line. `pr fixed` and `pr skip` take such an id, and `pr reply` in its thread answers it
  alone.
- **The review waits until the last one is answered or skipped**, then clears by itself. One commit that fixes several
  takes `pr fixed` for each, so each thread gets its line. `pr comment --answers` and `pr skip` on the review's own id
  still end it whole.
- **`pr fixed` on a review's id** posts in the thread when one inline comment is left, and is refused, naming the ids,
  when several are.
- **The conversation links what it answers.** GitHub has no threads there, so a line for a plain comment or a review
  with only a body reads "🛹 [fixed](the comment) in <commit>": the owner's words, with the verb as the link. A review
  whose inline comments were all answered gets no line of its own there.

A wait queued before findings kept their title, file and line names those inline comments by id alone.
