// ARTEX schema round-trip test (Phase 1): proves the migration is idempotent
// on a real SQLite database and that every new model round-trips with the
// relations the concept map requires (asset tree, exploration lineage,
// anchors, todolist, traces, approvals, run<->task link, coverage build).
// Uses a throwaway database in /tmp; never touches the app database.
//   bun tests/artex-schema-roundtrip.ts
import { spawnSync } from "child_process"
import { rmSync } from "fs"
import path from "path"

const TMP_DB = path.join("/tmp", `artex-roundtrip-${Date.now()}.db`)

process.env.DATABASE_URL = `file:${TMP_DB}`

// 1. idempotent migration: push twice, both must succeed with no drift
for (let i = 1; i <= 2; i++) {
  const push = spawnSync("bunx", ["prisma", "db", "push", "--skip-generate"], {
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: `file:${TMP_DB}` },
  })
  if (push.status !== 0) {
    console.error(`FAIL  migration push #${i} failed:\n${push.stdout}\n${push.stderr}`)
    process.exit(1)
  }
  const out = push.stdout + push.stderr
  const okMsg = i === 1 ? /now in sync|created at/ : /already in sync/
  if (!okMsg.test(out)) {
    console.error(`FAIL  migration push #${i} unexpected output:\n${out}`)
    process.exit(1)
  }
  console.log(`pass  migration push #${i} is idempotent`)
}

// 2. round-trip every model — body module imports db AFTER the env is set
try {
  const body = await import("./artex-roundtrip-body")
  const ok = await body.run()
  if (!ok) process.exit(1)
} finally {
  rmSync(TMP_DB, { force: true })
  console.log("cleaned up", TMP_DB)
}
