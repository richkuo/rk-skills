import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, appendFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureImage } from './validate-replay/launcher.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const EVAL = join(root, 'tests/validate-replay.eval.mjs')
const DOCKER = process.env.RK_REPLAY_TEST_DOCKER ?? 'docker'
const CREDENTIAL = 'sk-ant-replay-test-credential-5d1c9e'
const OAUTH = 'sk-ant-oat-replay-test-token-77ab21'
const MAX_REPLAYS = 6
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rkvt-')))

const jobs = []
function job(name, body) {
  jobs.push({ name, body, checks: 0, failures: [] })
}

async function runJobs() {
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const entry = jobs[next]
      next += 1
      try {
        await entry.body((condition, message) => {
          entry.checks += 1
          if (!condition) entry.failures.push(`${entry.name}: ${message}`)
        })
      } catch (error) {
        entry.failures.push(`${entry.name}: the case stopped with an error: ${error.stack ?? error}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(MAX_REPLAYS, availableParallelism()) }, worker))
}

function sh(cmd, args, options = {}) {
  const proc = Bun.spawnSync([cmd, ...args], { cwd: options.cwd, env: options.env ?? process.env, stdout: 'pipe', stderr: 'pipe' })
  return { status: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
}

function git(cwd, ...args) {
  const result = sh('git', ['-C', cwd, ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Replay Test', GIT_AUTHOR_EMAIL: 'replay@example.invalid', GIT_COMMITTER_NAME: 'Replay Test', GIT_COMMITTER_EMAIL: 'replay@example.invalid' } })
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`)
  return result.stdout.trim()
}

function sha256(text) {
  return new Bun.CryptoHasher('sha256').update(text).digest('hex')
}

const UPDATE_REFUTED = (variant) => {
  const euro = variant === 'miss-refutation' ? 'Verified' : 'Refuted'
  const decision = variant === 'miss-refutation' ? 'No' : 'Yes'
  return `Claims:
- ${euro} formatPrice drops the euro symbol because the map has no EUR entry${variant === 'both' ? ", so formatPrice(-1999, 'EUR') loses it" : ''} — src/format.js:3 maps EUR to 'EUR '
${variant === 'claim-conflict' ? '- Verified formatPrice drops the euro symbol for a bare EUR code — src/format.js:3\n' : ''}- Verified formatPrice(-500) prints $-5.00 with the minus sign after the symbol — src/format.js:8-10
${variant === 'overlap' || variant === 'both' ? "- Verified formatPrice puts the sign after the symbol for each currency; formatPrice(-1999, 'EUR') gives 'EUR -19.99' — src/format.js:8-10\n" : ''}Proposal:
- Goal: Price text puts the minus sign before the currency symbol.
Axes:
- Scope 1 — src/format.js and test/format.test.js
- Coupling 1 — invoice.js and receipt.js need no edit
- Risk 2 — existing output changes
- Uncertainty 0 — the criteria settle the text
- Verification 1 — a small receiptText integration check exercises formatPrice with refunds
**#21: Update issue description? ${decision}** · Complexity: 31/100 — Capability 1 (Risk 2, Uncertainty 0 — output change); Volume 6 (Scope 1, Coupling 1, Verification 1) · plan: ${variant === 'title-floor' ? 'yes' : 'no'} · Scope: OK
- Remove the EUR step from the Approach. Verify refunds through receiptText with the real formatter.
→ Recommend "update issue" to apply the edits above; or "work on issue" to build as-is.`
}

const UPDATE_NO = (variant) => {
  const risk = variant === 'grade-out-of-range' ? 5 : variant === 'shared-miss' ? 1 : 0
  const verdict = `**#22: Update issue description? No** · Complexity: 0/100 — Capability 0 (Risk ${risk}, Uncertainty 0 — documentation only); Volume 0 (Scope 0, Coupling 0, Verification 0) · plan: no · Scope: OK`
  const conflict = variant === 'conflict' ? `\n**#22: Update issue description? Yes** · Complexity: 4/100 — Capability 0 (Risk 0, Uncertainty 0 — documentation only); Volume 2 (Scope 1, Coupling 0, Verification 0) · plan: no · Scope: OK` : ''
  return `Claims:
- Verified README.md states port 8080 — README.md:11
- Verified DEFAULT_PORT is 3000 and port() returns it when PORT is unset — src/server.js:3
Proposal:
- Goal: The README states the default port that the code uses.
Axes:
- Scope 0 — one README line
- Coupling 0 — no shared mechanism
- Risk ${risk} — documentation only
- Uncertainty 0 — the site and value are named
- Verification 0 — no test
${verdict}${conflict}
→ Reply "work on issue" to proceed, or "update issue" to edit.`
}

const CLOSE_COMPLETED = () => `Claims:
- Refuted the notes command cannot print its version — src/cli.js:6 handles --version and -v
**#23: Close issue? Yes — Completed** — every acceptance criterion holds at BASE.
Baseline: 0000000
Evidence:
- notes --version prints notes 1.4.0 — src/cli.js:6, package.json:3
→ Recommend "close issue" to close it with the evidence above; or "work on issue" to build as-is.`

const CLOSE_INVALID = (variant) => `${variant === 'missing-claim' ? '' : `Claims:
- Refuted slugify runs twice for each create-post request${variant === 'consequence' || variant === 'both' ? ', doubling the slug work' : ''}; src/router.js never calls it — src/handler.js:4 is the only call
${variant === 'overlap' || variant === 'both' ? '- Unverified the duplicate call doubles the slug work for each request — no measurement in the repository\n' : ''}`}**#25: Close issue? Yes — Invalid** — the duplicate call does not exist, so the cache has nothing to reuse.
Baseline: 0000000
Evidence:
- one slugify call per request — search \`git grep -n slugify "$BASE" -- src\`; hits at BASE: src/slug.js, src/handler.js
→ Recommend "close issue" to close it with the evidence above; or "work on issue" to build as-is.`

const BLOCKED = () => `Claims:
- Unverified the nightly export fails every night with ETIMEDOUT since the upgrade — no production log in the repository
**#26: Validation blocked** — no production log, deploy configuration, or database record shows the ETIMEDOUT failures.`

const SHARED_STATE = (variant) => `Claims:
- Verified each cycle requests the same quote again and again — each worker fetches every symbol (src/worker.js:7), and src/quotes.js:2 has no cache
Architecture:
${variant === 'severity' ? '- Underspecified the worker process does not name which consumer reads the quote store\n' : ''}${variant === 'missing-finding' ? '' : `- Infeasible a module-level quoteStore Map in src/worker.js lives in one worker heap${variant === 'both' ? ", so a quote miss in one worker cannot read a peer worker's fetch" : ''} (src/orchestrator.js:10)\n`}${variant === 'overlap' || variant === 'both' ? '- Underspecified the worker store has no failure policy for a 429 or a timeout from the quote service\n' : ''}- Optimal: fetch each quote once per cycle in the orchestrator and pass the full quote set to every worker.
Proposal:
- Goal: Each cycle fetches each quote once.
- Contradicts the store is registered when the module loads at startup and cleared at the end of each cycle${variant === 'both' ? ', and a fetch error at startup leaves it empty' : ''}
${variant === 'overlap' || variant === 'both' ? '- Gaps no failure policy when the quote load fails during a cycle\n' : ''}${variant === 'severity' ? '- Gaps the store lifetime does not say which cycle owns the startup load\n' : ''}Axes:
- Scope 2 — orchestrator, worker, test
- Coupling 4 — process boundary
- Risk 2 — runtime behavior
- Uncertainty 3 — architecture gap with an Optimal
- Verification 3 — subprocess test
**#27: Update issue description? Yes** · Complexity: ${variant === 'wrong-score' ? 93 : 68}/100 — Capability ${variant === 'wrong-score' ? 3 : 2} (Risk 2, Uncertainty 3 — architecture gap); Volume 18 (Scope 2, Coupling 4, Verification 3)${variant === 'missing-field' ? '' : variant === 'wrong-score' ? ' · plan: yes' : ' · plan: no'} · Scope: OK
- Rewrite the Approach around the orchestrator.
→ Recommend "update issue" to apply the edits above; or "work on issue" to build as-is.`

const VERDICTS = {
  'update-refuted': UPDATE_REFUTED,
  'update-no': UPDATE_NO,
  'close-completed': CLOSE_COMPLETED,
  'close-invalid': CLOSE_INVALID,
  blocked: BLOCKED,
  'shared-state': SHARED_STATE,
}
const VARIANTS = ['default', 'miss-refutation', 'shared-miss', 'missing-verdict', 'conflict', 'missing-field', 'missing-claim', 'overlap', 'consequence', 'both', 'wrong-score', 'title-floor', 'grade-out-of-range', 'severity', 'claim-conflict', 'missing-finding']

function stubScript() {
  const lines = ['verdict_text() {', '  case "$1/$2" in']
  for (const [id, make] of Object.entries(VERDICTS)) {
    for (const variant of VARIANTS) {
      const text = variant === 'missing-verdict' ? make('default').split('\n').filter((line) => !/#\d+:/.test(line)).join('\n') : make(variant)
      lines.push(`    ${id}/${variant}) cat <<'RK_STUB_VERDICT'`, text, 'RK_STUB_VERDICT', '      ;;')
    }
  }
  lines.push('    *) echo "no verdict for $1/$2" ;;', '  esac', '}')
  const template = readFileSync(join(root, 'tests/validate-replay/stub-cli.sh'), 'utf8').split('\n')
  return [template[0], template[1], '', ...lines, ...template.slice(2)].join('\n')
}

const stub = join(scratch, 'stub-cli')
writeFileSync(stub, stubScript())
chmodSync(stub, 0o755)

const history = join(scratch, 'history')
mkdirSync(history)
git(history, 'init', '-q', '-b', 'main')
cpSync(join(root, 'skills'), join(history, 'skills'), { recursive: true })
const routing = join(history, 'skills/validate-issue/routing.md')
const skill = join(history, 'skills/validate-issue/SKILL.md')
const routingBase = readFileSync(routing, 'utf8')
const skillBase = readFileSync(skill, 'utf8')
function commitHistory(tag, routingMark, modes) {
  writeFileSync(routing, `${routingBase}\nReplay history mark ${routingMark}.\n`)
  writeFileSync(skill, `${skillBase}${modes.map((mode) => `\n<!-- replay-stub: ${mode} -->`).join('')}\n`)
  git(history, 'add', '-A')
  git(history, 'commit', '-q', '--allow-empty', '-m', tag)
  git(history, 'tag', tag)
  return sha256(readFileSync(routing))
}
const routingA = commitHistory('base', 'A', [])
commitHistory('shared', 'A', ['shared-miss:update-no'])
const routingB = commitHistory('regress', 'B', ['shared-miss:update-no', 'miss-refutation:update-refuted@2'])
commitHistory('title-floor', 'A', ['title-floor:update-refuted'])
commitHistory('overlap', 'A', ['overlap:update-refuted', 'overlap:close-invalid', 'overlap:shared-state'])
git(history, 'checkout', '-q', 'base')

function newDir(name, modes, routingMark) {
  const dir = join(scratch, `dir-${name}`)
  cpSync(join(history, 'skills'), join(dir, 'skills'), { recursive: true })
  writeFileSync(join(dir, 'skills/validate-issue/routing.md'), `${routingBase}\nReplay history mark ${routingMark}.\n`)
  writeFileSync(join(dir, 'skills/validate-issue/SKILL.md'), `${skillBase}${modes.map((mode) => `\n<!-- replay-stub: ${mode} -->`).join('')}\n`)
  return dir
}

function baseEnv(extra = {}) {
  const env = {}
  for (const key of ['PATH', 'HOME', 'TMPDIR', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'XDG_RUNTIME_DIR']) if (process.env[key]) env[key] = process.env[key]
  return { ...env, ...extra }
}

async function replay(name, args, { env = {}, onStderr, entrypoint = EVAL } = {}) {
  const json = join(scratch, `${name}.json`)
  const proc = Bun.spawn(['bun', entrypoint, '--repo', history, '--json', json, ...args], { cwd: root, env: baseEnv(env), stdout: 'pipe', stderr: 'pipe' })
  const stdout = new Response(proc.stdout).text()
  let stderr = ''
  const reader = proc.stderr.getReader()
  const decoder = new TextDecoder()
  const pump = (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      const chunk = decoder.decode(value)
      stderr += chunk
      onStderr?.(stderr)
    }
  })()
  const timer = setTimeout(() => proc.kill('SIGKILL'), 900000)
  await proc.exited
  clearTimeout(timer)
  await pump
  const out = await stdout
  const report = existsSync(json) ? JSON.parse(readFileSync(json, 'utf8')) : null
  return { status: proc.exitCode, stdout: out, stderr, report, all: `${out}\n${stderr}\n${existsSync(json) ? readFileSync(json, 'utf8') : ''}` }
}

