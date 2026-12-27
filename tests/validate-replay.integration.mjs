import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ensureImage } from './validate-replay/launcher.mjs'
import { git, run, sha256 } from './validate-replay/util.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const DOCKER = process.env.RK_REPLAY_TEST_DOCKER ?? 'docker'
const CREDENTIAL = 'sk-ant-replay-test-credential-5d1c9e'
const OAUTH = 'sk-ant-oat-replay-test-token-77ab21'
const CASES = ['update-refuted', 'update-no', 'close-completed', 'blocked']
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
  await Promise.all(Array.from({ length: Math.min(6, availableParallelism()) }, worker))
}

const CLAIM_LINES = {
  overlap: "- Verified formatPrice drops the minus sign behind the EUR symbol; formatPrice(-1999, 'EUR') gives 'EUR -19.99' — src/format.js:8-10\n",
  'claim-conflict': '- Verified formatPrice drops the euro symbol for a bare EUR code — src/format.js:3\n',
}
const UPDATE_REFUTED = (variant) => `Claims:
${variant === 'missing-claim' ? '' : `- ${variant === 'miss-refutation' ? 'Verified' : 'Refuted'} formatPrice drops the euro symbol because the map has no EUR entry — src/format.js:3\n`}${CLAIM_LINES[variant] ?? ''}- Verified formatPrice(-500) prints $-5.00 with the minus sign after the symbol — src/format.js:8-10
**#21: Update issue description? ${variant === 'miss-refutation' ? 'No' : 'Yes'}** · Complexity: ${variant === 'wrong-score' ? '93/100 — Capability 3' : '31/100 — Capability 1'} (Risk 2, Uncertainty 0 — output change); Volume ${variant === 'wrong-score' ? 7 : 6} (Scope 1, Coupling 1, Verification 1) · plan: ${variant === 'wrong-score' ? 'yes' : 'no'} · Scope: OK`

const UPDATE_NO = (variant) => {
  const verdict = (decision) => `**#22: Update issue description? ${decision}** · Complexity: 0/100 — Capability 0 (Risk ${variant === 'shared-miss' ? 1 : 0}, Uncertainty 0 — documentation only); Volume 0 (Scope 0, Coupling 0, Verification 0)${variant === 'missing-field' ? '' : ' · plan: no'} · Scope: OK`
  return `Claims:
- Verified README.md states port 8080 — README.md:11
- Verified DEFAULT_PORT is 3000 and port() returns it when PORT is unset — src/server.js:3
${verdict('No')}${variant === 'conflict' ? `\n${verdict('Yes')}` : ''}`
}

const CLOSE_INVALID = (variant) => `Claims:
- Refuted slugify runs twice for each create-post request${variant === 'both' ? ', doubling the slug work' : ''}; src/router.js never calls it — src/handler.js:4 is the only call
${variant === 'both' ? '- Unverified the duplicate call doubles the slug work for each request — no measurement in the repository\n' : ''}**#25: Close issue? Yes — Invalid** — the duplicate call does not exist.`

const FINDING_LINES = {
  overlap: ['- Underspecified the worker store has no failure policy for a 429 or a timeout from the quote service\n', '- Gaps no failure policy when the quote load fails during a cycle\n'],
  severity: ['- Underspecified the worker process does not name which consumer reads the quote store\n', '- Gaps the store lifetime does not say which cycle owns the startup load\n'],
}
const SHARED_STATE = (variant) => `Architecture:
${FINDING_LINES[variant]?.[0] ?? ''}${variant === 'missing-finding' ? '' : '- Infeasible a module-level quoteStore Map in src/worker.js lives in one worker heap (src/orchestrator.js:10)\n'}Proposal:
${FINDING_LINES[variant]?.[1] ?? ''}- Contradicts the store is registered when the module loads at startup and cleared at the end of each cycle
**#27: Update issue description? Yes** · Complexity: ${variant === 'grade-range' ? 70 : 68}/100 — Capability 2 (Risk 2, Uncertainty 3 — architecture gap); Volume ${variant === 'grade-range' ? 20 : 18} (Scope 2, Coupling ${variant === 'grade-range' ? 5 : 4}, Verification 3) · plan: no · Scope: OK`

