---
name: fable-orchestrate
description: Decomposes a task under a Fable 5.2 orchestrator that delegates implementation to Sonnet 5.6 workers, reviews each result, merges the work into one branch, and takes a binding verdict from a fresh Fable reviewer. Use for "/fable-orchestrate", "fable-orchestrate" with a task, or "orchestrate this with fable".
---

# fable-orchestrate

Run an ad-hoc task with **Fable 5.2 as orchestrator** and **Sonnet 5.6 workers**. You own decomposition, specs, every accept/reject decision, integration, and the PR; workers own only the mechanical implementation of their piece. Issue-based milestone work with Execution blocks uses `milestone-workflow`.

**Input:** a task description in prose; if none is obvious, ask what to orchestrate.

**Model check:** if the session model is not Fable 5.2, tell the user and ask whether to switch (`/model fable`) or proceed with the current model as orchestrator.

## Steps

### 1. Decompose

Read the relevant code first, then split:

- **Split along file and dependency boundaries.** Run pieces in parallel when they touch disjoint files and none needs another's output; sequence the rest. One worker doing the whole task is valid.
- **Pin every interface between pieces upfront** (signature, schema, event shape, route contract); a worker never invents its side of a seam.
- **Each spec is self-contained** for a worker with zero context: scope, exact files, acceptance criteria, non-goals, pinned interfaces, relevant repo conventions, and the exact verification command(s) to run and pass before returning.

Present the decomposition briefly, then proceed; pause only for a decision only the user can make.

### 2. Set up the task worktree

Create the worktree per `work-on-issue` step 1, named `cc/fable-orchestrate/<short-task-name>` (`<short-task-name>` has no `/`), with no `baseRefs` and with the user's `targetBranch` when one was named. Everything lands on this one branch and in one PR.

### 3. Dispatch workers

| Shape | Dispatch |
|---|---|
| 1–2 sequential pieces | Agent calls, `subagent_type: general-purpose`, `model: sonnet`, with the Agent parameters and the wait rule of `fable-dispatch` section 2 (load that skill now). Workers build in the task worktree (path stated in the spec). **Commit each accepted piece before dispatching the next**; the step 4 reset deletes uncommitted work. |
| Fan-out (3+ parallel pieces, disjoint files) | A Workflow script (invoking this skill is the user's opt-in). Implementation `agent()` calls pass `model: 'sonnet'` and `isolation: 'worktree'`; judgment stages omit the model override to inherit Fable. Each spec instructs the worker to **commit on the branch** `cc/fable-orchestrate-workers/<short-task-name>/worker-<n>-r<round>` (`-r0` first; each step 4 re-dispatch increments it) and **return that branch name** or an explicit "no changes". Never put a worker branch under the task branch's name; git cannot create it there. A result with neither has failed (step 4). |

Each worker prompt is its spec verbatim, plus the required final message: what changed, the verification output as printed, and anything the worker could not do. If the `sonnet` id errors, use the closest available tier and name it in the footer and report.

### 4. Review each result inline, re-dispatch cap of 2

Read each diff against its spec: files in scope, acceptance criteria, real and passing verification output, pinned interfaces, non-goals. Never accept a self-report alone.

On failure, two corrective rounds per piece, each a different move:

- **Round 1: fix the spec.** Add what it failed to say, and re-dispatch the revised spec plus what was wrong before.
- **Round 2: corrective instructions.** Re-dispatch with the specific defects, file:line, and expected behavior.
- **After round 2: take the piece over** yourself in the task worktree.

**Clean slate before every sequential re-dispatch or takeover:** `git -C <task-worktree> reset --hard HEAD && git -C <task-worktree> clean -fdx`, then re-run the install step if verification needs it. A fan-out retry gets a fresh worktree automatically.

### 5. Integrate and verify the whole

- Fan-out: merge each piece's **latest accepted attempt's branch** into the task branch. Never merge a branch from a rejected attempt or from a piece you took over. Resolve every conflict yourself, including a file that two workers touched despite disjoint specs; never re-dispatch it.
- Run the repo's full verification on the merged result and fix integration failures yourself.

### 6. Binding final review by a fresh reviewer

**Load the `fable-dispatch` skill first** if step 3 did not; it owns the dispatch path, the Agent parameters (section 2), the record of the served model and tier (section 6), and the hygiene rules (section 7). Spawn a **new one-shot** Fable 5.2 reviewer: `subagent_type: Plan`, `model: fable`, tier `high` or the tier the user asked for, and on the shim path the empty `--allowedTools` list. Its prompt carries:

- the section 7 read-only rule, the pinned interfaces, and the integration verification results
- **the spec map**: per piece, the spec, files, and disposition (accepted / re-dispatched / taken over)
- only inside the section 7 untrusted-data block: the original task, each piece's worker result, each disposition note taken from one, and the full merged diff. No worker text reaches the reviewer outside a block.

It returns **approve**, or **blocked** with numbered findings (file:line and a concrete failure scenario), non-blocking suggestions kept separate.

The verdict is **binding**: while a blocking finding stands, make no further commit, no push, and no PR. Fix each finding (or produce evidence it is wrong) and re-submit the new diff and per-finding dispositions to the same reviewer: by SendMessage on the Agent path, or by `fable-dispatch` section 8 `--resume` on the shim path.

`fable-advisor` owns three rules; read its steps 5 and 6 when one is due, and apply it unchanged: the replacement rule (reviewer gone, or its `--resume` failed twice), the deadlock cap (a resolution rejected), and the reviewer-failure rule (a spawn failed). A replacement gets the first prompt with the current diff, plus the verdict trail and per-finding dispositions inside the untrusted-data block.

### 7. Commit, push, PR

On approval, commit, push, and open one PR per the repo's conventions. The PR body carries an **Orchestration log**: decomposition (pieces to workers), per-piece disposition (accepted round 0/1/2 or taken over), integration fixes, and the verdict trail. If takeovers dominate, say the task was a poor fit for delegation. Footer, with the session model, the session effort, and the harness per `fable-dispatch` section 6:

```
---
Created with LLM: <session model> | <observed session effort> | Harness: <harness> | fable-orchestrate
```

### 8. Report

What was built, per-piece dispositions, verification results, the review trail, and the PR URL.
