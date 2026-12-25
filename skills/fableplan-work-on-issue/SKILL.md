---
name: fableplan-work-on-issue
description: >-
  Plans a GitHub issue with Fable 5.2 through fableplan, then hands off to work-on-issue, which builds and opens a pull request (PR). It runs no validation and no review loop, and it stops at the open PR. Use for "fableplan-work-on-issue", "fableplan and work on #N", or "plan #N with fable then implement it".
---

# fableplan-work-on-issue

Chain fableplan → work-on-issue into one autonomous run: Fable 5.2 plans a GitHub issue and posts the plan on it, then work-on-issue builds that plan and opens a PR that closes the issue.

This is **fableplan-loop with the review loop removed**. Read [fableplan-loop](../fableplan-loop/SKILL.md) completely and follow all of it (introduction, Input, steps 0 through 3, Red Flags), reading `work-on-issue` for `work-on-issue-loop`, with these changes:

- **Step 1 (fableplan):** the harness suffix is `fableplan-work-on-issue`.
- **Step 2 (handoff):** invoke `work-on-issue` (Skill tool) with the same `owner/repo#N`, plan pointers, and deviation instruction. The run ends at the open PR. **Never request or trigger a review here**, and ignore the Red Flags row that says to continue into review. If the user wants the PR driven through review, point them at `fix-pr-review-loop` for the open PR, or at `fableplan-loop` or `validate-fableplan-loop` for a full run.
- **Step 3 (report):** in place of the review results and terminal states, relay work-on-issue's final summary, prefixed with one line for the head of the chain: plan posted (comment URL). If work-on-issue stopped at one of its own gates, report why; never imply a PR exists when it does not. **Cap the whole report at 55 words and 5 sentences, plain simple English in ASD-STE100**; apply the Response Style rules in CLAUDE.md/AGENTS.md.
