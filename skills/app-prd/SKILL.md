---
name: app-prd
description: Turns an app idea into a complete, section-numbered Product Requirements Document (PRD.md) and lands it through a worktree and a pull request, bootstrapping an empty repo if needed. Stage 1 of the new-app-pipeline. Use when the user says "create a PRD", "/app-prd", "turn this idea into a PRD", or gives a raw idea that ends with "save it to this repo".
---

# app-prd

Turn a raw idea dump into a complete PRD, committed to the target repo, that a cold agent can implement from with nothing else.

**Input:** an idea dump, usually messy prose. Optionally a target repo (default: the current checkout) and a named PRD file (default: `PRD.md` at the repo root), which is the PRD file in every step below.

## Rules

Each rule applies to every PRD edit, first draft and revision.

### Faithfulness (integrity-critical)

- Transcribe every stated number, rate, duration, and rule **exactly**. Never paraphrase pricing tables or lifecycle windows. When the user's numbers seem inconsistent, record them verbatim and add an Open Question that shows the inferred rule.
- For garbled or ambiguous input, write the best-effort interpretation in place **and** record the ambiguity per Research items. Never ask about what a sensible default covers.
- Mark each inference inline (for example an implied platform policy or an implied email type).
- When the user contradicts an earlier requirement, the latest wins. Update every section it touches.

### Research items

- A decision that the user must make goes to Open Questions. Never fill the gap with a plausible invention.
- A fact that needs research (for example whether a platform application programming interface (API) supports a behavior) is never asked. Mark it inline as unverified, and list it as a scoping task.
- Each Open Question names the section it affects, and each scoping task names the section it blocks. A scoping task defers nothing: the section it blocks stays in its release scope.
- `prd-to-issues` reads only the PRD and keeps deferred roadmap features out of the release. Put the scoping tasks in their own subsection of the Post-MVP Roadmap section, titled `Scoping tasks (release scope)`, apart from the deferred features. Start that subsection with this sentence: "Each task below is research that the current release needs. It belongs to the release of the section that it blocks. It is no deferred feature, and it needs no user decision."

### Executable spec

- Every normative line must survive a literal reading: an agent that follows it exactly as written must not produce the wrong thing.
- **Verify API claims against the installed software development kit (SDK) or type definitions.** Before the spec names a property, type, or signature, read its declaration at the deployment target, for example the `*.swiftinterface` files under `xcrun --sdk iphoneos --show-sdk-path`, or a package's own `.d.ts`. Web documentation alone, or a sample for a legacy version of the API, is insufficient evidence. When this machine has no declaration to read, the claim is a scoping task per Research items.
- **In-repo evidence outranks external documentation.** A code comment that records a compile failure is ground truth. Contradict it only by reproducing the compile.
- **Renames sweep every dependent.** After the spec renames or forbids a mechanism, search the whole spec, and the repo's open issues, for each remaining mention and casing variant.
- When the components of a realtime path differ in units, coordinate spaces, or timelines, give each component its own explicit statement of the mechanism.

### Self-check

Before each push, check the PRD against the current input and fix each failure. The current input starts as the idea dump (new PRD) or as the PRD before this run (existing PRD). Apply each user revision to it in order, so a replaced or deleted value is no longer part of it.

1. Each number, rate, duration, and rule in the current input appears in the PRD with the same value. No replaced or deleted value remains, and this check never restores one.
2. Section numbers are unique, and each §-reference resolves.
3. Each inference is marked, and each Open Question and scoping task is placed and names its section per Research items.

## Steps

### 1. Check the repo and find an existing PRD

Run `git status`, `git remote get-url origin`, and `git ls-remote origin`. When all three succeed and the last one lists a ref, continue. Otherwise read [repo-setup.md](repo-setup.md) and follow it before you create, commit, or push anything.

**PRD PR.** List open pull requests (PRs) with `gh pr list --state open --limit 1000 --json number,headRefName,isCrossRepository,files`. A PRD PR has `isCrossRepository` false, changes the PRD file and no other file, and has a head branch named `<prefix>/prd` or starting with `<prefix>/prd-`, where the prefix is `cc`, `cursor`, or `codex`. With one PRD PR, continue on its branch. With more than one, stop and ask the user which to continue.

Any other open PR that changes the PRD file (for example a feature PR) is no PRD PR. Never push to it unless the user names it as the one to continue. Name it in the Output, because its edits can conflict with this run.

**Existing PRD.** Fetch, then look for the PRD file on the default branch and on the PRD PR's branch. When it exists, revise it in place, and never replace it with a new draft unless the user asks. Otherwise draft it at that path.

### 2. Draft or revise the PRD

Write in the step 3 worktree, never in the main checkout. Number every section (§4.2 style) and adapt section names to the product. Every PRD has:

- **Header table:** product name, repo, platforms, status with the MVP (minimum viable product) scope explicit (for example "Draft v0.1, MVP scope"), last-updated date.
- **Product Overview** and 3-5 **Goals**, in plain language.
- **Platforms & Technology:** a table of each app surface, domains, payments, database, storage, email, and auth. Record deferred infrastructure explicitly ("to be provisioned later; design compatible from day one").
- **Feature sections:** accounts, core domain objects, creation flows, privacy rules. Each flow states its **failure paths**: each step that can fail, what the user sees, and the resulting state of the data.
- **Invariants:** money, privacy, authorization, data-integrity, and irreversible-deletion. State each class, or mark it as not applicable with a reason.
- **Open Questions**, numbered.
- **Out of Scope (MVP)**.
- **Post-MVP Roadmap**, in two subsections: `Deferred features` (everything the user flagged as later) and `Scoping tasks (release scope)`.

Include each of these only when the product has what it names:

- **Pricing:** exact rates in tables, worked examples labeled *illustrative*, discount rules with the user's own example numbers.
- **Lifecycle and operations** (for example storage tiers or scheduling windows): the arithmetic for each computed window (base time + buffer = trigger point).
- **Notifications:** every trigger, plus the implied supporting set (invites, receipts, warnings) marked as implied.
- **Per-platform parity**, for multiple surfaces.

### 3. Land it

- **New branch:** `<prefix>/prd-<product-slug>`, with the prefix and the worktree per the CLAUDE.md Git Workflow section. The slug is the product name lowercased, with each run of non-alphanumeric characters as one hyphen. When that branch exists locally or on `origin`, never delete or reuse it: add the first suffix (`-2`, then `-3`) that exists on neither. Before the first edit, confirm that the worktree has this branch name and that its `HEAD` is the fetched default branch.
- **PRD PR branch:** fetch it and work in the worktree that has it checked out, else add one. Before the first edit, `HEAD` must contain `origin/<branch>`. When local commits or changes there are not this PRD's, stop and report. Never reset or clean them.
- Run the Self-check, commit only the PRD file, push, and open the PR if none is open. The commit and the PR title start with `docs(prd): `. The CLAUDE.md Pull Requests section owns the title bracket (a standalone score, because the PR closes no issue) and the body.
- **Attribution footer** on the PRD file, each commit, and the PR body. The PRD file and the commit use `Created` in the commit that first adds the file, and `Updated` in every later one.

### 4. Iterate on the same PR

For each user revision: edit, run the Self-check, commit, and push to the **same branch**, so one PR holds the whole draft history. Reply with what changed in one or two sentences.

## Output

PR URL, a one-line summary of coverage, and where the open questions are listed. The PR merges only when the user says so, after a `fix-pr-review-loop` run reaches LGTM (a spec PR gets the same review gate as a code PR), typically once `prd-questions` empties the Open Questions section.