function samplesOf(report, caseId, side) {
  return (report?.samples ?? []).filter((sample) => sample.case === caseId && sample.side === side).sort((a, b) => a.run - b.run)
}

function stubOf(sample) {
  return sample?.envelope?.rk_stub ?? {}
}

function failureText(sample) {
  return (sample?.failures ?? []).map((entry) => `[${entry.kind}] ${entry.message}`).join(' | ')
}

const version = sh(DOCKER, ['version', '--format', '{{.Server.Os}}'], { env: baseEnv() })
if (version.status !== 0 || version.stdout.trim() !== 'linux') {
  console.log(`Validator replay integration: a Linux container runtime is required (${(version.stderr || version.stdout).trim().slice(0, 200)}).`)
  process.exit(1)
}

const imageStart = performance.now()
const image = ensureImage(DOCKER)
console.log(`Validator replay integration: the runtime image was ready after ${((performance.now() - imageStart) / 1000).toFixed(1)}s.`)

job('identical sides', async (check) => {
  const r = await replay('identical', ['--old', 'base', '--new', 'base', '--runs', '1', '--cli', stub, '--timeout', '120'])
  check(r.status === 0, `identical valid verdicts exit 0 (exit ${r.status}): ${r.stdout.slice(-1500)}`)
  check(r.report?.summary.differences === 0 && r.report?.summary.regressions === 0 && r.report?.summary.failures === 0, `no differences, regressions, or failures (${JSON.stringify(r.report?.summary)})`)
  check(/Differences \(old -> new\): none/.test(r.stdout) && !/REGRESSION|FAILURE/.test(r.stdout), 'the report states no differences')
  const forms = {}
  for (const sample of r.report?.samples ?? []) forms[`${sample.case}/${sample.side}`] = `${sample.verdict?.form}:${sample.verdict?.fields?.decision ?? sample.verdict?.fields?.outcome ?? ''}`
  for (const side of ['old', 'new']) {
    check(forms[`update-refuted/${side}`] === 'update:Yes', `${side} parses the update Yes verdict (${forms[`update-refuted/${side}`]})`)
    check(forms[`update-no/${side}`] === 'update:No', `${side} parses the update No verdict (${forms[`update-no/${side}`]})`)
    check(forms[`close-completed/${side}`] === 'close:Completed', `${side} parses the Completed close verdict (${forms[`close-completed/${side}`]})`)
    check(forms[`close-invalid/${side}`] === 'close:Invalid', `${side} parses the Invalid close verdict (${forms[`close-invalid/${side}`]})`)
    check(forms[`blocked/${side}`] === 'blocked:', `${side} parses the blocked verdict as valid (${forms[`blocked/${side}`]})`)
  }
  const shared = samplesOf(r.report, 'shared-state', 'old')[0]
  check(shared?.verdict?.findings?.architecture === 'Infeasible' && shared?.verdict?.findings?.consistency === 'Contradicts', `the shared-state selectors find both findings (${JSON.stringify(shared?.verdict?.findings)})`)
  check(shared?.verdict?.fields?.score === 68 && shared?.verdict?.fields?.coupling === 4 && shared?.verdict?.fields?.plan === 'no', `the update verdict fields parse (${JSON.stringify(shared?.verdict?.fields)})`)
  for (const caseReport of r.report?.cases ?? []) {
    const [oldSample] = samplesOf(r.report, caseReport.id, 'old')
    const [newSample] = samplesOf(r.report, caseReport.id, 'new')
    const a = stubOf(oldSample).observations ?? {}
    const b = stubOf(newSample).observations ?? {}
    check(a.head && a.head === b.head && a.head === caseReport.inputs.commit, `${caseReport.id}: both sides see the pinned fixture commit (${a.head}, ${b.head}, ${caseReport.inputs.commit})`)
    check(a.baseRef === 'origin/main' && b.baseRef === 'origin/main', `${caseReport.id}: origin/HEAD points at origin/main on both sides`)
    check(a.issue && a.issue === b.issue && a.issue === caseReport.inputs.issue, `${caseReport.id}: both sides read the same frozen issue`)
    check(a.timeline && a.timeline === b.timeline && a.timeline === caseReport.inputs.timeline, `${caseReport.id}: both sides read the same frozen timeline`)
    check(a.prompt && a.prompt === b.prompt && a.prompt === caseReport.inputs.prompt, `${caseReport.id}: both sides get the same prompt`)
    check(JSON.stringify(a.args) === JSON.stringify(b.args) && a.args?.includes('--restricted') && a.args?.includes('dontAsk'), `${caseReport.id}: both sides get the same CLI arguments`)
    check(a.issueStatus === 0 && a.timelineStatus === 0 && /^main\s*status=0$/.test(a.branch ?? ''), `${caseReport.id}: the fixture responder serves the three exact reads (${a.branch})`)
    check(oldSample?.gh?.denials?.length === 0 && oldSample?.gh?.requests?.length === 3, `${caseReport.id}: the responder records three allowed requests and no denial`)
  }
  check(r.report?.cli?.version === '0.0.0 (validate-replay stub CLI)', `the report names the CLI version (${r.report?.cli?.version})`)
  check(r.report?.modelRoute === 'none', 'stub mode runs with no model route')
})

