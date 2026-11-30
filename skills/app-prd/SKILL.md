---
name: app-prd
description: Turns an app idea into a complete, section-numbered Product Requirements Document (PRD.md) and lands it through a worktree and a pull request, bootstrapping an empty repo if needed. Stage 1 of the new-app-pipeline. Use when the user says "create a PRD", "/app-prd", "turn this idea into a PRD", or gives a raw idea that ends with "save it to this repo".
---

# app-prd

Turn a raw idea dump into a complete, implementable PRD committed to the target repo. Write it so a cold agent could implement from it plus nothing else.

## Input

- An idea dump: features, pricing, constraints, platform choices, usually messy prose.
- Optionally a target repo (defaults to the current checkout) and a named PRD file (defaults to `PRD.md` at the repo root). This file is the PRD file in every step below.

## Rules

Each rule applies to every PRD edit, first draft and revision, unless the rule names a condition.

### Faithfulness (integrity-critical)

- Transcribe every stated number, rate, duration, and rule **exactly**. Never paraphrase pricing tables or lifecycle windows.
- Garbled or ambiguous input: make the best-effort interpretation in place **and** record the ambiguity per Research items. Never silently guess; never ask about things a sensible default covers.
- Anything you inferred and were not told (for example an implied platform policy or an implied email type): say so inline.

### Research items

- A decision that the user must make goes to Open Questions, and the question names the section it affects.
- A fact that needs research (for example whether a platform application programming interface (API) supports a behavior) is never asked, per `prd-questions`. Mark it inline as unverified and list it in the Post-MVP Roadmap section (MVP: minimum viable product) as a scoping task that names the section it blocks.
- A scoping task defers nothing: the section it blocks stays in its release scope.
- The PRD itself must say so, because `prd-to-issues` reads only the PRD and keeps deferred roadmap features out of the release. Put the scoping tasks in their own subsection of the roadmap section, titled `Scoping tasks (release scope)`, apart from the deferred features. Start that subsection with this sentence: "Each task below is research that the current release needs. It belongs to the release of the section that it blocks. It is no deferred feature, and it needs no user decision."

### Executable spec

- Every normative line must survive a literal reading. Ask whether an agent can follow the line exactly as written and still produce the wrong thing.
- **Verify API claims against the installed software development kit (SDK) or type definitions.** Before the spec names a property, type, or signature, read the declaration at the deployment target. Examples: the `*.swiftinterface` files under `xcrun --sdk iphoneos --show-sdk-path` for an Apple platform, or a package's own `.d.ts` for a TypeScript package. Web documentation alone is insufficient evidence. A sample written against a legacy API proves nothing about its modern replacement (example: the legacy `VN*` Vision types).
- **When the declaration cannot be read on this machine** (no installed SDK, package, or type declaration, as in a first draft in a new or empty repo): mark each API or platform claim as unverified inline, and list it as a scoping task per Research items.
- **In-repo evidence outranks external documentation** (applies when the repo has code). A code comment that records a compile failure is ground truth. Contradict it only by reproducing the compile.
- **Terminology edits sweep every dependent.** After the spec renames or forbids a mechanism, search the spec for each remaining mention: implementation orders, tables, checklists, acceptance criteria. When the repo has open issues, search them too.
- **Realtime-path lines name the mechanism per component** (applies when the product has realtime paths). When components differ in units, coordinate spaces, or timelines, give each its own explicit statement.
- **Spec review gate.** Spec pull requests get the same review gate as code pull requests: a `fix-pr-review-loop` run to LGTM, with the first review set by the pull request (PR) title score (step 3).

### Self-check

Before each push of the PRD file (step 3 and step 4), check the draft against the current input and fix each failure before the push.

The current input is the latest value that the user stated for each number, rate, duration, and rule. For a new PRD, it is the idea dump as changed by each later revision request, in order. For a revision of an existing PRD (step 1), it is that PRD as it was before this run, as changed by each revision request, in order. A value that a later request replaced or deleted is no longer part of the current input.

