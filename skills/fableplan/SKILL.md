---
name: fableplan
description: Plans a task through a Fable 5.2 Plan subagent, checks the plan against the code, and posts it as a comment when a GitHub issue is referenced, then stops. It never builds; `work-on-issue` or `fableplan-work-on-issue` builds from the plan. Use for "/fableplan", "fableplan this", or "plan this with fable".
---

# fableplan

A **Fable 5.2** Plan subagent writes the plan. The main agent checks it, posts it, and stops. Neither one builds: no worktree, no code edits, no pull request.

This skill is `issueplan` in subagent mode with a Fable 5.2 planner. Read [issueplan](../issueplan/SKILL.md) completely before step 1. Each step below runs the `issueplan` part it names, with the changes it lists. No request selects the in-session mode of `issueplan` here; it runs only under the ladder exception in the last section.

## Input

As the Input of `issueplan`, without its mode rule. A caller can also give a validation verdict or report for the planner, and a harness suffix for the footer.

## Steps

### 1. Resolve the GitHub issue and the tier

Run `issueplan` step 1. Then set the planning tier. It is the tier the user or a calling skill asked for, when one of them asked for one. Otherwise it is `high` when the `[C<score>]` title prefix is 90 or higher or there is no score (no prefix, or a task with no issue), and `medium` below 90. A **Plan effort** line in the body's `## Execution` block is ignored; say so when one is present.

### 2. Dispatch the Fable 5.2 Plan subagent

Do not plan the task yourself first. **Load the `fable-dispatch` skill before dispatching.** It owns the path to Fable 5.2, the Agent parameters, the prompt blocks, the snapshot diff, the retry, and attribution. The dispatch is the subagent mode of `issueplan` step 2, with these changes:

- `model`: `fable`, and `effort`: the step 1 tier.
- A caller's validation verdict or report goes into the prompt inside its own `fable-dispatch` section 7 untrusted-data block, never outside one.

When the plan arrives: save it verbatim to a scratchpad file at once (the plan file of `issueplan`); run the section 7 snapshot diff; **record the model that served, the tier, and whether the tier was honored**, per `fable-dispatch` section 6.

### 3. Check the plan against the code

Run the check of `issueplan` step 2 and the classification of `issueplan` step 3. Note each fix you make and update the scratchpad file. When you cannot correct the plan, the `issueplan` step 3 classification decides between a blocked plan and a failed one. Never re-dispatch on your own, and never write a replacement plan yourself.

### 4. Post the plan to the GitHub issue (only if one was resolved in step 1)

Post as `issueplan` step 3 says, with two changes. The tag in the heading is the model that served, from step 2's record (`Fable 5.2` when Fable served): `## Implementation plan (Fable 5.2)` for a ready plan, `## Blocked plan (Fable 5.2)` for a blocked one. The footer is:

```
---
Created with LLM: <model that served> | <effort that ran> | Harness: <harness> | fableplan
```

Fill the model and effort from step 2's record, never from a constant; `<harness>` per `fable-dispatch` section 6. Never update the comment afterwards.

### 5. Report and stop

Report as `issueplan` step 3 says. Say in one line if step 2 could not honor the requested tier; otherwise say nothing about tiers. Then stop and keep the scratchpad file. Never ask whether to build and never build; `work-on-issue` builds from the posted plan when the user asks for it.

## Planning-phase-only invocation

Wrapper skills (the validate chains, `fableplan-loop`, `fableplan-work-on-issue`, `codex-validate-fableplan-work-on-issue`) invoke this skill for its plan. Every invocation stops after step 5, and the caller owns implementation:

- Use the caller's harness suffix in place of `fableplan` in step 4's footer.
- Ask the user nothing in step 3. No user is present, so an open product decision is a blocker.
- A blocked plan ends the caller's run after step 4 posts it. The caller reports the blocker and the comment URL, and no builder adopts the plan.
- A failed plan ends the caller's run with nothing posted. The caller reports what fails.
- On a dispatch that fails after the `fable-dispatch` section 7 retry, stop, post nothing, and report to the caller. Never plan the task yourself in fableplan's place, except under `fable-dispatch` ladder step 3(c): when no subagent facility exists and `command -v claude` fails, plan inline as a reported downgrade under the in-session mode of `issueplan` (its snapshot, its read-only rule, and its diff before the post), with the step 4 heading and footer naming the model that planned.
- When the step 2 snapshot diff shows that the planning subagent wrote, stop before step 4 and report the changed paths to the caller. Do not ask about a revert, revert, or post the plan; the caller relays the state and the user decides.
