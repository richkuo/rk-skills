# Close issue procedure (validate-issue SKILL.md step 13)

`SKILL.md` step 13 states when this procedure runs. Below, "step N" is a `SKILL.md` step and "item N" is an item of the list.

Run from the checkout, with no worktree, on `REPO`, `DEFAULT`, and `BASE` from step 0. When `REPO` is not the checkout's `origin`, run every git command as `git -C <clone-dir>` in the clone that step 0 traced (on the `fable-validate` path, the `<clone-dir>` it created for the dispatch); a missing clone stops with an offer to validate again.

A main agent that acts on a relayed verdict and never ran step 0 (`fable-validate`, or a `cli-dispatch` section 9 session pass) rebuilds them first: `REPO` from the issue reference, `DEFAULT` by the step 0 lookup (the named target branch when there is one), and `BASE=$(git rev-parse --verify "<verdict baseline SHA>^{commit}")`. When the verdict states no baseline, or the baseline does not resolve, stop and offer to validate again.

The issue closes before the evidence comment posts, so a close that fails posts nothing:

1. **Check the issue state.** Read `gh issue view <N> --repo "$REPO" --json state,stateReason,updatedAt`.
   - Closed by this procedure earlier in this session, with no evidence comment posted: go to item 5. Closed otherwise: report its state and stop.
   - `updatedAt` differs, for any reason, from the validation read time (step 1; the `Issue updatedAt` line a `fable-validate` result carries; or the read time of record a `cli-dispatch` section 9 session pass recorded): stop and offer to validate again, because the verdict did not trace that change.
2. **Check the evidence at the current tip.** Run `git fetch origin "$DEFAULT"` and set `HEAD_NOW=$(git rev-parse "origin/$DEFAULT")`. A failed fetch leaves `HEAD_NOW` at `BASE`, and the report and the comment state that limitation: the evidence was checked at `BASE` only.
   - The evidence paths are the files the Evidence cites, plus the files each cited merged PR changed: `gh api --paginate "repos/$REPO/pulls/<PR>/files" --jq '.[].filename'` (`gh pr view --json files` stops at 100 files). When that list is shorter than the PR's `changedFiles` (`gh pr view <PR> --repo "$REPO" --json changedFiles`), diff the whole tree in place of the paths.
   - When `HEAD_NOW` differs from `BASE` and `git diff --quiet "$BASE" "$HEAD_NOW" -- <evidence paths>` exits non-zero, stop and offer to validate again.
   - Run each search an Evidence bullet records again with `git grep <pattern> "$HEAD_NOW" -- <paths>`, and compare its hits with the recorded hits by file and matched text, ignoring line numbers. A hit missing from the recorded set stops the same way.
   - Check each Evidence citation again at `HEAD_NOW`. When one does not hold, stop and report it.
3. **Close.** Run `gh issue close <N> --repo "$REPO" --reason completed` for Completed, or `--reason "not planned"` for Invalid. When the call fails, report the error, state that the issue is still open, and stop.
4. **Read back** `gh issue view <N> --repo "$REPO" --json state,stateReason`. When it does not show `CLOSED` with the expected `COMPLETED` or `NOT_PLANNED`, report what it shows and stop.
5. **Post the evidence.** Write a comment body file outside the repository (the session scratchpad, else `mktemp`): the close reason, the Evidence bullets, the checked commit `git rev-parse --short "$HEAD_NOW"`, any item 2 limitation, and, when a `targetBranch` is in force, the target branch name with the statement that the default branch was not checked (the report says the same), then `---` and `Validated with LLM: <model> | <effort> | Harness: <harness>` per [issue-editing.md](issue-editing.md). Post it with `gh issue comment <N> --repo "$REPO" --body-file <file>`. When the post fails, report that the issue is closed with no evidence comment, keep the body file, and stop. Otherwise report the comment URL and the final state, and remove the body file.
   - On a retry from item 1, first look for that comment in `gh issue view <N> --repo "$REPO" --json comments` and post only when it is missing. Post the kept body file as written. When the file is gone, run item 2 again to set `HEAD_NOW` and its limitation, then rebuild it; an item 2 stop here reports that the issue is closed with no evidence comment.
