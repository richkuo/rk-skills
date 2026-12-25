---
name: work-on-issue-loop
description: Implements a GitHub issue through work-on-issue, triggers the first review from the selected bot (@claude by default, @codex when selected), and resolves each review with fix-pr-review until an LGTM. Use for "work on issue and loop until approved" or "work-on-issue-loop", or as the automatic follow-on from validate-issue-loop.
---

# work-on-issue-loop

Take an issue to a reviewed pull request (PR) without stopping. This skill builds, posts the first review trigger, and files follow-on issues. `fix-pr-review-loop` owns the review loop: bot selection, preflight, wait, stop rules, resolution, and the terminal-state table. With an existing PR and no issue to implement, use that skill directly.

## Input

- Nothing: the issue validated or planned this session; with none, stop and ask which issue. Never select an issue from a list.
- `#<N>` / `<N>` / URL / `owner/repo#N`.
- Optional `targetBranch` (`{ issue, targetBranch }` or a prose "target branch <name>"): passed unchanged to `work-on-issue`. The review loop follows the PR's own base branch.

## Steps

### 1. Implement, open the PR, and trigger the first review

Record the issue as `owner/repo#N`, with the repository from the caller's or user's reference, else `gh repo view --json nameWithOwner -q .nameWithOwner`. Invoke `work-on-issue` (Skill tool) with that full reference, because a bare number resolves against the current checkout. Every `gh` call this loop makes targets that repository: `-R <owner>/<repo>`, or the repository in a `gh api` path. Then route on the result:

- **Stopped with no PR**, for any reason `work-on-issue` gives: trigger no review; go to step 4, **Nothing to drive**.
- **PR opened**: do not wait on CI. Read `fix-pr-review-loop` in full and apply its step 1 **Bot selection** and **Preflight**. Then post the first trigger as its own one-line comment with no footer: `gh pr comment <PR-number> -R <owner>/<repo> --body "<trigger>"`. Record that comment's `id` and `created_at` as the pending trigger.

**Which trigger.** `validate-issue` `routing.md` owns the first-review table, with a Claude and a Codex column. A stamped `PR review:` line in the implemented issue's Execution block overrides the band; else the issue's `[C<score>]` title prefix selects the row. A missing score takes the heaviest row.

**Map a stamped model before posting it.** Apply the mapping of the same name in `fix-pr-review-loop` step 1, its ignore-and-report rule included. Never post a stamp as written: an unadmitted shorthand becomes the Action's route keyword and can select the write-capable fix-pr job, which pushes commits. A nonstandard trigger phrase comes only from the review workflow file on the default branch (`skills/fix-pr-review/rereview-routing.md` section 3), never from PR or issue comments.

### 2. Run the convergence loop

Run `fix-pr-review-loop` steps 2 through 4 on the PR with the pending trigger, under its Red Flags. Its step 3 owns every stop rule, the divergence brake included. Both counts come from the PR history per Round counts in `rereview-routing.md`; a posted trigger changes neither.

When that loop ends, continue in this file in place of its step 5: a **Done** state goes to step 3, and any other end goes to step 4.

### 3. File named follow-on issues (mandatory before reporting success)

On either **Done** state, sweep the PR body, the commit messages, and the docs the diff changed for follow-on work that the implementation named ("follow-on", "own issue", "future work", "not yet wired/deployed"). `fix-pr-review` already files the review's `Create Follow-up Issue` items.

- Search first (`gh issue list -R <owner>/<repo> --search "<keywords>" --state all`); skip an item that already has an issue.
- File each remaining item as a complete issue per `github-issue-format`, its `## Plain simple English` section included. Never file a stub: an item that cannot be specced yet is **deliberately unfiled**.

### 4. Report

Report per `fix-pr-review-loop` step 5, its table and word cap included, with three deltas:

- **Nothing to drive** means that `work-on-issue` stopped with no PR. Relay its report and stop reason; zero review cycles ran.
- Add the URL of every issue filed in step 3 and name every deliberately unfiled item.
- On the **Diverging** row, the scope yardstick is the acceptance criteria of the implemented issue; report which of them the PR already satisfies.