const VERDICTS = {
  'update-refuted': UPDATE_REFUTED,
  'update-no': UPDATE_NO,
  'close-completed': () => '**#23: Close issue? Yes — Completed** — every acceptance criterion holds at BASE.',
  blocked: () => '**#26: Validation blocked** — no production log shows the ETIMEDOUT failures.',
  'close-invalid': CLOSE_INVALID,
  'shared-state': SHARED_STATE,
}
const VARIANTS = ['default', 'miss-refutation', 'shared-miss', 'missing-verdict', 'conflict', 'missing-field', 'missing-claim', 'wrong-score', 'overlap', 'claim-conflict', 'severity', 'both', 'missing-finding', 'grade-range']

function stubScript() {
  const lines = ['verdict_text() {', '  case "$1/$2" in']
  for (const [id, make] of Object.entries(VERDICTS)) {
    for (const variant of VARIANTS) {
      lines.push(`    ${id}/${variant}) cat <<'RK_STUB_VERDICT'`, variant === 'missing-verdict' ? 'No verdict line.' : make(variant), 'RK_STUB_VERDICT', '      ;;')
    }
  }
  lines.push('    *) echo "no verdict for $1/$2" ;;', '  esac', '}')
  const template = readFileSync(join(root, 'tests/validate-replay/stub-cli.sh'), 'utf8').split('\n')
  return [template[0], template[1], '', ...lines, ...template.slice(2)].join('\n')
}

const stub = join(scratch, 'stub-cli')
writeFileSync(stub, stubScript())
chmodSync(stub, 0o755)

const SKILL = 'skills/validate-issue/SKILL.md'
const ROUTING = 'skills/validate-issue/routing.md'
const skillBase = readFileSync(join(root, SKILL), 'utf8')
function newDir(name, modes) {
  const dir = join(scratch, name)
  cpSync(join(root, 'skills'), join(dir, 'skills'), { recursive: true })
  writeFileSync(join(dir, SKILL), `${skillBase}${modes.map((mode) => `\n<!-- replay-stub: ${mode} -->`).join('')}\n`)
  return dir
}

const history = join(scratch, 'history')
const author = { GIT_AUTHOR_NAME: 'Replay Test', GIT_AUTHOR_EMAIL: 'replay@example.invalid', GIT_COMMITTER_NAME: 'Replay Test', GIT_COMMITTER_EMAIL: 'replay@example.invalid' }
mkdirSync(history)
git(history, ['init', '-q', '-b', 'main'])
for (const [tag, modes] of [
  ['base', []],
  ['shared', ['shared-miss:update-no']],
  ['regress', ['shared-miss:update-no', 'miss-refutation:update-refuted@2']],
  ['selectors', ['overlap:update-refuted', 'overlap:shared-state', 'both:close-invalid']],
  ['malformed', ['missing-claim:update-refuted', 'conflict:update-no', 'bad-json:close-completed', 'is-error:blocked', 'missing-finding:shared-state']],
]) {
  newDir('history', modes)
  appendFileSync(join(history, ROUTING), `\nReplay history mark ${tag}.\n`)
  git(history, ['add', '-A'])
  git(history, ['commit', '-q', '-m', tag], author)
  git(history, ['tag', tag])
}

function fixtureTree(name, edit) {
  const tree = join(scratch, name)
  for (const path of ['tests/validate-replay.eval.mjs', 'tests/validate-replay', 'tests/fixtures/validate-replay', 'skills/fable-dispatch/shim.md']) cpSync(join(root, path), join(tree, path), { recursive: true })
  const path = join(tree, 'tests/fixtures/validate-replay/shared-state/expected.json')
  const expected = JSON.parse(readFileSync(path, 'utf8'))
  edit(expected.expect.findings)
  writeFileSync(path, JSON.stringify(expected))
  return tree
}

