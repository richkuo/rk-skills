# Design review procedure

Step 5a gives the Architecture verdict, and step 5b gives the Consistency verdict. The Failure policy section serves both.

Cite the step 3 evidence: the site set (rule 2), the baseline and existing facilities (rule 3), and the partition boundary and key (rule 7). Trace again only what step 3 did not reach, and apply rule 7 to each aggregate or shared state item that the proposal adds and that step 3 did not check.

## Architecture (step 5a)

### Runtime topology

Trace the hot path from its entrypoint. Identify the processes, threads, containers, or requests, what dispatches them, and each lifetime. Cite the dispatch site. Separate fetch, compute, authoritative storage, and consume concerns: an existing cache can deduplicate input/output without owning the derived results.

### Ownership checklist

For each shared or authoritative state item, require or derive:

| Question | Required answer |
|---|---|
| Owner | Component that sees all consumers or writes the record |
| Lifetime | Request, cycle, process, or persisted restart lifetime |
| Medium | Heap, database, file, queue, or remote procedure call |
| Population | Writer, timing, invalidation, and reload behavior |
| Consumer access | Inject, pull, subscribe, or explicit recompute fallback |
| Partition and key | Enclosing partition boundary and key that match the scope of the data that feeds the item (step 3 rule 7) |
| Failure policy | The behavior that the Failure policy section requires |

Mark the design Underspecified when a required answer is absent, and supply the code-grounded answer when possible. A partition boundary or key that does not match that scope makes the design Infeasible, and the Optimal direction gives the boundary and key that match.

### Isolation boundaries

Access across an isolation boundary (process, worker, container, or host) needs a concrete mechanism: an inter-process contract, disk, database, queue, or shared service. Heap state in one worker is invisible to its peers and ends with that worker. The proposal must state when consumers recompute on a miss, because local recomputation can defeat deduplication or an authoritative store.

### Layer placement

Prefer the repo's existing inject or precompute paths over new infrastructure. When the proposed owner cannot see all consumers, cite the parent or service that can.

### Load and apply sequence

Read the complete load and apply sequence around each proposed edit, across the site set from step 3 rule 2. Check for an earlier normalization that pre-empts an unset guard and for a later copy or apply site that the issue omitted. An unnamed required site makes architecture Underspecified or Infeasible.

### Architecture verdict

- **Viable:** topology, owner, medium, timing, consumer access, partition and key, and failure policy match the repo.
- **Underspecified:** the problem is valid, but placement or an ownership contract is missing.
- **Infeasible:** the proposal violates isolation, duplicates authority without synchronization, keys shared state at a partition boundary or key that does not match the scope that feeds it, or conflicts with established architecture.

For Underspecified or Infeasible, add `Optimal direction (this repo):` with the concrete placement and contract supported by cited code.

## Consistency (step 5b)

### Lifetime and population

For each proposed state item, list every issue statement that says or implies when the item is created, populated, read, cleared, or persisted, however it is worded (`register`, `init`, `ephemeral`, `cache`, and `global` each imply a lifetime). Each statement is one row:

| Source section | When | Medium | Survives restart |
|---|---|---|---|

Mark Contradicts when no one store can satisfy every row, such as startup registration and cycle-only storage, and the issue does not define separate layers. Cite the existing load, validation, or cycle hook that supports the correction.

### Benefits

Judge each claimed deduplication, latency, or single-source benefit against the step 3 rule 3 evidence. Mark Gaps when an existing cache already deduplicates input/output but the issue claims all work is duplicated.

### Consumer coverage and migration boundaries

Find all orchestrator, worker, subprocess, offline, and administrative consumers. Mark Gaps when the proposal migrates only part of the set and does not define a phase boundary.

### Consistency verdict

- **Consistent:** lifetime, population, benefits, consumer coverage, and failure behavior agree.
- **Gaps:** statements do not conflict, but a required policy or deploy/consumer surface is missing.
- **Contradicts:** two sections require incompatible ownership, timing, or scope; state the required rewrite.

## Failure policy (steps 5a and 5b)

For each new fetch, process, or shared read, and for each shared or authoritative state item, require miss, stale value, timeout, startup, and error behavior. Compare it with the current inline path. At step 5a, an absent policy leaves the ownership contract incomplete, so the design is Underspecified. At step 5b, a missing policy marks Gaps.
