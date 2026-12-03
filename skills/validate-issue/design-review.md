# Design review procedure

Read this file once, after claim tracing, for a proposal that step 2 flagged. Step 5a applies the Architecture sections and gives the Architecture verdict. Step 5b applies the Consistency sections and gives the Consistency verdict. The Failure policy section serves both steps.

Step 3 owns the claim evidence: set membership and the site set (rule 2), the broken baseline and the existing facilities with the work they avoid (rule 3), and the partition boundary and key (rule 7). Cite that evidence here. Trace again only a site or path that step 3 did not reach, and apply rule 7 here to each aggregate or shared state item that the proposal adds and that step 3 did not check.

## Architecture (step 5a)

### Runtime topology

Trace the hot path from its entrypoint. Identify processes, threads, containers, or requests; who spawns or dispatches them; and each lifetime. Cite the spawn or dispatch site.

### Input caching and derived ownership

Separate fetch/cache, compute/derive, authoritative storage, and consume/route concerns. An existing cache can deduplicate input/output without owning derived business results. Place each facility that step 3 rule 3 named at its layer.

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

- Access across an isolation boundary (thread, process, worker, container, or host) needs a concrete mechanism: an inter-process contract, disk, database, queue, or shared service. Heap-only state has no such mechanism. Example: a private map in a forked worker is invisible to peer workers and ends with that worker.
- A leaf-worker global has only that worker's scope.
- The proposal must state when consumers recompute on a miss. Local recomputation on a miss can defeat deduplication or authoritative-store goals.

### Layer placement

Place fan-in, deduplication, cycle state, and routing in the orchestrator. Place per-job handling in workers, pure shared logic in one library, and restart-safe authority in persistence. Prefer existing inject or precompute paths over new infrastructure. When the proposed owner cannot see all consumers, cite the parent or service that can.

### Load and apply sequence

Read the complete load and apply sequence around each proposed edit, across the site set from step 3 rule 2. Check for an earlier normalization that pre-empts an unset guard and for a later copy or apply site that the issue omitted. An unnamed required site makes architecture Underspecified or Infeasible.

### Architecture verdict

- **Viable:** topology, owner, medium, timing, consumer access, partition and key, and failure policy match the repo.
- **Underspecified:** the problem is valid, but placement or an ownership contract is missing.
- **Infeasible:** the proposal violates isolation, duplicates authority without synchronization, keys shared state at a partition boundary or key that does not match the scope that feeds it, or conflicts with established architecture.

For Underspecified or Infeasible, add `Optimal direction (this repo):` with the concrete placement and contract supported by cited code.

## Consistency (step 5b)

### Lifetime and population

Trace each proposed state item from creation through population and reads to clearing or restart. List every issue statement that says when the item is created, populated, read, cleared, or persisted, however it is worded. Then search the issue for `on add`, `on load`, `startup`, `boot`, `import`, `init`, `register`, `first access`, `each cycle`, `per cycle`, `reset`, `ephemeral`, `persist`, `cache`, `global`, and `shared`, and add each timing statement that the search finds and the list does not hold. The search only adds rows. It never removes or limits them. Each statement is one row:

| Source section | When | Medium | Survives restart |
|---|---|---|---|

Decide whether one store can satisfy every row. Mark Contradicts when statements require incompatible lifetimes, such as startup registration and cycle-only storage, or when one proposed noun uses incompatible timing words and the issue does not define separate layers. Cite the existing load, validation, or cycle hook that supports the correction.

### Benefits

Judge each claimed deduplication, latency, or single-source benefit against the step 3 rule 3 evidence. Mark Gaps when an existing cache already deduplicates input/output but the issue claims all work is duplicated.

### Consumer coverage and migration boundaries

Find all orchestrator, worker, subprocess, offline, and administrative consumers. Mark Gaps when the proposal migrates only part of the set and does not define a phase boundary. This check covers which consumers move. The ownership checklist covers how each consumer gets the data, and step 5c covers parallel paths.

### Consistency verdict

- **Consistent:** lifetime, population, benefits, consumer coverage, and failure behavior agree.
- **Gaps:** statements do not conflict, but a required policy or deploy/consumer surface is missing.
- **Contradicts:** two sections require incompatible ownership, timing, or scope; state the required rewrite.

Any material Gaps or Contradicts finding requires an issue-description update.

## Failure policy (steps 5a and 5b)

For each new fetch, process, or shared read, and for each shared or authoritative state item, require miss, stale value, timeout, startup, and error behavior. Compare it with the current inline path. At step 5a, an absent policy leaves the ownership contract incomplete, so the design is Underspecified. At step 5b, a missing policy marks Gaps.
