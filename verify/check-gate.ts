// The decision gate, end to end — a system model whose steps call the real
// functions of every block in the order the engine uses them:
//   dedupFindings -> heuristicTriage -> remediationGate (+ addCost / budgetCheck)
// The checker visits every reachable interleaving of scans, the triage cost,
// spends and attempts, so the seams between blocks are checked, not just the blocks.
// This is the "one thing that must not break" of this run.
//   bun verify/check-gate.ts
import { runModel } from "./engine"
import { addCost, budgetCheck, initBudgetState, isProtectedPath, remediationGate, type BudgetState } from "../src/lib/aegis/policy"
import { dedupFindings, type MergedFinding } from "../src/lib/aegis/dedup"
import { heuristicTriage } from "../src/lib/aegis/triage"
import { DEFAULT_PROTECTED_PATHS, type RawFinding, type RunBudgets, type Severity } from "../src/lib/aegis/types"
import { rawFinding } from "./fixtures"

const BUDGETS: RunBudgets = { maxAttemptsPerFinding: 2, costCeilingUsd: 3, wallClockCeilingMin: 15 }
const STARTED_AT = Date.now()

// The {suppressed, plain} x {protected, unprotected} matrix, one finding kind each.
const KINDS = [
  { path: "app/auth.py", line: 7, ruleId: "B-324", category: "weak-crypto", evidence: "7\thashlib.md5(x)  # not security relevant" },  // safe-anything:ignore code.weak-hash
  { path: "app/auth.py", line: 9, ruleId: "B-113", category: "tls", evidence: "9\trequests.get(url, verify=False)" },  // safe-anything:ignore code.tls-verify-off
  { path: "app/blog.py", line: 7, ruleId: "B-113", category: "tls", evidence: "7\trequests.get(url, verify=False)" },  // safe-anything:ignore code.tls-verify-off
  { path: "app/blog.py", line: 9, ruleId: "B-324", category: "weak-crypto", evidence: "9\thashlib.md5(x)  # not security relevant" },  // safe-anything:ignore code.weak-hash
]
const SEVERITY: Severity = "CRITICAL"

const gridFinding = (k: number): RawFinding =>
  rawFinding({
    tool: "bandit",
    ruleId: KINDS[k].ruleId,
    category: KINDS[k].category,
    severity: SEVERITY,
    filePath: KINDS[k].path,
    line: KINDS[k].line,
    title: `gate grid finding ${k}`,
    description: "verify grid finding",
    evidence: KINDS[k].evidence,
  })

interface GateState {
  raw: RawFinding[]
  triageSpent: boolean
  spentUsd: number
  attemptsByRef: Record<string, number>
  done: Record<string, string>
}

const budgetOf = (s: GateState): BudgetState => ({ spentUsd: s.spentUsd, startedAtMs: STARTED_AT, budgets: BUDGETS })
const mergedAt = (s: GateState): MergedFinding[] => dedupFindings(s.raw)
const refAt = (s: GateState, i: number): string | undefined => mergedAt(s)[i]?.refId