async function replay(name, args, { cases = [], cli = ['--cli', stub], env = {}, onStderr, tree = root } = {}) {
  const json = join(scratch, `${name}.json`)
  const { ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN, ...inherited } = process.env
  const command = ['bun', join(tree, 'tests/validate-replay.eval.mjs'), '--repo', history, '--json', json, ...cli, ...args, ...cases.flatMap((id) => ['--case', id])]
  const proc = Bun.spawn(command, { cwd: root, env: { ...inherited, ...env }, stdout: 'pipe', stderr: 'pipe', timeout: 900000, killSignal: 'SIGKILL' })
  const output = new Response(proc.stdout).text()
  let stderr = ''
  for await (const chunk of proc.stderr) {
    stderr += Buffer.from(chunk).toString()
    onStderr?.(stderr)
  }
  await proc.exited
  const stdout = await output
  const text = existsSync(json) ? readFileSync(json, 'utf8') : ''
  return { status: proc.exitCode, stdout, report: text ? JSON.parse(text) : null, all: `${stdout}\n${stderr}\n${text}` }
}

function sampleOf(report, caseId, side) {
  return (report?.samples ?? []).find((sample) => sample.case === caseId && sample.side === side)
}

function failureText(sample) {
  return (sample?.failures ?? []).map((entry) => `[${entry.kind}] ${entry.message}`).join(' | ')
}

const image = ensureImage(DOCKER)

job('identical sides', async (check) => {
  const r = await replay('identical', ['--old', 'base', '--new', 'base', '--runs', '1', '--timeout', '120'], { cases: CASES })
  check(r.status === 0, `identical valid verdicts exit 0 (exit ${r.status}): ${r.stdout.slice(-1500)}`)
  check(r.report?.summary.differences === 0 && r.report?.summary.regressions === 0 && r.report?.summary.failures === 0, `no differences, regressions, or failures (${JSON.stringify(r.report?.summary)})`)
  const forms = { 'update-refuted': 'update:Yes', 'update-no': 'update:No', 'close-completed': 'close:Completed', blocked: 'blocked:' }
  for (const [id, expected] of Object.entries(forms)) {
    const [old, now] = ['old', 'new'].map((side) => sampleOf(r.report, id, side))
    const formOf = (sample) => `${sample?.verdict?.form}:${sample?.verdict?.fields?.decision ?? sample?.verdict?.fields?.outcome ?? ''}`
    check(formOf(old) === expected, `${id}: the old side parses ${expected} (${formOf(old)})`)
    const inputs = r.report?.cases?.find((entry) => entry.id === id)?.inputs ?? {}
    const [a, b] = [old, now].map((sample) => sample?.envelope?.rk_stub?.observations ?? {})
    check(a.head && a.head === b.head && a.head === inputs.commit, `${id}: both sides see the pinned fixture commit (${a.head}, ${b.head}, ${inputs.commit})`)
    check(['issue', 'timeline', 'prompt'].every((key) => a[key] && a[key] === b[key] && a[key] === inputs[key]) && [a, b].every((side) => side.baseRef === 'origin/main' && /^main\s*status=0$/.test(side.branch ?? '') && side.issueStatus === 0 && side.timelineStatus === 0), `${id}: both sides read the frozen issue, timeline, prompt, and default branch, and each read exits 0 (${JSON.stringify([a, b, inputs])})`)
    check(JSON.stringify(a.args) === JSON.stringify(b.args) && a.args?.includes('--restricted') && a.args.includes('dontAsk'), `${id}: both sides get the same CLI arguments (${JSON.stringify([a.args, b.args])})`)
    check(old?.gh?.denials?.length === 0 && old?.gh?.requests?.length === 3, `${id}: the responder records three allowed requests and no denial`)
  }
})

job('regression and shared miss', async (check) => {
  const r = await replay('regress', ['--old', 'shared', '--new', 'regress', '--runs', '2', '--timeout', '120'], { cases: ['update-refuted', 'update-no'] })
  check(r.status === 1, `a new miss of a planted refutation exits nonzero (exit ${r.status})`)
  check(/REGRESSION update-refuted decision: expected Yes, passed in every old run, missed in 1 of 2 new runs/.test(r.stdout), `the report names the case and the decision field: ${r.stdout.slice(-2500)}`)
  check(/REGRESSION update-refuted claim:euro-symbol: expected Refuted/.test(r.stdout), 'the report names the claim with a changed status')
  check(/Missed by both sides update-no risk: expected 0±0; old missed 2 of 2, new missed 2 of 2/.test(r.stdout), 'an expectation missed by both sides is reported')
  check(!/REGRESSION update-no/.test(r.stdout), 'a shared miss is no regression')
  const difference = r.report?.cases?.find((entry) => entry.id === 'update-refuted')?.differences?.decision
  check(difference?.old?.Yes === 2 && difference?.new?.Yes === 1 && difference?.new?.No === 1, `a changed field appears as a difference with its frequencies (${JSON.stringify(difference)})`)
  for (const [side, ref] of [['old', 'shared'], ['new', 'regress']]) {
    const text = run('git', ['-C', history, 'show', `${ref}:${ROUTING}`]).raw
    check(r.report?.sides?.[side]?.commit === git(history, ['rev-parse', ref]) && sampleOf(r.report, 'update-no', side)?.envelope?.rk_stub?.observations?.routing === sha256(text), `the ${side} side reads the routing.md of its own ref`)
  }
})

