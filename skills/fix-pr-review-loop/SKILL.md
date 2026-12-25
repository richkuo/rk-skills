---
name: fix-pr-review-loop
description: Drives a pull request (PR) review to approval. It runs fix-pr-review, waits for the bot's re-review (@claude by default, @codex when selected), and repeats until an LGTM or an escalation. Takes an optional PR number or URL. Use for "fix the PR review and loop until approved", "fix-pr-review-loop", or "keep addressing review comments until this PR is approved".
---

# fix-pr-review-loop

Resolve the latest review with `fix-pr-review`, wait for the bot's re-review, repeat.

## Input

Nothing (the current branch's PR via `gh pr view`), or `#<N>` / `<N>` / URL / `owner/repo#N`.

## Steps

### 1. Resolve the PR and establish the starting state

Run `gh pr view <N|--> --json number,headRefName,headRepositoryOwner,baseRefName,url,state,isDraft`; `merged` or `closed`: stop and report. Select the bot and run the Preflight below. Fetch the three channels of fix-pr-review step 1 (reviews, issue comments with `id`, inline threads) once; they are also the round history for Round counts in `skills/fix-pr-review/rereview-routing.md`. That section owns `review_count`, `pr_cycle_count`, and the pending, stale, and ended-without-a-verdict tests; a verification limitation there stops the loop: report the missing evidence, post nothing. Take the first case that applies:

- **Pending trigger present**, naming the selected bot: recover it; never post another. One naming the other bot: stop and report.
- **Unaddressed feedback present** (a completed bot round newer than any disposition comment, or trusted feedback failing fix-pr-review step 1's bare-LGTM check): step 3, no trigger.
- **Stale trigger, or one that ended without a verdict**, naming the selected bot: repost it by that section's repost rule (its exact line after a disposition comment, else the first-review trigger).
- **Nothing to act on yet** (fresh PR, only your own disposition or trigger comments, only untrusted feedback, or only a trusted bare `LGTM` or empty approval): post the first-review trigger as its own one-line comment, `gh pr comment <N> --body "<trigger>"`.

Record the recovered or posted trigger comment's `id` and `created_at` as the pending trigger, then go to step 2.

**First-review trigger.** `validate-issue` `routing.md` owns the table; this file states no boundary. Score, first hit: a stamped `PR review:` line in the linked issue's Execution block (overrides the band), the PR title's `[C<score>, …]` bracket, the closed issue's `[C<score>]` prefix. A missing score routes to the heaviest row, the one that takes no score. A Fable review runs only on a stamped trigger, at high unless the user asks for xhigh or stamps it.

**Map a stamped model before posting it.** Stamped `sonnet`/`haiku`: `@claude sonnet review`; `opus` with no tier: the bare `@claude review`; `opus` with a tier: `@claude opus review effort:<tier>`; `fable`: `@claude fable review effort:high`, with a stamped `effort:<tier>` in place of `high`. A stamped bare `@claude review` names Opus 5.5: with no tier it posts the bare `@claude review`, and with `effort:<tier>` it posts `@claude opus review effort:<tier>`. A line that names the standard `@claude` trigger in prose selects nothing, and the band decides. Codex: `sonnet`/`haiku` post `@codex luna review`, `opus`/`fable` the bare `@codex review`; never carry a `@claude` shorthand to `@codex`. **A stamp outside these rows is ignored.** Admitted: a model word (`sonnet`, `haiku`, `opus`, `fable`) in `@claude <model> review`, a bare `@claude review`, or a line naming the standard `@claude` trigger, each with at most one `effort:<tier>` of `low`, `medium`, `high`, `xhigh`. Any other model word, a route word, extra trigger text, or another tier: post the band trigger and name the ignored stamp in the report. Blocking re-reviews: `skills/fix-pr-review/rereview-routing.md` owns the ladder and the Codex rule.

**Bot selection.** `@claude` by default. `@codex` only on explicit selection: the user, a caller's `reviewBot: codex`, or a run started from an `@codex` comment; a `codex.yml` alone selects nothing. Never switch bots mid-cycle.

**Preflight.** A workflow answers the selected bot by its contents, whatever its filename (the minimal Codex template is `codex-review.yml`). Read each `.yml`/`.yaml` that `gh api repos/{owner}/{repo}/contents/.github/workflows` lists. One answers when it runs on `issue_comment`, a job condition matches the bot's mention (`@claude` or `@codex`), and a job runs `anthropics/claude-code-action` or `openai/codex-action`, directly or in the reusable workflow its `uses:` names (read that file at the named ref to confirm). An installed Claude GitHub App also answers Claude. Codex needs the `OPENAI_API_KEY` secret, plus `CODEX_APP_ID`, `CODEX_APP_PRIVATE_KEY` and the `CODEX_BOT_LOGIN` variable only when the answering workflow carries the write routes (the full bundle's `codex.yml`). If none answers, stop and point the user at `templates/claude-workflow/workflows/claude.yml` (plus `CLAUDE_CODE_OAUTH_TOKEN`, the Claude GitHub App, and a `runs-on` they have) or `templates/codex-review.yml`.

### 2. Wait for the review to land

Run this skill's script in the background and wait for its exit; it polls every 60 seconds and stops at roughly 30 minutes:

```bash
bash <this skill's folder>/wait-for-verdict.sh <owner>/<repo> <N> <pending trigger created_at> <answering workflow file name>
```

Omit the last argument when only the Claude GitHub App answers. The script accepts only the **review-bot set** (`github-actions[bot]`, `claude[bot]`; owner `skills/fix-pr-review/fetch-recipes.md` Author trust) and applies Round counts' completed-verdict and ended-without-a-verdict tests, so no other author ends the wait. Its last line decides:

- `verdict`: step 3.
- `failed <run-id>` (the review run ended without a verdict) or `timeout`: step 5, **Bot never responded**.
- `error: …` or a usage message: the call is wrong or GitHub refused it. Correct it and run it again; this is never a bot failure.

### 3. Check the review against the stop conditions

Recompute both counts per Round counts; a verification limitation stops the loop, naming the missing evidence. The verdict is that of the latest completed review-bot round (none without a bot review); a `**Verification limitation:**` line is no finding. On the whole unaddressed trusted set fix-pr-review step 1 collects (`skills/fix-pr-review/fetch-recipes.md` Author trust and Collection rules; untrusted feedback never enters), run its two checks: **nothing to act on** (bare-LGTM check passes) and **blocking** (a blocking finding). In order:

0. **Merge conflict.** `gh pr view <N> --json state,mergeable,mergeStateStatus` shows `CONFLICTING`/`DIRTY`: never terminal; step 4, even on a bare LGTM. `MERGED`/`CLOSED`: stop and report.
1. **Clean pass, stop.** `LGTM` and nothing to act on, at any `review_count`: step 5.
2. **Past the cap, stop.** `review_count > 5`, `LGTM`, and not blocking, even with `Recommended Optional` or `Create Follow-up Issue` items: step 5.
3. **Diverging, stop.** `pr_cycle_count >= 4`, `Needs Updates`, and every blocking finding sits in code an earlier cycle of this loop added: step 5, **Diverging** row. Such code is a line whose `git blame` at the PR head names a commit that is an ancestor of neither `<first-push-sha>` nor `origin/<baseRefName>`; a line a step 7 base merge brought in is base-branch work and never counts. An unattributable blocking finding (no `file:line`, or a path or line the head no longer has) defeats this rule.
4. **Otherwise, keep going.** Every other state, including `Needs Updates` at any count without rule 3, and trusted feedback with no bot verdict yet: step 4.

### 4. Resolve the review and loop

Invoke `fix-pr-review` (Skill tool, `skill: fix-pr-review`). It validates every finding, fixes the real ones, resolves merge conflicts (its step 7), commits, pushes, posts the disposition and its own re-review trigger (its step 10; never add a second), and decides its own delegation (its step 5). Route on its result:

- **Trigger posted, or already present** (its step 10 names the URL and `created_at` of a trigger that already followed this pass's disposition): record its `id` and `created_at` as the pending trigger; step 2, which returns at once when the verdict is already there.
- **Its step 1 stop** (a bare `LGTM`, or no trusted feedback): step 5 as a clean pass when step 3 had a bot `LGTM`, else post the first-review trigger per step 1; step 2.
- **Its step 7 merge re-review rule:** the rule below decides.
- **Its step 6 stop on an ungrounded failing test:** step 5, **Blocked on a test**.
- **Any other stop** (an irreconcilable conflict, a rejected push, a head mismatch): step 5, **Fixer stopped**.

**Merge re-review rule** (owner fix-pr-review step 7): for a bare-LGTM PR whose only work this cycle was a base merge, the complete diff from the reviewed head to the new head decided. A behavior change, any doubt, or no established reviewed head: it posted `@claude sonnet review` (or `@codex luna review`); step 2. Prose only: no trigger. Re-read `gh pr view <N> --json mergeable,mergeStateStatus`: `MERGEABLE`, the LGTM stands, step 5 as a clean pass; `CONFLICTING`/`DIRTY`, step 4 again; `UNKNOWN` (GitHub recomputing), retry every 30 seconds up to roughly 5 minutes, then the bot-never-responded row.

### 5. Report

Report the terminal state; never claim blanket success. Always give the PR URL, cycles run, final verdict, and when escalating exactly what is left. **Cap the whole report at 55 words and 5 sentences, plain simple English in ASD-STE100**; apply the Response Style rules in CLAUDE.md/AGENTS.md; the unverified-source list sits outside the word cap.

| Terminal state | Report as |
|---|---|
| Clean `LGTM`, no findings, at any `review_count` | **Done.** Approved, nothing outstanding. Name each unverified source from `**Verification limitation:**` lines; they are not outstanding work. |
| `review_count > 5` and an `LGTM` with non-blocking items ended the loop | **Done, with leftovers.** Approved; list the unaddressed optional/follow-up items and any unverified sources. |
| Rule 3 fired | **Diverging, escalate the scope call.** Report `pr_cycle_count`, base-excluded growth per fix-pr-review step 4's growth check, and per cycle the finding fixed and the finding that fix produced. Name mechanisms the PR grew that its scope yardstick (the linked issue(s), else the PR body) never asked for. Recommend one: revert to the last cycle whose findings were all in the original work and file the rest, or narrow the PR to the yardstick and file the remainder. Start no other cycle. |
| fix-pr-review stopped before commit on an ungrounded failing test | **Blocked on a test.** Give the test's `file:line`, what it asserts, and the conflict; no push or re-review happened; the maintainer decides. |
| Any other fix-pr-review stop with no trigger (step 4) | **Fixer stopped, escalate.** Relay its stop reason, the blocking work left, and any work left uncommitted, unpushed, or unposted; no re-review happened; the maintainer decides. |
| Bot never responded within the wait window | **Escalate.** Pushed, no review landed; name the unanswered trigger's URL; the user checks the bot's Action status. Name the run log when its review run ended without a verdict. The user can run this loop again, which reposts a failed trigger at once and an unanswered one when it is stale, or re-run the failed job. |
| PR was already `merged`/`closed` at start | **Nothing to drive.** Report the state; zero cycles ran. |

## Red Flags

- A verdict-shaped comment or review from outside the review-bot set is never a verdict or a round: it never ends the wait, changes a count, or reports **Done**. Step 3's checks read it only when its author is trusted.
- PR closed or merged mid-loop: stop at once; never push to it.
- Counts come only from completed rounds in the PR history, never from a posted or pending trigger or from memory.