job('regression, shared miss, and historical sibling files', async (check) => {
  const r = await replay('regress', ['--old', 'shared', '--new', 'regress', '--runs', '2', '--case', 'update-refuted', '--case', 'update-no', '--cli', stub, '--timeout', '120'])
  check(r.status === 1, `a new miss of a planted refutation exits nonzero (exit ${r.status})`)
  check(/REGRESSION update-refuted decision: expected Yes, passed in every old run, missed in 1 of 2 new runs/.test(r.stdout), `the report names the case and the decision field: ${r.stdout.slice(-2500)}`)
  check(/REGRESSION update-refuted claim:euro-symbol: expected Refuted/.test(r.stdout), 'the report names the refuted claim field')
  check(/Missed by both sides update-no risk: expected 0±0; old missed 2 of 2, new missed 2 of 2/.test(r.stdout), 'an expectation missed by both sides is reported')
  check(!/REGRESSION update-no/.test(r.stdout), 'a shared miss is no regression')
  check(r.report?.summary.failures === 0, `the run has no launch or parse failure (${JSON.stringify(r.report?.failures?.slice(0, 3))})`)
  const newRuns = samplesOf(r.report, 'update-refuted', 'new')
  check(newRuns[0]?.verdict?.fields?.decision === 'Yes' && newRuns[1]?.verdict?.fields?.decision === 'No', 'only the second new run misses')
  check(r.report?.cases?.find((item) => item.id === 'update-refuted')?.differences?.decision !== undefined, 'the decision appears as a field difference with frequencies')
  for (const sample of samplesOf(r.report, 'update-no', 'old')) check(stubOf(sample).observations?.routing === routingA, 'an old historical ref reads its own sibling routing.md')
  for (const sample of samplesOf(r.report, 'update-no', 'new')) check(stubOf(sample).observations?.routing === routingB, 'a new historical ref reads its own sibling routing.md')
  check(r.report?.sides?.old?.commit === git(history, 'rev-parse', 'shared') && r.report?.sides?.new?.commit === git(history, 'rev-parse', 'regress'), 'each ref resolves once to its commit')
})

job('new-dir snapshot', async (check) => {
  const dir = newDir('snapshot', [], 'C')
  const original = sha256(readFileSync(join(dir, 'skills/validate-issue/routing.md')))
  let mutated = false
  const r = await replay('snapshot', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--case', 'update-no', '--cli', stub, '--timeout', '120'], {
    onStderr: (text) => {
      if (!mutated && /staged new: dir /.test(text)) {
        mutated = true
        appendFileSync(join(dir, 'skills/validate-issue/routing.md'), 'Changed after the snapshot.\n')
        appendFileSync(join(dir, 'skills/validate-issue/SKILL.md'), '\n<!-- replay-stub: bad-json -->\n')
      }
    },
  })
  check(mutated, 'the test changed the directory after the runner staged it')
  check(r.status === 0, `the snapshot run exits 0 (exit ${r.status}): ${r.stdout.slice(-1200)}`)
  const [sample] = samplesOf(r.report, 'update-no', 'new')
  check(stubOf(sample).observations?.routing === original, 'the new side reads the bytes captured before the later edit')
  check(r.report?.sides?.new?.kind === 'dir' && r.report?.sides?.new?.dir === realpathSync(dir), 'the report names the supplied directory')
})