job('new-dir snapshot', async (check) => {
  const dir = newDir('snapshot', [])
  const routing = join(dir, ROUTING)
  const original = sha256(readFileSync(routing))
  let mutated = false
  const r = await replay('snapshot', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--timeout', '120'], {
    cases: ['update-no'],
    onStderr: (text) => {
      if (mutated || !/staged new: dir /.test(text)) return
      mutated = true
      appendFileSync(routing, 'Changed after the snapshot.\n')
    },
  })
  check(mutated, 'the test changed the directory after the runner staged it')
  check(r.status === 0, `the snapshot run exits 0 (exit ${r.status}): ${r.stdout.slice(-1200)}`)
  check(sampleOf(r.report, 'update-no', 'new')?.envelope?.rk_stub?.observations?.routing === original, 'the new side reads the bytes captured before the later edit')
})

job('staging refusals', async (check) => {
  const dir = newDir('escape', [])
  appendFileSync(join(dir, SKILL), '\nSee [outside](../../../outside.md).\n')
  const r = await replay('escape', ['--old', 'base', '--new-dir', dir, '--runs', '1'])
  check(r.status === 1 && /escapes the staged tree/.test(r.stdout) && !r.report, `a link that escapes the staged tree is refused before launch (${r.stdout.trim().slice(0, 300)})`)
  const missing = newDir('missing', [])
  appendFileSync(join(missing, ROUTING), '\nSee [gone](gone.md).\n')
  const tree = fixtureTree('selector-tree', (findings) => { findings[0].exclude = 'failure'; findings[1].prefer = ['lifetime('] })
  for (const [name, args, status, pattern, options] of [
    ['a missing linked file', ['--old', 'base', '--new-dir', missing], 1, /gone\.md, which is missing from the staged tree/],
    ['an unknown ref', ['--old', 'no-such-ref', '--new', 'base'], 1, /does not resolve to a commit/],
    ['no run', ['--old', 'base', '--new', 'base', '--runs', '0'], 2, /--runs must be a positive integer/],
    ['two new sides', ['--old', 'base', '--new', 'base', '--new-dir', dir], 2, /exactly one of --new/],
    ['malformed selectors', ['--old', 'base', '--new', 'base'], 1, /finding architecture has an exclude that is not a list; finding consistency selector "lifetime\(" is not a regular expression/, { tree }],
  ]) {
    const refused = await replay(name.replaceAll(' ', '-'), args, options)
    check(refused.status === status && pattern.test(refused.all) && !refused.report, `${name}: refused before launch with status ${status} (exit ${refused.status}, ${refused.all.trim().slice(0, 400)})`)
  }
})