1. Each number, rate, duration, and rule in the current input appears in the PRD with the same value. A value that a later request replaced or deleted does not remain in the PRD, and the check never restores it.
2. Section numbers are unique.
3. Each cross-reference (§-ref) resolves to a section that exists.
4. Each inference is marked inline.
5. Each Open Question and each scoping task names its section, and each scoping task sits in the `Scoping tasks (release scope)` subsection.

## Steps

### 1. Check repo state and find an existing PRD

Run `git status`, `git log --oneline -3`, `git remote -v`, `git remote get-url origin`, and `git ls-remote origin`. Select the case from the first rule that applies:

1. `git status` fails and no `.git` entry exists in the current directory or in any parent directory: **No repo**. Test for the entry with `d=$PWD; until [ -e "$d/.git" ] || [ "$d" = / ]; do d=$(dirname "$d"); done; [ -e "$d/.git" ]`, which fails when no entry exists. Never decide this case from the text of the git error.
2. `git status` fails and a `.git` entry exists: git refused to open a repository that exists (for example "detected dubious ownership"). Stop and report the error. Run no `git init`, create no repository, and push nothing.
3. `git remote get-url origin` fails, or `git remote -v` shows no `origin` line: **No remote**.
4. `git ls-remote origin` fails with `origin` configured: stop and report the error. Its exit status cannot separate a network failure from an authentication failure or a missing remote repository, so select no case, create no repo, and push nothing.
5. `git ls-remote origin` lists no refs and `git log` fails because the repo has no commits: **Empty repo with remote**.
6. `git ls-remote origin` lists no refs and the local repo has commits: **Unpublished local history**.
7. Otherwise: **Normal repo**.

The cases:

- **No repo** or **No remote**: create a GitHub repository only after the user confirms its name, with `gh repo create <name> --private`. In the no-repo case, run `git init` first. In the no-remote case with local commits, the same question names the current branch and its number of commits, and states that this history will be published to the new repository. Add the new repository as `origin`. When the user confirmed that publish, push the branch with `git push -u origin <branch>` and never ask the Unpublished local history question for it. Then run this check again from rule 1.
- **Unpublished local history**: push nothing before the user answers. Ask the user whether to publish the local history to `origin`, and name the current branch and its number of commits in the question. On a yes, push the branch with `git push -u origin <branch>`, then run this check again from rule 1, which then selects Normal repo. On any other answer, stop and report that the PRD cannot land until `origin` has a default branch.
- **Empty repo with remote**: bootstrap first. Create `main`, one **empty** initial commit (`git commit --allow-empty -m "Initial commit"` plus the attribution footer), and push it. Never put the PRD itself in the bootstrap commit.
- **Normal repo**: continue with the worktree and PR flow (step 3).

**Existing PRD.** Fetch the default branch and look for the PRD file on it, and on the branch of the open PRD PR (step 3 defines a PRD PR). When the file exists, revise it in place under the Rules, and never replace it with a new draft unless the user asks. When it does not exist, draft it at that path.

### 2. Draft or revise the PRD

Structure: adapt section names to the product. Keep each required item. An item marked *conditional* is included only when the product has what it names.

1. Header table: product name, repo, platforms, status (**mark the MVP scope explicitly**, for example "Draft v0.1, MVP scope"), last-updated date.
2. **Product Overview**: what it does, for whom, the emotional or business core in plain language.
3. **Goals**: 3-5 bullets.
4. **Platforms & Technology**: a table of each app surface, domains, payments, database, storage, email, auth. Record deferred infrastructure explicitly ("to be provisioned later; design compatible from day one").
5. Feature sections: accounts, core domain objects, creation flows, privacy rules. **Number every section** (§4.2 style). Each flow states its **failure paths**: each step that can fail, what the user sees, and the resulting state of the data.
6. **Invariants**: one statement per class for money, privacy, authorization, data-integrity, and irreversible-deletion invariants. State each class, or mark it as not applicable with a reason. `prd-to-issues` carries these into each issue.
7. **Pricing** (*conditional*: the product charges money): exact rates in tables, worked examples labeled *illustrative*, discount rules with the user's own example numbers preserved.
8. Lifecycle and operations sections (*conditional*: the product has lifecycle or operations behavior, for example storage tiers or scheduling windows): show the arithmetic for each computed window (base time + buffer = trigger point).
9. **Notifications** (*conditional*: the product sends notifications): every trigger, plus the implied supporting set (invites, receipts, warnings) marked as implied.
10. Per-platform parity section (*conditional*: the product has multiple surfaces).
11. **Open Questions**: numbered; each names the section it affects (Rules, Research items).
12. **Out of Scope (MVP)**.
13. **Post-MVP Roadmap**, in two subsections. `Deferred features`: everything the user flagged as later. `Scoping tasks (release scope)`: the scoping tasks from Research items (Rules), under the fixed sentence that rule gives, each naming the section it blocks.

