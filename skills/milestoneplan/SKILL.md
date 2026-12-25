---
name: milestoneplan
description: Shows a milestone's execution plan as one read-only table of issue number, description, complexity, dependencies, validate and build model and effort, plan, plan effort, and first-review trigger. Never edits an issue and never launches a run. Stage 6 of the new-app-pipeline. Use for "milestoneplan v1", "/milestoneplan", or "show the plan for v1".
---

# milestoneplan

Show a milestone's execution plan as one table. **This skill never writes**: no issue edits, comments, PRs, or Workflow runs. Fixes belong to `execution-plan-review`; the run belongs to `milestone-workflow`.

## Input

A milestone title (`v1`, `v1-Desktop-core-call-loop`), matched loosely on prefix, and an optional skip list: issue numbers the user plans to pass to `milestone-workflow` as `skipValidate` (or "all"). An older title can contain spaces: quote it in every `gh` call, `milestone:` filter link, and filter you name to the user. With no input, or when two titles match, list the open milestones with open/closed counts and ask which.

## Steps

### 1. Read the milestone

```
gh api "repos/{owner}/{repo}/milestones?state=all&per_page=100" --paginate --jq '.[] | "\(.title) [\(.state)] — open:\(.open_issues) closed:\(.closed_issues)"'
gh issue list --milestone "<title>" --state all --limit 500 --json number,title,state,body
```

If the issue total equals `--limit`, fetch again with a higher limit. A closed milestone still renders. If the milestone has no issues, say so and stop.

Read `validate-issue` [routing.md](../validate-issue/routing.md) in the same batch. It owns the band defaults, overrides, effort clamps, and first-review table that the cells below show.

Strip `\r` from each body, then parse the `## Execution` block: `Depends on`, `Runs after`, `Build model`, `Effort`, `plan first:` (or the legacy `fableplan first:`), and the optional `PR review:`, `Validate model:`, `Validate effort:`, `Plan model:`, and `Plan effort:` lines.

### 2. Render the table

Output is **exactly one pipe-delimited markdown table**, one row per issue ordered by number, capped at these 8 columns:

| # | Description | C | Deps/After | Validate | Build | Plan | Review |
|---|---|---|---|---|---|---|---|

- **Description**: the title without its `[C<score>]` prefix, truncated to ~30 characters.
- **C**: the score from the title prefix.
- **Deps/After**: `<depends> / <after>`, issue numbers without `#`, `none` as `—` (e.g. `12, 13 / —`); never infer edges from prose. When every `Runs after` is `none`, drop the ` / —` suffix and say so in the note.
- **Validate**, **Build**, and **Plan** show the `<model> · <effort>` that the milestone pipeline runs, after the `routing.md` clamps. A Validate or Plan model or tier with no stamp takes its `routing.md` default. The pipeline adds one clamp: `max` is a Codex CLI-only tier, so a Cursor CLI build or a Claude validate runs it at `xhigh`. A clamped cell shows the change and its reason, e.g. `high (stamped xhigh → high: Claude builds run at high only)`.
  - **Validate**: add `(stamped)` to a stamped Claude model or tier. A Codex CLI validate renders `Astra · low (Codex CLI, gpt-6-astra)`. A Cursor CLI validate renders `blocked (validate runs only on the Codex CLI)`. With a skip list, a listed issue renders `skipped (run arg)` when no open in-milestone predecessor (`Depends on` or `Runs after`), missing `[C..]` prefix, or missing Execution block predicts a fallback; otherwise it keeps the route with `(listed; validates: <reason>)`.
  - **Build**: an external harness renders `<Name> · <effort> (<harness>[, <model-id>])`, e.g. `Luna · max (Codex CLI)`, with the id only when the stamp carries one.
  - **Plan**: `Yes · <model> · <effort>` or `No`, with `(stamped)` after each stamped value. A `Plan effort:` on a Fable plan renders `<tier> (stamped <stamp>, ignored: a Fable plan tier follows the score)`. A `Plan model:` or `Plan effort:` line on a `No` issue renders `No · <stamp> (inert — no plan stage runs)`.
- **Review**: the `@claude` trigger for the score from the `routing.md` first-review table. A `PR review:` line that names the standard `@claude` trigger in prose changes nothing. For any other `PR review:` line, read the "Map a stamped model before posting it" paragraph in `fix-pr-review-loop` step 1 and render the trigger it maps to, with `(stamped)` on a bare `@claude review`; a stamp it does not admit renders the band trigger with `(ignored stamp: <stamp>)`. Append another parenthetical only for a real caveat (e.g. `may close with no PR`).

An absent score, `Depends on`, `Runs after`, `Build model`, `Effort`, or `plan first:` renders *missing* in its cell, never blank, `—`, or a guessed default. Validate and Review always have a value, because a missing prefix routes as the heaviest band.

After the table, print **one note line** with each item that applies:

- Unstamped Validate, Plan, and Review cells follow the `validate-issue` `routing.md` score bands.
- Each uniform value that was dropped, and each row with a clamped Validate or Plan effort.
- Rows with no `## Execution` block: the pipeline builds them from the validated score band's defaults.
- Rows on an external CLI harness: the pipeline drives them through `cli-dispatch` under an Opus driver.
- Rows whose stamped Build model or Effort differs from the band default, with the band value. This is informational: when validation raises the score band, the pipeline raises only the lines below the new default, a Fable or CLI build keeps its model and effort, and the orchestrating session restamps the issue. A run with `keepStamps: true` keeps every stamp.
- With a skip list: `skipped (run arg)` is a prediction. The run checks the evidence, the edit history, and the base branch, and validates the issue normally when any check fails.

Print nothing else: no verdict, findings, wave plan, or cost projection.

### 3. Hand off

Offer in one line each only the actions that apply, and launch neither unprompted:

- Stamps missing or wrong → `execution-plan-review`.
- Ready to run → `milestone-workflow` (it presents its own run plan before dispatching).