runModel<GateState>({
  name: "decision gate system, 4-kind grid, up to 2 findings, maxAttempts 2, ceiling $3",
  assumptions: [
    "the wall clock is frozen: startedAtMs is fixed, so only attempts, the triage cost and the ceiling decide refusal",
    "LLM drafting and sandbox verification are abstracted into one PASS/FAIL outcome per attempt; the gate, dedup, triage and budget are the real functions",
    "one attempt costs exactly 1 and the triage cost is 0 or 2, mirroring engine.ts cost sites",
    "every step that stays possible is eventually taken (strong fairness)",
  ],
  init: () => ({ raw: [], triageSpent: false, spentUsd: 0, attemptsByRef: {}, done: {} }),
  terminal: (s) => mergedAt(s).every((m) => s.done[m.refId] !== undefined),
  actions: [
    {
      name: "scan",
      params: () => KINDS.map((_, k) => k),
      pre: (s) => s.raw.length < 2,
      apply: (s, k) => (s.raw.length < 2 ? { ...s, raw: [...s.raw, gridFinding(k)] } : s),
    },
    {
      // engine.ts ~354: the triage cost is booked before any gate, once per run
      name: "bookTriage",
      params: () => [0, 2],
      pre: (s) => !s.triageSpent,
      apply: (s, cost) => {
        if (s.triageSpent) return s
        const budget = budgetOf(s)
        addCost(budget, cost)
        return { ...s, spentUsd: budget.spentUsd, triageSpent: true }
      },
    },
    {
      // engine.ts ~471+: one attempt for one merged finding, behind the real gate
      name: "attempt",
      params: () => [
        { i: 0, outcome: "PASS" },
        { i: 0, outcome: "FAIL" },
        { i: 1, outcome: "PASS" },
        { i: 1, outcome: "FAIL" },
      ],
      pre: (s, p) => refAt(s, p.i) !== undefined && s.done[refAt(s, p.i)!] === undefined,
      apply: (s, p) => {
        const merged = mergedAt(s)
        const m = merged[p.i]
        if (!m || s.done[m.refId] !== undefined) return s
        const decisions = heuristicTriage(merged)
        const d = decisions.find((x) => x.refId === m.refId)
        const attemptsUsed = s.attemptsByRef[m.refId] ?? 0
        const gate = remediationGate({
          suppressed: !d || d.suppress,
          filePath: m.primary.filePath,
          protectedPaths: DEFAULT_PROTECTED_PATHS,
          budget: budgetOf(s),
          attemptsUsed,
        })
        if (gate.outcome === "SKIP_SUPPRESSED") return { ...s, done: { ...s.done, [m.refId]: "suppressed" } }
        if (gate.outcome === "ESCALATE_PROTECTED_PATH") return { ...s, done: { ...s.done, [m.refId]: "escalatedPolicy" } }
        if (gate.outcome === "ESCALATE_BUDGET") {
          const bucket = gate.reason === "MAX_ATTEMPTS" ? "escalatedMaxAttempts" : "escalatedBudget"
          return { ...s, done: { ...s.done, [m.refId]: bucket } }
        }
        // ATTEMPT: the engine books the draft cost and counts the attempt
        const budget = budgetOf(s)
        addCost(budget, 1)
        const next: GateState = {
          ...s,
          spentUsd: budget.spentUsd,
          attemptsByRef: { ...s.attemptsByRef, [m.refId]: attemptsUsed + 1 },
        }
        if (p.outcome === "PASS") {
          const bucket = d && d.severity === "CRITICAL" ? "verifiedCriticalEscalated" : "verified"
          next.done = { ...s.done, [m.refId]: bucket }
        }
        return next
      },
      post: (before, after, p) => {
        const ref = refAt(before, p.i)
        if (ref === undefined) return true
        const wasAttempted = after.attemptsByRef[ref] === (before.attemptsByRef[ref] ?? 0) + 1
        if (!wasAttempted) return true // the gate refused; nothing more to say here
        const budget = { spentUsd: before.spentUsd, startedAtMs: STARTED_AT, budgets: BUDGETS }
        if (!budgetCheck(budget, before.attemptsByRef[ref] ?? 0).allowed)
          return "an attempt was counted although the real budgetCheck refused it"
        return true
      },
    },
  ],
  invariants: [
    {
      name: "no-suppressed-finding-attempted",
      holds: (s) => {
        const merged = mergedAt(s)
        const decisions = heuristicTriage(merged)
        for (const [ref, bucket] of Object.entries(s.done)) {
          if (bucket !== "verified" && bucket !== "verifiedCriticalEscalated") continue
          const d = decisions.find((x) => x.refId === ref)
          if (!d || d.suppress) return `${ref} reached ${bucket} although triage suppressed it`
          if ((s.attemptsByRef[ref] ?? 0) === 0) return `${ref} reached ${bucket} without any counted attempt`
        }
        return true
      },
    },
    {
      name: "no-protected-path-attempted",
      holds: (s) => {
        const merged = mergedAt(s)
        for (const [ref, bucket] of Object.entries(s.done)) {
          if (bucket !== "verified" && bucket !== "verifiedCriticalEscalated") continue
          const m = merged.find((x) => x.refId === ref)
          if (!m) return `${ref} holds a bucket but no merged finding carries that refId`
          if (isProtectedPath(m.primary.filePath, DEFAULT_PROTECTED_PATHS))
            return `${ref} reached ${bucket} on the protected path ${m.primary.filePath}`
        }
        return true
      },
    },
    {
      name: "every-bucket-is-a-real-finding",
      holds: (s) => {
        const ids = new Set(mergedAt(s).map((m) => m.refId))
        for (const ref of Object.keys(s.done)) {
          if (!ids.has(ref)) return `${ref} holds a bucket but no merged finding carries that refId`
        }
        return true
      },
    },
    {
      name: "attempts-bounded-per-finding",
      holds: (s) =>
        Object.values(s.attemptsByRef).every((n) => n <= BUDGETS.maxAttemptsPerFinding) ||
        "a finding was attempted past the per-finding cap",
    },
    {
      name: "terminal-states-partition-every-finding",
      holds: (s) => {
        const merged = mergedAt(s)
        const all = merged.every((m) => s.done[m.refId] !== undefined)
        if (!all) return true // not terminal; the liveness property owns this case
        const buckets = Object.values(s.done)
        if (buckets.length !== merged.length) return `${buckets.length} buckets for ${merged.length} findings`
        return true
      },
    },
  ],
  liveness: [
    {
      name: "every-finding-resolves",
      from: (s) => s.raw.length > 0,
      to: (s) => mergedAt(s).every((m) => s.done[m.refId] !== undefined),
    },
  ],
})
