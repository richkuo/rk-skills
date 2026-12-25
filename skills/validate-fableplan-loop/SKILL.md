---
name: validate-fableplan-loop
description: >-
  Validates a GitHub issue with validate-issue on the session model, posts a Fable 5.2 plan when the score gate, a safety flag, or a `plan first` stamp calls for one, then hands off to work-on-issue-loop. The non-Fable-validation counterpart to fable-validate-loop. Use for "validate-fableplan-loop", "validate, plan, and work on #N", or "validate and fableplan and fully automate #N".
---

# validate-fableplan-loop

This is **fable-validate-loop with validation on the session model**: the plain `validate-issue` skill takes the place of the Fable 5.2 validation subagent.

## Input

Same as fable-validate-loop, including the optional `targetBranch`.

## Steps

Follow **fable-validate-loop steps 1 through 6** in order, with these changes:

**Step 1 (validation):** invoke `validate-issue` (Skill tool) in place of `fable-validate`, and let it run its steps 0 through 8 in full.

**Step 2 (scope gate):** every row of the STOP table applies except rows (a) to (c), which are for Fable validation only.

**Step 3 (update-issue edits):** apply validate-issue step 11 directly, with the attribution line `Validated with LLM: <session model> | <session tier> | Harness: <harness> | validate-fableplan-loop`. The read-back and the STOP row are unchanged.

**Step 4 (fableplan):** the score gate, safety carve-out, and stamped plan flag apply unchanged. When fableplan runs, the verdict you give the planner is validate-issue's full report, verdict line included, and the harness suffix is `validate-fableplan-loop`.

**Step 5 (handoff)** applies unchanged, including the plan-deviation policy.

**Step 6 (report)** applies unchanged. **Cap the whole report at 55 words and 5 sentences, plain simple English in ASD-STE100**; apply the Response Style rules in CLAUDE.md/AGENTS.md.

## Red Flags — STOP

fable-validate-loop's Red Flags table applies, reading `validate-issue` for `fable-validate`, except its row for step 2 rows (a) to (c).
