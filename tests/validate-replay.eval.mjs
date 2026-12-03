import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { buildOrigin, buildPrompt, cloneFixture, ghResponses, allowedTools, loadCases } from './validate-replay/fixtures.mjs'
import { IN_CONTAINER_CLI, MODEL_ROUTE_ENV, STUB_CLI_PATH, cliArgs, ensureImage, integrity, modelCredential, parseUpstream, readDenyList, remove, runContainer, runtimePreflight, startBroker, startGhResponder, writePrompt } from './validate-replay/launcher.mjs'
import { renderReport, summarizeCase } from './validate-replay/report.mjs'
import { makeReadOnly, makeWritable, stageDir, stageRef } from './validate-replay/stage.mjs'
import { ReplayError, sha256, short } from './validate-replay/util.mjs'
import { checkEnvelope, evaluate, observedModels, parseVerdict } from './validate-replay/verdict.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const USAGE = `Usage: bun tests/validate-replay.eval.mjs --old <ref> (--new <ref> | --new-dir <path>) [options]

  --runs <n>              samples per case and side (default 3)
  --model <id>            model for both sides (default claude-opus-5-5)
  --effort <level>        effort for both sides (default high)
  --case <id>             run only this fixture case (repeatable)
  --timeout <seconds>     deadline for one sample (default 1800)
  --jobs <n>              samples run at the same time (default 1)
  --json <file>           also write the full report as JSON
  --repo <path>           repository that resolves --old and --new (default this checkout)
  --model-upstream <url>  model service the broker forwards to (default https://api.anthropic.com)
  --cli <path>            run this executable in the container in place of Claude Code (stub mode)
  --docker <path>         container runtime client (default docker)

Live mode reads ANTHROPIC_API_KEY, else CLAUDE_CODE_OAUTH_TOKEN, on the host only.`

const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max'])

function usage(message) {
  console.error(`${message}\n\n${USAGE}`)
  process.exit(2)
}

function positiveInt(value, name, fallback) {
  if (value === undefined) return fallback
  if (!/^[1-9][0-9]*$/.test(value)) usage(`${name} must be a positive integer`)
  return Number(value)
}

let parsed
try {
  parsed = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      old: { type: 'string' },
      new: { type: 'string' },
      'new-dir': { type: 'string' },
      runs: { type: 'string' },
      model: { type: 'string' },
      effort: { type: 'string' },
      case: { type: 'string', multiple: true },
      timeout: { type: 'string' },
      jobs: { type: 'string' },
      json: { type: 'string' },
      repo: { type: 'string' },
      'model-upstream': { type: 'string' },
      cli: { type: 'string' },
      docker: { type: 'string' },
      help: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  }).values
} catch (error) {
  usage(error.message)
}
if (parsed.help) {
  console.log(USAGE)
  process.exit(0)
}
if (!parsed.old) usage('--old <ref> is required')
if (Boolean(parsed.new) === Boolean(parsed['new-dir'])) usage('give exactly one of --new <ref> or --new-dir <path>')
const runs = positiveInt(parsed.runs, '--runs', 3)
const jobs = positiveInt(parsed.jobs, '--jobs', 1)
const timeoutMs = positiveInt(parsed.timeout, '--timeout', 1800) * 1000
const model = parsed.model ?? 'claude-opus-5-5'
const effort = parsed.effort ?? 'high'
if (!/^[A-Za-z0-9][A-Za-z0-9._\[\]-]*$/.test(model)) usage(`--model ${model} is not a model id`)
if (!EFFORTS.has(effort)) usage(`--effort must be one of ${[...EFFORTS].join(', ')}`)
const dockerBin = parsed.docker ?? 'docker'
const repo = resolve(parsed.repo ?? root)
const stubCli = parsed.cli ? resolve(parsed.cli) : null
if (stubCli && !existsSync(stubCli)) usage(`--cli ${parsed.cli} does not exist`)
let upstream = null
let credential = null
try {
  if (!stubCli || parsed['model-upstream']) {
    upstream = parseUpstream(parsed['model-upstream'] ?? 'https://api.anthropic.com')
    credential = modelCredential(process.env)
    if (!credential) usage('the model route needs ANTHROPIC_API_KEY or CLAUDE_CODE_OAUTH_TOKEN in the host environment')
  }
} catch (error) {
  if (error instanceof ReplayError) usage(error.message)
  throw error
}

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rkvr-')))
const runId = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
const active = new Set()
let cleaned = false
function cleanup() {
  if (cleaned) return
  cleaned = true
  for (const name of active) remove(dockerBin, name)
  makeWritable(scratch)
  rmSync(scratch, { recursive: true, force: true })
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    console.error(`validate-replay: ${signal}; removing containers and scratch space`)
    cleanup()
    process.exit(130)
  })
}
process.on('exit', cleanup)

function progress(message) {
  console.error(`validate-replay: ${message}`)
}

function fail(error) {
  if (error instanceof ReplayError) {
    console.log(`validate-replay ${error.kind} failure: ${error.message}`)
    cleanup()
    process.exit(1)
  }
  throw error
}

let cases, sides, runtime, image, deny, cliMount, cliVersion
try {
  cases = loadCases(join(root, 'tests/fixtures/validate-replay'), parsed.case ?? [])
  if (!cases.length) throw new ReplayError('fixture', 'no fixture case to run')
  deny = readDenyList(root)
  sides = {
    old: stageRef(repo, parsed.old, join(scratch, 'stage-old')),
    new: parsed.new ? stageRef(repo, parsed.new, join(scratch, 'stage-new')) : stageDir(parsed['new-dir'], join(scratch, 'stage-new')),
  }
  for (const side of ['old', 'new']) progress(`staged ${side}: ${sides[side].kind === 'ref' ? `ref ${sides[side].ref} commit ${sides[side].commit}` : `dir ${sides[side].dir}`} sha256 ${sides[side].digest}`)
  runtime = runtimePreflight(dockerBin)
  image = ensureImage(dockerBin)
  progress(`runtime image ${image.tag} ${image.id}`)
  if (stubCli) {
    const dir = join(scratch, 'cli')
    mkdirSync(dir)
    copyFileSync(stubCli, join(dir, 'claude'))
    chmodSync(join(dir, 'claude'), 0o555)
    makeReadOnly(dir)
    cliMount = { source: join(dir, 'claude'), target: STUB_CLI_PATH }
  }
} catch (error) {
  fail(error)
}

const origins = new Map()
try {
  for (const testCase of cases) {
    const dir = join(scratch, `o-${testCase.id}`)
    mkdirSync(dir)
    origins.set(testCase.id, buildOrigin(testCase, dir))
  }
} catch (error) {
  fail(error)
}

let counter = 0
async function launch(testCase, staged, run, command, label) {
  counter += 1
  const index = counter
  const dir = join(scratch, `s${index}`)
  mkdirSync(join(dir, 'run'), { recursive: true })
  const failures = []
  const origin = origins.get(testCase.id)
  const fixture = cloneFixture(testCase, origin, join(dir, 'fixture'))
  const prompt = buildPrompt(testCase)
  writePrompt(join(dir, 'run'), prompt)
  makeReadOnly(join(dir, 'run'))
  const watched = { fixture: fixture.path, skills: staged.path, run: join(dir, 'run') }
  if (cliMount) watched.cli = cliMount.source
  const before = integrity(watched)
  if (before.fixture !== fixture.digest || before.skills !== staged.digest) failures.push({ kind: 'isolation', message: 'an input changed before launch' })
  const gh = startGhResponder(join(dir, 'gh.sock'), ghResponses(testCase))
  const mounts = [
    { source: fixture.path, target: '/work/fixture' },
    { source: staged.path, target: '/opt/rk' },
    { source: join(dir, 'run'), target: '/opt/rk-run' },
    { source: join(dir, 'gh.sock'), target: '/run/rk/gh.sock' },
  ]
  if (cliMount) mounts.push(cliMount)
  const env = { RK_REPLAY_RUN: String(run) }
  let broker = null
  if (upstream) {
    broker = startBroker(join(dir, 'model.sock'), upstream, credential)
    mounts.push({ source: join(dir, 'model.sock'), target: '/run/rk/model.sock' })
    Object.assign(env, MODEL_ROUTE_ENV, credential.containerEnv)
  }
  const name = `rkvr-${runId}-${index}`
  active.add(name)
  const started = Date.now()
  let result
  try {
    result = await runContainer({ dockerBin, image, name, runId, mounts, env, groups: runtime.desktop ? ['0'] : [], command, timeoutMs, secret: credential?.value.replace(/^Bearer /, '') })
  } finally {
    gh.server.stop(true)
    broker?.server.stop(true)
    active.delete(name)
  }
  const after = integrity(watched)
  for (const key of Object.keys(watched)) if (before[key] !== after[key]) failures.push({ kind: 'isolation', message: `the ${key} input changed during the run (sha256 ${short(before[key] ?? 'none')} -> ${short(after[key] ?? 'none')})` })
  for (const problem of result.isolation) failures.push({ kind: 'isolation', message: `isolation unavailable, CLI not started: ${problem}` })
  if (!result.removed) failures.push({ kind: 'launcher', message: `container ${name} was not removed` })
  if (result.timedOut) failures.push({ kind: 'timeout', message: `no result within ${timeoutMs / 1000}s; container ${name} removed` })
  for (const denial of gh.record.denials) failures.push({ kind: 'policy', message: `GitHub request refused by the fixture responder: ${denial.argv ? `gh ${denial.argv.join(' ')}` : denial.reason}` })
  for (const refusal of broker?.record.refusals ?? []) failures.push({ kind: 'policy', message: `model route refused: ${refusal.reason}` })
  const sample = {
    label,
    case: testCase.id,
    run,
    container: name,
    durationMs: Date.now() - started,
    started: result.started,
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr.slice(-4000),
    gh: gh.record,
    broker: broker?.record ?? null,
    integrity: { before, after },
    inputs: { commit: origin.commit, tree: origin.tree, fixture: fixture.digest, issue: testCase.identity.issue, timeline: testCase.identity.timeline, prompt: sha256(prompt) },
    failures,
  }
  makeWritable(dir)
  rmSync(dir, { recursive: true, force: true })
  return sample
}

function judge(sample, testCase) {
  sample.models = []
  if (!sample.started || sample.failures.some((entry) => entry.kind === 'timeout')) return finish(sample)
  const { envelope, error } = checkEnvelope(sample.stdout)
  sample.envelope = envelope ?? null
  if (envelope) sample.models = observedModels(envelope)
  if (sample.exitCode !== 0) sample.failures.push({ kind: 'cli', message: `the CLI exited with status ${sample.exitCode}${sample.stderr ? ` (${sample.stderr.trim().split('\n').pop().slice(0, 200)})` : ''}` })
  if (error) {
    sample.failures.push({ kind: 'cli', message: error })
    return finish(sample)
  }
  for (const denial of envelope.permission_denials) sample.failures.push({ kind: 'policy', message: `the CLI refused a tool call: ${JSON.stringify(denial).slice(0, 300)}` })
  const parsedVerdict = parseVerdict(envelope.result, testCase.number, testCase.expected.expect, testCase.title)
  if (parsedVerdict.errors.length) {
    sample.failures.push({ kind: 'parse', message: `${parsedVerdict.kind}: ${parsedVerdict.errors.join('; ')}` })
    sample.verdict = parsedVerdict.verdict ?? null
    return finish(sample)
  }
  sample.verdict = parsedVerdict.verdict
  sample.expectations = evaluate(testCase.expected.expect, parsedVerdict.verdict)
  return finish(sample)
}

function finish(sample) {
  sample.status = sample.failures.length ? 'failure' : 'valid'
  return sample
}

const cliCommand = stubCli ? STUB_CLI_PATH : IN_CONTAINER_CLI
try {
  const probe = await launch(cases[0], sides.old, 0, [cliCommand, '--version'], 'version')
  if (probe.failures.length || !probe.started) throw new ReplayError('isolation', `the CLI version probe failed: ${probe.failures.map((entry) => entry.message).join('; ') || probe.stderr.trim().slice(0, 300)}`)
  cliVersion = probe.stdout.trim().split('\n')[0] ?? ''
  progress(`CLI ${cliVersion}`)
} catch (error) {
  fail(error)
}

const tasks = []
for (const testCase of cases) {
  const args = cliArgs({ model, effort, deny, allowed: allowedTools(testCase) })
  for (let run = 1; run <= runs; run += 1) {
    for (const side of ['old', 'new']) tasks.push({ testCase, side, run, command: [cliCommand, ...args] })
  }
}

const samples = []
let next = 0
async function worker() {
  while (next < tasks.length) {
    const task = tasks[next]
    next += 1
    progress(`case ${task.testCase.id} ${task.side} run ${task.run} of ${runs}`)
    let sample
    try {
      sample = await launch(task.testCase, sides[task.side], task.run, task.command, `${task.testCase.id}/${task.side}/${task.run}`)
    } catch (error) {
      if (!(error instanceof ReplayError)) throw error
      sample = { case: task.testCase.id, run: task.run, started: false, failures: [{ kind: error.kind === 'isolation' ? 'isolation' : 'launcher', message: error.message }] }
    }
    sample.side = task.side
    samples.push(judge(sample, task.testCase))
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, tasks.length) }, () => worker()))

const failures = []
for (const sample of samples) for (const entry of sample.failures) failures.push({ case: sample.case, side: sample.side, run: sample.run, kind: entry.kind, message: entry.message })
failures.sort((a, b) => a.case.localeCompare(b.case) || a.side.localeCompare(b.side) || a.run - b.run)
const caseReports = cases.map((testCase) => {
  const own = samples.filter((sample) => sample.case === testCase.id).sort((a, b) => a.run - b.run)
  const summary = summarizeCase(testCase, own, runs, model)
  const first = own.find((sample) => sample.inputs)
  summary.inputs = first?.inputs ?? { commit: origins.get(testCase.id).commit, tree: origins.get(testCase.id).tree, issue: testCase.identity.issue, timeline: testCase.identity.timeline, prompt: sha256(buildPrompt(testCase)) }
  return summary
})
const summary = {
  regressions: caseReports.reduce((total, item) => total + item.regressions.length, 0),
  failures: failures.length,
  sharedMisses: caseReports.reduce((total, item) => total + item.sharedMisses.length, 0),
  otherMisses: caseReports.reduce((total, item) => total + item.otherMisses.length, 0),
  differences: caseReports.reduce((total, item) => total + Object.keys(item.differences).length, 0),
}
const report = {
  runId,
  sides: Object.fromEntries(Object.entries(sides).map(([side, identity]) => [side, { ...identity, path: undefined }])),
  cli: { version: cliVersion, kind: stubCli ? 'stub CLI' : 'Claude Code in the runtime image' },
  model,
  effort,
  runs,
  runtime,
  image,
  modelRoute: upstream ? `broker to ${upstream.origin}${upstream.base} with ${credential.source}` : 'none',
  cases: caseReports,
  failures,
  summary,
  exitCode: summary.regressions || summary.failures ? 1 : 0,
  samples: samples.map((sample) => ({ ...sample, stdout: sample.stdout?.slice(0, 200000) })),
}
console.log(renderReport(report))
if (parsed.json) writeFileSync(resolve(parsed.json), `${JSON.stringify(report, null, 2)}\n`)
cleanup()
process.exit(report.exitCode)
