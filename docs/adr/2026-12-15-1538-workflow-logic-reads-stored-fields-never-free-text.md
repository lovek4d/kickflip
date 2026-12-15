# Workflow logic reads stored fields, never free text

The owner: "i don't want text parsing to be a part of the logic in this app's workflows". An earlier plan would have told a Claude session's GitHub post apart by its "written by Claude …" signature line.

- **The rule.** No regex or string matching on a message's body or signature, a title or a command's printed output decides who wrote something, what state a task is in or what happens next.
- **What a decision reads.** A stored field: an event's kind or data, a record's state, a marker the board wrote itself.
- **A missing field is stored where the text is made**, not recovered from the text later.
- **Existing code is not yet held to it.** Each case that breaks the rule is its own task. No test guards the rule.
