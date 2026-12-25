# Split issue procedure (validate-issue SKILL.md step 12)

Apply the verdict's step 7 disposition from the checkout, with no worktree. Each part lives in exactly one issue: folded and core parts stay in the parent and are never filed.

- **Split** or **Umbrella**: file each unfolded part the disposition names in `REPO` per `new-issue` steps 1 and 6: duplicate check (a hit is linked and never filed), then a complete issue with its own scored title, rationale line, problem, goal, approach, acceptance criteria, `## Plain simple English` section, and `Created` footer. Then edit the parent per [issue-editing.md](issue-editing.md). **Umbrella** makes it a checklist linking every child, with each folded part as a line. **Split** narrows it to its core part, linking the others.
- **Narrow**: file nothing. Edit the parent per [issue-editing.md](issue-editing.md) to its core and move extras to a Future note.

Report every new issue URL and the parent edit.
