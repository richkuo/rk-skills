---
name: prd-to-issues
description: Turns a finished Product Requirements Document (PRD) into GitHub milestones and complete, scored issues with typed dependencies and Execution blocks. Use for "file the issues from the PRD", "/prd-to-issues", or "break this into GitHub issues". Stage 4 of the new-app-pipeline.
---

# prd-to-issues

Produce a complete, dependency-ordered backlog an agent can implement from each issue plus its cited PRD. The run ends at verified GitHub issues; building and dispatch need their own instruction.

Read these owners before drafting, and do not start the validation workflow:

- [github-issue-format](../github-issue-format/SKILL.md): title, body order, the mandatory `## Plain simple English` section, footer, and milestone titles.
- [validate-issue step 6](../validate-issue/SKILL.md#6-score-complexity) with [complexity-scoring](../validate-issue/complexity-scoring.md): the score. [routing.md](../validate-issue/routing.md): the band table.

## 1. Establish the source and existing work

- Identify the target repo, PRD revision, and release scope. Resolve an ambiguous repo or conflicting source revision before any write.
- Read the full PRD, code, tests, and repo instructions, whose Response Style and attribution rules apply. Separate implemented from planned work. In an empty repo, mark proposed boundaries as proposed.
- Fetch all open and closed issues and milestones, with pagination. Reuse an issue only after comparing body, acceptance criteria, and implementation evidence; a matching title or closed state proves nothing. Preserve existing work and deliberate execution overrides.
- Cite a stable PRD link with its verified section heading; prefer a commit-pinned source. A local or uncommitted source gets a durable, accessible home before filing. Never invent section numbers or publish source material outside the authorized destination.

## 2. Map requirements and dependencies

- Map every in-scope requirement to a draft key, an existing issue, or verified implementation. Record exclusions and deferrals with reasons. Give each shared invariant an owning issue and name the consumers that enforce it.
- Size each issue as one coherent result, implementable and verifiable in one pull request (PR) after its prerequisites. Keep inseparable changes together; split large candidates by `validate-issue` step 7.
- Derive milestones from prerequisite order plus a verifiable completion outcome. Reuse suitable milestones and the user's release names; never pull deferred roadmap features into the requested release.
- **Depends on**: the successor needs the predecessor's code or product result. **Runs after**: ordering only, such as independent edits to one package that must not overlap; name the actual conflict, since a shared location alone is not enough.
- Reject missing references, self-references, duplicate edges, a predecessor in both fields, and cycles across the combined graph, recursing into referenced existing issues outside the milestone. Milestone order must let every prerequisite finish first; membership alone is no edge, so state each cross-milestone prerequisite explicitly.

If a missing product decision blocks a complete spec, hold that issue and its successors, and run [prd-questions](../prd-questions/SKILL.md) for that decision only. Continue with independent issues within existing authorization unless the user wants the whole backlog settled first; never file a stub.

## 3. Draft complete issues and execution metadata

Embed the issue's requirements and acceptance criteria; the PRD gives context, never the spec. State the result, scope boundaries, contracts, prerequisite outputs, verification method, failure paths, and every money, privacy, authorization, data-integrity, and irreversible-deletion invariant that applies. Carry the PRD's worked examples into acceptance tests after checking them against the stated rules; resolve contradictions before filing.

Score from the proposed edit list, marking proposed versus inspected sites. After any scope change, update the title, rationale line, and Execution block together.

End each body, before the footer, with exactly one block in this form:

```
## Execution
- **Depends on:** <#N, #N | none>
- **Runs after:** <#N, #N | none>
- **Build model:** <the band's Build model>
- **Effort:** <the band's Build effort>
- **plan first:** <Yes | No, from the band>
- **PR review:** standard `@claude` review trigger
```

Write the **PR review:** line exactly as shown: the pipeline then picks the first reviewer from the score, while a bare `@claude review` there pins one reviewer at every score. Local draft keys appear only in unpublished drafts.

Only on a specific user request, stamp Fable 5.2 or an external CLI harness as the Build model, or add a **Validate model:**, **Validate effort:**, **Plan model:**, or **Plan effort:** line. Take the accepted values, line forms, and clamps from [execution-plan-review](../execution-plan-review/SKILL.md) and `routing.md`, without running that workflow.

## 4. Review the filing plan

Before any write, check the drafts against steps 2 and 3, then present them with the coverage map and a table of draft key, title, milestone, score, typed predecessors, and action (create, reuse, or update). Mark the safety-critical issues, and give each milestone's completion outcome.

Honor existing authorization. If the user asked to review first or has not authorized filing, stop here and ask; do not ask again when the session already covers this scope. Under `new-app-pipeline`, keep its stage checkpoints. A material scope or dependency change after approval needs reconciliation first.

## 5. File in dependency order and verify

- Recheck GitHub for concurrent changes. Reuse matching milestones; create missing ones with their completion outcome.
- Name the target repo on every GitHub call. Pass bodies as data via `gh issue create --body-file`; never interpolate PRD text into shell code.
- Create issues one at a time in topological order over both edge types, so every body and Execution block is final at creation. Use the numbers GitHub returns; never predict them. Read back the first created issue before the second, to catch a fault that would repeat in every body.
- For approved updates, re-fetch the body and apply only the intended delta, preserving unrelated content and valid overrides. Never close, reopen, delete, or move existing or newly filed work to make the backlog fit or to roll back.
- On a failed or uncertain write, stop dependent writes. Search GitHub for the source reference, title, and milestone before retrying so nothing is filed twice; never rerun the whole batch.
- Read back the full set once, reused items included. Check titles, bodies, source references, milestones, scores, routing fields, and dependency targets against the plan, rerun the graph and coverage checks, and fix mismatches. Claim readiness only after this passes.

## 6. Report

Return milestone and issue links, a compact score/title table, and any unresolved or deferred scope. Separate reused and already-implemented work from new filings. When requirements are held or a write failed, report partial completion: what was filed, what remains, the blocker, and the next decision.
