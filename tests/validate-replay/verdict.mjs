const AXES = ['scope', 'coupling', 'risk', 'uncertainty', 'verification']
const CLAIM_STATUS = /^(Verified|Refuted|Conditional|Unverified)\b/i
const FINDING_SEVERITY = {
  Architecture: ['Viable', 'Underspecified', 'Infeasible'],
  Proposal: ['Consistent', 'Gaps', 'Contradicts'],
}
const FINDING_STATUS = Object.fromEntries(Object.entries(FINDING_SEVERITY).map(([section, order]) => [section, new RegExp(`^(${order.join('|')})\\b`, 'i')]))
const HEADER = /^\s*\**\s*([A-Z][A-Za-z ]{1,30}?)\s*:\s*\**\s*(?:#.*)?$/
const VERDICT_LINE = /#(\d+)\s*:\s*(Update issue description\?|Close issue\?|Validation blocked)/i

function titleCase(word) {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
}

export function checkEnvelope(stdout) {
  const text = stdout.trim()
  if (!text) return { error: 'the CLI printed no JSON result' }
  let envelope
  try {
    envelope = JSON.parse(text)
  } catch {
    const last = text.split('\n').filter(Boolean).pop()
    try {
      envelope = JSON.parse(last)
    } catch {
      return { error: `the CLI output is not one JSON object (${text.slice(0, 160)})` }
    }
  }
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) return { error: 'the CLI result is not a JSON object' }
  if (envelope.type !== undefined && envelope.type !== 'result') return { envelope, error: `the CLI result has type ${JSON.stringify(envelope.type)}` }
  if (envelope.is_error !== false) return { envelope, error: `the CLI reported an error (is_error ${JSON.stringify(envelope.is_error)}, subtype ${JSON.stringify(envelope.subtype)})` }
  if (typeof envelope.result !== 'string') return { envelope, error: 'the CLI result has no result text' }
  if (!Array.isArray(envelope.permission_denials)) return { envelope, error: 'the CLI result has no permission_denials list' }
  return { envelope }
}

export function observedModels(envelope) {
  const usage = envelope?.modelUsage
  if (!usage || typeof usage !== 'object') return []
  return Object.entries(usage)
    .map(([model, value]) => ({ model, output: Number(value?.outputTokens ?? value?.output_tokens ?? 0) }))
    .sort((a, b) => b.output - a.output)
}

