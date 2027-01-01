# Complexity scoring procedure

`SKILL.md` step 6 owns the formula, and [routing.md](routing.md) owns the routing tables. Capability sets the band and every route that follows from it; Volume is the size inside the band.

## Grading rules

1. Grade from the edit list that the correct implementation needs, after step 5, with the verdict's Optimal included.
2. At validation, derive all five grades and write each `Axes:` line before you look up the grades in the issue's rationale line. Then compare them; each difference is a `Differs:` line, and the traced grade wins.
3. Cite one piece of evidence per grade: a file count, a named shared mechanism, a named persisted write, an open design question, or a test kind.
4. When two anchors fit, take the higher one.
5. Before you post, recompute Capability, Volume, score, and the plan signal from the five grades as written, and replace any value that differs.
6. The driver in the rationale line and the verdict line is the axis and grade that set Capability: the higher of Risk and Uncertainty, or the Coupling floor.

## Build the edit list first

List the concrete files, functions, references, migrations, tests, and documentation that the correct implementation must change, including parallel live/offline paths, schema or config versions, initialization surfaces, startup probes, command-line contracts, and invalidated documentation. Include files that need a justified test update, a removal, integration coverage, or fixtures; exclude unchanged tests. Trace which acceptance criteria existing checks already prove. The CLAUDE.md/AGENTS.md Engineering test rules apply: never list a new unit test, and when an issue requests one, correct the proposal and name permitted evidence for the same behavior.

## Axis anchors

Every axis takes one integer grade from 0 to 4.

### Scope (feeds Volume)

| Grade | Anchor |
|---|---|
| 0 | One file, one localized region |
| 1 | One file in several regions, or two files in one package (for example a source file and its test) |
| 2 | Three to five files in one layer or package |
| 3 | Six to fourteen files, or files in two layers or languages |
| 4 | Fifteen or more files, or files in two or more layers plus a new abstraction, module, or contract that other code calls |

Count every file on the edit list, tests and docs included, even when each edit is trivial. A new abstraction inside one layer raises Scope only by its file count.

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
| 3 | Two or more viable designs that change the edit list, and the issue does not settle the choice. An architecture or consistency gap (Underspecified, Infeasible, Gaps, or Contradicts) with a named Optimal or a stated required rewrite is always 3 |
| 4 | The correct behavior itself is undetermined, so no Optimal can be named after step 5 |

A site that the trace found and the issue does not name makes Uncertainty 2 at least. A hard decision is never Uncertainty 0. An architecture or consistency gap that is still open after step 5 is Uncertainty 3 at least; name in the verdict the one unknown that drives the grade.

### Verification (feeds Volume)

| Grade | Anchor |
|---|---|
| 0 | Routine checks suffice without new verification work, including an unchanged unit or integration test that already proves the behavior |
| 1 | A small local check, a justified expectation update in an existing test, or a simple integration test with a small fixture or golden file |
| 2 | Several fixtures, or a contract test that reads several files |
| 3 | An integration test with a subprocess, an external third-party service stub, or a database fixture, or a parity test across two implementations |
| 4 | End-to-end or safe live-service proof, hardware, timing or concurrency reproduction, or state that is hard to reproduce |

Grade the most demanding proof that the changed behavior requires, by its setup, changes, and reproduction steps. Routine execution of an existing suite stays at grade 0, even if its harness starts a database. Integration tests may stub external third-party services. Never require live side effects. A missing unit test changes no grade.

## Golden examples

| Axes (S,C,R,U,V) | Capability | Volume | Score | Rationale |
|---|---|---|---|---|
| (0,3,0,0,0) | 2 | 6 | **56** | Coupling 3 is the floor boundary and forces Capability 2 |
| (2,4,2,3,3) | 2 | 18 | **68** | Uncertainty 3 gives Capability 2, and the Coupling floor does not raise it to 3 |
| (2,2,4,3,3) | 3 | 14 | **89** | A money path at Risk 4 with an open design choice; plan yes |
