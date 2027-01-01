---
name: validate-issue-loop
description: >-
  Validates a GitHub issue with validate-issue, applies its issue edits, then hands off to work-on-issue-loop with no plan stage to reach a reviewed pull request (PR). Stops when validation rejects the issue. Use for "validate and work on this issue", "validate-issue-loop", or "fully automate issue #N".
---

# validate-issue-loop

Chain validate-issue → (conditional) update issue → work-on-issue-loop into one autonomous run. Where validate-issue's `→` next-step line would wait for the user's reply, decide from the verdict yourself.

## Input

Same as fable-validate-loop, including the optional `targetBranch`.

## Steps

Follow **fable-validate-loop steps 1 through 3** with these changes, then run steps 4 and 5 below in place of its steps 4 to 6:

**Step 1 (validation):** invoke `validate-issue` (Skill tool) in place of `fable-validate`, and let it run its steps 0 through 8 in full.

**Step 2 (scope gate):** every row of the STOP table applies except rows (a) to (c), which are for Fable validation only.

**Step 3 (update-issue edits):** apply validate-issue step 11 directly, with the attribution line `Validated with LLM: <session model> | <session tier> | Harness: <harness> | validate-issue-loop`. The read-back and the STOP row are unchanged.

### 4. Hand off to work-on-issue-loop

This chain never plans, even when a plan is due. A plan is due when fable-validate-loop step 4's gate would run fableplan: the signal is `plan: yes`, its safety carve-out applies, or its stamped plan flag is set. Record a due plan for step 5 and continue.

Invoke `work-on-issue-loop` (Skill tool) with the step 1 `owner/repo#N` passed explicitly.

### 5. Report

Report per fable-validate-loop step 6. In place of its plan note, when step 4 recorded a due plan, say that a plan was due and that `validate-fableplan-loop` is the chain that plans. **Cap the whole report at 55 words and 5 sentences, plain simple English in ASD-STE100**; apply the Response Style rules in CLAUDE.md/AGENTS.md.

## Red Flags — STOP

fable-validate-loop's Red Flags table applies, reading `validate-issue` for `fable-validate` and the step 4 handoff for the fableplan run, with three exceptions:

- Its first row reads: never skip validation; this chain has no plan stage and no sanctioned skip.
- Its row for step 2 rows (a) to (c) does not apply.
- Its row for a blocked or failed plan does not apply.
