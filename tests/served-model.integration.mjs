import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const SKILL = join(root, 'skills/cli-dispatch/SKILL.md')
const REQUESTED = 'gpt-6.2-sol'
const OTHER = 'gpt-6.1-luna'
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'rk-served-model-')))

let checks = 0
const failures = []
let section = ''
function check(condition, message) {
  checks += 1
  if (!condition) failures.push(`${section}: ${message}`)
}

if (Bun.spawnSync(['jq', '--version']).exitCode !== 0) {
  console.log('Served model integration: jq is missing.')
  process.exit(1)
}

const skillText = readFileSync(SKILL, 'utf8')
const marker = skillText.indexOf('**Codex served model.**')
const fence = marker < 0 ? null : skillText.slice(marker).match(/```sh\n([\s\S]*?)```/)
if (!fence) {
  console.log('Served model integration: cli-dispatch section 5 has no served-model script block.')
  process.exit(1)
}
const scriptPath = join(scratch, 'served-model.sh')
writeFileSync(scriptPath, fence[1])

const codexHome = join(scratch, 'codex-home')
const logDir = join(codexHome, 'sessions', '2026', '12', '13')
mkdirSync(logDir, { recursive: true })

let caseIndex = 0
function run({ events, stderr = '', log }) {
  caseIndex += 1
  const dir = join(scratch, `case-${caseIndex}`)
  mkdirSync(dir)
  const eventsPath = join(dir, 'events.jsonl')
  const stderrPath = join(dir, 'stderr.log')
  writeFileSync(eventsPath, events)
  writeFileSync(stderrPath, stderr)
  if (log) writeFileSync(join(logDir, `rollout-2026-12-13T00-00-00-${log.tid}.jsonl`), log.lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
  const result = Bun.spawnSync(['sh', scriptPath, eventsPath, stderrPath], { env: { ...process.env, CODEX_HOME: codexHome } })
  return {
    status: result.exitCode,
    lines: result.stdout.toString().split('\n').map((l) => l.trim()).filter(Boolean),
  }
}

function record(lines) {
  if (lines.some((l) => /^(\d+ )?REROUTE /.test(l))) return 'substitution'
  if (lines.some((l) => l.startsWith('UNVERIFIED'))) return 'model unverified'
  const served = lines.filter((l) => /^\d+ SERVED /.test(l)).map((l) => l.replace(/^\d+ SERVED /, ''))
  if (served.length === 0) return 'model unverified'
  if (served.some((m) => m !== REQUESTED)) return 'substitution'
  return 'model logged'
}

function started(tid) {
  return `{"type":"thread.started","thread_id":"${tid}"}\n{"type":"turn.started"}\nnot json\n`
}
function usage(tid, model) {
  const payload = { thread_id: tid, response_id: `resp_${Math.random().toString(16).slice(2)}` }
  if (model !== undefined) payload.model = model
  return { type: 'token_usage_record', payload }
}
function repeat(n, f) {
  return Array.from({ length: n }, f)
}

{
  section = 'only the requested id'
  const tid = '01a00000-0000-7000-8000-000000000001'
  const out = run({ events: started(tid), log: { tid, lines: [{ type: 'session_meta', payload: { cli_version: '0.177.3' } }, ...repeat(19, () => usage(tid, REQUESTED))] } })
  check(out.status === 0, `exit 0 (${out.status})`)
  check(out.lines.length === 1 && out.lines[0] === `19 SERVED ${REQUESTED}`, `prints one SERVED count (${out.lines.join(' | ')})`)
  check(record(out.lines) === 'model logged', 'records model logged')
}

{
  section = 'five requested records and records with no model'
  const tid = '01a00000-0000-7000-8000-000000000002'
  const lines = [...repeat(5, () => usage(tid, REQUESTED)), usage(tid, undefined), usage(tid, null), usage(tid, '')]
  const out = run({ events: started(tid), log: { tid, lines } })
  check(out.lines.length === 1 && out.lines[0] === `5 SERVED ${REQUESTED}`, `prints only the requested count (${out.lines.join(' | ')})`)
  check(!out.lines.some((l) => /SERVED (none|null)?$/.test(l)), 'prints no SERVED line for a record with no model')
  check(record(out.lines) === 'model logged', 'records model logged')
}

{
  section = 'every record has no model'
  const tid = '01a00000-0000-7000-8000-000000000003'
  const lines = [{ type: 'session_meta', payload: { cli_version: '0.172.0' } }, ...repeat(4, () => usage(tid, undefined)), usage(tid, null)]
  const out = run({ events: started(tid), log: { tid, lines } })
  check(out.status === 0, `exit 0 (${out.status})`)
  check(out.lines.length === 0, `prints no line (${out.lines.join(' | ')})`)
  check(record(out.lines) === 'model unverified', 'records model unverified')
}

{
  section = 'a different model id'
  const tid = '01a00000-0000-7000-8000-000000000004'
  const lines = [...repeat(3, () => usage(tid, REQUESTED)), ...repeat(2, () => usage(tid, OTHER))]
  const out = run({ events: started(tid), log: { tid, lines } })
  check(out.lines.includes(`3 SERVED ${REQUESTED}`) && out.lines.includes(`2 SERVED ${OTHER}`) && out.lines.length === 2, `prints both SERVED counts (${out.lines.join(' | ')})`)
  check(record(out.lines) === 'substitution', 'records a substitution')
}

{
  section = 'a reroute in the log and in stderr'
  const tid = '01a00000-0000-7000-8000-000000000005'
  const lines = [
    usage(tid, REQUESTED),
    { type: 'event_msg', payload: { type: 'model_reroute', from_model: REQUESTED, to_model: OTHER } },
    usage(tid, OTHER),
  ]
  const out = run({ events: started(tid), stderr: `warn: model rerouted: ${REQUESTED} -> ${OTHER}\n`, log: { tid, lines } })
  check(out.lines.some((l) => l.startsWith('REROUTE stderr: ') && l.includes('model rerouted')), `prints the stderr REROUTE line (${out.lines.join(' | ')})`)
  check(out.lines.some((l) => /^\d+ REROUTE \{/.test(l) && l.includes(`"to_model":"${OTHER}"`)), 'prints the log REROUTE line with the target')
  check(record(out.lines) === 'substitution', 'records a substitution')
}

{
  section = 'a reroute in the log alone, every record on the requested id'
  const tid = '01a00000-0000-7000-8000-000000000006'
  const lines = [usage(tid, REQUESTED), { type: 'event_msg', payload: { type: 'model_reroute', from_model: REQUESTED, to_model: OTHER } }]
  const out = run({ events: started(tid), log: { tid, lines } })
  check(out.lines.some((l) => /^\d+ REROUTE \{/.test(l)), `prints the REROUTE line (${out.lines.join(' | ')})`)
  check(record(out.lines) === 'substitution', 'records a substitution')
}

{
  section = 'no thread.started event'
  const out = run({ events: '{"type":"turn.started"}\n' })
  check(out.status === 0, `exit 0 (${out.status})`)
  check(out.lines.length === 1 && out.lines[0] === 'UNVERIFIED no thread.started event', `prints the UNVERIFIED line (${out.lines.join(' | ')})`)
  check(record(out.lines) === 'model unverified', 'records model unverified')
}

{
  section = 'no session log for the thread'
  const tid = '01a00000-0000-7000-8000-00000000ffff'
  const out = run({ events: started(tid) })
  check(out.lines.length === 1 && out.lines[0] === `UNVERIFIED no session log for thread ${tid}`, `prints the UNVERIFIED line (${out.lines.join(' | ')})`)
  check(record(out.lines) === 'model unverified', 'records model unverified')
}

{
  section = 'stderr reroute with no thread.started event'
  const out = run({ events: '{"type":"turn.started"}\n', stderr: `warn: model rerouted: ${REQUESTED} -> ${OTHER}\n` })
  check(out.status === 0, `exit 0 (${out.status})`)
  check(out.lines.length === 2 && out.lines[0].startsWith('REROUTE stderr: ') && out.lines[1] === 'UNVERIFIED no thread.started event', `prints both lines (${out.lines.join(' | ')})`)
  check(record(out.lines) === 'substitution', 'records a substitution')
}

{
  section = 'stderr reroute with no session log'
  const tid = '01a00000-0000-7000-8000-00000000fffe'
  const out = run({ events: started(tid), stderr: `warn: model rerouted: ${REQUESTED} -> ${OTHER}\n` })
  check(out.lines.length === 2 && out.lines[0].startsWith('REROUTE stderr: ') && out.lines[1] === `UNVERIFIED no session log for thread ${tid}`, `prints both lines (${out.lines.join(' | ')})`)
  check(record(out.lines) === 'substitution', 'records a substitution')
}

rmSync(scratch, { recursive: true, force: true })
if (failures.length) {
  console.log(`Served model integration: ${failures.length} of ${checks} checks failed:\n${failures.join('\n')}`)
  process.exit(1)
}
console.log(`Served model integration: all ${checks} checks passed.`)
