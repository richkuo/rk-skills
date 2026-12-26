# milestone-workflow: skipValidate

Read this file only when the user asks to skip validation for issues already validated. The value is `true` for every issue, or a list that mixes issue numbers (footer evidence) and session records `{ issue, validatedAt, branch, baseSha, edited }`.

The run's own skip-check decides each skip. A granted skip runs no validate agent, keeps every stamped route (no rescore), passes the baseline to `work-on-issue` as `validatedAt`, and still plans on `plan first: Yes`. A refused skip validates normally, logs why, and never blocks.

## Build the value (step 4)

**Session record.** Pass one only for a validation this session completed with `Scope: OK`, no `Validation blocked`, no `Close issue?` verdict, no `Infeasible` disposition, and every correction applied.

- `validatedAt`: the validation's step 1 `updatedAt` (`fable-validate`: its `Issue updatedAt` line; a `cli-dispatch` section 9 session pass: the driver's read time of record).
- `branch`: the baseline branch it traced. `baseSha`: the full commit (expand the short SHA its verdict states with `git rev-parse`).
- `edited`: `false` for verdict `Update issue description? No`; `true` only after its `update issue` edit landed and was read back.

**Bare number.** Asks for footer evidence: a `Validated with LLM:` line that a trusted edit added. A footer cannot show which base branch the prior validation traced or the hard constraints it returned, so the run carries neither; pass a bare number only for an issue validated against this run's base branch through `validate-issue`'s `update issue`. The run refuses a line whose harness is `milestone-pipeline`, `Codex`, or `Cursor`, or that names none. A `cli-dispatch` section 9 session pass signs `Harness: Codex`, so it needs a session record. `astra-validate`, `sol-validate`, `codex-validate`, and `fable-validate` footers qualify, because the session writes that edit and signs with its own harness.

## Predict each outcome (step 3)

Use read-only checks. A listed issue validates when any of these holds:

1. It has an in-run predecessor: a hard `after` or `runsAfter` track, or an earlier issue in its own track.
2. It has no `[C..]` prefix or no Execution block.
3. Its evidence does not fit the run's base branch:
   - Session record: `branch` is not the run's base, or the base head (`gh api repos/<owner>/<repo>/branches/<base> --jq .commit.sha`) is not `baseSha`.
   - Footer evidence: the run has a `targetBranch`, no line qualifies under **Bare number**, an untrusted edit or rename came before the validating edit, or the base changed after the issue was created (`gh api "repos/<owner>/<repo>/activity?ref=refs/heads/<base>&per_page=1"`).
4. After the baseline (`validatedAt`, or the issue text the footer's validation read), and apart from the validating edit itself, a body edit or title rename is untrusted or changes more than metadata (the `[C..]` prefix, rationale line, Execution block, or footer), or any comment other than a trusted `## Implementation plan` appeared.

## Show in the run plan (step 2)

- Per listed issue: the evidence source (session record or footer) and the predicted outcome, a skip or a validate with its reason. On each footer issue, state that the prior validation's base branch and hard constraints are unknown and not carried.
- **Run size**: a listed issue adds to the baseline 1 skip-check agent in place of the validate when a skip is predicted, a skip-check plus the validate when a refusal is predicted, and only the validate when item 1, item 2, or the branch part of item 3 predicts it, because that refusal dispatches no skip-check. The ceiling adds 1 validate for every listed issue.