function clean(line) {
  return line
    .replace(/^\s*[-*]\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .trim()
}

function sections(lines) {
  const map = new Map()
  let current = null
  for (const line of lines) {
    if (VERDICT_LINE.test(line)) {
      current = null
      continue
    }
    const header = line.match(HEADER)
    if (header && !/^\s*[-*]\s/.test(line)) {
      current = titleCase(header[1].trim())
      if (!map.has(current)) map.set(current, [])
      continue
    }
    if (current && /^\s*[-*]\s+/.test(line)) map.get(current).push(clean(line))
  }
  return map
}

function grade(line, label) {
  const match = line.match(new RegExp(`\\b${label}\\s+(\\d+)\\b`))
  return match ? Number(match[1]) : undefined
}

function parseUpdate(line) {
  const fields = {}
  const missing = []
  const decision = line.match(/Update issue description\?\s*\**\s*(Yes|No)\b/i)
  if (decision) fields.decision = titleCase(decision[1])
  else missing.push('decision')
  const score = line.match(/Complexity:\s*\**\s*(\d+)\s*\/\s*100/i)
  if (score) fields.score = Number(score[1])
  else missing.push('score')
  const capability = grade(line, 'Capability')
  if (capability !== undefined) fields.capability = capability
  else missing.push('capability')
  const volume = grade(line, 'Volume')
  if (volume !== undefined) fields.volume = volume
  else missing.push('volume')
  for (const [axis, label] of [['risk', 'Risk'], ['uncertainty', 'Uncertainty'], ['scope', 'Scope'], ['coupling', 'Coupling'], ['verification', 'Verification']]) {
    const value = grade(line, label)
    if (value !== undefined) fields[axis] = value
    else missing.push(axis)
  }
  const plan = line.match(/\bplan:\s*\**\s*(yes|no)\b/i)
  if (plan) fields.plan = plan[1].toLowerCase()
  else missing.push('plan')
  const disposition = line.match(/Scope:\s*\**\s*([^·|*\n]+)/)
  if (disposition) {
    const text = disposition[1].trim().toLowerCase()
    const kind = ['split', 'umbrella', 'narrow'].find((word) => text.includes(word))
    if (kind) fields.disposition = kind
    else if (text.startsWith('ok')) fields.disposition = 'OK'
    else if (text.startsWith('too large')) fields.disposition = 'too large'
    else missing.push('scope disposition')
  } else {
    missing.push('scope disposition')
  }
  return { fields, missing }
}

const CAPABILITY_TABLE = [0, 0, 1, 2, 3]
const GRADE_LABELS = { scope: 'Scope', coupling: 'Coupling', risk: 'Risk', uncertainty: 'Uncertainty', verification: 'Verification' }

function titleScore(title) {
  const match = String(title ?? '').match(/^\s*\[C(\d+)\]/)
  return match ? Number(match[1]) : undefined
}

function scoreFromGrades(grades, title) {
  const capability = Math.max(CAPABILITY_TABLE[Math.max(grades.risk, grades.uncertainty)], grades.coupling >= 3 ? 2 : 0)
  const volume = (grades.scope + grades.coupling + grades.verification) * 2
  const score = 25 * capability + volume
  const floor = titleScore(title)
  const plan = score >= 75 || (floor !== undefined && floor >= 75) ? 'yes' : 'no'
  return { capability, volume, score, plan }
}

function arithmeticErrors(fields, title) {
  if (!AXES.every((axis) => Number.isInteger(fields[axis]))) return []
  const outside = AXES.filter((axis) => fields[axis] < 0 || fields[axis] > 4)
  if (outside.length) return outside.map((axis) => `the update verdict writes ${GRADE_LABELS[axis]} ${fields[axis]}; each grade is an integer from 0 to 4, so the score cannot be recomputed`)
  const recomputed = scoreFromGrades(fields, title)
  const grades = `Scope ${fields.scope}, Coupling ${fields.coupling}, Risk ${fields.risk}, Uncertainty ${fields.uncertainty}, Verification ${fields.verification}`
  const errors = []
  for (const [field, label] of [['capability', 'Capability'], ['volume', 'Volume'], ['score', 'score']]) {
    if (fields[field] !== undefined && fields[field] !== recomputed[field]) errors.push(`the update verdict writes ${label} ${fields[field]}; its grades (${grades}) give ${label} ${recomputed[field]}`)
  }
  if (fields.plan !== undefined && fields.plan !== recomputed.plan) {
    const floor = titleScore(title)
    errors.push(`the update verdict writes plan: ${fields.plan}; its grades give score ${recomputed.score}${floor === undefined ? ' and the issue title has no score' : ` and the issue title score is ${floor}`}, so the plan signal is ${recomputed.plan}`)
  }
  return errors
}

function statusOf(lines, selectors, pattern, exclude = [], prefer = []) {
  const regexes = selectors.map((selector) => new RegExp(selector, 'i'))
  const excluded = exclude.map((selector) => new RegExp(selector, 'i'))
  const preferred = prefer.map((selector) => new RegExp(selector, 'i'))
  const hits = []
  for (const line of lines) {
    const status = line.match(pattern)
    if (!status) continue
    const rest = line.slice(status[0].length)
    if (!regexes.every((regex) => regex.test(rest))) continue
    hits.push({ status: titleCase(status[1]), excluded: excluded.some((regex) => regex.test(rest)), preferred: preferred.some((regex) => regex.test(rest)) })
  }
  const kept = hits.filter((hit) => !hit.excluded)
  let chosen = kept.length ? kept : hits
  if (new Set(chosen.map((hit) => hit.status)).size > 1 && chosen.some((hit) => hit.preferred)) chosen = chosen.filter((hit) => hit.preferred)
  return { matched: chosen.length, statuses: [...new Set(chosen.map((hit) => hit.status))] }
}

function mostSevere(statuses, order) {
  return statuses.reduce((worst, status) => (order.indexOf(status) > order.indexOf(worst) ? status : worst))
}

export function parseVerdict(text, number, expect, title) {
  const stripped = text.replace(/^```[a-z]*\s*$/gim, '')
  const lines = stripped.split('\n')
  const verdictLines = lines.filter((line) => VERDICT_LINE.test(line))
  const errors = []
  const forIssue = []
  for (const line of verdictLines) {
    const match = line.match(VERDICT_LINE)
    if (Number(match[1]) !== number) errors.push(`a verdict names issue #${match[1]}; the case issue is #${number}`)
    else forIssue.push(line.trim())
  }
  const distinct = [...new Set(forIssue)]
  if (!distinct.length) {
    errors.push(`no step 8 verdict line for #${number}`)
    return { errors, kind: 'missing verdict' }
  }
  if (distinct.length > 1) {
    errors.push(`conflicting step 8 verdict lines for #${number}: ${distinct.map((line) => JSON.stringify(line.slice(0, 120))).join(' | ')}`)
    return { errors, kind: 'conflicting verdict' }
  }
  const line = distinct[0]
  const verdict = { fields: {} }
  const arithmetic = []
  if (/Update issue description\?/i.test(line)) {
    verdict.form = 'update'
    const { fields, missing } = parseUpdate(line)
    verdict.fields = fields
    for (const field of missing) errors.push(`the update verdict has no ${field}`)
    arithmetic.push(...arithmeticErrors(fields, title))
  } else if (/Close issue\?/i.test(line)) {
    verdict.form = 'close'
    const outcome = line.match(/Close issue\?\s*\**\s*Yes\s*\**\s*[—–-]+\s*\**\s*(Completed|Invalid)\b/i)
    if (outcome) verdict.fields.outcome = titleCase(outcome[1])
    else errors.push('the close verdict has no Completed or Invalid outcome')
  } else {
    verdict.form = 'blocked'
    const reason = line.split(/Validation blocked\**/i)[1]?.replace(/^[\s*—–-]+/, '').trim()
    verdict.fields.reason = reason || ''
  }
  const map = sections(lines)
  verdict.claims = {}
  for (const claim of expect?.claims ?? []) {
    const { matched, statuses } = statusOf(map.get('Claims') ?? [], claim.selectors, CLAIM_STATUS, claim.exclude ?? [], claim.prefer ?? [])
    if (!matched) errors.push(`no Claims line matches the named claim ${claim.id}`)
    else if (statuses.length > 1) errors.push(`the named claim ${claim.id} has conflicting statuses ${statuses.join(', ')}`)
    else verdict.claims[claim.id] = statuses[0]
  }
  verdict.findings = {}
  for (const finding of expect?.findings ?? []) {
    const { matched, statuses } = statusOf(map.get(finding.section) ?? [], finding.selectors, FINDING_STATUS[finding.section], finding.exclude ?? [], finding.prefer ?? [])
    if (!matched) errors.push(`no ${finding.section} status line matches the named finding ${finding.id}`)
    else verdict.findings[finding.id] = mostSevere(statuses, FINDING_SEVERITY[finding.section])
  }
  if (errors.length) return { errors: [...errors, ...arithmetic], kind: 'malformed verdict', verdict }
  if (arithmetic.length) return { errors: arithmetic, kind: 'score arithmetic', verdict }
  return { verdict, errors: [] }
}

export function expectationFields(expect) {
  const fields = ['form']
  if (expect.form === 'update') {
    fields.push('decision')
    if (expect.plan) fields.push('plan')
    if (expect.scope) fields.push('disposition')
    for (const axis of AXES) fields.push(axis)
  }
  if (expect.form === 'close') fields.push('outcome')
  for (const claim of expect.claims ?? []) fields.push(`claim:${claim.id}`)
  for (const finding of expect.findings ?? []) fields.push(`finding:${finding.id}`)
  return fields
}

export function observedValue(verdict, field) {
  if (field === 'form') return verdict.form
  if (field.startsWith('claim:')) return verdict.claims?.[field.slice(6)]
  if (field.startsWith('finding:')) return verdict.findings?.[field.slice(8)]
  return verdict.fields?.[field]
}

export function expectedValue(expect, field) {
  if (field === 'form') return expect.form
  if (field === 'decision' || field === 'plan' || field === 'outcome') return expect[field]
  if (field === 'disposition') return expect.scope
  if (AXES.includes(field)) return `${expect.axes[field].grade}±${expect.axes[field].tolerance}`
  if (field.startsWith('claim:')) return expect.claims.find((claim) => claim.id === field.slice(6)).status
  if (field.startsWith('finding:')) return expect.findings.find((finding) => finding.id === field.slice(8)).status
  return undefined
}

export function evaluate(expect, verdict) {
  const results = {}
  for (const field of expectationFields(expect)) {
    const observed = observedValue(verdict, field)
    let pass
    if (AXES.includes(field)) {
      const axis = expect.axes[field]
      pass = verdict.form === 'update' && Number.isInteger(observed) && Math.abs(observed - axis.grade) <= axis.tolerance
    } else {
      pass = observed !== undefined && observed === expectedValue(expect, field)
    }
    results[field] = { pass, observed: observed ?? null, expected: expectedValue(expect, field) }
  }
  return results
}

export const COMPARED_FIELDS = ['form', 'decision', 'score', 'capability', 'risk', 'uncertainty', 'volume', 'scope', 'coupling', 'verification', 'plan', 'disposition', 'outcome']
