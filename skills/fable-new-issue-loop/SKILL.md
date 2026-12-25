---
name: fable-new-issue-loop
description: Has a Fable 5.2 subagent draft a GitHub issue through fable-new-issue, files it, then hands it to validate-issue-loop, which drives it to a reviewed pull request (PR). Stops when a duplicate exists or the discussion has not converged on one issue. Use for "fable-new-issue-loop" or "fable create the issue and run it to completion".
---

# fable-new-issue-loop

**This skill is `new-issue-loop` with `fable-new-issue` in place of `new-issue`.** A Fable 5.2 subagent drafts the issue, the main agent files it, and `validate-issue-loop` drives it to a reviewed PR with no human between steps. Follow the `new-issue-loop` skill in full, Red Flags included, with the deltas below.

## Deltas from new-issue-loop

- **Step 1, front of the chain.** Invoke the `fable-new-issue` skill (Skill tool) and let it run fully. Never skip the Fable subagent, and never draft or file the issue outside that skill to go faster. Record the created issue as `owner/repo#N` per new-issue-loop step 1.
- **Step 2, stop gate.** Every row of new-issue-loop's table applies. When the conversation held several candidates and none clearly converged, stop before the Fable dispatch. The rows below are added: on each, **STOP**, file nothing, and hand off nothing. Continue to step 3 only with an issue that `fable-new-issue` filed.

| STOP condition | Report |
|---|---|
| `fable-new-issue` step 4 found the draft structurally wrong and paused for the user | What is off. Do not re-dispatch. |
| The drafting dispatch failed a second time on the Agent path (`fable-dispatch` section 7) | The failure. Do not re-dispatch or draft the issue yourself. |
| The `fable-dispatch` section 7 snapshot diff shows that the drafting subagent wrote | What it changed. Do not revert it or continue on that tree; the user decides. |

- **Step 4, report.** Mark the issue line as drafted by the model that served, as `fable-new-issue` recorded it. **Cap the whole report at 55 words and 5 sentences, plain simple English in ASD-STE100**; apply the Response Style rules in CLAUDE.md/AGENTS.md.
