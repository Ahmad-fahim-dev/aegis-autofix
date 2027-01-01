// One command re-runs every proof: bun run verify
// Runs each checker as its own process so a crash in one cannot hide in another,
// and prints a summary. Exit 1 if any check failed.
import { spawn } from "child_process"

const CHECKS = ["check-policy.ts", "check-dedup.ts", "check-triage.ts", "check-redact.ts", "check-gate.ts", "check-engine-wiring.ts", "check-artex-scope.ts", "check-artex-orchestrator.ts"]

const results: Array<{ name: string; ok: boolean; ms: number }> = []
for (const name of CHECKS) {
  const started = Date.now()
  const code = await new Promise<number>((resolve) => {
    const child = spawn(process.execPath, ["verify/" + name], { stdio: "inherit" })
    child.on("close", (c) => resolve(c ?? 1))
    child.on("error", () => resolve(1))
  })
  results.push({ name, ok: code === 0, ms: Date.now() - started })
}

console.log("\n=== AEGIS verification summary ===")
for (const r of results) {
  console.log(`${r.ok ? "pass" : "FAIL"}  ${r.name.padEnd(18)} ${r.ms} ms`)
}
const failed = results.filter((r) => !r.ok)
console.log(
  failed.length === 0
    ? `\nAll ${results.length} checkers hold. The ledger is verify/ledger.tsv; re-run with: bun run verify`
    : `\n${failed.length} of ${results.length} checkers failed: ${failed.map((f) => f.name).join(", ")}`,
)
process.exit(failed.length === 0 ? 0 : 1)
