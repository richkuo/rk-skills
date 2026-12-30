# Routing by complexity score

This file owns the band table, its overrides, and the first-review table. The score comes from the formula in `SKILL.md` step 6. Read this file when a rescore edit is due, or when a stage must select a model, an effort, a plan stage, or a first reviewer.

## Band table

| Band | Score | Validate | plan | Build |
|---|---|---|---|---|
| 0 | 0–24 | Opus 5.6 · medium | No | Sonnet 5.6 · high |
| 1 | 25–49 | Opus 5.6 · high | No | Opus 5.6 · high |
| 2 | 50–74 | Opus 5.6 · high | No | Opus 5.6 · high |
| 3 | 75–99 | Opus 5.6 · high | **Yes** | Opus 5.6 · high |

Volume is even and at most 24, so each band holds exactly one Capability grade, and the plan stage runs exactly at Capability 3. Build capability never decreases as the band rises.

## Overrides

- Build column: the Claude default; an Execution block stamped `<Name> (Codex CLI)` or `<Name> (Cursor CLI)` overrides it through the `cli-dispatch` shim. A Claude build, Fable 5.2 included, runs only at `high`: any other stamped tier (`low`, `medium`, `xhigh`, or `max`) runs at `high`. Four chains set their own unstamped tier on Claude Code, with one shared rule: `fable-validate-fableplan-loop` step 5, `codex-validate-plan-work-on-issue`, `codex-validate-fableplan-work-on-issue`, and `codex-validate-opusplan-work-on-issue` build on Opus 5.6 at `high` at score 50 or higher (or with no score) and at `medium` below 50. Their plan gates are their own: the three `codex-validate-*-work-on-issue` chains share the plan gate and the plan tier that `codex-validate-plan-work-on-issue` Input owns, and each of their plans (Codex, Fable 5.2, or Opus 5.6) runs at `high` at every score. Other harnesses use the `fable-validate-loop` session build. A Codex CLI or Cursor CLI build keeps its stamped tier.
- Validate column: the band default; an `## Execution` block's `Validate model:` (`Fable 5.2` or any Fable version, `Opus 5.6`, or `<Name> (Codex CLI[, <model-id>])`, run through the `cli-dispatch` section 9 validate shim, a read-only file sandbox with network only to the GitHub API, in which the Codex agent runs this skill itself) and `Validate effort:` override it. The plan column turns on the plan stage. Below score 90 it runs on Opus 5.6 at `high`. At score 90 or higher, or with a missing score, it runs on Fable 5.2 at `high`. The plan score is the title score, and a validator rescore above it raises it (not under `keepStamps`). `Plan model:` (`Fable 5.2` or `Opus 5.6`) overrides the model. `Plan effort:` overrides the tier on an Opus plan, but an Opus plan runs `low` and `xhigh` at `high`: a plan stage never runs at `xhigh`. A Fable plan, on Fable 5.2 or any later Fable version, runs at `high` at score 90 or higher or with a missing score, and at `medium` below 90 (the `codex-validate-fableplan-work-on-issue` plan runs at `high` at every score); a stamped `Plan effort:` on it is ignored. Fable 5.2 runs a validate or review stage, or a plan stage below score 90, only on an explicit stamp or request.
- Effort clamp, per the effective model and CLAUDE.md's effort tiers: `low` is the only Fable-only tier, so an Opus validate at `low`, stamped or band default, runs at `high`; at `medium`, `high`, or `xhigh` it runs as stamped or as the band default (band 0 keeps `Opus 5.6 · medium`). A Fable validate runs every tier as stamped; a Codex CLI validate runs `low` to `max` as stamped.

## First review

The review boundary at score 39 is an owner decision and is independent of the band table edges, so a moved band edge does not move this table.

| Score | First review | Claude | Codex |
|---|---|---|---|
| 0–38 | Sonnet 5.6 · high | `@claude sonnet review` | `@codex luna review` |
| 39–99, or no score | Opus 5.5 · high | `@claude review` | `@codex review` |

Bare `@claude review` is the standard review: Opus 5.5 at high. `@claude opus review effort:high` runs Opus 5.6. A `PR review:` stamp of `opus` with no tier posts the bare trigger, so it runs Opus 5.5; a stamp of `opus` or of the bare trigger with an `effort:<tier>` posts `@claude opus review effort:<tier>`, so it runs Opus 5.6. A milestone pipeline review in subagent mode posts no trigger and runs the 39–99 row on Opus 5.6. A Fable first review runs only on a stamped `PR review:` line. Blocking re-reviews key to the reviewer that actually ran cycle 1: a heavier one steps down to `@claude review` on the first blocking re-review and stays there (`skills/fix-pr-review/rereview-routing.md`).

## Routing rules

- Fable effort defaults are owned by CLAUDE.md. The re-review step-down is owned by `skills/fix-pr-review/rereview-routing.md`.
- A missing score (no `[C<score>]` prefix at all; a literal `[C0]` is a real score) routes as the highest band at validate, build, and review until a validation stamps the traced score on the issue (`SKILL.md` step 8).
- When validation produces a higher band than the title, revalidate once on the higher route and restamp every stale routing stamp per [issue-editing.md](issue-editing.md) Edit the title.
- A downward restamp takes effect when the edit lands, so a loop that applies it before the build routes later stages, such as the first review, on the lower score. A read-only validator rescore that writes no issue edit never lowers routing: the milestone pipeline keeps the band it already chose from the title for that run.
- The safety carve-out (money, data integrity, security, auto-protective logic) forces the capable path when Risk was under-scored.
