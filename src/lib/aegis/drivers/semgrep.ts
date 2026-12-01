// Semgrep-style driver — injection, traversal, auth weaknesses (deterministic ground truth)
import type { RawFinding, RepoFile } from "../types"
import { extractFunctionBlocks, runLineRules, type LineRule } from "./shared"

const RULES: LineRule[] = [
  {
    ruleId: "SG-001",
    category: "sql-injection",
    severity: "CRITICAL",
    title: "SQL query built with f-string interpolation",
    description:
      "The SQL statement is built with an f-string, so the interpolated value can alter query semantics (classic SQL injection). Use parameterized queries with placeholders.",
    test: (l) => /execute\s*\(\s*f["']/.test(l),
    fixHint: "Convert to a parameterized query: execute(\"... WHERE x LIKE ?\", (params,)).",
  },
  {
    ruleId: "SG-002",
    category: "sql-injection",
    severity: "CRITICAL",
    title: "SQL query built by string concatenation",
    description:
      "The SQL statement is assembled by concatenating a value into the query text. Untrusted input can escape the intended statement. Use placeholders instead.",
    test: (l) => /execute\s*\(\s*["'][^"']*["']\s*\+/.test(l),
    fixHint: "Convert to a parameterized query with placeholders.",
  },
  {
    ruleId: "SG-003",
    category: "sql-injection",
    severity: "CRITICAL",
    title: "SQL query built with %-formatting",
    description:
      "The SQL statement is formatted with %-interpolation, which does not escape values. Use parameterized queries.",
    test: (l) => /execute\s*\(\s*["'][^"']*%[^"']*["']\s*%/.test(l),
    fixHint: "Convert to a parameterized query with placeholders.",
  },
  {
    ruleId: "SG-004",
    category: "command-injection",
    severity: "CRITICAL",
    title: "Shell command composed from interpolated/concatenated input",
    description:
      "A shell command is built with an f-string or concatenation and executed via os.system / subprocess with shell semantics. Untrusted fragments allow arbitrary command execution.",
    test: (l) =>
      (/os\.(system|popen)\s*\(\s*f["']/.test(l) ||
        /os\.(system|popen)\s*\(\s*["'][^"']*["']\s*\+/.test(l) ||
        /subprocess\.\w+\s*\(\s*f["']/.test(l) ||
        /subprocess\.\w+\s*\(\s*["'][^"']*["']\s*\+/.test(l)) &&
      !/^\s*#/.test(l),
    fixHint: "Pass an argument list to subprocess with shell=False.",
  },
  {
    ruleId: "SG-006",
    category: "insecure-deserialization",
    severity: "HIGH",
    title: "Insecure deserialization via marshal.loads",
    description: "marshal.loads can construct objects from untrusted bytecode — a code-execution vector. Use JSON.",
    test: (l) => /marshal\.loads?\s*\(/.test(l),
    fixHint: "Replace marshal with a safe data format.",
  },
  {
    ruleId: "SG-008",
    category: "hygiene",
    severity: "LOW",
    title: "Service bound to all network interfaces",
    description:
      "host=0.0.0.0 binds the service to every interface. In containerized self-hosted deployments this is usually intended, but exposure should be deliberate and firewalled.",
    test: (l) => /host\s*=\s*["']0\.0\.0\.0["']/.test(l),
    fixHint: "Bind to a specific interface or document the exposure decision.",
  },
]

// Context rule: request input flowing into open()/send_file -> path traversal (CRITICAL)
function scanPathTraversal(file: RepoFile): RawFinding[] {
  const out: RawFinding[] = []
  const blocks = extractFunctionBlocks(file.lines)
  for (const block of blocks) {
    const sources: string[] = []
    for (const line of block.lines) {
      const m = line.match(/([A-Za-z_]\w*)\s*=\s*request\.(args|form|values|json|data|files)(\.get\([^)]*\)|\[[^\]]*\])?/)
      if (m) sources.push(m[1])
    }
    if (sources.length === 0) continue
    for (let i = 0; i < block.lines.length; i++) {
      const line = block.lines[i]
      const directRequestOpen = /open\s*\(\s*request\.|send_file\s*\(\s*request\./.test(line)
      const viaSource = sources.some((v) => new RegExp(`open\\s*\\(\\s*${v}\\b|send_file\\s*\\(\\s*${v}\\b`).test(line))
      if (directRequestOpen || viaSource) {
        const lineNo = block.startLine + i
        out.push({
          tool: "semgrep",
          ruleId: "SG-005",
          category: "path-traversal",
          severity: "CRITICAL",
          title: "User-controlled path passed to file access",
          description:
            "A path originating from request input reaches open()/send_file without normalization or allow-listing, enabling path traversal (../../) and arbitrary file reads.",
          filePath: file.path,
          line: lineNo,
          evidence: block.lines.map((ln, idx) => `${block.startLine + idx}\t${ln}`).join("\n"),
          fixHint: "Validate against an allow-list and use a safe base directory.",
        })
        break
      }
    }
  }
  return out
}

// Context rule: routes missing an auth check in files that use a login decorator (MEDIUM)
function scanMissingAuth(file: RepoFile): RawFinding[] {
  const out: RawFinding[] = []
  const usesAuth = /login_required|requires_auth|@auth|@login_required/.test(file.content)
  if (!usesAuth) return out
  const lines = file.lines
  for (let i = 0; i < lines.length; i++) {
    if (!/@app\.route\(|@blueprint\.route\(/.test(lines[i])) continue
    // inspect decorator + def block until the function body starts
    let j = i + 1
    let hasAuth = false
    while (j < lines.length && !/^\s*def\s+/.test(lines[j])) {
      if (/login_required|requires_auth|@auth/i.test(lines[j])) hasAuth = true
      j++
    }
    if (j < lines.length && !hasAuth) {
      out.push({
        tool: "semgrep",
        ruleId: "SG-007",
        category: "authz",
        severity: "MEDIUM",
        title: "Route without authorization check",
        description:
          "This file applies an auth decorator to some routes, but this route is reachable without it — a missing-authorization gap.",
        filePath: file.path,
        line: i + 1,
        evidence: `${i + 1}\t${lines[i]}`,
        fixHint: "Apply the same auth decorator used by sibling routes.",
      })
    }
  }
  return out
}

export function scanSemgrep(files: RepoFile[]): RawFinding[] {
  const out: RawFinding[] = []
  for (const f of files) {
    if (!f.path.endsWith(".py")) continue
    out.push(...runLineRules(f, RULES, "semgrep"))
    out.push(...scanPathTraversal(f))
    out.push(...scanMissingAuth(f))
  }
  const seen = new Set<string>()
  return out.filter((r) => {
    const key = `${r.filePath}:${r.line}:${r.ruleId}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
