---
name: fable-new-issue
description: Creates a GitHub issue through a read-only Fable 5.2 subagent, which runs the new-issue procedure (duplicate check, code grounding, approach design, complexity score) and returns a full draft that the main agent spot-checks and files. Use for "/fable-new-issue", "fable new issue" with a description, or "create this issue with fable".
---

# fable-new-issue

A **Fable 5.2** subagent researches and drafts the issue, and writes nothing. The main agent dispatches it, checks the draft, files it, and does every follow-on action.

## Input

Same as `new-issue`. When the input is the current conversation, first choose the one issue to file by new-issue's Input rule. When no candidate converged, stop before any dispatch, file nothing, and ask the user which one to file. Otherwise write a faithful summary of it, with each file path and symbol already named, to a scratchpad file. That file is the source description.

## Steps

### 1. Resolve the drafting procedure

Locate the `new-issue` SKILL.md, using the first that exists:

1. `<repo>/.claude/skills/new-issue/SKILL.md`
2. `~/.claude/skills/new-issue/SKILL.md`
3. Any other install location, searched by name, e.g. `ls ~/.claude/plugins/*/skills/new-issue/SKILL.md`.

With none, stop and tell the user. Record the absolute path and read the file: you use its Input rule, its step 1, and the filing rules of its step 6. The subagent owns the code research and the draft, so do NOT pre-research or pre-draft the issue yourself.

### 2. Dispatch the Fable 5.2 drafting subagent

**Load the `fable-dispatch` skill now.** It owns the dispatch path, the attribution record, and the hygiene rules cited below by section.

Before dispatch, on every path:

1. Resolve `REPO` and `DEFAULT` and run the two duplicate searches, per new-issue step 1, with the keywords single-quoted and escaped as that step states. On a genuine hit, go to step 3 and dispatch nothing.
2. When `REPO` is the checkout's `origin`, run the section 3 caller-run fetch. When it is another repository, create the `<clone-dir>` of that section's cross-repository clone rule.
3. Take the section 7 snapshot.

Dispatch per the section 2 ladder. On the Agent-tool path, use `subagent_type: Plan`, `model: fable`, and `effort: high` unless the user asked for another tier, with the other Agent parameters per that section. On the shim, `--allowedTools` is `"Bash(git show *)" "Bash(git grep *)" "Bash(git log *)" "Bash(git rev-parse *)"`, and section 3 gives the `--add-dir` directories and the cross-repository entries. The prompt carries:

- The user's description verbatim or the summary path, the working directory, and the resolved `REPO` and `DEFAULT`.
- The output of both searches inside the section 7 untrusted-data block, to take as new-issue step 1's result. A failed search goes in as that failure.
- The instruction to **read the SKILL.md at the recorded path and execute its steps 1 through 6 exactly**, except the parts that you own: the `REPO` and `DEFAULT` lookups, the searches, the fetch (stated as section 3 requires for this `REPO`), the labels, and the filing. It runs no `gh` command and no `git fetch`.
- The full read-only rule of section 7.
- The final message: a duplicate (URL and why it matches) with no draft; or the complete draft, which is the exact title with its `[C<score>]` prefix and the full body per the step 6 template, plus one line stating the baseline (branch and commit) the claims were traced against, and any unfiled follow-ups from the scope check.

When the result arrives, save it verbatim to a scratchpad file and run the section 7 snapshot diff. **Record the model that served, the tier, and whether the tier was honored**, per section 6.

### 3. Duplicate gate

When your search or the subagent found a duplicate, file nothing. Surface it, and offer to update or comment on the existing issue or PR instead.

### 4. Spot-check the draft

Check the load-bearing `file:line` citations against the baseline that the draft names. Then check the body:

- The first line is the complexity rationale, and its score matches the title prefix.
- Problem, Goal, Approach, and Acceptance criteria are all concrete.
- `## Plain simple English` follows the criteria: 25 words maximum, in ASD-STE100, with no paths or symbols.
- The title obeys each rule in the Title section of `github-issue-format`, and nothing estimates time or effort.

Fix small inaccuracies yourself, in the scratchpad copy too, and note them. When the draft is structurally wrong (an untraceable central claim, a stale baseline, a thin or incomplete body), file nothing and do NOT re-dispatch: tell the user what is off and let them decide. This rule outranks finishing the run. Never run a second draft for another opinion unless the user asks.

### 5. File it (main agent)

File with the command and label rule of new-issue step 6, which passes the title through a file and always names `REPO`. Replace the draft's footer with `Created with LLM: <model that served> | <recorded tier> | Harness: <harness> | fable-new-issue`, from the step 2 record and the harness that runs per `fable-dispatch` section 6. A repo CLAUDE.md footer format overrides.

### 6. Report

Terse: issue URL, number, one-line summary, complexity score, and, when there are any, the unfiled candidates and follow-ups, the spot-check fixes, a failed duplicate search, and a model downgrade or unhonored tier. Offer "validate issue" / "work on issue" as next steps in one line.
