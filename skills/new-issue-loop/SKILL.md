---
name: new-issue-loop
description: Files a GitHub issue through new-issue, then hands it to validate-issue-loop, which drives it to a reviewed pull request (PR). Stops when new-issue finds a duplicate or the discussion has not converged on one issue. Use for "new-issue-loop", "create the issue and run it to completion", or "file this and fully automate it".
---

# new-issue-loop

Chain new-issue → validate-issue-loop into one autonomous run with no human between steps.

**Do not skip filing a complete issue.** Every step of new-issue still runs. The step 3 handoff replaces only the next-step offer and the plan question in new-issue's report.

## Input

Same as new-issue.

## Steps

### 1. Run new-issue

Invoke `new-issue` (Skill tool) with the user's input and let it run fully. Record the created issue as the full reference `owner/repo#N`, taken from the issue URL in its report.

### 2. Stop gate — cases the loop can't safely continue

Apply the "none converged" row before new-issue files anything.

| Condition | Action |
|---|---|
| An open issue or PR already covers the work | **STOP.** Report the duplicate and new-issue's offer to update or comment on it; do not merge scopes yourself. |
| The conversation held several distinct candidates and none clearly converged | **STOP.** Report the candidates and ask which to file. Never bundle them. |
| new-issue filed no issue for any other reason | **STOP.** Report the reason. |
| new-issue filed one issue and named unfiled candidates or follow-ups | Continue with the filed issue only. Name the others in the final report; never file them yourself. |

### 3. Hand off to validate-issue-loop

Invoke `validate-issue-loop` (Skill tool) with the step 1 `owner/repo#N` passed explicitly, whichever repository it names. Run it even though this session wrote the issue: validation re-traces the claims independently. When one of its stops ends the run, relay it as a stop; never override it or implement anyway.

`validate-issue-loop` owns the `plan: yes` signal: it never plans, and its report says when a plan was due. Add no plan gate here.

### 4. Report

Relay validate-issue-loop's final report (PR URL, review cycles, verdict, any due-plan note), prefixed with one line: the filed issue's number and URL, its complexity score, and any unfiled candidates or follow-ups. **Cap the whole report at 55 words and 5 sentences, plain simple English in ASD-STE100**; apply the Response Style rules in CLAUDE.md/AGENTS.md.

## Red Flags — STOP

- Tempted to skip new-issue's grounding or duplicate check to reach implementation faster: never.
- Tempted to hand off a bare number or no reference: always pass the step 1 `owner/repo#N`.
