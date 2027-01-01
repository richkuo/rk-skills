---
name: prd-questions
description: Resolves every open question in a PRD with the user. It sweeps the PRD for open questions and ambiguities, asks them as batched multiple-choice questions with recommendations, folds each answer into the owning spec section, and empties the Open Questions section. Stage 2 of the new-app-pipeline. Use for "ask me all questions", "/prd-questions", or "let's resolve the open questions".
---

# prd-questions

Resolve every open decision in the PRD (`PRD.md`, or a named PRD file) with the user, fold each answer into the section it governs, and empty the Open Questions section.

## Steps

### 1. Sweep for questions

Collect all three groups:

1. Every item in the **Open Questions** section.
2. Inline ambiguities elsewhere ("TBD", "confirm", "assumed", hedged examples).
3. Decisions in the **Post-MVP / roadmap** section that were deferred without being decided.

Never ask a research task as a user decision. Put it in the `Scoping tasks (release scope)` subsection of the roadmap section, name the section it blocks, and keep it out of the deferred features. When the PRD has no such subsection, add it with the fixed sentence from `app-prd` (Rules, Research items).

### 2. Ask in batches

Ask every question that remains, with sequential AskUserQuestion calls of **max 4 questions**, grouped by theme (for example pricing, privacy, lifecycle).

- One decision per question, with 2–4 concrete options that name the competing designs and their tradeoffs. No bare yes/no options.
- Put your recommended option **first**, labeled `(Recommended)`, and give the reason (privacy-preserving, simplest-correct, matches the PRD's stated priorities).
- Mark a Post-MVP question as such in its text. Offer "Defer to scoping" there, and recommend it when deciding now has no benefit. A decision deferred this way stays with its deferred feature, outside the `Scoping tasks (release scope)` subsection.
- A free-text "Other" answer is the answer: fold it in verbatim. Ask one follow-up only if it contradicts itself.

### 3. Fold answers into the spec

- Edit the **owning section** so that the spec text states the decision plainly, with no "per user decision on <date>" note in the rule.
- Update every other section the answer affects: contradicting text, worked examples, and "unverified" hedges that the answer confirms. Add §-references where a rule spans sections.

### 4. Close out

- Replace the Open Questions list with a one-paragraph note: "None — all prior open questions resolved <date> and folded into the spec:" followed by a decision → section map.
- Commit and push (same PRD PR if still open; footer verb `Updated`).

## Output

One reply that lists each decision compactly, where it landed, and any other section it changed. Note the PRD PR is ready to merge if this was the last blocker.
