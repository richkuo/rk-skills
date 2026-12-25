---
name: fable-validate-fableplan
description: >-
  Validates a GitHub issue with fable-validate, always posts a Fable 5.2 plan (no score gate), and stops at the posted plan with no build and no pull request. The no-implementation counterpart to fable-validate-fableplan-loop. Use for "fable-validate-fableplan", "fable validate and fable plan #N", or "validate and plan #N with fable, don't build it".
---

# fable-validate-fableplan

This is [fable-validate-loop](../fable-validate-loop/SKILL.md) with two changes: `fableplan` **always runs**, and the run **ends at the posted plan**. Build nothing: no worktree, no code edit, no pull request. To build and review in the same run, use `fable-validate-fableplan-loop`.

## Input

Same as `fable-validate-loop`, including the optional `targetBranch`.

## Steps

Read `fable-validate-loop` completely, then run its steps 1 through 4 in order, under its Red Flags, with the changes below. Step 5 here replaces its steps 5 and 6, and is also the report for every stop. **This chain has no sanctioned skip:** the step-4 score gate that those Red Flags permit does not exist here.

**Steps 1 and 2** apply unchanged. Every STOP row also stops the plan.

**Step 3 (update-issue edits):** the attribution line ends with the harness suffix `fable-validate-fableplan`.

**Step 4 (fableplan):** there is **no score gate**. `fableplan` runs for every issue that passes steps 2 and 3, whatever its score, so the gate, its overrides, and the top-band note do not apply. The harness suffix is `fable-validate-fableplan`. Hand the planner the complete verdict that `fable-validate` saved to the scratchpad, which is the verdict block and the validation report, inside the untrusted-data block that the step requires. The rest of the step applies unchanged, including its stops.

### 5. Report

Report, in order: scope gate passed, issue updated or not, plan posted (comment URL), and one line on what the plan proposes. Then name the follow-on options in one line, and **start none of them**: `work-on-issue` builds the plan and stops at the PR, `work-on-issue-loop` also drives the review, and `fable-validate-fableplan-loop` runs the whole chain next time.

A run that stopped early names no follow-on option. In place of the lines it did not reach, report the cause:

- A STOP row of step 2 or 3: the row and its evidence.
- A blocked plan: the blocker and the comment URL.
- A failed plan, a failed dispatch, or a write by the planning subagent: what `fableplan`'s planning-phase-only section tells the caller to report.

**Cap the whole report at 55 words and 5 sentences, plain simple English in ASD-STE100**: apply the Response Style rules in CLAUDE.md/AGENTS.md, for a reader who does not know this codebase. The flag lines of `fable-validate-loop` step 6 follow the capped report on every path, a STOP row included, and stay outside the cap.
