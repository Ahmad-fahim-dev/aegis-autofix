// Shared input grids for the AEGIS property checkers. Inputs are data only —
// every rule under test comes from the project's own modules.
import type { RawFinding, RepoFile, ScanTool, Severity } from "../src/lib/aegis/types"

const SEVERITY_ORDER: Record<Severity, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 }

export function severityRank(severity: Severity): number {
  return SEVERITY_ORDER[severity]
}

let seq = 0
export function rawFinding(partial: Partial<RawFinding> & { filePath: string; line: number; severity: Severity }): RawFinding {
  seq += 1
  return {
    ...partial,
    tool: partial.tool ?? "bandit",
    ruleId: partial.ruleId ?? "B-113",
    category: partial.category ?? "tls",
    severity: partial.severity,
    title: partial.title ?? `finding ${seq}`,
    description: partial.description ?? "deterministic description for the grid",
    filePath: partial.filePath,
    line: partial.line,
    evidence: partial.evidence ?? "10\trequests.get(url, verify=False)",  // safe-anything:ignore code.tls-verify-off
  }
}

export function repoFile(path: string, content: string): RepoFile {
  return { path, content, lines: content.split("\n") }
}

/** Deterministic grid of tools/severities/paths used by the dedup checker. */
export const DEDUP_GRID: Array<{ tool: ScanTool; severity: Severity; filePath: string; line: number }> = [
  { tool: "bandit", severity: "CRITICAL", filePath: "app/auth.py", line: 7 },
  { tool: "semgrep", severity: "CRITICAL", filePath: "app/auth.py", line: 7 },
  { tool: "bandit", severity: "LOW", filePath: "app/auth.py", line: 7 },
  { tool: "bandit", severity: "CRITICAL", filePath: "app/blog.py", line: 8 },
  { tool: "semgrep", severity: "HIGH", filePath: "app/blog.py", line: 8 },
  { tool: "bandit", severity: "LOW", filePath: "app/utils.py", line: 9 },
]