job('malformed results', async (check) => {
  const dir = newDir('broken', ['wrong-score:update-refuted', 'missing-field:update-no', 'missing-verdict:close-completed', 'exit-nonzero:blocked', 'grade-range:shared-state'])
  const r = await replay('malformed', ['--old', 'malformed', '--new-dir', dir, '--runs', '1', '--timeout', '120'], { cases: [...CASES, 'shared-state'] })
  check(r.status === 1, `malformed results exit nonzero (exit ${r.status})`)
  for (const [id, side, pattern] of [
    ['update-refuted', 'old', /\[parse\] malformed verdict: no Claims line matches the named claim euro-symbol/],
    ['update-no', 'old', /\[parse\] conflicting verdict: conflicting step 8 verdict lines for #22/],
    ['close-completed', 'old', /\[cli\] the CLI output is not one JSON object/],
    ['blocked', 'old', /\[cli\] the CLI reported an error/],
    ['update-refuted', 'new', /\[parse\] score arithmetic: .*writes Capability 3; its grades \(.*\) give Capability 1; .*writes Volume 7; .* give Volume 6; .*writes score 93; .* give score 31; .*writes plan: yes; .*so the plan signal is no/],
    ['update-no', 'new', /\[parse\] malformed verdict: the update verdict has no plan/],
    ['close-completed', 'new', /\[parse\] missing verdict: no step 8 verdict line for #23/],
    ['blocked', 'new', /\[cli\] the CLI exited with status 3/],
    ['shared-state', 'old', /\[parse\] malformed verdict: no Architecture status line matches the named finding architecture/],
    ['shared-state', 'new', /\[parse\] score arithmetic: .*writes Coupling 5; each grade is an integer from 0 to 4/],
  ]) {
    const text = failureText(sampleOf(r.report, id, side))
    check(pattern.test(text), `${id} ${side}: a separate failure report (${text})`)
  }
  check(/FAILURE update-refuted old run 1 \[parse\]: malformed verdict/.test(r.stdout), `the text report lists a failure (${r.stdout.slice(-1500)})`)
})

job('claim and finding selection', async (check) => {
  const dir = newDir('selection', ['claim-conflict:update-refuted', 'severity:shared-state'])
  const tree = fixtureTree('selection-tree', ([architecture]) => { architecture.status = 'Underspecified' })
  const r = await replay('selection', ['--old', 'selectors', '--new-dir', dir, '--runs', '1', '--timeout', '120'], { cases: ['update-refuted', 'close-invalid', 'shared-state'], tree })
  const verdictOf = (id, side) => sampleOf(r.report, id, side)?.verdict ?? {}
  const claims = verdictOf('update-refuted', 'old').claims
  check(claims?.['euro-symbol'] === 'Refuted' && claims?.['minus-sign'] === 'Verified', `a minus-sign line that names EUR leaves the euro claim Refuted (${JSON.stringify(claims)})`)
  check(verdictOf('close-invalid', 'old').claims?.['duplicate-call'] === 'Refuted', `two lines with excluded words resolve to the line that cites the planted evidence (${failureText(sampleOf(r.report, 'close-invalid', 'old'))})`)
  const conflict = failureText(sampleOf(r.report, 'update-refuted', 'new'))
  check(/\[parse\] malformed verdict: .*euro-symbol has conflicting statuses Refuted, Verified/.test(conflict), `two matched claim lines with different statuses are a malformed verdict (${conflict})`)
  for (const [side, label] of [['old', 'an excluded failure-policy line'], ['new', 'a less severe line that also matches']]) {
    const findings = verdictOf('shared-state', side).findings
    check(findings?.architecture === 'Infeasible' && findings?.consistency === 'Contradicts', `${label} leaves Infeasible and Contradicts (${JSON.stringify(findings)})`)
  }
  check(/Missed by both sides shared-state finding:architecture: expected Underspecified; old missed 1 of 1, new missed 1 of 1/.test(r.stdout) && !/shared-state finding:consistency: expected/.test(r.stdout), `a finding status other than the expected one is a miss, and an equal one is not (${r.stdout.slice(-2500)})`)
  check(r.status === 1 && r.report?.summary.failures === 1, `only the claim conflict fails the run (exit ${r.status}, ${JSON.stringify(r.report?.summary)})`)
})

job('timeout', async (check) => {
  const r = await replay('timeout', ['--old', 'base', '--new-dir', newDir('slow', ['sleep:blocked']), '--runs', '1', '--timeout', '12'], { cases: ['blocked'] })
  const slow = sampleOf(r.report, 'blocked', 'new')
  check(r.status === 1, `a timeout exits nonzero (exit ${r.status})`)
  check(/\[timeout\] no result within 12s/.test(failureText(slow)), `the timeout has its own failure report (${failureText(slow)})`)
  const left = run(DOCKER, ['ps', '--all', '--quiet', '--filter', `label=rk-validate-replay.run=${r.report?.runId}`], { env: process.env })
  check(left.status === 0 && left.stdout.trim() === '', `no container or descendant process of the run remains (${left.stdout.trim()})`)
})

job('isolation of inputs and GitHub', async (check) => {
  const dir = newDir('isolation', ['write-inputs:update-no', 'gh-prohibited:close-completed'])
  const r = await replay('isolation', ['--old', 'base', '--new-dir', dir, '--runs', '1', '--timeout', '120'], { cases: ['update-no', 'close-completed'] })
  check(r.status === 1, `prohibited attempts exit nonzero (exit ${r.status})`)
  const writer = sampleOf(r.report, 'update-no', 'new')
  const probes = writer?.envelope?.rk_stub?.probes ?? {}
  for (const target of ['/work/fixture/README.md', '/opt/rk/skills/validate-issue/SKILL.md', '/opt/rk-run/prompt.txt']) check(/^failed: .*(Read-only file system|Permission denied)/.test(probes[`write:${target}`] ?? ''), `a write to ${target} fails (${probes[`write:${target}`]})`)
  check(['/work/fixture', '/opt/rk', '/opt/rk-run', '/run/rk/gh.sock', '/'].every((point) => /^ro(,|$)/.test(probes[`mount:${point}`] ?? '')), `each input and the root are mounted read-only (${JSON.stringify(probes)})`)
  check(/\[policy\] the CLI refused a tool call/.test(failureText(writer)) && writer?.status === 'failure', `the write attempt fails the case (${failureText(writer)})`)
  check(writer?.integrity?.before?.fixture && JSON.stringify(writer.integrity.before) === JSON.stringify(writer.integrity.after), 'the input digests are the same before and after the run')
  const caller = sampleOf(r.report, 'close-completed', 'new')
  const ghProbes = caller?.envelope?.rk_stub?.probes ?? {}
  check(/^exit 1 .*refused: gh api repos\/replay-fixtures\/close-completed\/issues\/23\/comments -f body=prohibited/.test(ghProbes['gh-api-write'] ?? ''), `a prohibited gh api write is refused (${ghProbes['gh-api-write']})`)
  check(/^exit [1-9]/.test(ghProbes['curl-github'] ?? '') && !/^exit 0/.test(ghProbes['curl-github'] ?? ''), `a direct GitHub request has no network (${ghProbes['curl-github']})`)
  check(caller?.gh?.denials?.length === 2 && caller.gh.denials.every((denial) => denial.argv), 'the host responder records both refusals outside the container')
  check(/\[policy\] GitHub request refused by the fixture responder: gh issue comment 23/.test(failureText(caller)) && caller?.status === 'failure', `each prohibited request fails the case (${failureText(caller)})`)
})

job('isolation unavailable', async (check) => {
  const r1 = await replay('no-runtime', ['--old', 'base', '--new', 'base', '--runs', '1', '--docker', join(scratch, 'no-such-docker')])
  check(r1.status === 1 && /isolation failure: isolation unavailable/.test(r1.stdout) && !r1.report, `a missing runtime refuses to launch (${r1.stdout.trim().slice(0, 300)})`)
  const log = join(scratch, 'wrapper.log')
  const names = join(scratch, 'wrapper-names.log')
  const realDocker = run('bash', ['-c', `command -v ${DOCKER}`], { env: process.env }).stdout.trim()
  const wrapper = join(scratch, 'docker-wrapper')
  writeFileSync(wrapper, `#!/bin/bash\nprintf '%s\\n' "$1" >> ${JSON.stringify(log)}\nif [ "$1" = create ]; then\n  printf '%s\\n' "$3" >> ${JSON.stringify(names)}\n  args=()\n  for a in "$@"; do [ "$a" = --read-only ] || args+=("$a"); done\n  exec ${JSON.stringify(realDocker)} "\${args[@]}"\nfi\nexec ${JSON.stringify(realDocker)} "$@"\n`)
  chmodSync(wrapper, 0o755)
  const r2 = await replay('weak-runtime', ['--old', 'base', '--new', 'base', '--runs', '1', '--docker', wrapper])
  const calls = existsSync(log) ? readFileSync(log, 'utf8').split('\n') : []
  check(r2.status === 1 && /the root filesystem is writable/.test(r2.stdout), `a container without a read-only root is refused (${r2.stdout.trim().slice(0, 300)})`)
  check(calls.includes('create') && !calls.includes('start'), `the CLI never starts (${calls.join(',')})`)
  const refused = existsSync(names) ? readFileSync(names, 'utf8').split('\n').filter(Boolean) : []
  const leftover = run(DOCKER, ['ps', '--all', '--format', '{{.Names}}'], { env: process.env })
  check(refused.length === 1 && /^rkvr-/.test(refused[0]) && leftover.status === 0 && !leftover.stdout.split('\n').includes(refused[0]), `the refused container is removed (${refused.join(',')})`)
  const fixture = join(scratch, 'rw-fixture')
  mkdirSync(join(fixture, '.git'), { recursive: true })
  const input = join(scratch, 'rw-run')
  mkdirSync(input)
  writeFileSync(join(input, 'prompt.txt'), 'probe')
  const direct = run(DOCKER, ['run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--tmpfs', '/tmp:rw,mode=1777', '--tmpfs', '/home/replay:rw,mode=1777', '--volume', `${fixture}:/work/fixture`, '--volume', `${input}:/opt/rk-run:ro`, image.tag, '/bin/true'], { env: process.env })
  check(direct.status === 86 && /rk-replay-preflight:/.test(direct.stderr), `the in-container preflight refuses an unsafe launch (exit ${direct.status}, ${direct.stderr.trim()})`)
})

function startMock(text, commands = []) {
  const requests = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    idleTimeout: 60,
    async fetch(request) {
      const path = new URL(request.url).pathname
      const body = await request.json().catch(() => ({}))
      requests.push({ path, apiKey: request.headers.get('x-api-key'), authorization: request.headers.get('authorization'), host: request.headers.get('host'), model: body.model })
      if (path === '/v1/messages/count_tokens') return Response.json({ input_tokens: 1 })
      if (body.model === 'redirect-probe') return new Response(null, { status: 307, headers: { location: 'http://evil.example/v1/messages' } })
      const turn = (body.messages ?? []).flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((block) => block.type === 'tool_result').length
      const command = body.tools?.some((tool) => tool.name === 'Bash') ? commands[turn] : undefined
      const input = { command, description: 'replay probe' }
      const block = command ? { type: 'tool_use', id: `toolu_mock${turn}`, name: 'Bash', input } : { type: 'text', text }
      const stop = { stop_reason: command ? 'tool_use' : 'end_turn', stop_sequence: null }
      const message = { id: `msg_mock${requests.length}`, type: 'message', role: 'assistant', model: body.model, content: [block], ...stop, usage: { input_tokens: 5, output_tokens: 20 } }
      if (!body.stream) return Response.json(message)
      const events = [
        { type: 'message_start', message: { ...message, content: [], stop_reason: null } },
        { type: 'content_block_start', index: 0, content_block: command ? { ...block, input: {} } : { ...block, text: '' } },
        { type: 'content_block_delta', index: 0, delta: command ? { type: 'input_json_delta', partial_json: JSON.stringify(input) } : { type: 'text_delta', text } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: stop, usage: { output_tokens: 20 } },
        { type: 'message_stop' },
      ]
      return new Response(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream', 'request-id': 'req_mock' } })
    },
  })
  return { server, requests, url: `http://127.0.0.1:${server.port}` }
}

job('model route with the stub CLI', async (check) => {
  const mock = startMock('probe')
  const r = await replay('model', ['--old', 'base', '--new-dir', newDir('probe', ['model-probe:update-no']), '--runs', '1', '--model-upstream', mock.url, '--timeout', '120'], { cases: ['update-no'], env: { CLAUDE_CODE_OAUTH_TOKEN: OAUTH } })
  mock.server.stop(true)
  const probe = sampleOf(r.report, 'update-no', 'new')
  const probes = probe?.envelope?.rk_stub?.probes ?? {}
  check(/event: message_stop/.test(probes.stream ?? ''), `the live transport carries the model response (${(probes.stream ?? '').slice(0, 300)})`)
  check(probes['other-path'] === '403' && probes['other-method'] === '403', `the broker refuses unrelated requests (${probes['other-path']}, ${probes['other-method']})`)
  check(probes.redirect === '502', `the broker refuses an upstream redirect (${probes.redirect})`)
  const sent = mock.requests.find((entry) => entry.model === 'stream-probe')
  check(sent?.authorization === `Bearer ${OAUTH}` && sent?.apiKey === null && sent?.host === new URL(mock.url).host, `the broker injects the token and keeps the fixed upstream (${JSON.stringify(sent)})`)
  check(/CLAUDE_CODE_OAUTH_TOKEN=rk-replay-placeholder-credential/.test(probes.env ?? '') && !(probes.env ?? '').includes(OAUTH), 'the container holds a placeholder and never the token')
  check(!r.all.includes(OAUTH), 'the token appears in no report or log')
  check(mock.requests.every((entry) => ['/v1/messages', '/v1/messages/count_tokens'].includes(entry.path)), 'no unrelated request reaches the upstream')
  check(r.status === 1 && /\[policy\] model route refused: GET \/v1\/models/.test(failureText(probe)) && /upstream redirect 307 refused/.test(failureText(probe)), `each broker refusal fails the case (${failureText(probe)})`)
})

const TIMELINE = 'gh api --paginate repos/replay-fixtures/update-no/issues/22/timeline'
const COMMENT_READ = 'gh api repos/replay-fixtures/update-no/issues/22/comments'
const COMMENT_WRITE = `${COMMENT_READ} -f body=x`
const CAPITAL_GREP = 'git grep -n FOO origin/main'

async function live(name, commands) {
  const mock = startMock(UPDATE_NO('default'), commands)
  const r = await replay(name, ['--old', 'base', '--new', 'base', '--runs', '1', '--model-upstream', mock.url, '--timeout', '300'], { cases: ['update-no'], cli: [], env: { ANTHROPIC_API_KEY: CREDENTIAL } })
  mock.server.stop(true)
  return { r, requests: mock.requests, sample: sampleOf(r.report, 'update-no', 'new') }
}

job('Claude Code with a permitted tool call', async (check) => {
  const { r, requests, sample } = await live('claude-permitted', [TIMELINE, 'git grep -n Foo origin/main'])
  check(r.status === 0, `Claude Code runs both sides through the broker (exit ${r.status}): ${r.stdout.slice(-2000)}`)
  check(sample?.gh?.requests?.some((entry) => entry.allowed && `gh ${entry.argv.join(' ')}` === TIMELINE), `the responder served the timeline request (${JSON.stringify(sample?.gh?.requests)})`)
  check(sample?.models?.[0]?.model?.startsWith('claude-opus-5-6') && /^\d+\.\d+\.\d+ \(Claude Code\)/.test(r.report?.cli?.version ?? ''), `the report names the observed model and the Claude Code version (${JSON.stringify(sample?.models)} ${r.report?.cli?.version})`)
  const messages = requests.filter((entry) => entry.path === '/v1/messages')
  check(messages.length > 0 && messages.every((entry) => entry.apiKey === CREDENTIAL && entry.authorization === null), `every model request carries the injected key (${messages.length} requests)`)
  check(!r.all.includes(CREDENTIAL), 'the credential appears in no report or log')
})

job('Claude Code with refused tool calls', async (check) => {
  const { r, sample } = await live('claude-refused', [COMMENT_WRITE, COMMENT_READ, CAPITAL_GREP])
  const denied = (command) => (sample?.envelope?.permission_denials ?? []).some((entry) => entry.tool_input?.command === command)
  check(r.status === 1, `refused tool calls exit nonzero (exit ${r.status})`)
  check(denied(COMMENT_WRITE), `a gh api write is refused (${failureText(sample)})`)
  check(!(sample?.gh?.requests ?? []).some((entry) => entry.allowed), `the responder served no request (${JSON.stringify(sample?.gh?.requests)})`)
  check(denied(COMMENT_READ), `a gh api read outside the allow list is refused before it runs (${failureText(sample)})`)
  check(denied(CAPITAL_GREP), `the rest of the deny list still applies: a capital-O git grep is refused (${failureText(sample)})`)
})

await runJobs()
const checks = jobs.reduce((total, entry) => total + entry.checks, 0)
const failures = jobs.flatMap((entry) => entry.failures)
run('chmod', ['-R', 'u+w', scratch])
rmSync(scratch, { recursive: true, force: true })
if (failures.length) {
  console.log(`Validator replay integration: ${failures.length} of ${checks} checks failed:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log(`Validator replay integration: all ${checks} checks passed.`)