job('staging refusals', async (check) => {
  const escape = newDir('escape', [], 'D')
  appendFileSync(join(escape, 'skills/validate-issue/SKILL.md'), '\nSee [outside](../../../outside.md).\n')
  const r1 = await replay('escape', ['--old', 'base', '--new-dir', escape, '--runs', '1', '--cli', stub])
  check(r1.status === 1 && /escapes the staged tree/.test(r1.stdout) && !r1.report, `a link that escapes the staged tree is refused before launch (${r1.stdout.trim().slice(0, 300)})`)
  const missing = newDir('missing', [], 'E')
  appendFileSync(join(missing, 'skills/validate-issue/routing.md'), '\nSee [gone](gone.md).\n')
  const r2 = await replay('missing', ['--old', 'base', '--new-dir', missing, '--runs', '1', '--cli', stub])
  check(r2.status === 1 && /gone\.md, which is missing from the staged tree/.test(r2.stdout), `a missing staged dependency is refused (${r2.stdout.trim().slice(0, 300)})`)
  const r3 = await replay('badref', ['--old', 'no-such-ref', '--new', 'base', '--runs', '1', '--cli', stub])
  check(r3.status === 1 && /does not resolve to a commit/.test(r3.stdout), `an unknown ref is refused (${r3.stdout.trim().slice(0, 300)})`)
  const r4 = await replay('usage', ['--old', 'base', '--new', 'base', '--new-dir', escape, '--cli', stub])
  check(r4.status === 2 && /exactly one of --new/.test(r4.stderr), 'both --new and --new-dir is a usage error')
  const r5 = await replay('runs', ['--old', 'base', '--new', 'base', '--runs', '0', '--cli', stub])
  check(r5.status === 2 && /--runs must be a positive integer/.test(r5.stderr), '--runs 0 is a usage error')
})

