# Complexity scoring procedure

The canonical formula lives only in the main skill (step 6). The routing tables live only in [routing.md](routing.md).

## What the score is

Five grades route the issue; each answers one question about the correct implementation:

| Axis | Question | Feeds |
|---|---|---|
| Risk | What happens when the change is wrong, and can it be undone? | Capability |
| Uncertainty | Is the design settled, and does the issue name every site? | Capability |
| Coupling | How many other things must move together? | Capability floor and Volume |
| Scope | How many files change? | Volume |
| Verification | What proof does the builder need, and can it run locally? | Volume |

Capability sets the band, so the validate route, the build route, the plan stage, and the first reviewer all follow Capability. Volume is the size inside the band. It is at most 24, so it never moves the score across a band edge. The grades are the source of truth; a consumer that needs one grade reads it from the rationale line.

## Grading rules

1. Grade from the edit list that the correct implementation needs, after step 5, with the verdict's Optimal included.
2. At validation, grade first and compare second: derive all five grades from the edit list and write each `Axes:` line with its evidence before you look up the grades the issue's rationale line states. Then compare grade by grade; each difference is a `Differs:` line, and the traced grade wins. An issue with no rationale line yet (`new-issue` step 4) has nothing to compare.
3. Cite one piece of evidence per grade: a file count, a named shared mechanism, a named persisted write, an open design question, or a test kind.
4. When two anchors fit, take the higher one.
5. Grade 2 needs its anchor like every other grade; it is never a default.
6. Recompute the score from the five grades before you post it, in this order and from the five grades as you wrote them: Capability from the step 6 table, then the Coupling floor; then Volume; then the score; then the step 8 plan signal. A written value that differs from its recomputed value is wrong; replace it with the recomputed value. Step 8 decides whether a difference from the issue is an update.
7. Write all five grades in the rationale line and in the verdict line as `Capability 2 (Risk 3, Uncertainty 2 — <driver reason>); Volume 12 (Scope 2, Coupling 2, Verification 2)`. The driver is the axis and grade that set Capability: the higher of Risk and Uncertainty, or the Coupling floor.

## Build the edit list first

List the concrete files, functions, references, migrations, tests, and documentation that the correct implementation must change, including parallel live/offline paths, schema or config versions, initialization surfaces, startup probes, command-line contracts, and invalidated documentation. Before grading Scope and Verification, trace which acceptance criteria existing checks prove. Run existing suites as usual during implementation. Include files that require justified test updates, removals, integration coverage or fixtures. Exclude unchanged tests from Scope. Never include new unit tests or new unit cases in existing files. If an issue requests them, correct the proposal and identify permitted evidence for the same behavior. Preserve tests that expose regressions.

If architecture remains Underspecified or Infeasible, or consistency remains Gaps or Contradicts, after step 5, grade Uncertainty from that gap per the anchors below, report one score, and name the one unknown that drives it. A design defect cannot route through Capability 0 or 1.

## Axis anchors

Every axis takes one integer grade from 0 to 4. Cite the anchor that matches.

### Scope (feeds Volume)

| Grade | Anchor |
|---|---|
| 0 | One file, one localized region |
| 1 | One file in several regions, or two files in one package (for example a source file and its test) |
| 2 | Three to five files in one layer or package |
| 3 | Six to fourteen files, or files in two layers or languages |
| 4 | Fifteen or more files, or files in two or more layers plus a new abstraction, module, or contract that other code calls |

Count every file on the edit list, tests and docs included. A mechanical change that touches fifteen or more files is Scope 4 even when each edit is trivial. A new abstraction inside one layer raises Scope only by its file count.

### Coupling (feeds Volume and the Capability floor)

| Grade | Anchor |
|---|---|
| 0 | No shared mechanism; the change stays inside its own module |
| 1 | Calls or reads a shared helper or contract and leaves that contract unchanged |
| 2 | Changes the behavior or contract of one shared mechanism; its callers or copies must follow |
| 3 | Two or more shared mechanisms, one contract mirrored in several copies that must stay consistent, or a schema, config-version, or migration step |
| 4 | Coordination across a process, machine, or service boundary; locking, ordering, or concurrency; live/offline or dual-language parity; hot reload |

### Risk (feeds Capability)

