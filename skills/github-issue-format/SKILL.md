---
name: github-issue-format
description: >-
  Required format for creating or editing any GitHub issue: the scored title convention such as `[C95]`, complexity rationale line, complete-body rule, mandatory Plain simple English section, attribution footer, milestone title rule. Load BEFORE creating or editing a GitHub issue or milestone.
---

# GitHub issue format

## Title

`[C<score>] <title>`: a plain-simple-English sentence in ASD-STE100, precise about component and behavior, e.g. `[C95] Orders can be filled twice when two fills arrive at the same moment`. Compute the complexity score (0–100) with the `validate-issue` step 6 formula; never estimate it.

## Milestone

Every milestone title you create or rename is one hyphenated token with no spaces (`MCP-Read-foundations`, `Backtest-live-parity`), on every path that creates one. Before you assign an issue to a milestone that has spaces in its title, rename the milestone to the hyphenated form with `gh api -X PATCH repos/<owner>/<repo>/milestones/<number> -f title=<new-title>`. The rename keeps every issue on the milestone.

## Body

- **Never create a placeholder, stub, or empty-bodied issue.** Every issue gets a complete body at creation, even in a batch. If a follow-up is not ready to spec, track it in the parent issue or notes until it is.
- **Section order:** complexity rationale line, `## Problem`, `## Goal`, `## Approach`, `## Acceptance criteria`, `## Plain simple English`, then any Execution block, then the attribution footer.
- **`## Acceptance criteria` names the supported cases.** Name each case beyond the ordinary path that the work must support. The builder and the reviewer give any other case a safe refusal, so a case that needs support must be on the list.
- **Complexity rationale line** (first line of the body): the title's score, all five axis grades, the model and effort from the Build column of the `validate-issue` [band table](../validate-issue/routing.md#band-table), and the plan signal:
  `**Complexity: 95/100** — Capability 3 (Risk 4, Uncertainty 2 — money/data-integrity on order-fill path); Volume 20 (Scope 4, Coupling 3, Verification 3) — Opus 5.6, high · plan: yes`.
- **plan signal:** always written, `· plan: yes` when the score is ≥ 75 and `· plan: no` below 75. `routing.md` owns the model and effort of the plan stage. **Compatibility (owned here):** the signal, the Execution block key `**plan first:**`, and the PR-title suffix `, plan` were once spelled `· fableplan: yes|no`, `**fableplan first:**`, and `, fableplan`. Every reader accepts both spellings, every writer emits only `plan`, and a restamp rewrites an old spelling to the new one.
- **`## Plain simple English` is mandatory on every issue:** one short paragraph under 55 words in ASD-STE100, per the CLAUDE.md/AGENTS.md Response Style definition. State what is wrong or missing and why it is important, for a reader who knows the product but not the code. Never restate the approach, list file paths or symbols, or give a time or effort estimate there. An edit that rewrites body prose adds the section when it is missing. An edit that changes only machine metadata (the Execution block, the `[C<score>]` title prefix, or the complexity rationale line) leaves every prose section unchanged and does not add it.
- **LLM Attribution Footer** ends the body: `Created` for a new issue, `Validated` when a validation pass produced the edit (`validate-issue` and its wrappers), `Updated` for any other edit. Stack the new line under the existing ones; never replace them, and never append an exact duplicate of a line already there.
- **Project precedence:** a repo CLAUDE.md issue or footer format overrides this default.
