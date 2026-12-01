// Scanner harness — runs pluggable drivers and normalizes output to one finding schema
import type { RawFinding, RepoFile, ScanTool } from "../types"
import { scanGitleaks, collectSecretLiterals } from "./gitleaks"
import { scanBandit } from "./bandit"
import { scanSemgrep } from "./semgrep"
import { scanPipAudit } from "./pipaudit"

export interface DriverInfo {
  id: ScanTool
  name: string
  role: string
  targets: string
}

export const DRIVERS: DriverInfo[] = [
  { id: "gitleaks", name: "Gitleaks", role: "Hardcoded secrets", targets: "credentials, keys, tokens" },
  { id: "bandit", name: "Bandit", role: "Python misuse", targets: "eval/exec, weak crypto, leaks" },
  { id: "semgrep", name: "Semgrep", role: "Injection & auth", targets: "SQLi, cmd injection, traversal, authz" },
  { id: "pip-audit", name: "pip-audit + OSV", role: "Dependency CVEs", targets: "requirements, pyproject" },
  { id: "cf-skill", name: "Cloudflare security-audit-skill", role: "Six-phase source audit (vendored)", targets: "every entry surface, any language" },
]

export interface ScanResult {
  findings: RawFinding[]
  coverage: { tool: ScanTool; filesScanned: number; findings: number }[]
  filesScanned: number
  locScanned: number
}

const SKIP_DIRS = [".git", "__pycache__", "node_modules", ".venv", "venv", ".mypy_cache", ".pytest_cache"]

export function scanRepo(files: RepoFile[]): ScanResult {
  const gitleaks = scanGitleaks(files)
  const bandit = scanBandit(files)
  const semgrep = scanSemgrep(files)
  const pipAudit = scanPipAudit(files)
  const findings = [...gitleaks, ...bandit, ...semgrep, ...pipAudit]
  const pyFiles = files.filter((f) => f.path.endsWith(".py"))
  const loc = pyFiles.reduce((acc, f) => acc + f.lines.length, 0)
  return {
    findings,
    coverage: [
      { tool: "gitleaks", filesScanned: files.length, findings: gitleaks.length },
      { tool: "bandit", filesScanned: pyFiles.length, findings: bandit.length },
      { tool: "semgrep", filesScanned: pyFiles.length, findings: semgrep.length },
      { tool: "pip-audit", filesScanned: filesScannedDep(files).length, findings: pipAudit.length },
    ],
    filesScanned: files.length,
    locScanned: loc,
  }
}

function filesScannedDep(files: RepoFile[]) {
  return files.filter((f) => /(requirements[^/]*\.txt|pyproject\.toml|Pipfile)$/i.test(f.path))
}

export function isSkippedPath(path: string): boolean {
  return SKIP_DIRS.some((d) => path.split("/").includes(d))
}

export { collectSecretLiterals }
