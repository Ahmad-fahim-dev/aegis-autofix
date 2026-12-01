// Shared utilities for scanner drivers
import type { RawFinding, RepoFile, Severity } from "../types"

export interface LineRule {
  ruleId: string
  category: string
  severity: Severity
  title: string
  description: string
  /** returns true if the line matches this rule */
  test: (line: string, file: RepoFile, lineNo: number) => boolean
  fixHint?: string
}

export interface FunctionBlock {
  name: string
  startLine: number // 1-based
  endLine: number
  lines: string[]
}

/** Extract python function blocks (def at any indent) for context-aware rules. */
export function extractFunctionBlocks(lines: string[]): FunctionBlock[] {
  const blocks: FunctionBlock[] = []
  const defRe = /^(\s*)def\s+([A-Za-z_][\w]*)\s*\(/ 
  for (let i = 0; i < lines.length; i++) {
    const m = defRe.exec(lines[i])
    if (!m) continue
    const indent = m[1].length
    let j = i + 1
    while (j < lines.length) {
      const l = lines[j]
      if (l.trim().length > 0) {
        const li = l.length - l.trimStart().length
        if (li <= indent && !l.trim().startsWith(")")) break
      }
      j++
    }
    blocks.push({ name: m[2], startLine: i + 1, endLine: j, lines: lines.slice(i, j) })
  }
  return blocks
}

/** Build a normalized evidence snippet with line numbers. */
export function makeEvidence(lines: string[], line: number, endLine?: number): string {
  const from = Math.max(1, line - 1)
  const to = Math.min(lines.length, endLine ?? line)
  const parts: string[] = []
  for (let n = from; n <= to; n++) {
    parts.push(`${n}\t${lines[n - 1]}`)
  }
  return parts.join("\n")
}

/** Run a set of single-line rules over a file; one finding per line per driver (first rule wins). */
export function runLineRules(file: RepoFile, rules: LineRule[], tool: RawFinding["tool"]): RawFinding[] {
  const out: RawFinding[] = []
  const seenLines = new Set<number>()
  for (let i = 0; i < file.lines.length; i++) {
    const lineNo = i + 1
    const line = file.lines[i]
    if (seenLines.has(lineNo)) continue
    for (const rule of rules) {
      let hit = false
      try {
        hit = rule.test(line, file, lineNo)
      } catch {
        hit = false
      }
      if (hit) {
        out.push({
          tool,
          ruleId: rule.ruleId,
          category: rule.category,
          severity: rule.severity,
          title: rule.title,
          description: rule.description,
          filePath: file.path,
          line: lineNo,
          evidence: makeEvidence(file.lines, lineNo),
          fixHint: rule.fixHint,
        })
        seenLines.add(lineNo)
        break
      }
    }
  }
  return out
}

/** Compare two dotted versions: returns -1|0|1 */
export function cmpVersion(a: string, b: string): number {
  const pa = a.split(".").map((s) => parseInt(s, 10) || 0)
  const pb = b.split(".").map((s) => parseInt(s, 10) || 0)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}
