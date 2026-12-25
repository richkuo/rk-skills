# milestone-workflow: tracks and preflight

## Dependency tracks (step 1)

- List the issues with `--state all` and search for open PRs that close each one. Buckets:
  - **build**: an open issue with no such PR.
  - **resume**: an open issue with an open PR from a trusted author. Run `fix-pr-review-loop` on that PR, never a fresh build.
  - **skip**: a closed issue.
- A PR's author is trusted per `work-on-issue` step 0: the invoking user (`gh api user`, type `User`) or an `author_association` of `OWNER`, `MEMBER`, or `COLLABORATOR`, read with `gh api repos/<owner>/<repo>/pulls/<n> --jq '.user.login, .user.type, .author_association'`. List any other open PR that closes the issue in the run plan as **untrusted**, with its number and author; never check it out, loop it, or merge it. `work-on-issue` step 0 stops a build on any open PR that fixes the issue, so exclude that issue and its hard descendants as **blocked pending decision (untrusted PR #X)**, and tell the user that a build can start only after a maintainer closes that PR. When it is closed before the run plan is approved, re-read the open PRs and move the issue to the build bucket.
- Read `**Depends on:**` (hard) and `**Runs after:**` (ordering-only); an explicit `none` is authoritative. For a missing field, infer only that edge kind from the prose and label every inferred edge; flag an unclear kind for plan review. Reject missing references, self-references, and cycles across both edge kinds.
- Settle every edge that crosses buckets or leaves the milestone, and list each one in the run plan:
  - Predecessor closed with a merged PR: satisfied; remove the edge from the track graph.
  - Predecessor in resume: finish its loop first, and with merging on merge it under the `SKILL.md` step 5 criterion; with merging off, a hard edge excludes the dependent and its hard descendants as **blocked pending merge of PR #X**.
  - Predecessor closed without a merged PR: exclude the dependent and its hard descendants as **blocked pending decision** and ask whether to reopen or re-scope.
  - Predecessor open outside the milestone: exclude the dependent and its hard descendants as blocked, with the reason named.
- Tracks are `{ issues: [...], after: [<index>...], runsAfter: [<index>...] }`; `after` and `runsAfter` hold 0-based indices into the `tracks` array. The run plan shows each track's 1-based display number, which the script's log lines use, beside its index. Use one `issues` array only when every serial edge is hard; ordering-only chains stay separate tracks joined by `runsAfter`. Unrelated tracks start together; multiple hard predecessors stay separate `after` entries.

## Preflight (step 3)

- `gh auth status` succeeds and `gh api repos/<owner>/<repo> --jq .permissions.push` is `true`.
- `reviewMode: 'github'` needs working Actions and a workflow that answers the selected bot by its contents, whatever its filename: the `fix-pr-review-loop` preflight owns the check, the secrets, and the templates to install. Without one, pass `reviewMode: 'subagent'` or `reviewLoop: false`. Actions-hosted CI is a separate dependency.
- With a `targetBranch`: validate the name per `work-on-issue` step 1 ("Target"), and `git ls-remote --heads origin "refs/heads/<branch>"` must list exactly one line. A missing or invalid branch stops the run; never create it or fall back to the default branch.
- With merging on, the account must be allowed to squash-merge and delete branches on the target branch; otherwise relax protection or run `merge: false`.
- Every issue stamped on an external CLI, as Build model or Validate model: `command -v codex` plus `codex login status` (Codex), `command -v agent` plus `agent status` (Cursor). A Validate model on the Cursor CLI blocks that issue. A missing binary or signed-out status blocks only that issue at run time; fix it here or restamp through `execution-plan-review`. An issue with no Execution block stops the run: send it through `execution-plan-review`.
- With `skipValidate`: predict each listed issue's outcome per [skip-validate.md](skip-validate.md).
- The target repo's CLAUDE.md covers package manager and test commands.