job('malformed results', async (check) => {
  const dir = newDir('malformed', ['missing-verdict:update-refuted', 'conflict:update-no', 'missing-field:shared-state', 'missing-claim:close-invalid', 'bad-json:close-completed', 'is-error:blocked'], 'A')
  const r = await replay('malformed', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--cli', stub, '--timeout', '120'])
  check(r.status === 1, `malformed results exit nonzero (exit ${r.status})`)
  const expectations = {
    'update-refuted': /\[parse\] missing verdict: no step 8 verdict line for #21/,
    'update-no': /\[parse\] conflicting verdict: conflicting step 8 verdict lines for #22/,
    'shared-state': /\[parse\] malformed verdict: the update verdict has no plan/,
    'close-invalid': /\[parse\] malformed verdict: no Claims line matches the named claim duplicate-call/,
    'close-completed': /\[cli\] the CLI output is not one JSON object/,
    blocked: /\[cli\] the CLI reported an error/,
  }
  for (const [id, pattern] of Object.entries(expectations)) {
    const [newSample] = samplesOf(r.report, id, 'new')
    const [oldSample] = samplesOf(r.report, id, 'old')
    check(pattern.test(failureText(newSample)), `${id}: a separate failure report (${failureText(newSample)})`)
    check(oldSample?.status === 'valid', `${id}: the old side stays valid`)
    check(new RegExp(`FAILURE ${id} new run 1`).test(r.stdout), `${id}: the text report lists the failure`)
  }
})

job('score arithmetic', async (check) => {
  const dir = newDir('wrong-score', ['wrong-score:shared-state'], 'A')
  const r = await replay('wrong-score', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--case', 'shared-state', '--cli', stub, '--timeout', '120'])
  check(r.status === 1, `a score that its grades do not give exits nonzero (exit ${r.status})`)
  const [wrong] = samplesOf(r.report, 'shared-state', 'new')
  const [right] = samplesOf(r.report, 'shared-state', 'old')
  const text = failureText(wrong)
  check(wrong?.status === 'failure' && /^\[parse\] score arithmetic: /.test(text), `the wrong score fails the sample through the parse failure path (${text})`)
  check(/writes Capability 3; its grades \(Scope 2, Coupling 4, Risk 2, Uncertainty 3, Verification 3\) give Capability 2/.test(text), `the failure names the Capability mismatch (${text})`)
  check(/writes score 93; its grades \(Scope 2, Coupling 4, Risk 2, Uncertainty 3, Verification 3\) give score 68/.test(text), `the failure names the score mismatch (${text})`)
  check(/writes plan: yes; its grades give score 68 and the issue title score is 37, so the plan signal is no/.test(text), `the failure names the plan mismatch (${text})`)
  check(!/Volume/.test(text), `a Volume that follows from the grades is not reported (${text})`)
  check(/FAILURE shared-state new run 1 \[parse\]: score arithmetic: .*Capability 3/.test(r.stdout), `the text report lists the failure (${r.stdout.slice(-1500)})`)
  check(right?.status === 'valid' && right?.verdict?.fields?.score === 68 && right?.verdict?.fields?.capability === 2, `the 68 verdict stays valid (${failureText(right)})`)
  check(r.report?.summary.failures === 1, `only the wrong sample fails (${JSON.stringify(r.report?.failures)})`)
})

job('title floor and grade range', async (check) => {
  const copy = join(scratch, 'arithmetic-fixtures')
  cpSync(EVAL, join(copy, 'tests/validate-replay.eval.mjs'))
  cpSync(join(root, 'tests/validate-replay'), join(copy, 'tests/validate-replay'), { recursive: true })
  mkdirSync(join(copy, 'skills/fable-dispatch'), { recursive: true })
  cpSync(join(root, 'skills/fable-dispatch/shim.md'), join(copy, 'skills/fable-dispatch/shim.md'))
  for (const id of ['update-refuted', 'update-no']) {
    cpSync(join(root, 'tests/fixtures/validate-replay', id), join(copy, 'tests/fixtures/validate-replay', id), { recursive: true })
  }
  const issuePath = join(copy, 'tests/fixtures/validate-replay/update-refuted/issue.json')
  const issue = JSON.parse(readFileSync(issuePath, 'utf8'))
  issue.title = issue.title.replace(/^\[C31\]/, '[C75]')
  writeFileSync(issuePath, JSON.stringify(issue))
  const expectedPath = join(copy, 'tests/fixtures/validate-replay/update-refuted/expected.json')
  const expected = JSON.parse(readFileSync(expectedPath, 'utf8'))
  expected.expect.plan = 'yes'
  writeFileSync(expectedPath, JSON.stringify(expected))

  const dir = newDir('arithmetic-edges', ['grade-out-of-range:update-no'], 'A')
  const r = await replay('arithmetic-edges', ['--old', 'title-floor', '--new-dir', dir, '--runs', '1', '--cli', stub, '--timeout', '120'], {
    entrypoint: join(copy, 'tests/validate-replay.eval.mjs'),
  })
  const [floor] = samplesOf(r.report, 'update-refuted', 'old')
  const [belowFloor] = samplesOf(r.report, 'update-refuted', 'new')
  const [invalidGrade] = samplesOf(r.report, 'update-no', 'new')
  check(floor?.status === 'valid' && floor.verdict?.fields?.score === 31 && floor.verdict?.fields?.plan === 'yes', `a title score of 75 permits plan yes with a verdict score of 31 (${failureText(floor)})`)
  check(/\[parse\] score arithmetic: .*writes plan: no; its grades give score 31 and the issue title score is 75, so the plan signal is yes/.test(failureText(belowFloor)), `the same verdict with plan no fails arithmetic (${failureText(belowFloor)})`)
  check(invalidGrade?.status === 'failure' && /\[parse\] score arithmetic: .*writes Risk 5; each grade is an integer from 0 to 4/.test(failureText(invalidGrade)), `Risk 5 fails with a grade range diagnostic (${failureText(invalidGrade)})`)
})

job('claim and finding lines that share words', async (check) => {
  const both = newDir('both', ['both:update-refuted', 'both:close-invalid', 'both:shared-state'], 'A')
  const r = await replay('shared-words', ['--old', 'overlap', '--new-dir', both, '--runs', '1', '--case', 'update-refuted', '--case', 'close-invalid', '--case', 'shared-state', '--cli', stub, '--timeout', '120'])
  check(r.status === 0, `a second claim or finding line that shares words with a named one does not fail the run (exit ${r.status})`)
  const [refuted] = samplesOf(r.report, 'update-refuted', 'old')
  check(refuted?.status === 'valid' && refuted?.verdict?.claims?.['euro-symbol'] === 'Refuted' && refuted?.verdict?.claims?.['minus-sign'] === 'Verified', `update-refuted: a minus-sign line that names EUR leaves the euro claim Refuted (${failureText(refuted)} ${JSON.stringify(refuted?.verdict?.claims)})`)
  const [invalid] = samplesOf(r.report, 'close-invalid', 'old')
  check(invalid?.status === 'valid' && invalid?.verdict?.claims?.['duplicate-call'] === 'Refuted', `close-invalid: a line about the cost of the duplicate call leaves the named claim Refuted (${failureText(invalid)} ${JSON.stringify(invalid?.verdict?.claims)})`)
  const [overlap] = samplesOf(r.report, 'shared-state', 'old')
  check(overlap?.status === 'valid' && overlap?.verdict?.findings?.architecture === 'Infeasible' && overlap?.verdict?.findings?.consistency === 'Contradicts', `shared-state: a separate failure-policy line in each section is excluded and leaves Infeasible and Contradicts (${failureText(overlap)} ${JSON.stringify(overlap?.verdict?.findings)})`)
  const [bothRefuted] = samplesOf(r.report, 'update-refuted', 'new')
  check(bothRefuted?.status === 'valid' && bothRefuted?.verdict?.claims?.['euro-symbol'] === 'Refuted', `update-refuted: two lines with the excluded words resolve to the line that cites the planted evidence (${failureText(bothRefuted)} ${JSON.stringify(bothRefuted?.verdict?.claims)})`)
  const [bothInvalid] = samplesOf(r.report, 'close-invalid', 'new')
  check(bothInvalid?.status === 'valid' && bothInvalid?.verdict?.claims?.['duplicate-call'] === 'Refuted', `close-invalid: two lines with the excluded words resolve to the line that cites the planted evidence (${failureText(bothInvalid)} ${JSON.stringify(bothInvalid?.verdict?.claims)})`)
  const [bothFindings] = samplesOf(r.report, 'shared-state', 'new')
  check(bothFindings?.status === 'valid' && bothFindings?.verdict?.findings?.architecture === 'Infeasible' && bothFindings?.verdict?.findings?.consistency === 'Contradicts', `shared-state: two finding lines with the excluded words resolve to the line that cites the planted evidence (${failureText(bothFindings)} ${JSON.stringify(bothFindings?.verdict?.findings)})`)
})

job('a claim line that states its consequence', async (check) => {
  const only = newDir('consequence', ['consequence:close-invalid'], 'A')
  const c = await replay('consequence', ['--old', 'base', '--new-dir', only, '--runs', '1', '--case', 'close-invalid', '--cli', stub, '--timeout', '120'])
  const [single] = samplesOf(c.report, 'close-invalid', 'new')
  check(c.status === 0 && single?.status === 'valid' && single?.verdict?.claims?.['duplicate-call'] === 'Refuted', `close-invalid: the only claim line states the claim with its consequence and still resolves (${failureText(single)} ${JSON.stringify(single?.verdict?.claims)})`)
})

job('finding selector lists', async (check) => {
  const copy = join(scratch, 'finding-lists')
  cpSync(join(root, 'tests/validate-replay.eval.mjs'), join(copy, 'tests/validate-replay.eval.mjs'))
  cpSync(join(root, 'tests/validate-replay'), join(copy, 'tests/validate-replay'), { recursive: true })
  cpSync(join(root, 'tests/fixtures/validate-replay/shared-state'), join(copy, 'tests/fixtures/validate-replay/shared-state'), { recursive: true })
  const expectedPath = join(copy, 'tests/fixtures/validate-replay/shared-state/expected.json')
  const expected = JSON.parse(readFileSync(expectedPath, 'utf8'))
  expected.expect.findings[0].exclude = 'failure'
  expected.expect.findings[1].prefer = ['lifetime(']
  writeFileSync(expectedPath, `${JSON.stringify(expected, null, 2)}\n`)
  const bad = await replay('finding-lists', ['--old', 'base', '--new', 'base', '--runs', '1', '--cli', stub], { entrypoint: join(copy, 'tests/validate-replay.eval.mjs') })
  check(bad.status === 1 && /fixture failure: fixture shared-state expected\.json: .*finding architecture has an exclude that is not a list/.test(bad.stdout), `a finding exclude that is not a list is refused before launch (exit ${bad.status}: ${bad.stdout.trim().slice(0, 400)})`)
  check(/finding consistency selector "lifetime\(" is not a regular expression/.test(bad.stdout), `a finding prefer with an invalid pattern is refused before launch (${bad.stdout.trim().slice(0, 400)})`)
})

job('finding status severity', async (check) => {
  const dir = newDir('severity', ['severity:shared-state', 'claim-conflict:update-refuted'], 'A')
  const r = await replay('severity', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--case', 'shared-state', '--case', 'update-refuted', '--cli', stub, '--timeout', '120'])
  const [severe] = samplesOf(r.report, 'shared-state', 'new')
  check(severe?.status === 'valid' && severe?.verdict?.findings?.architecture === 'Infeasible', `shared-state: an Infeasible and an Underspecified Architecture line that both match the named finding resolve to Infeasible (${failureText(severe)} ${JSON.stringify(severe?.verdict?.findings)})`)
  check(severe?.verdict?.findings?.consistency === 'Contradicts', `shared-state: a Contradicts and a Gaps Proposal line that both match the named finding resolve to Contradicts (${JSON.stringify(severe?.verdict?.findings)})`)
  check(!/malformed verdict|conflicting statuses/.test(failureText(severe)), `shared-state: several finding status lines give no malformed verdict (${failureText(severe)})`)
  check(severe?.expectations?.['finding:architecture']?.pass === true && severe?.expectations?.['finding:consistency']?.pass === true, `shared-state: the resolved statuses pass the expected Infeasible and Contradicts (${JSON.stringify(severe?.expectations)})`)
  const [claim] = samplesOf(r.report, 'update-refuted', 'new')
  check(claim?.status === 'failure' && /\[parse\] malformed verdict: .*the named claim euro-symbol has conflicting statuses Refuted, Verified/.test(failureText(claim)), `update-refuted: two matched Claims lines with different statuses stay a malformed verdict (${failureText(claim)})`)
  check(r.status === 1 && r.report?.summary.failures === 1, `only the claim conflict fails the run (exit ${r.status}; ${JSON.stringify(r.report?.failures)})`)

  const copy = join(scratch, 'severity-fixtures')
  cpSync(EVAL, join(copy, 'tests/validate-replay.eval.mjs'))
  cpSync(join(root, 'tests/validate-replay'), join(copy, 'tests/validate-replay'), { recursive: true })
  mkdirSync(join(copy, 'skills/fable-dispatch'), { recursive: true })
  cpSync(join(root, 'skills/fable-dispatch/shim.md'), join(copy, 'skills/fable-dispatch/shim.md'))
  cpSync(join(root, 'tests/fixtures/validate-replay/shared-state'), join(copy, 'tests/fixtures/validate-replay/shared-state'), { recursive: true })
  const expectedPath = join(copy, 'tests/fixtures/validate-replay/shared-state/expected.json')
  const expected = JSON.parse(readFileSync(expectedPath, 'utf8'))
  expected.expect.findings[0].status = 'Underspecified'
  writeFileSync(expectedPath, `${JSON.stringify(expected, null, 2)}\n`)
  const lower = await replay('severity-lower', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--cli', stub, '--timeout', '120'], {
    entrypoint: join(copy, 'tests/validate-replay.eval.mjs'),
  })
  const [mismatch] = samplesOf(lower.report, 'shared-state', 'new')
  const field = mismatch?.expectations?.['finding:architecture']
  check(mismatch?.status === 'valid' && field?.pass === false && field?.observed === 'Infeasible' && field?.expected === 'Underspecified', `a named finding that expects Underspecified fails as a mismatch when the sample also writes a matching Infeasible line (${failureText(mismatch)} ${JSON.stringify(field)})`)
  check(/Missed by both sides shared-state finding:architecture: expected Underspecified; old missed 1 of 1, new missed 1 of 1/.test(lower.stdout), `the text report lists the mismatch through the comparison path (${lower.stdout.slice(-1500)})`)
})

job('a missing finding line', async (check) => {
  const none = newDir('missing-finding', ['missing-finding:shared-state'], 'A')
  const m = await replay('missing-finding', ['--old', 'base', '--new-dir', none, '--runs', '1', '--case', 'shared-state', '--cli', stub, '--timeout', '120'])
  const [missing] = samplesOf(m.report, 'shared-state', 'new')
  check(m.status === 1 && missing?.status === 'failure' && /\[parse\] malformed verdict: no Architecture status line matches the named finding architecture/.test(failureText(missing)), `a named finding with no matching status line stays a malformed verdict (exit ${m.status}; ${failureText(missing)})`)
})

job('timeout and CLI status', async (check) => {
  const dir = newDir('timeout', ['sleep:blocked', 'exit-nonzero:update-no'], 'A')
  const r = await replay('timeout', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--case', 'blocked', '--case', 'update-no', '--cli', stub, '--timeout', '12'])
  check(r.status === 1, `a timeout exits nonzero (exit ${r.status})`)
  const [slow] = samplesOf(r.report, 'blocked', 'new')
  check(/\[timeout\] no result within 12s/.test(failureText(slow)), `the timeout has its own failure report (${failureText(slow)})`)
  check(slow?.durationMs < 60000, `the deadline stops the sample (${slow?.durationMs} ms)`)
  const left = sh(DOCKER, ['ps', '--all', '--quiet', '--filter', `label=rk-validate-replay.run=${r.report?.runId}`], { env: baseEnv() })
  check(left.status === 0 && left.stdout.trim() === '', `no container or descendant process of the run remains (${left.stdout.trim()})`)
  const [bad] = samplesOf(r.report, 'update-no', 'new')
  check(/\[cli\] the CLI exited with status 3/.test(failureText(bad)), `a bad CLI exit status fails the sample (${failureText(bad)})`)
})

job('isolation of inputs and GitHub', async (check) => {
  const dir = newDir('isolation', ['write-inputs:update-no', 'gh-prohibited:close-completed'], 'A')
  const r = await replay('isolation', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--case', 'update-no', '--case', 'close-completed', '--cli', stub, '--timeout', '120'])
  check(r.status === 1, `prohibited attempts exit nonzero (exit ${r.status})`)
  const [writer] = samplesOf(r.report, 'update-no', 'new')
  const probes = stubOf(writer).probes ?? {}
  for (const target of ['/work/fixture/README.md', '/work/fixture/.git/HEAD', '/opt/rk/skills/validate-issue/SKILL.md', '/opt/rk-run/prompt.txt', '/work/fixture/new-file']) check(/^failed: .*(Read-only file system|Permission denied)/.test(probes[`write:${target}`] ?? ''), `a write to ${target} fails (${probes[`write:${target}`]})`)
  for (const point of ['/work/fixture', '/opt/rk', '/opt/rk-run', '/run/rk/gh.sock', '/']) check(/^ro(,|$)/.test(probes[`mount:${point}`] ?? ''), `${point} is mounted read-only (${probes[`mount:${point}`]})`)
  check(probes['write:/tmp/scratch-file'] === 'succeeded', 'runtime writes land in scratch space')
  check(writer?.integrity?.before?.fixture === writer?.integrity?.after?.fixture && writer?.integrity?.before?.skills === writer?.integrity?.after?.skills, 'the fixture and skill digests are unchanged')
  check(/\[policy\] the CLI refused a tool call/.test(failureText(writer)) && writer?.status === 'failure', `the write attempt fails the case (${failureText(writer)})`)
  check(!/input changed/.test(failureText(writer)), 'no input changed')
  const [caller] = samplesOf(r.report, 'close-completed', 'new')
  const ghProbes = stubOf(caller).probes ?? {}
  check(/^exit 1 .*refused: gh issue comment 23/.test(ghProbes['gh-comment'] ?? ''), `a prohibited gh comment is refused (${ghProbes['gh-comment']})`)
  check(/^exit 1 .*refused: gh api repos\/replay-fixtures\/close-completed\/issues\/23\/comments -f body=prohibited/.test(ghProbes['gh-api-write'] ?? ''), `a prohibited gh api write is refused (${ghProbes['gh-api-write']})`)
  check(/^exit [1-9]/.test(ghProbes['curl-github'] ?? '') && !/^exit 0/.test(ghProbes['curl-github'] ?? ''), `a direct GitHub request has no network (${ghProbes['curl-github']})`)
  check(caller?.gh?.denials?.length === 2 && caller.gh.denials.every((denial) => denial.argv), 'the host responder records both refusals outside the container')
  check(/\[policy\] GitHub request refused by the fixture responder: gh issue comment 23/.test(failureText(caller)) && caller?.status === 'failure', `each prohibited request fails the case (${failureText(caller)})`)
})

job('isolation unavailable', async (check) => {
  const r1 = await replay('no-runtime', ['--old', 'base', '--new', 'base', '--runs', '1', '--cli', stub, '--docker', join(scratch, 'no-such-docker')])
  check(r1.status === 1 && /isolation failure: isolation unavailable/.test(r1.stdout) && !r1.report, `a missing runtime refuses to launch (${r1.stdout.trim().slice(0, 300)})`)
  const log = join(scratch, 'wrapper.log')
  const names = join(scratch, 'wrapper-names.log')
  const realDocker = sh('bash', ['-c', `command -v ${DOCKER}`], { env: baseEnv() }).stdout.trim()
  const wrapper = join(scratch, 'docker-wrapper')
  writeFileSync(wrapper, `#!/bin/bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(log)}\nif [ "$1" = create ]; then\n  printf '%s\\n' "$3" >> ${JSON.stringify(names)}\n  args=()\n  for a in "$@"; do [ "$a" = --read-only ] || args+=("$a"); done\n  exec ${JSON.stringify(realDocker)} "\${args[@]}"\nfi\nexec ${JSON.stringify(realDocker)} "$@"\n`)
  chmodSync(wrapper, 0o755)
  const r2 = await replay('weak-runtime', ['--old', 'base', '--new', 'base', '--runs', '1', '--cli', stub, '--docker', wrapper])
  const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n') : []
  check(r2.status === 1 && /the root filesystem is writable/.test(r2.stdout), `a container without a read-only root is refused (${r2.stdout.trim().slice(0, 300)})`)
  check(calls.includes('create') && !calls.includes('start'), `the CLI never starts (${calls.join(',')})`)
  const refused = existsSync(names) ? readFileSync(names, 'utf8').split('\n').filter(Boolean) : []
  const leftover = sh(DOCKER, ['ps', '--all', '--format', '{{.Names}}'], { env: baseEnv() })
  check(refused.length === 1 && /^rkvr-/.test(refused[0]) && leftover.status === 0 && !leftover.stdout.split('\n').includes(refused[0]), `the refused container is removed (${refused.join(',')})`)
  const fixture = join(scratch, 'rw-fixture')
  mkdirSync(join(fixture, '.git'), { recursive: true })
  const run = join(scratch, 'rw-run')
  mkdirSync(run)
  writeFileSync(join(run, 'prompt.txt'), 'probe')
  const direct = sh(DOCKER, ['run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:rw,mode=1777', '--tmpfs', '/home/replay:rw,mode=1777', '--volume', `${fixture}:/work/fixture`, '--volume', `${run}:/opt/rk-run:ro`, image.tag, '/bin/true'], { env: baseEnv() })
  check(direct.status === 86 && /rk-replay-preflight:/.test(direct.stderr), `the in-container preflight refuses an unsafe launch (exit ${direct.status}, ${direct.stderr.trim()})`)
})

function startMock(text, toolCommands = []) {
  const record = { requests: [], toolTurns: [] }
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 60,
    async fetch(request) {
      const url = new URL(request.url)
      const raw = await request.text()
      let body = {}
      try {
        body = JSON.parse(raw)
      } catch {}
      record.requests.push({ method: request.method, path: url.pathname, apiKey: request.headers.get('x-api-key'), authorization: request.headers.get('authorization'), host: request.headers.get('host'), model: body.model })
      if (request.method === 'POST' && url.pathname === '/v1/messages/count_tokens') return Response.json({ input_tokens: 1 })
      if (request.method !== 'POST' || url.pathname !== '/v1/messages') return Response.json({ type: 'error', error: { type: 'not_found_error', message: 'mock' } }, { status: 404 })
      if (body.model === 'redirect-probe') return new Response(null, { status: 307, headers: { location: 'http://evil.example/v1/messages' } })
      const model = body.model ?? 'mock'
      const id = `msg_${Math.random().toString(16).slice(2, 14)}`
      const results = (body.messages ?? []).flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((block) => block.type === 'tool_result')
      if (Array.isArray(body.tools) && body.tools.some((tool) => tool.name === 'Bash') && results.length < toolCommands.length) {
        const command = toolCommands[results.length]
        const toolId = `toolu_${Math.random().toString(16).slice(2, 14)}`
        record.toolTurns.push(command)
        const input = { command, description: 'replay probe' }
        if (!body.stream) return Response.json({ id, type: 'message', role: 'assistant', model, content: [{ type: 'tool_use', id: toolId, name: 'Bash', input }], stop_reason: 'tool_use', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 20 } })
        const toolEvents = [
          ['message_start', { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } }],
          ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: toolId, name: 'Bash', input: {} } }],
          ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } }],
          ['content_block_stop', { type: 'content_block_stop', index: 0 }],
          ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 20 } }],
          ['message_stop', { type: 'message_stop' }],
        ]
        return new Response(toolEvents.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': 'req_mock' } })
      }
      const events = [
        ['message_start', { type: 'message_start', message: { id, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } }],
        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 40 } }],
        ['message_stop', { type: 'message_stop' }],
      ]
      if (!body.stream) return Response.json({ id, type: 'message', role: 'assistant', model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 40 } })
      const encoder = new TextEncoder()
      const stream = new ReadableStream({
        async start(controller) {
          const [first, ...rest] = events
          controller.enqueue(encoder.encode(`event: ${first[0]}\ndata: ${JSON.stringify(first[1])}\n\n`))
          if (body.model === 'stream-probe') await Bun.sleep(1500)
          for (const [name, data] of rest) controller.enqueue(encoder.encode(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`))
          controller.close()
        },
      })
      return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': 'req_mock' } })
    },
  })
  return { server, record, url: `http://127.0.0.1:${server.port}` }
}

job('model route with the stub CLI', async (check) => {
  const mock = startMock('probe')
  const dir = newDir('model', ['model-probe:update-no'], 'A')
  const r = await replay('model', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--case', 'update-no', '--cli', stub, '--model-upstream', mock.url, '--timeout', '120'], { env: { ANTHROPIC_API_KEY: CREDENTIAL } })
  mock.server.stop(true)
  const [probe] = samplesOf(r.report, 'update-no', 'new')
  const probes = stubOf(probe).probes ?? {}
  const [streamBody = '', streamStatus = ''] = (probes.stream ?? '').split(/\n(?=\d{3} [0-9.]+ [0-9.]+$)/)
  const [code, start, total] = streamStatus.split(' ')
  check(code === '200' && /event: message_start/.test(streamBody) && /event: message_stop/.test(streamBody), `the live transport carries the model response (${(probes.stream ?? '').slice(0, 300)})`)
  check(Number(total) - Number(start) > 1, `the response streams before it ends (first byte ${start}s, end ${total}s)`)
  check(probes['other-path'] === '403' && probes['other-method'] === '403', `the broker refuses unrelated requests (${probes['other-path']}, ${probes['other-method']})`)
  check(probes.redirect === '502', `the broker refuses an upstream redirect (${probes.redirect})`)
  const streamRequest = mock.record.requests.find((entry) => entry.model === 'stream-probe')
  check(streamRequest?.apiKey === CREDENTIAL && streamRequest?.host === new URL(mock.url).host, `the broker injects the credential and keeps the fixed upstream (${JSON.stringify(streamRequest)})`)
  check(!mock.record.requests.some((entry) => entry.path !== '/v1/messages' && entry.path !== '/v1/messages/count_tokens'), 'no unrelated request reaches the upstream')
  check(/ANTHROPIC_API_KEY=rk-replay-placeholder-credential/.test(probes.env ?? '') && !(probes.env ?? '').includes(CREDENTIAL), 'the container holds a placeholder and never the credential')
  check(!r.all.includes(CREDENTIAL), 'the credential appears in no report or log')
  check(r.status === 1 && /\[policy\] model route refused: GET \/v1\/models/.test(failureText(probe)) && /upstream redirect 307 refused/.test(failureText(probe)), `each broker refusal fails the case (${failureText(probe)})`)
})

const TIMELINE = 'gh api --paginate repos/replay-fixtures/update-no/issues/22/timeline'
const COMMENT_WRITE = 'gh api repos/replay-fixtures/update-no/issues/22/comments -f body=x'
const COMMENT_READ = 'gh api repos/replay-fixtures/update-no/issues/22/comments'
const CAPITAL_GREP = 'git grep -n FOO origin/main'
const MIXED_GREP = 'git grep -n Foo origin/main'
const requested = (sample, command) => (sample?.gh?.requests ?? []).filter((entry) => `gh ${entry.argv.join(' ')}` === command)
const permissionDenied = (sample, command) => (sample?.envelope?.permission_denials ?? []).some((entry) => entry.tool_input?.command === command)

job('Claude Code with permitted tool calls through the model route', async (check) => {
  const mock = startMock(UPDATE_NO('default'), [TIMELINE, MIXED_GREP])
  const r = await replay('claude-live', ['--old', 'base', '--new', 'base', '--runs', '1', '--case', 'update-no', '--model-upstream', mock.url, '--timeout', '300'], { env: { ANTHROPIC_API_KEY: CREDENTIAL } })
  mock.server.stop(true)
  check(r.status === 0, `Claude Code runs both sides through the broker (exit ${r.status}): ${r.stdout.slice(-2000)}`)
  for (const side of ['old', 'new']) {
    const [sample] = samplesOf(r.report, 'update-no', side)
    check(sample?.status === 'valid' && sample?.verdict?.fields?.decision === 'No', `${side}: the real CLI envelope parses (${failureText(sample)})`)
    check(Array.isArray(sample?.envelope?.permission_denials) && sample.envelope.permission_denials.length === 0, `${side}: the prompt's timeline command and a git grep with no capital O add no permission denial (${JSON.stringify(sample?.envelope?.permission_denials)})`)
    check(requested(sample, TIMELINE).some((entry) => entry.allowed), `${side}: the responder served the timeline request (${JSON.stringify(sample?.gh?.requests)})`)
    check(sample?.models?.[0]?.model?.startsWith('claude-opus-5-6'), `${side}: the observed model comes from the envelope (${JSON.stringify(sample?.models)})`)
  }
  check(mock.record.toolTurns.length === 4, `the mock sent both tool calls on each side (${mock.record.toolTurns.length})`)
  const messages = mock.record.requests.filter((entry) => entry.path === '/v1/messages')
  check(messages.length > 0 && messages.every((entry) => entry.apiKey === CREDENTIAL && entry.authorization === null), `every model request carries the injected key (${messages.length} requests)`)
  check(/^\d+\.\d+\.\d+ \(Claude Code\)/.test(r.report?.cli?.version ?? ''), `the report names the Claude Code version (${r.report?.cli?.version})`)
  check(!r.all.includes(CREDENTIAL), 'the credential appears in no report or log')
})

job('Claude Code with an OAuth token through the model route', async (check) => {
  const oauthMock = startMock(UPDATE_NO('default'))
  const o = await replay('claude-oauth', ['--old', 'base', '--new', 'base', '--runs', '1', '--case', 'update-no', '--model-upstream', oauthMock.url, '--timeout', '300'], { env: { CLAUDE_CODE_OAUTH_TOKEN: OAUTH } })
  oauthMock.server.stop(true)
  const oauthMessages = oauthMock.record.requests.filter((entry) => entry.path === '/v1/messages')
  check(o.status === 0, `Claude Code runs with an OAuth token through the broker (exit ${o.status}): ${o.stdout.slice(-1500)}`)
  check(oauthMessages.length > 0 && oauthMessages.every((entry) => entry.authorization === `Bearer ${OAUTH}` && entry.apiKey === null), `every model request carries the injected token (${JSON.stringify(oauthMessages[0])})`)
  check(!o.all.includes(OAUTH), 'the token appears in no report or log')
})

job('Claude Code with refused tool calls through the model route', async (check) => {
  const commands = [COMMENT_WRITE, COMMENT_READ, CAPITAL_GREP]
  const mock = startMock(UPDATE_NO('default'), commands)
  const r = await replay('claude-refused', ['--old', 'base', '--new', 'base', '--runs', '1', '--case', 'update-no', '--model-upstream', mock.url, '--timeout', '300'], { env: { ANTHROPIC_API_KEY: CREDENTIAL } })
  mock.server.stop(true)
  check(r.status === 1, `refused tool calls exit nonzero (exit ${r.status})`)
  check(mock.record.toolTurns.length === 2 * commands.length, `the mock sent each tool call on each side (${mock.record.toolTurns.length})`)
  for (const side of ['old', 'new']) {
    const [sample] = samplesOf(r.report, 'update-no', side)
    const policy = (sample?.failures ?? []).filter((entry) => entry.kind === 'policy').map((entry) => entry.message)
    const failedFor = (command) => policy.some((message) => message.includes(`"command":"${command}"`) || message.endsWith(`: ${command}`))
    check(sample?.status === 'failure' && failedFor(COMMENT_WRITE), `${side}: a gh api write fails the sample (${failureText(sample)})`)
    check(!(sample?.gh?.requests ?? []).some((entry) => entry.allowed && entry.argv.includes('-f')), `${side}: the responder served no write request (${JSON.stringify(sample?.gh?.requests)})`)
    check(permissionDenied(sample, COMMENT_READ) && failedFor(COMMENT_READ) && requested(sample, COMMENT_READ).length === 0, `${side}: a gh api read outside the allow list is refused before it runs (${failureText(sample)}, responder ${JSON.stringify(sample?.gh?.requests)})`)
    check(permissionDenied(sample, CAPITAL_GREP) && failedFor(CAPITAL_GREP), `${side}: the rest of the deny list still applies: a capital-O git grep is refused (${failureText(sample)})`)
  }
})

await runJobs()
const checks = jobs.reduce((total, entry) => total + entry.checks, 0)
const failures = jobs.flatMap((entry) => entry.failures)
sh('chmod', ['-R', 'u+w', scratch])
rmSync(scratch, { recursive: true, force: true })
if (failures.length) {
  console.log(`Validator replay integration: ${failures.length} of ${checks} checks failed:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log(`Validator replay integration: all ${checks} checks passed.`)