### 3. Land it

- **Branch.** Name it `<prefix>/prd-<product-slug>`. The prefix is the harness prefix from the CLAUDE.md Git Workflow section (`cc/` Claude Code, `cursor/` Cursor, `codex/` Codex). The slug is the product name lowercased, with each run of non-alphanumeric characters as one hyphen.
- **Existing PRD PR.** A PRD PR is an open PR of this repository that passes both tests: it changes the PRD file and no other file, and its head branch, with a harness prefix, is named `<prefix>/prd` or starts with `<prefix>/prd-`. The second form covers every slug and every Name collision suffix (for example `cc/prd-acme-2`). List open PRs with `gh pr list --state open --limit 1000 --json number,headRefName,isCrossRepository,files` and keep each one with `isCrossRepository` false that passes both tests. With one PRD PR, continue on its branch per step 4. With more than one, stop and ask the user which PR to continue.
- **Other PRs that change the PRD file.** An open PR that changes the PRD file and fails a test above (for example a feature PR that also updates the PRD) is no PRD PR. Never push to it and never include it in the PRD PR tally, unless the user names that PR as the one to continue. Name it in the Output, because its PRD edits can conflict with this run.
- **Name collision.** When the branch name exists locally or on `origin`, and it is not the branch of the PRD PR that this run continues, never delete or reuse that branch: add the next suffix (`-2`, then `-3`) that exists on neither.
- **Worktree.** Create it per `work-on-issue` step 1 (its Target, Base, and Create parts), with this branch name in place of the issue branch name. To continue on an existing PR branch, use that step's Resume commands for a local-only or remote-only branch.
- Run the Self-check, then commit the PRD file, push, and open a PR. Attribution footer on the PRD file itself, the commit, and the PR body. The PR body is a new artifact and uses `Created`. The PRD file footer and the commit use `Created` only when this run creates the PRD file. When the PRD file existed before this run, both use `Updated`.
- **PR format.** Title type and scope: `docs(prd): <summary>`, for the commit too. The CLAUDE.md Pull Requests section owns the title bracket and the body sections. The PR closes no issue, so take the standalone score from the `validate-issue` step 6 formula. The first review follows that score: a score below 25 selects the Sonnet first review.

### 4. Iterate on the same PR

For each user revision:

- Edit, run the Self-check, commit, and push to the **same branch**. One PR accumulates the whole draft history.
- Rename sweeps: `grep -c` first, replace all occurrences and casing variants, fix grammar fallout (a/an).
- On the first revision, change the PRD file's footer verb to `Updated` when it is still `Created`; commits use `Updated` from then on.
- Reply with what changed in one or two sentences, per the Response Style section of CLAUDE.md/AGENTS.md.

## Output

PR URL plus a one-line summary of coverage and where the open questions are listed. The PR merges when the user says so, after the spec review gate (Rules, Executable spec), typically once the `prd-questions` stage empties the Open Questions section.

## Failure modes

| Situation | Do this |
|---|---|
| Empty repo, no base branch | Bootstrap `main` with an empty commit first; never commit the PRD directly to main |
| User's numbers seem inconsistent (e.g. discount examples) | Record them verbatim, add an Open Question showing the inferred rule |
| User states requirements mid-iteration contradicting earlier ones | Latest wins; search the whole PRD and update every section it touches |
| Tempted to fill a spec gap with a plausible invention | Open Question for a user decision, or a scoping task for a research item (Rules, Research items) |
