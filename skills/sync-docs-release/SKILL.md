---
name: sync-docs-release
description: Syncs the docs and then cuts a release in one run. It runs sync-docs through its own docs pull request, an optional merge of that PR, then create-release, and stops with no release when the sync is blocked. Use for "sync docs and release", "sync and cut a release", or "update docs and publish a release".
---

# sync-docs-release

Run the three steps in order, all in the main session. Never delegate a step to a subagent.

## Step 1 — Sync docs

Invoke the `sync-docs` skill via the Skill tool and follow it to completion, passing the user's request and any session context (target branch, last-sync SHA, specific files). It ends with "no doc changes", an open docs PR, or **blocked**. Summarize the doc edits and the PR for the user.

On **blocked**, end the run with no release. Report each guide, its original and proposed byte counts, and the limit and its source. For an agent guide contract failure, report instead the cause, the command, its exit status, and its output. In both cases, name the worktree that sync-docs kept.

## Step 2 — Decide how the docs PR relates to the release

With no doc changes, go to Step 3.

When the caller's approved plan already authorizes the docs-sync PR and its merge (as the `milestone-workflow` close-out does with merging on), take the merge-then-release choice without asking. Otherwise ask the user once (AskUserQuestion):

- **Merge the doc PR once its checks pass, then release from the updated default branch** (recommend this one).
- **Release now without the doc changes**, leaving the PR open.
- **Stop here** with no release.

Never merge the docs PR without that answer or that plan. The user's answer covers this one merge and never the version-bump PR merge that create-release asks about.

## Step 3 — Create a release

On "stop here", end the run.

**Merge-then-release only:**

1. Read [create-release](../create-release/SKILL.md) and record the docs PR's `headRefOid`.
2. Merge the docs PR by the rules of the `create-release` step 4 **Merge** bullet: its check wait, its no-checks rule, its merge method, and `--match-head-commit <headRefOid>`. Skip its merge question, which Step 2 settled. A failing or pending check, or a blocked merge, ends the run with the PR open and no release.
3. Read `gh pr view <n> --json state,mergeCommit`. When `state` is not `MERGED` (a merge queue holds the PR, or `gh pr merge` only enabled auto-merge), report the state and end the run with no release.
4. Run `git fetch origin`. If `git merge-base --is-ancestor <mergeCommit.oid> "origin/$DEFAULT"` fails, report it and end the run with no release.

**Every release path:** if the sync-docs worktree still exists, remove it (`git worktree remove <path>`; the branch and the PR stay). Do not check out or pull the local default branch. Then follow the `create-release` skill from its preconditions to completion, invoking it via the Skill tool unless you already read it above. Carry over the user's context (target version or bump type, release-notes specifics) and how the doc changes landed (the PR number and merge commit, or that they are still unmerged).

Report the tag and the release URL to the user.
