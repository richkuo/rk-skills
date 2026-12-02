import { COMPARED_FIELDS, expectationFields, observedValue } from './verdict.mjs'
import { short } from './util.mjs'

function distribution(values) {
  const counts = new Map()
  for (const value of values) {
    const key = value === undefined || value === null ? '(none)' : String(value)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
}

function formatDistribution(dist) {
  return Object.entries(dist).map(([value, count]) => `${value} x${count}`).join(', ')
}

function sameDistribution(a, b) {
  return JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort())
}

function caseFields(testCase) {
  const expect = testCase.expected.expect
  return [...COMPARED_FIELDS, ...(expect.claims ?? []).map((claim) => `claim:${claim.id}`), ...(expect.findings ?? []).map((finding) => `finding:${finding.id}`)]
}

export function summarizeCase(testCase, samples, runs, requestedModel) {
  const sides = {}
  for (const side of ['old', 'new']) {
    const all = samples.filter((sample) => sample.side === side)
    const valid = all.filter((sample) => sample.status === 'valid')
    const agreement = {}
    for (const field of caseFields(testCase)) {
      const dist = distribution(valid.map((sample) => observedValue(sample.verdict, field)))
      if (Object.keys(dist).length === 1 && dist['(none)'] !== undefined) continue
      agreement[field] = dist
    }
    const expectations = {}
    for (const field of expectationFields(testCase.expected.expect)) {
      const results = valid.map((sample) => sample.expectations[field])
      expectations[field] = { expected: results[0]?.expected ?? null, passed: results.filter((result) => result.pass).length, valid: valid.length, observed: distribution(results.map((result) => result.observed)) }
    }
    const models = distribution(valid.map((sample) => sample.models[0]?.model ?? '(not reported)'))
    sides[side] = { runs: all.length, valid: valid.length, failures: all.filter((sample) => sample.status !== 'valid').map((sample) => ({ run: sample.run, failures: sample.failures })), agreement, expectations, models }
  }
  const differences = {}
  for (const field of caseFields(testCase)) {
    const a = sides.old.agreement[field] ?? {}
    const b = sides.new.agreement[field] ?? {}
    if (!sameDistribution(a, b)) differences[field] = { old: a, new: b }
  }
  const regressions = []
  const sharedMisses = []
  const otherMisses = []
  for (const field of expectationFields(testCase.expected.expect)) {
    const oldResult = sides.old.expectations[field]
    const newResult = sides.new.expectations[field]
    const oldAllPass = sides.old.valid === runs && oldResult.passed === oldResult.valid && oldResult.valid > 0
    const newMisses = newResult.valid - newResult.passed
    const oldMisses = oldResult.valid - oldResult.passed
    if (oldAllPass && newMisses > 0) regressions.push({ field, expected: newResult.expected, newMisses, newValid: newResult.valid, observed: newResult.observed })
    else if (oldMisses > 0 && newMisses > 0) sharedMisses.push({ field, expected: oldResult.expected, old: `${oldMisses} of ${oldResult.valid}`, new: `${newMisses} of ${newResult.valid}` })
    else if (oldMisses > 0 || newMisses > 0) otherMisses.push({ field, expected: oldResult.expected, old: `${oldMisses} of ${oldResult.valid}`, new: `${newMisses} of ${newResult.valid}` })
  }
  const oldModels = Object.keys(sides.old.models).sort()
  const newModels = Object.keys(sides.new.models).sort()
  const modelFlags = []
  if (JSON.stringify(oldModels) !== JSON.stringify(newModels)) modelFlags.push(`observed models differ between sides: old ${oldModels.join(', ') || 'none'}; new ${newModels.join(', ') || 'none'}`)
  for (const model of new Set([...oldModels, ...newModels])) if (model !== '(not reported)' && !model.startsWith(requestedModel)) modelFlags.push(`observed model ${model} differs from the requested ${requestedModel}`)
  return { id: testCase.id, repo: testCase.repo, number: testCase.number, sides, differences, regressions, sharedMisses, otherMisses, modelFlags }
}

