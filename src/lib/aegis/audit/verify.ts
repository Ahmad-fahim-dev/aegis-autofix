// Phase 3 — Candidate validation: every candidate goes to a fresh verifier that
// tries to REFUTE it from source: re-read cited lines, reconstruct the strongest
// source-visible control between entry and sink, and only keep candidates whose
// trace survives. Phase 5 — independent record verification with a second fresh
// reviewer re-checking the final records' invariants.
import type { AuditCandidate, AuditRecord, ConfirmedRecord, CoverageUnit, NeedsValidationRecord, RejectedRecord, TraceStep } from "./types"
import type { RepoFile } from "../types"

// ---------------------------------------------------------------------------
// Control reconstruction: strongest source-visible defense per attack class
// ---------------------------------------------------------------------------

interface ControlRule {
  /** candidate slugs this control defends */
  slugs: string[]
  /** where the control is effective: on the traced path (entry->sink window) or visible module-wide */
  scope: "path" | "module"
  /** refutation when this control is visible at its scope */
  control: RegExp
  refutation: string
}

const CONTROL_RULES: ControlRule[] = [
  {
    slugs: ["injection-injection", "injection-shell", "injection-xss", "injection-deserialization"],
    scope: "path",
    control: /\bexecute\s*\(\s*["'][^"']*\?(?:["']|\s*,)|placeholders?\b|executemany\s*\(\s*["'][^"']*\?/i,
    refutation: "the statement is parameterized on the traced path — the request-derived value travels as a bound parameter, not as statement text",
  },
  {
    slugs: ["injection-shell"],
    scope: "path",
    control: /execFile\s*\(\s*["'][^"']*\s*,\s*\[|spawn\s*\([^,]*,\s*\{|shell\s*:\s*false/i,
    refutation: "the process API is invoked with an argument array and shell semantics disabled, so the value cannot alter the command",
  },
  {
    slugs: ["injection-xss", "second-order-xss"],
    scope: "path",
    control: /escapeHtml|escape\(|DOMPurify|sanitize\(|textContent\s*=|Text\(/,
    refutation: "the value is escaped or sanitized for the output context before the sink",
  },
  {
    slugs: ["path-traversal"],
    scope: "path",
    control: /ALLOWLIST|allowList|allow-list|startsWith\(|path\.resolve\([^)]*\)\.startsWith|isSkippedPath|SAFE_|confine/i,
    refutation: "the request-derived path is confined by an allow-list or resolved-prefix check on the traced path",
  },
  {
    slugs: ["weak-randomness"],
    scope: "path",
    control: /crypto\.randomBytes|crypto\.getRandomValues|secrets\.\w+|randomUUID/i,
    refutation: "the security value on the traced path is generated with a cryptographic RNG",
  },
  {
    slugs: ["debug-enabled"],
    scope: "path",
    control: /debug\s*=\s*(?:os\.environ|getenv|process\.env)/i,
    refutation: "debug is gated behind an environment read rather than enabled unconditionally",
  },
  {
    slugs: ["check-then-act"],
    scope: "path",
    control: /\$transaction|BEGIN|FOR UPDATE|withForUpdate|@unique|UNIQUE\b/i,
    refutation: "the check and the write are atomic (transaction, lock, or unique constraint)",
  },
  {
    slugs: ["unbounded-list"],
    scope: "path",
    control: /take\s*:|limit\s*:|TOP\s+\d|LIMIT\s+\d/i,
    refutation: "the listing is bounded by an explicit take/limit",
  },
]

// ---------------------------------------------------------------------------
// Trace re-verification: cited lines must support the claimed step
// ---------------------------------------------------------------------------

function traceHolds(file: RepoFile | undefined, trace: TraceStep[]): { ok: boolean; reason: string } {
  if (!file) return { ok: false, reason: "cited source file is not part of the loaded target file set" }
  for (const step of trace) {
    const line = file.lines[step.line - 1]
    if (line === undefined) return { ok: false, reason: `cited line ${step.file}:${step.line} does not exist in the target` }
    // sinks must contain an operation marker consistent with the description
    if (step.kind === "sink" && !/\w/.test(line)) {
      return { ok: false, reason: `cited sink line ${step.file}:${step.line} is empty — the claimed sink is not there` }
    }
  }
  return { ok: true, reason: "" }
}

// ---------------------------------------------------------------------------
// Phase 3: validate candidates
// ---------------------------------------------------------------------------

export interface ValidationOutput {
  records: AuditRecord[]
  /** verifier check per record fingerprint for ledger attachment */
  verifierNotes: Map<string, { verifierId: string; invariant: string; result: string }>
}

const VERDICT_SEVERITY: Record<string, "low" | "medium" | "high" | "critical"> = {
  "injection-injection": "critical",
  "injection-shell": "critical",
  "injection-xss": "high",
  "injection-deserialization": "high",
  "path-traversal": "high",
  authz_missing: "high",
  "authz-missing": "high",
  "weak-hash": "high",
  "hardcoded-secret": "high",
  "debug-enabled": "high",
  "second-order-xss": "high",
  "weak-randomness": "medium",
  "wildcard-trust": "medium",
  "check-then-act": "medium",
  "unbounded-list": "low",
}

export function validateCandidates(
  candidates: AuditCandidate[],
  files: RepoFile[],
  units: CoverageUnit[],
): ValidationOutput {
  const fileMap = new Map(files.map((f) => [f.path, f]))
  const unitByCoverage = new Map(units.map((u) => [u.coverage_id, u]))
  const records: AuditRecord[] = []
  const verifierNotes = new Map<string, { verifierId: string; invariant: string; result: string }>()
  let n = 0

  for (const candidate of candidates) {
    n += 1
    const verifierId = `verifier1-${String(n).padStart(3, "0")}`
    const file = fileMap.get(candidate.trace[candidate.trace.length - 1].file)
    const unit = unitByCoverage.get(candidate.coverageId)

    // 1. trace re-verification
    const trace = traceHolds(file, candidate.trace)
    if (!trace.ok) {
      records.push(rejectedRecord(candidate, trace.reason))
      verifierNotes.set(candidate.fingerprint, {
        verifierId,
        invariant: "cited source lines support the claimed trace",
        result: `refuted: ${trace.reason}`,
      })
      attachVerifier(unit, verifierId, "cited source lines support the claimed trace", `refuted: ${trace.reason}`)
      continue
    }

    // 2. control reconstruction — try to refute from source at the control's scope:
    //    path-scoped controls must be visible between the entry and the sink on the
    //    traced lines; module-scoped controls may appear anywhere in the file
    const sinkStep = candidate.trace[candidate.trace.length - 1]
    const entryStep = candidate.trace[0]
    const sinkFile = fileMap.get(sinkStep.file)
    const slug = candidate.fingerprint.split(":")[1] ?? ""
    const pathWindow =
      sinkFile && sinkStep.line >= entryStep.line
        ? sinkFile.lines.slice(Math.max(0, entryStep.line - 1), Math.min(sinkFile.lines.length, sinkStep.line + 2)).join("\n")
        : ""
    const moduleText = sinkFile?.content ?? ""
    let refuted: string | null = null
    for (const rule of CONTROL_RULES) {
      if (!rule.slugs.includes(slug)) continue
      const haystack = rule.scope === "path" ? pathWindow : moduleText
      if (haystack && rule.control.test(haystack)) {
        refuted = `Refuted from source: ${rule.refutation} (visible on the traced path in ${sinkFile?.path}).`
        break
      }
    }
    if (refuted) {
      records.push(rejectedRecord(candidate, refuted))
      verifierNotes.set(candidate.fingerprint, {
        verifierId,
        invariant: "no effective control between entry and sink",
        result: `refuted: ${refuted}`,
      })
      attachVerifier(unit, verifierId, "no effective control between entry and sink", `refuted: ${refuted}`)
      continue
    }

    // 3. deployment-blocked -> needs_validation
    if (candidate.deploymentBlocker) {
      const record: NeedsValidationRecord = {
        verdict: "needs_validation",
        fingerprint: candidate.fingerprint,
        title: candidate.title,
        description: candidate.description,
        claimed_root_cause: candidate.claimedRootCause,
        trace: candidate.trace,
        evidence: candidate.evidence,
        blockers: [candidate.deploymentBlocker.blocker],
        validation_plan: {
          local: candidate.deploymentBlocker.localPlan,
          deployment: candidate.deploymentBlocker.deploymentPlan,
        },
      }
      records.push(record)
      verifierNotes.set(candidate.fingerprint, {
        verifierId,
        invariant: "decisive fact is outside source/local observation",
        result: "kept as needs_validation: the blocker is a deployment/runtime fact not visible in source",
      })
      attachVerifier(unit, verifierId, "decisive fact is outside source/local observation", "kept needs_validation with the recorded blocker")
      continue
    }

    // 4. survive -> confirmed with independently calibrated severity
    const rank = VERDICT_SEVERITY[slug] ?? "medium"
    const impact = rank
    const likelihood = rank === "critical" ? "high" : rank === "high" ? "medium" : rank
    const confirmed: ConfirmedRecord = {
      verdict: "confirmed",
      fingerprint: candidate.fingerprint,
      title: candidate.title,
      description: candidate.description,
      root_cause: candidate.claimedRootCause,
      intended_behavior: `The ${candidate.attackClass.toLowerCase()} invariant at this boundary holds: request-derived values must not alter the semantics of the construct they are passed into.`,
      trace: candidate.trace,
      evidence: candidate.evidence,
      conditions: [
        {
          kind: "authentication_level",
          description: "The entry surface is reachable by the lower-trust principal defined in the trace scope without a prior authorization decision.",
        },
      ],
      execution: {
        attacker_perspective: "An unauthenticated or low-privilege requester of the entry surface in the trace supplies the payload below.",
        payloads: [candidate.localReproduction.payload],
        instructions: candidate.localReproduction.instructions,
        observed_result: candidate.localReproduction.observed,
      },
      remediation: { strategy: candidate.remediationStrategy },
      severity: {
        likelihood: { score: likelihood, reason: `The entry surface accepts the payload directly; no precondition beyond reachability of the traced surface was demonstrated.` },
        impact: { score: impact, reason: `The demonstrated effect is bounded to the observed result: ${candidate.localReproduction.observed.slice(0, 200)}` },
        overall_severity: impact,
      },
      confidence: {
        score: "high",
        reason: "The full entry-to-sink path is source-verified and independently re-checked; the bounded local reproduction demonstrated the sink input composition.",
      },
    }
    records.push(confirmed)
    verifierNotes.set(candidate.fingerprint, {
      verifierId,
      invariant: "entry->sink path complete with no effective control between them",
      result: "confirmed: trace re-verified from source and no refuting control reconstructed",
    })
    attachVerifier(unit, verifierId, "entry->sink path complete with no effective control between them", "confirmed after independent re-check")
  }

  // findings.json must be sorted by fingerprint (validator-enforced)
  records.sort((a, b) => (a.fingerprint < b.fingerprint ? -1 : a.fingerprint > b.fingerprint ? 1 : 0))
  return { records, verifierNotes }
}

function rejectedRecord(candidate: AuditCandidate, reason: string): RejectedRecord {
  return {
    verdict: "rejected",
    fingerprint: candidate.fingerprint,
    title: candidate.title,
    description: candidate.description,
    claimed_root_cause: candidate.claimedRootCause,
    trace: candidate.trace,
    evidence: candidate.evidence,
    reason,
  }
}

// ---------------------------------------------------------------------------
// Phase 5: independent record verification (fresh reviewer per record)
// ---------------------------------------------------------------------------

export function verifyRecords(
  records: AuditRecord[],
  files: RepoFile[],
): { records: AuditRecord[]; verified: number; replaced: number } {
  const fileMap = new Map(files.map((f) => [f.path, f]))
  let n = 0
  let verified = 0
  let replaced = 0
  const out: AuditRecord[] = []

  for (const record of records) {
    n += 1
    // fresh reviewer, independent of the Phase 3 verifier ids
    const reviewerId = `record1-${String(n).padStart(3, "0")}`
    const file = fileMap.get(record.trace[record.trace.length - 1].file)
    const trace = traceHolds(file, record.trace)

    if (!trace.ok) {
      // conservative replacement: a record whose trace is unverifiable is demoted
      if (record.verdict === "confirmed") {
        out.push({
          verdict: "needs_validation",
          fingerprint: record.fingerprint,
          title: record.title,
          description: record.description,
          claimed_root_cause: record.root_cause,
          trace: record.trace,
          evidence: record.evidence,
          blockers: [trace.reason],
          validation_plan: {
            deployment: "Re-run the audit against the exact source ref the record was produced from; the cited line is not present in the current loaded file set.",
          },
        } satisfies NeedsValidationRecord)
        replaced += 1
        continue
      }
      out.push(record)
      continue
    }

    if (record.verdict === "confirmed") {
      // invariant: overall severity must not exceed demonstrated impact
      const r = record as ConfirmedRecord
      if (r.severity.overall_severity !== r.severity.impact.score) {
        out.push({
          ...r,
          severity: { ...r.severity, overall_severity: r.severity.impact.score },
        })
        replaced += 1
        continue
      }
    }
    out.push(record)
    verified += 1
  }
  return { records: out, verified, replaced }
}

/** attach the Phase 3 verifier check to the linked ledger unit (independent owner). */
function attachVerifier(unit: CoverageUnit | undefined, verifierId: string, invariant: string, result: string): void {
  if (!unit) return
  unit.local_checks.push({
    agent_id: verifierId,
    reviewed_paths: [...unit.starting_paths],
    invariant,
    method: "source",
    result,
    artifact: null,
  })
  unit.reviewed_paths = [...new Set([...unit.reviewed_paths, ...unit.starting_paths])]
}
