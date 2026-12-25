---
name: fableplan-loop
description: >-
  Plans a GitHub issue with Fable 5.2 through fableplan, with no validation stage, then hands off to work-on-issue-loop, which builds, opens a pull request (PR), and runs the review loop. Use for "fableplan-loop", "fableplan #N and loop until approved", or "plan #N with fable then drive it to a reviewed PR".
---

# fableplan-loop

Chain fableplan → work-on-issue-loop into one autonomous run: Fable 5.2 plans a GitHub issue and posts the plan on it, then work-on-issue-loop builds that plan, opens a PR that closes the issue, and drives the PR through review.

**Do not skip or reorder the chain.** The plan gates implementation. There is no score gate: fableplan always runs. There is no `validate-issue` step and no issue edit; the chain that validates first is `validate-fableplan-loop`.

## Input

A GitHub issue is **required**: a URL, `#<N>`, bare `<N>`, or `owner/repo#N`. With nothing supplied, use the issue validated or planned in this session; with none, stop and ask. Never pick an issue from a list.

Record the issue as the full reference `owner/repo#N`: the repository from the user's reference, else `gh repo view --json nameWithOwner -q .nameWithOwner`. Every step and every invoked skill gets that reference. Never hand off a bare number, because it resolves against the current checkout.

Optional `targetBranch` (`{ issue, targetBranch }` or a prose "target branch <name>"): passed unchanged to every plan and build step. `work-on-issue` step 1 ("Target") owns its validation.

## Steps

### 0. Pre-plan gate — check the issue is still worth planning

Before any planning, check two things:

- The issue is open: `gh issue view <N> -R <owner>/<repo> --json state,title,url,closedByPullRequestsReferences`.
- No merged or open PR already addresses it: the linked PRs from that call, and each open PR whose branch or body references `#<N>` (`gh pr list -R <owner>/<repo>`, with a `--limit` above its default of 30).

If the issue is closed, or such a PR exists, **do not plan**. Tell the user and ask what to do next (plan anyway, target the existing PR, or stop), and proceed only on their say-so.

### 1. Run fableplan — planning phase only

Invoke `fableplan` (Skill tool) for the recorded `owner/repo#N` under its **"Planning-phase-only invocation" section**, with the harness suffix `fableplan-loop` for the comment footer. Keep the plan's scratchpad file for step 2.

When that section ends the caller's run (a blocked or failed plan, a failed dispatch, or a write by the planning subagent), **stop and report** per it. Never implement unplanned.

### 2. Hand off to work-on-issue-loop

Invoke `work-on-issue-loop` (Skill tool) with the recorded `owner/repo#N` passed explicitly. Point it at the plan's scratchpad file and the posted `## Implementation plan (<model>)` comment. Tell it that the build follows that plan, that deviations follow `work-on-issue` step 2's plan-deviation policy, which you do not narrow, and that the PR body names each one.

It builds, triggers the first review, and runs the review cycles. Its step 2 runs them under the stop rules that `fix-pr-review-loop` step 3 owns.

### 3. Report

Relay work-on-issue-loop's final summary (PR URL, review cycles, final verdict, the model of each fix cycle, follow-on issues filed), prefixed with one line for the head of the chain: plan posted (comment URL). Relay the terminal state under the name that `work-on-issue-loop` step 4 gives it, **Diverging** and **Blocked on a test** included. Only its two **Done** states report a finished review; never imply an approved PR exists when it does not.

**Cap the whole report at 55 words and 5 sentences, plain simple English in ASD-STE100**; apply the Response Style rules in CLAUDE.md/AGENTS.md.

## Red Flags — STOP

| Situation | Action |
|---|---|
| Tempted to build with no ready plan, or to write the plan yourself after fableplan stops | Stop and report per step 1 |
| Tempted to stop at the open PR without triggering review | Do not stop there; work-on-issue-loop owns the trigger and the review cycles |
