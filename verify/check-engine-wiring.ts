// Wiring sentinel — round-1 judge finding F5: the ledger rows prove the pure gate,
// dedup and triage hold, but nothing proved the engine still routes through them.
// This sentinel reads engine.ts and goes red when the wiring drifts: the gate call
// disappearing, the per-finding attempt count being hardcoded, the configured
// protected paths no longer being passed, or a terminal escalation being dropped.
// A static sentinel, so its level is sampled: it proves the wiring is present,
// not that the loop behaves — that stays with the gate-fail-closed model row.
//   bun verify/check-engine-wiring.ts
import { readFileSync } from "node:fs"

const src = readFileSync(new URL("../src/lib/aegis/engine.ts", import.meta.url), "utf8")

const checks: Array<[string, boolean]> = [
  ["the engine imports remediationGate from the policy module", /import \{[^}]*remediationGate[^}]*\} from "\.\/policy"/.test(src)],
  ["the entry gate is consulted for every finding", /const entryGate = remediationGate\(\{/.test(src)],
  ["suppressed findings are skipped at the entry gate", /entryGate\.outcome === "SKIP_SUPPRESSED"\) continue/.test(src)],
  ["protected paths are escalated at the entry gate", /entryGate\.outcome === "ESCALATE_PROTECTED_PATH"/.test(src)],
  ["every attempt re-checks the gate", /const gate = remediationGate\(\{/.test(src)],
  ["the attempt count is per finding and zero-based", /attemptsUsed: attemptNo - 1/.test(src)],
  ["the configured protected paths reach both gate calls", /protectedPaths: settings\.protectedPaths/.test(src)],
  ["the run budget feeds the per-attempt gate", /budget,\s*attemptsUsed: attemptNo - 1/.test(src)],
  ["budget-refused attempts escalate", /reason: "BUDGET_EXHAUSTED"/.test(src)],
  ["attempt-exhausted findings escalate", /reason: "MAX_ATTEMPTS"/.test(src)],
  ["template-less findings escalate", /reason: "NO_SAFE_TEMPLATE"/.test(src)],
  ["verified critical findings still require human review", /reason: "CRITICAL_SEVERITY"/.test(src)],
]

let failed = 0
for (const [claim, holds] of checks) {
  if (!holds) {
    console.log(`FAIL  inv:engine-gate-wiring. ${claim}`)
    failed += 1
  }
}
if (failed === 0) {
  console.log(`pass  inv:engine-gate-wiring. ${checks.length} wiring claims hold in engine.ts, sampled`)
}
process.exitCode = failed === 0 ? 0 : 1