| Grade | Anchor |
|---|---|
| 0 | Read-only, docs, tests, or offline tooling; no runtime behavior changes |
| 1 | Additive runtime behavior that no existing path depends on; a wrong result is visible, and a revert restores it |
| 2 | Changes existing runtime behavior; reversible, with a contained blast radius; no persisted data and no external side effect |
| 3 | Writes persisted or shared state, causes a recoverable external side effect, touches a permission or auth surface, or changes an auto-protective mechanism (limit, guard, kill switch, review gate); a wrong result needs cleanup |
| 4 | Money moves, a write or delete is irreversible, stored records can lose integrity, secrets or credentials are handled, authorization is enforced, or code executes against a live production system |

**Safety class (money, data integrity, security, auto-protective logic):** Risk is never below 3. Risk is 4 on the enforcing path: the code that moves the money, writes or deletes the record, decides the permission, or fires the guard, however small the diff. A change beside that path (its config, its logging, its tests) is Risk 3.

### Uncertainty (feeds Capability)

| Grade | Anchor |
|---|---|
| 0 | Fully specified: the edit list is complete, every site is named, and the behavior is settled |
| 1 | Mechanism and sites known; small choices of value, wording, or placement remain |
| 2 | Mechanism known; the site set or the shape needs discovery (which files, which threshold, which format) |
| 3 | Two or more viable designs, and the choice changes the edit list; the issue does not settle it, or the verdict settles it with a named Optimal that the issue has not adopted. An architecture or consistency gap (Underspecified, Infeasible, Gaps, or Contradicts) with a named Optimal is always 3; a consistency finding's stated required rewrite counts as its named Optimal |
| 4 | Open design judgment: the correct behavior itself is undetermined, so no Optimal can be named after step 5. A gap that has a named Optimal never takes this grade |

Grades 0 and 1 are checkable: compare the sites the issue names with the sites the trace found. A site the trace found and the issue does not name makes Uncertainty 2 at least. A hard decision is never Uncertainty 0.

### Verification (feeds Volume)

| Grade | Anchor |
|---|---|
| 0 | Routine checks suffice without new verification work, including an unchanged unit or integration test that already proves the behavior |
| 1 | A small local check, a justified expectation update in an existing test, or a simple integration test with a small fixture or golden file |
| 2 | Several fixtures, or a contract test that reads several files |
| 3 | An integration test with a subprocess, an external third-party service stub, or a database fixture, or a parity test across two implementations |
| 4 | End-to-end or safe live-service proof, hardware, timing or concurrency reproduction, or state that is hard to reproduce |

Grade the most demanding proof required for the changed behavior. Apply grades 1 to 4 to required setup, changes and reproduction steps. Routine execution of an existing suite alone stays at grade 0, even if its harness starts a database. Classify each case by what it verifies, regardless of its name or file. A unit test checks one component in isolation. A new test must verify integration across a real interface between distinct production components. Its assertion must depend on both sides working together, such as a handler storing a record in a real database or a receipt module passing a negative refund to the real currency formatter and displaying the signed result. Calling a helper alone or through a test wrapper is a unit test. Integration tests may stub external third-party services. Never require live side effects. A missing unit test alone changes no grade.

For example, a one-region helper fix covered by an unchanged unit test can have Scope 0 and Verification 0. If the same fix instead needs a new integration file in the same package and a database fixture in that file, Scope becomes 1 and Verification becomes 3. With the other grades fixed, the score rises by 8. A simple expectation correction in a second file in the same package gives Scope 1 and Verification 1 when no harder proof is needed.

## Golden examples (consistency checklist)

| Axes (S,C,R,U,V) | Capability | Volume | Score | Score rationale |
|---|---|---|---|---|
| (4,2,1,1,4) | 0 | 20 | **20** | The largest Capability 0 score: a mechanical grind stays in band 0 |
| (0,3,0,0,0) | 2 | 6 | **56** | Coupling 3 is the floor boundary and forces Capability 2 |
| (0,2,0,0,0) | 0 | 4 | **4** | Coupling 2 sits below the floor and forces nothing |
| (0,0,3,0,0) | 2 | 0 | **50** | Risk 3 maps to Capability 2, so score 50 opens band 2 |
| (2,4,2,3,3) | 2 | 18 | **68** | Uncertainty 3 maps to Capability 2, and the Coupling 4 floor gives the same 2; Capability 3 and score 93 are wrong |
| (2,2,4,3,3) | 3 | 14 | **89** | A money path at Risk 4 with an open design choice; plan yes |
