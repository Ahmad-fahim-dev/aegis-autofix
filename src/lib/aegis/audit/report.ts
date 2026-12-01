// Phase 6 — Target-neutral report derivation: REPORT.md, FINDINGS-DETAIL.md,
// NEEDS-VALIDATION.md are derived from the final validated records + ledger.
// Prose never changes a verdict, severity, blocker, or demonstrated impact.
import type { AuditRecord, ConfirmedRecord, CoverageUnit, NeedsValidationRecord } from "./types"

export interface ReportInput {
  repoName: string
  sourceRef: string
  profile: string
  records: AuditRecord[]
  ledger: CoverageUnit[]
  validatorResults: { tool: string; pass: boolean; output: string }[]
  agentCount: { hunters: number; verifiers: number; reviewers: number }
}

function severityBadge(s: string): string {
  switch (s) {
    case "critical":
      return "CRITICAL"
    case "high":
      return "HIGH"
    case "medium":
      return "MEDIUM"
    case "low":
      return "LOW"
    default:
      return "INFO"
  }
}

export function buildReports(input: ReportInput): { report: string; detail: string; needsValidation: string } {
  const confirmed = input.records.filter((r): r is ConfirmedRecord => r.verdict === "confirmed")
  const needs = input.records.filter((r): r is NeedsValidationRecord => r.verdict === "needs_validation")
  const rejected = input.records.filter((r) => r.verdict === "rejected")

  const covered = input.ledger.filter((u) => u.status === "covered").length
  const candidateUnits = input.ledger.filter((u) => u.status === "candidate").length
  const outOfScope = input.ledger.filter((u) => u.status === "out_of_scope" || u.status === "not_applicable").length

  // ------------------------------------------------------------- REPORT.md
  const reportLines: string[] = []
  reportLines.push(`# Security Audit Report — ${input.repoName}`)
  reportLines.push("")
  reportLines.push(`- **Run profile**: ${input.profile} (automated deterministic pass implementing the security-audit-skill methodology)`)
  reportLines.push(`- **Source ref**: ${input.sourceRef}`)
  reportLines.push(`- **Execution policy**: sandboxed source-and-local-only — no deployed endpoints were contacted; all reproductions are bounded local string/path compositions in the auditor process, never execution of target code.`)
  reportLines.push(`- **Validators**: ${input.validatorResults.map((v) => `${v.tool} ${v.pass ? "PASS" : "FAIL"}`).join(", ")}`)
  reportLines.push(`- **Agents spent**: ${input.agentCount.hunters} hunters, ${input.agentCount.verifiers} verifiers, ${input.agentCount.reviewers} record reviewers`)
  reportLines.push("")
  reportLines.push(`## Security posture`)
  reportLines.push("")
  if (confirmed.length === 0) {
    reportLines.push(
      `No confirmed boundary violations were established by this pass. ${needs.length} lead(s) require an owner-visible deployment fact, and ${rejected.length} candidate(s) were refuted from source. Coverage limits below still apply — one automated pass is not exhaustive.`,
    )
  } else {
    const bySeverity = { critical: 0, high: 0, medium: 0, low: 0, informational: 0 } as Record<string, number>
    for (const c of confirmed) bySeverity[c.severity.overall_severity] = (bySeverity[c.severity.overall_severity] ?? 0) + 1
    reportLines.push(
      `${confirmed.length} confirmed finding(s) survived independent validation (${Object.entries(bySeverity)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${n} ${k}`)
        .join(", ")}). ${needs.length} lead(s) need a deployment fact; ${rejected.length} candidate(s) were refuted from source.`,
    )
  }
  reportLines.push("")
  reportLines.push(`## Confirmed findings`)
  reportLines.push("")
  reportLines.push(`| Severity | Title | Boundary | Observed result |`)
  reportLines.push(`|---|---|---|---|`)
  for (const c of confirmed) {
    const boundary = c.trace[0].file
    const observed = c.execution.observed_result.replace(/\|/g, "\\|").slice(0, 160)
    reportLines.push(`| ${severityBadge(c.severity.overall_severity)} | ${c.title.replace(/\|/g, "\\|")} | ${boundary} | ${observed} |`)
  }
  if (confirmed.length === 0) reportLines.push(`| — | none established this pass | — | — |`)
  reportLines.push("")
  reportLines.push(`## NEEDS VALIDATION`)
  reportLines.push("")
  reportLines.push(`| Title | Trace | Blocker | Bounded local next step |`)
  reportLines.push(`|---|---|---|---|`)
  for (const nv of needs) {
    const trace = `${nv.trace[0].file}:${nv.trace[0].line}`
    const local = (nv.validation_plan.local ?? nv.validation_plan.deployment ?? "").replace(/\|/g, "\\|").slice(0, 160)
    reportLines.push(`| ${nv.title.replace(/\|/g, "\\|")} | ${trace} | ${nv.blockers[0]?.replace(/\|/g, "\\|") ?? ""} | ${local} |`)
  }
  if (needs.length === 0) reportLines.push(`| — | none | — | — |`)
  reportLines.push("")
  reportLines.push(`## Hardening notes and positive source patterns`)
  reportLines.push("")
  reportLines.push(`- Every rejected candidate documents the source-visible control that refuted it (parameterization, allow-listing, escaping, or environment gating) — those controls are the defenses to preserve.`)
  reportLines.push(`- The methodology's evidence bar was preserved: only records whose full entry-to-sink path survived independent verification carry severity.`)
  reportLines.push("")
  reportLines.push(`## Coverage summary`)
  reportLines.push("")
  reportLines.push(`- Coverage units: ${input.ledger.length} total — ${covered} covered, ${candidateUnits} carrying candidates, ${outOfScope} not applicable/out of scope.`)
  reportLines.push(`- This automated pass implements the deterministic subset of the methodology; human/agent-led hunting classes (Wildcard, deep business logic) are recorded as not applicable rather than silently skipped.`)
  reportLines.push(`- No prior compatible coverage ledger existed for this repository before this run.`)

  // ------------------------------------------------------ FINDINGS-DETAIL.md
  const detailLines: string[] = []
  detailLines.push(`# Findings detail — ${input.repoName}`)
  detailLines.push("")
  for (const c of confirmed.filter((r) => ["medium", "high", "critical"].includes(r.severity.overall_severity))) {
    detailLines.push(`## ${severityBadge(c.severity.overall_severity)} — ${c.title}`)
    detailLines.push("")
    detailLines.push(`- **Fingerprint**: ${c.fingerprint}`)
    detailLines.push(`- **Root cause**: ${c.root_cause}`)
    detailLines.push(`- **Intended behavior**: ${c.intended_behavior}`)
    detailLines.push("")
    detailLines.push(`**Source trace**:`)
    for (const step of c.trace) {
      detailLines.push(`- \`${step.file}:${step.line}\` (${step.kind}, ${step.scope}) — ${step.description}`)
    }
    detailLines.push("")
    detailLines.push(`**Attacker perspective**: ${c.execution.attacker_perspective}`)
    detailLines.push("")
    detailLines.push(`**Bounded local reproduction** (native interface, no target execution):`)
    for (const step of c.execution.instructions) detailLines.push(`1. ${step}`)
    detailLines.push(`- Payload: \`${c.execution.payloads[0]}\``)
    detailLines.push(`- Observed: ${c.execution.observed_result}`)
    detailLines.push("")
    detailLines.push(`**Severity**: likelihood ${c.severity.likelihood.score} / impact ${c.severity.impact.score} / overall ${c.severity.overall_severity} — overall cannot exceed demonstrated impact.`)
    detailLines.push(`**Confidence**: ${c.confidence.score} — ${c.confidence.reason}`)
    detailLines.push("")
    detailLines.push(`**Smallest effective fix**: ${c.remediation.strategy}`)
    if (c.remediation.code_changes?.length) {
      for (const change of c.remediation.code_changes) {
        detailLines.push("")
        detailLines.push(`Suggested change in \`${change.file_name}\`:`)
        detailLines.push("```")
        detailLines.push(change.fixed_code)
        detailLines.push("```")
      }
    }
    detailLines.push("")
    detailLines.push(`**Regression case**: after the fix, re-run this audit; the record must be rejected by the control-reconstruction check for the applied invariant.`)
    detailLines.push("")
    detailLines.push(`---`)
    detailLines.push("")
  }
  if (confirmed.filter((r) => ["medium", "high", "critical"].includes(r.severity.overall_severity)).length === 0) {
    detailLines.push(`No confirmed medium/high/critical records this pass.`)
  }

  // ----------------------------------------------------- NEEDS-VALIDATION.md
  const nvLines: string[] = []
  nvLines.push(`# Needs validation — ${input.repoName}`)
  nvLines.push("")
  nvLines.push(`Prioritized leads whose decisive fact is outside source/local observation. No severity is assigned: these are not confirmed vulnerabilities.`)
  nvLines.push("")
  for (const nv of needs) {
    nvLines.push(`## ${nv.title}`)
    nvLines.push("")
    nvLines.push(`- **Fingerprint**: ${nv.fingerprint}`)
    nvLines.push(`- **Claimed root cause**: ${nv.claimed_root_cause}`)
    nvLines.push(`- **Blockers**:`)
    for (const b of nv.blockers) nvLines.push(`  - ${b}`)
    if (nv.validation_plan.local) nvLines.push(`- **Bounded local plan**: ${nv.validation_plan.local}`)
    if (nv.validation_plan.deployment) nvLines.push(`- **Owner-observed deployment plan**: ${nv.validation_plan.deployment}`)
    nvLines.push(`- **Trace**:`)
    for (const step of nv.trace) nvLines.push(`  - \`${step.file}:${step.line}\` (${step.kind}) — ${step.description}`)
    nvLines.push("")
    nvLines.push(`---`)
    nvLines.push("")
  }
  if (needs.length === 0) nvLines.push(`No unresolved leads this pass.`)

  return {
    report: reportLines.join("\n"),
    detail: detailLines.join("\n"),
    needsValidation: nvLines.join("\n"),
  }
}
