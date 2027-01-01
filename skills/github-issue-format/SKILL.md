---
name: github-issue-format
description: >-
  Required format for creating or editing any GitHub issue: the scored title convention such as `[C95]`, complexity rationale line, complete-body rule, mandatory Plain simple English section, attribution footer, milestone title rule. Load BEFORE creating or editing a GitHub issue or milestone.
---

# GitHub issue format

## Title

`[C<score>] <title>`: a plain-simple-English sentence in ASD-STE100, precise about component and behavior, e.g. `[C95] Orders can be filled twice when two fills arrive at the same moment`. Compute the complexity score (0–100) with the `validate-issue` step 6 formula; never estimate it.

- **Length:** at most 80 characters, with the score prefix included. When the title is longer, keep the component and the main effect, and move conditions, causes, and secondary effects to `## Problem`.
- **Viewpoint:** state the problem that exists now and its effect on the person or system that meets it. For a feature, state what the user cannot do now. Never write the fix as the title, and never write a neutral fact that does not show a problem. For example, replace `validate-issue loads its close-issue procedure on each validation` with `Every validation loads the close-issue rules, even when no issue is closed`.
- **Existing titles:** apply the length and viewpoint rules to a new title, or when an edit already changes the title text. Never edit an issue only to apply them. A restamp of the `[C<score>]` prefix alone is no change to the title text: it leaves the rest of the title as written.

## Shell safety

Every title, body, comment, and search keyword string reaches `gh` as data, on every path that searches, creates, edits, or comments on an issue. Inside double quotes or an unquoted here-document, the shell runs backticks and `$(...)` in the text as code.

- **Title:** pass it through the title file of `new-issue` step 6, or as one single-quoted argument with each `'` in it written as `'\''`. An unescaped `'` ends the quotes, and the text after it can run as code.
- **Search keywords:** pass them as one single-quoted argument with the same escape, as in `--search '<keywords>'`. Any other argument that repeats issue, review, or conversation text, such as a `git grep` pattern, takes the same form.
- **Body and comment:** write the complete text with the file-writing tool to a new file outside the repository, and pass it with `--body-file`. In a sandbox that blocks every file write, use the `--body-file -` pipe form of `validate-issue` [issue-editing.md](../validate-issue/issue-editing.md#sandbox-that-blocks-every-file-write).

## Milestone

Every milestone title you create or rename is one hyphenated token with no spaces (`MCP-Read-foundations`, `Backtest-live-parity`), on every path that creates one. Before you assign an issue to a milestone that has spaces in its title, rename the milestone to the hyphenated form with `gh api -X PATCH repos/<owner>/<repo>/milestones/<number> -f title=<new-title>`. The rename keeps every issue on the milestone.

## Body

- **Never create a placeholder, stub, or empty-bodied issue.** Every issue gets a complete body at creation, even in a batch. If a follow-up is not ready to spec, track it in the parent issue or notes until it is.
- **Section order:** complexity rationale line, `## Problem`, `## Goal`, `## Approach`, `## Acceptance criteria`, `## Plain simple English`, then any Execution block, then the attribution footer.
- **`## Acceptance criteria` names the supported cases.** Name each case beyond the ordinary path that the work must support. The builder and the reviewer give any other case that the current code does not accept a safe refusal, so a new case that needs support must be on the list.
- **Section viewpoint:** `## Problem` describes the behavior now and its effect. `## Goal` describes the result after the change. `## Approach` tells the implementer what to change. `## Acceptance criteria` describes behavior that a reviewer can observe.
- **Body length:** state each fact one time, in the section that owns it. Cite `file:line` instead of a description of the code. Leave out investigation history and rejected designs, unless the implementer needs them to prevent an error. Never cut a safety condition, a failure case, or an acceptance criterion to make the body shorter.
- **Complexity rationale line** (first line of the body): the title's score, all five axis grades, the model and effort from the Build column of the `validate-issue` [band table](../validate-issue/routing.md#band-table), and the plan signal:
  `**Complexity: 95/100** — Capability 3 (Risk 4, Uncertainty 2 — money/data-integrity on order-fill path); Volume 20 (Scope 4, Coupling 3, Verification 3) — Opus 5.6, high · plan: yes`.
- **plan signal:** always written, `· plan: yes` when the score is ≥ 75 and `· plan: no` below 75. `routing.md` owns the model and effort of the plan stage. **Compatibility (owned here):** the signal, the Execution block key `**plan first:**`, and the PR-title suffix `, plan` were once spelled `· fableplan: yes|no`, `**fableplan first:**`, and `, fableplan`. Every reader accepts both spellings, every writer emits only `plan`, and a restamp rewrites an old spelling to the new one.
- **`## Plain simple English` is mandatory on every issue:** one or two short sentences, 25 words maximum, in ASD-STE100, per the CLAUDE.md/AGENTS.md Response Style definition. State what is wrong or missing and why it is important, for a reader who knows the product but not the code. Count the words before you file, and rewrite the text when it is over the limit. Describe only the problem: never restate the goal or the approach, list file paths or symbols, or give a time or effort estimate there. An edit that rewrites body prose adds the section when it is missing. An edit that changes only machine metadata (the Execution block, the `[C<score>]` title prefix, or the complexity rationale line) leaves every prose section unchanged and does not add it.
- **LLM Attribution Footer** ends the body: `Created` for a new issue, `Validated` when a validation pass produced the edit (`validate-issue` and its wrappers), `Updated` for any other edit. Stack the new line under the existing ones; never replace them, and never append an exact duplicate of a line already there.
- **Project precedence:** a repo CLAUDE.md issue or footer format overrides this default.
