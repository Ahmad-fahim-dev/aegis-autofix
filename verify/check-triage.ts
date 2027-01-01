// Heuristic triage fallback — the six properties over every reachable mix of
// merged findings, with the real heuristicTriage producing the decisions the
// invariants judge on every state. This is the deterministic engine that serves
// the run when every LLM provider is down, so its guarantees are the floor.
//   bun verify/check-triage.ts
import { runModel } from "./engine"
import { heuristicTriage } from "../src/lib/aegis/triage"
import type { MergedFinding } from "../src/lib/aegis/dedup"
import type { RawFinding, Severity } from "../src/lib/aegis/types"
import { rawFinding } from "./fixtures"

interface TriageState {
  merged: MergedFinding[]
}

// Grid kinds: the documented FP-suppression pattern, its negation, the GL-007
// placeholder adjustment, its negation, and an unrelated rule.
const KINDS = [
  { ruleId: "B-324", tool: "bandit" as const, category: "weak-crypto", evidence: "10\thashlib.md5(x)  # not security relevant, checksum only" },  // safe-anything:ignore code.weak-hash
  { ruleId: "B-324", tool: "bandit" as const, category: "weak-crypto", evidence: "10\thashlib.md5(x)" },  // safe-anything:ignore code.weak-hash
  { ruleId: "GL-007", tool: "gitleaks" as const, category: "hardcoded-secret", evidence: '12\tAPI_KEY = "example-placeholder"' },
  { ruleId: "GL-007", tool: "gitleaks" as const, category: "hardcoded-secret", evidence: '12\tAPI_KEY = "a1b2c3d4e5f6a1b2c3d4e5f6"' },
  { ruleId: "B-113", tool: "bandit" as const, category: "tls", evidence: "10\trequests.get(url, verify=False)" },  // safe-anything:ignore code.tls-verify-off
  // round-1 judge F9 adversarial kinds: neither may be downgraded or suppressed
  { ruleId: "B-324", tool: "bandit" as const, category: "weak-crypto", evidence: "5\thashlib.md5(password + salt)  # verify checksum" },  // safe-anything:ignore code.weak-hash
  { ruleId: "GL-007", tool: "gitleaks" as const, category: "hardcoded-secret", evidence: '3\tapi_key = "a1xxx9c4d5e6f7a8b9c0"' },
]
const SEVERITIES: Severity[] = ["CRITICAL", "LOW"]

const mergedOf = (kind: number, severity: Severity, index: number): MergedFinding => {
  const k = KINDS[kind]
  const f: RawFinding = rawFinding({
    tool: k.tool,
    ruleId: k.ruleId,
    category: k.category,
    severity,
    filePath: `app/file${index}.py`,
    line: 10 + index,
    title: `grid finding ${kind}/${severity}`,
    description: "verify grid finding",
    evidence: k.evidence,
  })
  return { refId: `F${String(index + 1).padStart(3, "0")}`, fingerprint: `${f.filePath}:${f.line}`, tools: [f.tool], ruleIds: [f.ruleId], primary: f, sources: [f] }
}

const decisionsOf = (s: TriageState) => heuristicTriage(s.merged)
const EXPLICIT_NON_SECURITY = /not security|non-?security|nonsecurity/i
const CREDENTIAL_WORD = /password|passwd|pwd|secret|token|credential/i
const assignedValue = (evidence: string) => evidence.match(/=\s*["']([^"']+)["']/)?.[1] ?? ""
const valueLooksPlaceholder = (evidence: string) => {
  const assigned = assignedValue(evidence)
  return /example|placeholder|changeme/i.test(assigned) || /^x+$/i.test(assigned.trim())
}
const nonSecurityContext = (evidence: string) =>
  EXPLICIT_NON_SECURITY.test(evidence) || (/\bchecksum\b|\bidempotency\b/i.test(evidence) && !CREDENTIAL_WORD.test(evidence))

runModel<TriageState>({
  name: "heuristic triage over a 7-kind x 2-severity grid, up to 3 findings",
  assumptions: [
    "merged findings come from a 7-kind grid (FP pattern, GL-007 placeholder, their negations, and the round-1 judge's adversarial password-hash and xxx-key kinds) x 2 severities, at most 3 ingested",
    "triage is a total map: it never refuses an input, so refusal semantics do not apply",
    "single-tool corroboration only; the multi-tool confidence bonus is covered by the bounds check",
  ],
  init: () => ({ merged: [] }),
  terminal: () => true,
  actions: [
    {
      name: "ingest",
      params: () => KINDS.flatMap((_, k) => SEVERITIES.map((sev) => ({ k, sev }))),
      pre: (s) => s.merged.length < 3,
      apply: (s, { k, sev }) =>
        s.merged.length < 3 ? { merged: [...s.merged, mergedOf(k, sev, s.merged.length)] } : s,
      post: (before, after, { k, sev }) =>
        (after.merged.length === before.merged.length + 1 && after.merged[after.merged.length - 1].primary.ruleId === KINDS[k].ruleId && after.merged[after.merged.length - 1].primary.severity === sev) ||
        "an ingest appends exactly the grid finding it names",
    },
  ],
  invariants: [
    {
      name: "one-decision-per-refid",
      holds: (s) => {
        const decisions = decisionsOf(s)
        if (decisions.length !== s.merged.length) return `${decisions.length} decisions for ${s.merged.length} findings`
        const ids = new Set(decisions.map((d) => d.refId))
        if (ids.size !== decisions.length) return "a refId got two decisions"
        for (const m of s.merged) if (!ids.has(m.refId)) return `${m.refId} got no decision`
        return true
      },
    },
    {
      name: "severity-and-confidence-valid",
      holds: (s) => {
        for (const d of decisionsOf(s)) {
          if (!["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(d.severity)) return `${d.refId} got severity ${d.severity}`
          if (!(d.confidence >= 0 && d.confidence <= 1)) return `${d.refId} got confidence ${d.confidence}`
        }
        return true
      },
    },
    {
      name: "every-decision-reasons",
      holds: (s) => {
        for (const d of decisionsOf(s)) {
          if (d.reasoning.length < 15) return `${d.refId} reasoning is too thin to audit: "${d.reasoning}"`
        }
        return true
      },
    },
    {
      name: "suppression-only-documented-pattern",
      holds: (s) => {
        for (const d of decisionsOf(s)) {
          const m = s.merged.find((x) => x.refId === d.refId)!
          if (d.suppress && !(m.primary.ruleId === "B-324" && nonSecurityContext(m.primary.evidence)))
            return `${d.refId} was suppressed outside the documented weak-hash non-security pattern (${m.primary.ruleId}, evidence ${m.primary.evidence.slice(0, 40)})`
        }
        return true
      },
    },
    {
      name: "gl007-placeholder-adjustment",
      holds: (s) => {
        for (const d of decisionsOf(s)) {
          const m = s.merged.find((x) => x.refId === d.refId)!
          const isGl007 = m.primary.category === "hardcoded-secret" && m.primary.ruleId === "GL-007" && valueLooksPlaceholder(m.primary.evidence)
          if (isGl007 && d.severity !== "MEDIUM") return `${d.refId} is a GL-007 placeholder value but got ${d.severity}, not MEDIUM`
          if (!isGl007 && !d.suppress && d.severity !== m.primary.severity)
            return `${d.refId} had its severity moved from ${m.primary.severity} to ${d.severity} with no documented adjustment`
        }
        return true
      },
    },
  ],
  liveness: [
    {
      name: "every-ingested-finding-is-decided",
      from: (s) => s.merged.length > 0,
      to: (s) => decisionsOf(s).length === s.merged.length,
    },
  ],
})
