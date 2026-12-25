---
name: fableplan
description: Plans a task through a Fable 5.2 Plan subagent, checks the plan against the code, and posts it as a comment when a GitHub issue is referenced, then stops. It never builds; `work-on-issue` or `fableplan-work-on-issue` builds from the plan. Use for "/fableplan", "fableplan this", or "plan this with fable".
---

# fableplan

This skill is `issueplan` in subagent mode with a **Fable 5.2** planner. It stops at the plan and never builds. Before step 1, read [issueplan](../issueplan/SKILL.md) completely and load the `fable-dispatch` skill, in parallel. Each step below runs the `issueplan` part it names, with the changes it lists.

## Input

As the Input of `issueplan`, without its mode rule: no request selects in-session mode here. A caller can also give a validation verdict or report for the planner, and a harness suffix for the footer.

## Steps

### 1. Resolve the GitHub issue and the tier

Run `issueplan` step 1. Then set the planning tier: the tier the user asked for, else `high` when the `[C<score>]` title prefix is 90 or higher or there is no score (no prefix, or a task with no issue), else `medium`. Ignore a **Plan effort** line in the body's `## Execution` block, and say so when one is present.

### 2. Dispatch the Fable 5.2 Plan subagent

Dispatch through `fable-dispatch`, as the subagent mode of `issueplan` step 2 says, with these changes:

- `model`: `fable`, and `effort`: the step 1 tier.
- A caller's validation verdict or report goes into the prompt inside its own `fable-dispatch` section 7 untrusted-data block, never outside one.
- When the plan arrives, save it verbatim to the plan file at once, before the section 7 snapshot diff. **Record the model that served, the tier, and whether the tier was honored** (`fable-dispatch` section 6).

**Ladder exception.** Only under `fable-dispatch` ladder step 3(c), when no subagent facility exists and `command -v claude` fails, plan inline under the in-session mode of `issueplan`: take its snapshot before you plan, obey its read-only rule, and run its diff before the post. Record the model that planned, and report the downgrade.

### 3. Check the plan against the code

Run the check of `issueplan` step 2 and the classification of `issueplan` step 3. Note each fix you make and update the plan file. When you cannot correct the plan, classify it as blocked or failed; never re-dispatch on your own or write a replacement.

### 4. Post the plan to the GitHub issue (only if one was resolved in step 1)

Post as `issueplan` step 3 says, but fill the heading tag and the footer from step 2's record. When Fable served, the headings are `## Implementation plan (Fable 5.2)` for a ready plan and `## Blocked plan (Fable 5.2)` for a blocked one. The footer, with `<harness>` per `fable-dispatch` section 6, is:

```
---
Created with LLM: <model that served> | <effort that ran> | Harness: <harness> | fableplan
```

Never update the comment afterwards.

### 5. Report and stop

Report and stop as `issueplan` step 3 says. Mention the tier only when step 2 could not honor it, in one line.

## Planning-phase-only invocation

Wrapper skills (the validate chains, `fableplan-loop`, `fableplan-work-on-issue`, `codex-validate-fableplan-work-on-issue`) invoke this skill for its plan and own the implementation. For them:

- Use the caller's harness suffix in place of `fableplan` in step 4's footer.
- Ask the user nothing in step 3. No user is present, so an open product decision is a blocker.
- A blocked plan ends the caller's run after step 4 posts it. The caller reports the blocker and the comment URL, and no builder adopts the plan.
- A failed plan, or a dispatch that fails after the `fable-dispatch` section 7 retry, ends the caller's run with nothing posted. The caller reports what failed. Never plan the task yourself in fableplan's place, except under step 2's ladder step 3(c) exception.
- When the step 2 snapshot diff shows that the planning subagent wrote, stop before step 4 and report the changed paths to the caller. Do not ask about a revert, revert, or post the plan; the caller relays the state and the user decides.
