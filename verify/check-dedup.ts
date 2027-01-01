// Cross-tool dedup — the six properties over every reachable multiset of raw
// findings (a small grid), with the real dedupFindings producing the output the
// invariants judge on every state.
//   bun verify/check-dedup.ts
import { runModel } from "./engine"
import { dedupFindings } from "../src/lib/aegis/dedup"
import type { RawFinding, Severity } from "../src/lib/aegis/types"
import { rawFinding, severityRank, DEDUP_GRID } from "./fixtures"

interface DedupState {
  raw: RawFinding[]
}

const gridFinding = (i: number): RawFinding =>
  rawFinding({
    tool: DEDUP_GRID[i].tool,
    severity: DEDUP_GRID[i].severity,
    filePath: DEDUP_GRID[i].filePath,
    line: DEDUP_GRID[i].line,
    ruleId: "B-113",
    category: "tls",
    title: `grid finding ${i}`,
    description: "verify grid finding",
    evidence: `${DEDUP_GRID[i].line}\trequests.get(url, verify=False)`,  // safe-anything:ignore code.tls-verify-off
  })

// The invariants re-run the real function and judge its output.
const mergedOf = (s: DedupState) => dedupFindings(s.raw)
const groupKey = (f: RawFinding) => `${f.filePath}:${f.line}`

runModel<DedupState>({
  name: "dedup over a 6-finding grid, up to 3 scans",
  assumptions: [
    "raw findings come from a 6-entry grid (tool x severity x file:line) and at most 3 are scanned",
    "dedup is a total function: it never refuses an input, so refusal semantics do not apply",
    "no time, no concurrency: the scanner output is a set built one finding at a time",
  ],
  init: () => ({ raw: [] }),
  terminal: () => true, // every state is a stopping point: the model only grows inputs
  actions: [
    {
      name: "scan",
      params: () => DEDUP_GRID.map((_, i) => i),
      pre: (s) => s.raw.length < 3,
      apply: (s, i) => (s.raw.length < 3 ? { raw: [...s.raw, gridFinding(i)] } : s),
      post: (before, after, i) =>
        after.raw.length === before.raw.length + 1 && after.raw[after.raw.length - 1].title === `grid finding ${i}` ||
        "a scan appends exactly the grid finding it names",
    },
  ],
  invariants: [
    {
      name: "no-finding-lost-or-duplicated",
      holds: (s) => {
        const merged = mergedOf(s)
        const want = new Map<string, number>()
        for (const f of s.raw) want.set(JSON.stringify(f), (want.get(JSON.stringify(f)) ?? 0) + 1)
        const got = new Map<string, number>()
        for (const m of merged) for (const src of m.sources) got.set(JSON.stringify(src), (got.get(JSON.stringify(src)) ?? 0) + 1)
        for (const [key, count] of want) {
          if ((got.get(key) ?? 0) !== count) return `a raw finding appears ${got.get(key) ?? 0} times in the groups, expected ${count}: ${key.slice(0, 80)}`
        }
        for (const [key, count] of got) {
          if (!want.has(key)) return `a group holds a finding that was never scanned (${count}x): ${key.slice(0, 80)}`
        }
        return true
      },
    },
    {
      name: "groups-are-file-line-classes",
      holds: (s) => {
        for (const m of mergedOf(s)) {
          if (m.fingerprint !== groupKey(m.primary)) return `group fingerprint ${m.fingerprint} does not match its primary ${groupKey(m.primary)}`
          for (const src of m.sources) {
            if (groupKey(src) !== m.fingerprint) return `source ${src.filePath}:${src.line} sits in group ${m.fingerprint}`
          }
        }
        return true
      },
    },
    {
      name: "primary-is-max-severity",
      holds: (s) => {
        for (const m of mergedOf(s)) {
          const max = Math.max(...m.sources.map((src) => severityRank(src.severity)))
          if (severityRank(m.primary.severity) !== max)
            return `group ${m.fingerprint} primary is ${m.primary.severity} but the group holds severity rank ${max}`
        }
        return true
      },
    },
    {
      name: "refids-unique",
      holds: (s) => {
        const ids = mergedOf(s).map((m) => m.refId)
        if (new Set(ids).size !== ids.length) return `refIds repeat: ${ids.join(", ")}`
        if (ids.some((id) => !/^F\d{3,}$/.test(id))) return `a refId is outside the F### (widening) format: ${ids.join(", ")}`
        return true
      },
    },
    {
      name: "deterministic-order",
      holds: (s) => {
        const merged = mergedOf(s)
        for (let i = 1; i < merged.length; i++) {
          const a = merged[i - 1]
          const b = merged[i]
          const ok =
            severityRank(b.primary.severity) < severityRank(a.primary.severity) ||
            (severityRank(b.primary.severity) === severityRank(a.primary.severity) &&
              (b.primary.filePath.localeCompare(a.primary.filePath) > 0 ||
                (b.primary.filePath === a.primary.filePath && b.primary.line >= a.primary.line)))
          if (!ok) return `${b.refId} (${b.primary.severity} ${b.primary.filePath}:${b.primary.line}) sorts before ${a.refId} (${a.primary.severity} ${a.primary.filePath}:${a.primary.line})`
        }
        return true
      },
    },
    {
      name: "tools-distinct",
      holds: (s) => {
        for (const m of mergedOf(s)) {
          if (new Set(m.tools).size !== m.tools.length) return `group ${m.fingerprint} lists a tool twice: ${m.tools.join(", ")}`
          const want = new Set(m.sources.map((src) => src.tool))
          for (const t of m.tools) if (!want.has(t)) return `group ${m.fingerprint} lists tool ${t} that no source reported`
        }
        return true
      },
    },
  ],
  liveness: [
    {
      // Every scanned finding is reflected in the merged output of the same state.
      name: "every-scan-is-merged",
      from: (s) => s.raw.length > 0,
      to: (s) => {
        const classes = new Set(s.raw.map(groupKey))
        return mergedOf(s).length === classes.size
      },
    },
  ],
})
