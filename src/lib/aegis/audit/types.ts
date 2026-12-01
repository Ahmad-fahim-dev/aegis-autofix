// Security-audit-skill integration — shared types
// Implements cloudflare/security-audit-skill methodology (vendored at skills/security-audit/)
// Phases: reconnaissance -> coverage-led hunting -> candidate validation -> structured output
//         -> independent record verification -> target-neutral report

// ---------------------------------------------------------------------------
// Coverage ledger (RECONNAISSANCE.md deterministic coverage ledger contract)
// ---------------------------------------------------------------------------

export type UnitStatus =
  | "planned"
  | "not_applicable"
  | "out_of_scope"
  | "deferred"
  | "in_progress"
  | "blocked"
  | "covered"
  | "candidate"

export type PriorStatus =
  | "new"
  | "prior_confirmed_same_source"
  | "prior_confirmed_changed_source"
  | "prior_needs_validation"
  | "prior_deferred"
  | "prior_blocked"
  | "prior_out_of_scope"
  | "prior_covered_same_source"
  | "prior_covered_changed_source"
  | "prior_rejected_claim_changed"
  | "none"

export interface LedgerCheck {
  agent_id: string
  reviewed_paths: string[]
  invariant: string
  method: "source" | "local"
  result: string
  artifact: string | null
}

export interface CoverageUnit {
  coverage_id: string
  canonical_refs: {
    surface: string
    boundary: string
    subsystem: string
    attack_class: string
  }
  surface: string
  boundary: string
  subsystem: string
  attack_class: string
  starting_paths: string[]
  ordinary_attack_class_block: string | null
  selected_companion_blocks: string[]
  excluded_blocks: { block: string; reason: string }[]
  prior_status: PriorStatus
  attempts: unknown[]
  wave: number
  status: UnitStatus
  agent_id: string | null
  reviewed_paths: string[]
  local_checks: LedgerCheck[]
  result_fingerprints: string[]
  unresolved: string[]
}

// ---------------------------------------------------------------------------
// Phase 2 hunting candidates (hunter output, pre-validation)
// ---------------------------------------------------------------------------

export interface TraceStep {
  kind: "entrypoint" | "propagation" | "sink"
  file: string
  line: number
  scope: string
  description: string
}

export interface AuditCandidate {
  /** Stable source-derived fingerprint, same format contract as findings.json */
  fingerprint: string
  attackClass: string
  title: string
  description: string
  claimedRootCause: string
  /** entrypoint -> propagation* -> sink, repository-relative */
  trace: TraceStep[]
  evidence: { file: string; line: number; description: string }[]
  /** governing unit in the coverage ledger */
  coverageId: string
  reviewedPaths: string[]
  /** proposed severity before independent validation — provisional only */
  proposedSeverity: "informational" | "low" | "medium" | "high" | "critical"
  /** bounded local reproduction that a verifier can re-run */
  localReproduction: { instructions: string[]; payload: string; observed: string }
  /** fix hint following the smallest-effective-source-fix principle */
  remediationStrategy: string
  /** optional: the exact decisive deployment fact that is NOT source-visible, -> needs_validation */
  deploymentBlocker?: { blocker: string; localPlan: string; deploymentPlan: string }
}

// ---------------------------------------------------------------------------
// Phase 3/5 validation outcomes -> Phase 4 records (report-schema.json branches)
// ---------------------------------------------------------------------------

export type Verdict = "confirmed" | "needs_validation" | "rejected"

export interface ConfirmedRecord {
  verdict: "confirmed"
  fingerprint: string
  title: string
  description: string
  root_cause: string
  intended_behavior: string
  trace: TraceStep[]
  evidence: { file: string; line: number; description: string }[]
  conditions: { kind: ConditionKind; description: string }[]
  execution: {
    attacker_perspective: string
    payloads: string[]
    instructions: string[]
    observed_result: string
  }
  remediation: { strategy: string; code_changes?: { file_name: string; fixed_code: string }[] }
  severity: {
    likelihood: { score: SeverityScore; reason: string }
    impact: { score: SeverityScore; reason: string }
    overall_severity: SeverityScore
  }
  confidence: { score: "low" | "medium" | "high"; reason: string }
}

export interface NeedsValidationRecord {
  verdict: "needs_validation"
  fingerprint: string
  title: string
  description: string
  claimed_root_cause: string
  trace: TraceStep[]
  evidence: { file: string; line: number; description: string }[]
  blockers: string[]
  validation_plan: { local?: string; deployment?: string }
}

export interface RejectedRecord {
  verdict: "rejected"
  fingerprint: string
  title: string
  description: string
  claimed_root_cause: string
  trace: TraceStep[]
  evidence: { file: string; line: number; description: string }[]
  reason: string
}

export type AuditRecord = ConfirmedRecord | NeedsValidationRecord | RejectedRecord

export type SeverityScore = "informational" | "low" | "medium" | "high" | "critical"

export type ConditionKind =
  | "authentication_level"
  | "authorization_role"
  | "user_interaction"
  | "system_configuration"
  | "network_routing"
  | "environmental_dependency"
  | "data_state"
  | "timing_dependency"
  | "third_party_dependency"

// ---------------------------------------------------------------------------
// Run orchestration
// ---------------------------------------------------------------------------

export interface SkillAuditEvent {
  type: string
  message: string
  payload?: Record<string, unknown>
}

export interface ValidatorResult {
  tool: "validate-findings" | "validate-coverage-ledger"
  pass: boolean
  output: string
}

export interface SkillAuditResult {
  ok: boolean
  error?: string
  outputDir: string | null
  runMetadata: Record<string, unknown>
  ledger: CoverageUnit[]
  ledgerStats: { total: number; covered: number; candidate: number; outOfScope: number }
  records: AuditRecord[]
  stats: {
    candidates: number
    confirmed: number
    needsValidation: number
    rejected: number
  }
  validators: ValidatorResult[]
  reports: { report: string; detail: string; needsValidation: string } | null
  events: SkillAuditEvent[]
  /** confirmed records projected into the unified AEGIS finding pipeline */
  pipelineFindings: {
    fingerprint: string
    ruleId: string
    category: string
    severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW"
    title: string
    description: string
    filePath: string
    line: number
    evidence: string
    fixHint: string
  }[]
}
