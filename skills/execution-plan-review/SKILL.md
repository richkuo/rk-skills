---
name: execution-plan-review
description: Renders the assignment table from the Execution blocks of a milestone's GitHub issues (order, model, effort, plan, plan effort), validates revisions, and writes them back. Stage 5 of the new-app-pipeline. Use for "review the execution plan", "/execution-plan-review", "show me the model assignments", or a revision such as "11 should be medium" or "plan 17 at medium".
---

# execution-plan-review

Show a milestone's per-issue ordering and execution assignments as one table, take the user's revisions, and sync the GitHub issues, which are the source of truth. `milestoneplan` is the read-only view of this table; it routes Execution-block fixes here.

## Routing rules

`validate-issue` [routing.md](../validate-issue/routing.md) owns every band default, override, clamp, and accepted model spelling. Read it with the step 1 fetch and apply it to each cell and each revision. The milestone pipeline (`workflows/milestone-pipeline.js`) adds these rules:

- `max` is a Codex CLI-only tier: a Cursor CLI build or a Claude validate runs it at `xhigh`.
- A validate pass never runs on the Cursor CLI, because Cursor has no write boundary. Such a stamp blocks the issue.
- Only `Luna (Codex CLI)`, `Astra (Codex CLI)`, and `Grok (Cursor CLI)` resolve a default model id. Every other external name needs `<Name> (<harness>, <model-id>)`.

## Steps

### 1. Render the table from the issues

Fetch every milestone issue on each render (`gh issue list --milestone "<title>" --limit 500 --json number,title,body`, with the title quoted) and parse the `## Execution` blocks (read a legacy `fableplan first:` line as `plan first:`, and write back only `plan first:`):

| Issue | C | Depends on | Runs after | Build model | Effort | Validate | plan first? | Plan |
|---|---|---|---|---|---|---|---|---|

**Effort**, **Validate** (`<model> · <effort>`), and **Plan** (`<model> · <effort>`) show the route the milestone pipeline runs, with a parenthetical for a clamp and for each optional Validate or Plan stamp:

- Stamped Plan value: `(stamped)`. Stamped Validate: `Astra · low (Codex CLI, gpt-6-astra; stamped; band <model> · <effort>)`.
- Clamped: `high (stamped xhigh → high: Claude builds run at high only)`, with the reason for that clamp.
- `Plan effort:` on a Fable plan: `<tier> (stamped <stamp>, ignored: a Fable plan tier follows the score)`.
- Any `Plan model:` or `Plan effort:` line on a `plan first: No` issue, a default value included: `<stamp> (inert — no plan stage runs)`. With no such line, show `—`.
- An absent ordering field: `missing`, never `none`.

When the user gives a skip list (issue numbers, or "all", they plan to pass to `milestone-workflow` as `skipValidate`), the Validate cell of a listed issue shows `skipped (run arg)` when no open in-milestone predecessor (`Depends on` or `Runs after`), missing `[C..]` prefix, or missing Execution block predicts a fallback; otherwise it keeps the route with `(listed; validates: <reason>)`. Add one note line that the run checks the evidence, the edit history, and the base branch at run time, and validates any issue that fails a check. The skip list is a run arg: never write it into an issue.

Then add 2–3 sentences on the pattern: dominant bands, which issues plan first, the review trigger, and any departure from the band table.

### 2. Take revisions

Batch revisions; do not round-trip to GitHub per message. Resolve row-vs-issue ambiguity against the table just shown, and confirm in half a sentence when still ambiguous.

| Shorthand | Line to write |
|---|---|
| "11 should be medium" (a bare effort means the **build** effort; confirm when the issue also has a plan stage) | `Effort:` |
| "build 275 with luna on codex at max", "278 on cursor with cursor-grok-4.6-high" | `- **Build model:** <Name> (Codex CLI[, <model-id>])` or `<Name> (Cursor CLI[, <model-id>])`, and `Effort:` |
| "validate 271 at medium", "validate 271 with fable at low", "validate 20 with astra on codex at low" | `- **Validate model:**`, `- **Validate effort:**` |
| "plan 17 at medium", "plan 17 with opus" | `- **Plan model:**`, `- **Plan effort:**` |
| "12 depends on 8 and 9", "13 runs after 12", "clear 14's dependencies" | `Depends on:`, `Runs after:` |

- **Clamp, then compare.** Write the tier the pipeline runs and say when a clamp changed the request. When the result equals the default for that stage, remove the optional Validate or Plan line and say so. A Fable plan never keeps a `Plan effort:` line. When a clamp blocks the validate tier the user wanted, offer the `Validate model:` stamp that reaches it.
- A revision is the explicit request that CLAUDE.md requires for a Fable validate at `xhigh`; write it as stamped.
- Reject a Cursor CLI validate, keep the prior stamp, and give the reason. Before writing, ask in half a sentence for a missing model id, or about a Claude validate model that `routing.md` does not list.
- A milestone-wide revision ("every Fable validate at medium", "all plans at medium") applies, in one batch, to every issue whose stage runs on that model after the batch.
- **Push back once when a revision conflicts with the score band:** plan below score 75, or dropping below Opus on a money/security/irreversible-deletion issue. Give one recommendation with the reason; the user decides. A `plan first:` flip to `No` at score 75 or higher needs only a note that the issue loses its plan stage.
- A Plan model or Plan effort revision on a `plan first: No` issue is inert: say so once and drop it, or ask whether they meant to turn plan on. A flip `Yes` → `No` strips every `Plan model:` and `Plan effort:` line; say which. Offer once to strip an inert stamp already on an issue.
- Preserve the edge kind: `Depends on` stays a hard prerequisite, `Runs after` stays ordering-only. Never move an issue between the fields to simplify the graph.
- Before writing: verify every referenced issue exists, reject self-references, deduplicate each list, reject a predecessor present in both fields, and recursively fetch referenced issues outside the milestone until the explicit ordering graph closes.
- **Reject the whole batch before write-back** if the combined graph (every `Depends on` and `Runs after` edge, including unchanged and external issues) contains a cycle. Edit no issue, and show the cycle path.

### 3. Write back

Load `github-issue-format`. For each changed issue, `gh issue edit` preserving the entire body and changing only the intended Execution block lines; the footer verb is `Updated`. Strip `\r` from `gh`-fetched bodies. When edits collide with concurrent issue edits, re-fetch, re-apply only your delta, and re-run the graph validation before retrying a write.

### 4. Confirm

Re-render the final table once after all revisions land, and say it is what the milestone workflow will execute.

## Failure modes

| Situation | Do this |
|---|---|
| An issue lacks an Execution block | Derive model, effort, and `plan first:` from the `[C..]` band, in the `prd-to-issues` block format. Stamp no Validate or Plan line unless the user asked for that model or tier. Flag the backfilled block in the table |
| An issue lacks one or both ordering fields | Backfill from the approved prd-to-issues graph when available; otherwise infer from Approach/Problem, mark the value inferred in the table, and confirm before write-back |
| Revision references a row that does not exist | Show the table again; ask which issue they meant |
| A stamped Build model or Effort diverges from the issue's current `[C..]` band default | A stamp at or above the band default on a field (a heavier model, a Fable build of any version, a Codex CLI or Cursor CLI harness, a higher effort on a CLI build, `plan first: Yes`) is a deliberate override from any session (`validate-issue/issue-editing.md`, Edit the title). Keep it, and mark it in the table as stamped above band. Restamp a stamp below the band default up to the default and report it, unless the user names the lower stamp deliberate in this session, with the step 2 push-back. A Claude build `Effort:` other than `high` is never an override: restamp it to `high` on write-back and report it |
