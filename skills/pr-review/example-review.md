# Worked example

[SKILL.md](SKILL.md) owns every rule and wins over this file. Only the two fenced `markdown` blocks are review text.

## The diff under review (invented)

The PR adds `skills/release-notes/SKILL.md`, with these lines:

```
10  Read the previous tag: `gh release view --json tagName -q .tagName`.
12  `gh pr list --state merged --limit 30 --json number,title,mergedAt`.
16  Group every title by its Conventional Commit type: `feat`, `fix`, `chore`.
21  Every PR merged after the previous tag must appear in `notes.md`.
22  Publish it: `gh release create <tag> --latest --notes-file notes.md`.
```

## Example 1: a `Needs Updates` review

All four H3 sections appear only to show each layout.

```markdown
Needs Updates

### Needs Fixing

1. **Step 1 caps the merged-PR list at 30 while step 3 requires every PR merged after the previous tag, so a large release loses entries with no error.**
`skills/release-notes/SKILL.md:12` passes `--limit 30` with no previous-tag filter, while line 21 requires every PR merged after that tag. Verified by reading both lines; I did not run the commands. Filter step 1 on the previous tag's date with a `merged:>` search qualifier and raise `--limit` above any realistic release range. **Unverified hypothesis:** this remedy assumes `gh pr list --search` keeps paging until it reaches `--limit`; a release with more than 100 merged pull requests disproves it if the list stops at 100.
**Reachability:** Any release with more than 30 pull requests merged after the previous tag.
**Invariant:** An enumeration step must return the whole set a later step declares mandatory, and must fail loudly when it cannot.
**Must survive:** more than 100 PRs merged after the previous tag; exactly 30, where the truncation is invisible; a first release with no previous tag.
**Plain simple English:** Step 1 collects only the 30 newest merged pull requests. Step 3 says the notes must show all of them since the last release. A larger release loses entries with no warning. Make step 1 read the full range.

### Requires Human Review

1. **Step 3 publishes a public release and moves the `latest` pointer with no maintainer confirmation.**
`skills/release-notes/SKILL.md:22` runs `gh release create --latest` with no draft state and no confirmation gate. This repo records no policy on unattended publishing, so you must decide whether an agent may do it.
**Recommended proposed solution:** Create a draft release, stop, and report the link. Add publishing as a separate step a person starts.
**Plain simple English:** When the notes are ready, must the agent: **A)** publish the release immediately and mark it as the latest one, or **B)** save a draft and wait for a person to publish it?

### Recommended Optional

1. **Step 2 gives no rule for a title with no listed Conventional Commit type, so a common input has undefined behavior.**
`skills/release-notes/SKILL.md:16` names `feat`, `fix`, and `chore`. A title such as `Bump the lockfile` matches none, so two runs over the same PRs can produce different notes. Add an `Other` group.
**Invariant:** Every input class an instruction accepts has exactly one defined output.
**Plain simple English:** Step 2 sorts pull request titles into three groups. It does not say where all other titles go. Add a group for them.

### Create Follow-up Issue

1. **This skill round-trips the tag it reads, while `skills/create-release/SKILL.md` builds tags from `package.json`, so the two disagree once both run in one repo.**
`skills/release-notes/SKILL.md:10` reads `tagName` and line 22 passes it back unchanged, which is self-consistent inside this PR. One shared tag rule also needs a decision about tags already published, so it is its own design decision.
**Plain simple English:** Two skills in this repo make release tag names in different ways. This pull request works correctly on its own. Agree one rule for tag names in a separate change.

**Verification limitation:** GitHub release-notes body size limit (docs.github.com) unavailable — this route has no network or fetch tool.

**Reviewed commit:** 4f1c2a9d7b3e58604c1d9ea2f7b60835de91ac47

---
Reviewed with LLM: Opus 5.6 | high | Harness: Claude Code
```

## Example 2: a bare `LGTM` review

```markdown
LGTM

**Reviewed commit:** 4f1c2a9d7b3e58604c1d9ea2f7b60835de91ac47

---
Reviewed with LLM: Opus 5.6 | high | Harness: Claude Code
```

Fill in the model, effort, and harness that actually ran.