function describeSide(identity) {
  if (identity.kind === 'ref') return `ref ${identity.ref} at commit ${identity.commit}, skill tree sha256 ${short(identity.digest)}`
  return `directory ${identity.dir} (private snapshot), skill tree sha256 ${short(identity.digest)}`
}

export function renderReport(report) {
  const out = []
  out.push('Validator replay report')
  out.push(`Old: ${describeSide(report.sides.old)}`)
  out.push(`New: ${describeSide(report.sides.new)}`)
  out.push(`CLI: ${report.cli.version || 'version not reported'} (${report.cli.kind}); requested model ${report.model}, effort ${report.effort}; ${report.runs} run(s) per side`)
  out.push(`Runtime: ${report.runtime.operatingSystem} ${report.runtime.serverVersion}; image ${report.image.tag} (${short(report.image.id.replace(/^sha256:/, ''))}); model route ${report.modelRoute}`)
  for (const item of report.cases) {
    out.push('')
    out.push(`Case ${item.id} (${item.repo}#${item.number})`)
    out.push(`  Inputs: fixture commit ${item.inputs.commit}, fixture tree ${item.inputs.tree}, issue sha256 ${short(item.inputs.issue)}, timeline sha256 ${short(item.inputs.timeline)}, prompt sha256 ${short(item.inputs.prompt)}`)
    for (const side of ['old', 'new']) {
      const s = item.sides[side]
      out.push(`  ${side === 'old' ? 'Old' : 'New'}: ${s.valid} valid of ${s.runs}; observed model ${formatDistribution(s.models) || 'none'}`)
      const disagree = Object.entries(s.agreement).filter(([, dist]) => Object.keys(dist).length > 1)
      out.push(`    Run agreement: ${disagree.length ? disagree.map(([field, dist]) => `${field} {${formatDistribution(dist)}}`).join('; ') : s.valid ? 'every compared field agrees' : 'no valid run'}`)
      const misses = Object.entries(s.expectations).filter(([, result]) => result.passed < result.valid)
      out.push(`    Expectations: ${misses.length ? misses.map(([field, result]) => `${field} expected ${result.expected}, missed in ${result.valid - result.passed} of ${result.valid} (observed ${formatDistribution(result.observed)})`).join('; ') : s.valid ? `all ${Object.keys(s.expectations).length} fields pass` : 'not evaluated'}`)
      for (const failure of s.failures) out.push(`    Failure in run ${failure.run}: ${failure.failures.map((entry) => `[${entry.kind}] ${entry.message}`).join('; ')}`)
    }
    const diffs = Object.entries(item.differences)
    out.push(`  Differences (old -> new): ${diffs.length ? '' : 'none'}`)
    for (const [field, dist] of diffs) out.push(`    ${field}: {${formatDistribution(dist.old) || 'none'}} -> {${formatDistribution(dist.new) || 'none'}}`)
    for (const flag of item.modelFlags) out.push(`  Model flag: ${flag}`)
    for (const regression of item.regressions) out.push(`  REGRESSION ${item.id} ${regression.field}: expected ${regression.expected}, passed in every old run, missed in ${regression.newMisses} of ${regression.newValid} new runs (observed ${formatDistribution(regression.observed)})`)
    for (const miss of item.sharedMisses) out.push(`  Missed by both sides ${item.id} ${miss.field}: expected ${miss.expected}; old missed ${miss.old}, new missed ${miss.new}`)
    for (const miss of item.otherMisses) out.push(`  Expectation miss ${item.id} ${miss.field}: expected ${miss.expected}; old missed ${miss.old}, new missed ${miss.new}`)
  }
  out.push('')
  for (const failure of report.failures) out.push(`FAILURE ${failure.case} ${failure.side} run ${failure.run} [${failure.kind}]: ${failure.message}`)
  out.push(`Summary: ${report.summary.regressions} regression(s), ${report.summary.failures} failure(s), ${report.summary.sharedMisses} shared expectation miss(es), ${report.summary.otherMisses} other expectation miss(es), ${report.summary.differences} field difference(s); exit ${report.exitCode}`)
  return out.join('\n')
}
