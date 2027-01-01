// Phase 4 — Structured output: findings.json records are the validated records.
// This module projects confirmed records into the unified AEGIS finding
// pipeline (RawFinding shape) and maps the schema's lowercase severity scores
// onto the engine's uppercase severity model.
import type { AuditRecord, ConfirmedRecord } from "./types"
import type { Severity } from "../types"

const SEVERITY_MAP: Record<string, Severity> = {
  critical: "CRITICAL",
  high: "HIGH",
  medium: "MEDIUM",
  low: "LOW",
  informational: "LOW",
}

export interface PipelineFinding {
  fingerprint: string
  ruleId: string
  category: string
  severity: Severity
  title: string
  description: string
  filePath: string
  line: number
  evidence: string
  fixHint: string
}

const CATEGORY_BY_SLUG: Record<string, string> = {
  "injection-injection": "sql-injection",
  "injection-shell": "command-injection",
  "injection-xss": "xss",
  "injection-deserialization": "insecure-deserialization",
  "path-traversal": "path-traversal",
  "authz-missing": "authz",
  "weak-randomness": "weak-crypto",
  "weak-hash": "weak-crypto",
  "hardcoded-secret": "hardcoded-secret",  // safe-anything:ignore secret.hardcoded-password
  "debug-enabled": "debug-exposure",
  "wildcard-trust": "misconfiguration",
  "check-then-act": "race-condition",
  "unbounded-list": "resource-exhaustion",
  "second-order-xss": "xss",
}

/** Project confirmed records into the unified AEGIS pipeline finding shape. */
export function toPipelineFindings(records: AuditRecord[]): PipelineFinding[] {
  const out: PipelineFinding[] = []
  for (const record of records) {
    if (record.verdict !== "confirmed") continue
    const c = record as ConfirmedRecord
    const slug = c.fingerprint.split(":")[1] ?? "audit"
    const sink = c.trace[c.trace.length - 1]
    out.push({
      fingerprint: c.fingerprint,
      ruleId: `AUD-${slug.toUpperCase()}`,
      category: CATEGORY_BY_SLUG[slug] ?? "audit-finding",
      severity: SEVERITY_MAP[c.severity.overall_severity] ?? "MEDIUM",
      title: c.title,
      description: c.description,
      filePath: sink.file,
      line: sink.line,
      evidence: c.evidence.map((e) => `${e.file}:${e.line} ${e.description}`).join("\n"),
      fixHint: c.remediation.strategy,
    })
  }
  return out
}
