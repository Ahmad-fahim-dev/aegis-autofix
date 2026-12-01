// verify status — the 100x ledger's staleness gate, as a repo script.
//
// The ledger (verify/ledger.tsv) holds one row per verified property or waiver.
// Each row carries covers_hash: a hash of the code it covers. When that code
// changes, the row is stale until someone reads the change, re-runs the check
// and syncs. Drift must be found by the machine, never by memory.
//
// Hash method (documented, reproducible by anyone; the 100x CLI that wrote the
// original hashes is not available on every machine, so the method now lives
// here and the ledger is re-based onto it once):
//   file : sha256(file bytes) -> first 16 hex chars
//   dir  : sha256 over sorted relative paths + NUL + bytes of every file under
//          the directory -> first 16 hex chars
//   row  : one covers path -> its file/dir hash; several covers paths ->
//          sha256(NUL-joined per-path hashes) -> first 16 hex chars
//
// Commands:
//   bun scripts/verify-status.ts
//       print holds/stale per row; exit 1 if any row (property or waiver) is
//       stale or does not hold. Run in CI.
//   bun scripts/verify-status.ts --sync "<what you read>"
//       (after a green `bun run verify`) move every stale row's covers_hash
//       forward, stamp checked_at, and append sync rows to verify/history.tsv
//       (append-only; existing rows are never rewritten).
import { spawnSync } from "child_process"
import { createHash } from "crypto"
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "fs"
import { join, relative } from "path"

const ROOT = process.cwd()
const LEDGER = join(ROOT, "verify/ledger.tsv")
const HISTORY = join(ROOT, "verify/history.tsv")

function walkFiles(dir: string): string[] {
  const out: string[] = []
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const e of entries) {
    const p = join(dir, e.name)
    if (e.isDirectory()) out.push(...walkFiles(p))
    else out.push(p)
  }
  return out
}

/** The documented hash of a covers path (file or directory), or null if missing/empty. */
function coversHash(path: string): string | null {
  const full = join(ROOT, path)
  if (!existsSync(full)) return null
  const h = createHash("sha256")
  if (statSync(full).isDirectory()) {
    const files = walkFiles(full)
    if (files.length === 0) return null
    for (const f of files) {
      h.update(relative(full, f).replaceAll("\\", "/"))
      h.update("\u0000")
      h.update(readFileSync(f))
    }
  } else {
    h.update(readFileSync(full))
  }
  return h.digest("hex").slice(0, 16)
}

/** A row's covers_hash: one covers path keeps its own hash; several combine. */
function rowHash(paths: string[]): string | null {
  const hs = paths.map((p) => coversHash(p))
  if (hs.some((h) => h === null)) return null
  if (hs.length === 1) return hs[0]
  const h = createHash("sha256")
  h.update(hs.join("\u0000"))
  return h.digest("hex").slice(0, 16)
}

function shortCommit(): string {
  const r = spawnSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" })
  return (r.stdout ?? "").trim() || "unknown"
}

interface Row {
  cols: string[]
  id: string
  kind: string
  covers: string
  coversHash: string
  status: string
  stale: string | null // first mismatching covers path, or null
}

function loadRows(): { header: string; rows: Row[] } {
  const lines = readFileSync(LEDGER, "utf8").split("\n")
  const rows: Row[] = []
  let header = "id\tkind\tproperty\tcovers\tcovers_hash\tcommand\tlevel\tred\tstatus\tchecked_at\tcommit\tran_hash"
  for (const line of lines) {
    if (line.trim() === "") continue
    const cols = line.split("\t")
    // The header row is recognized by its column names, never by position: an
    // earlier bug dropped the header on write, which made the next read eat the
    // first data row as a pseudo-header. Ledger corruption, now prevented.
    if (cols[1] === "kind" && cols[4] === "covers_hash") {
      header = line
      continue
    }
    const row: Row = {
      cols,
      id: cols[0] ?? "",
      kind: cols[1] ?? "",
      covers: cols[3] ?? "",
      coversHash: cols[4] ?? "",
      status: cols[8] ?? "",
      stale: null,
    }
    const now = rowHash(row.covers.split(","))
    if (now === null) row.stale = `${row.covers} (missing)`
    else if (now !== row.coversHash) row.stale = `${row.covers} (ledger ${row.coversHash} vs now ${now})`
    rows.push(row)
  }
  return { header, rows }
}

const syncNoteIndex = process.argv.indexOf("--sync")
const syncNote = syncNoteIndex >= 0 ? process.argv[syncNoteIndex + 1] : undefined

const { header, rows } = loadRows()
const staleRows = rows.filter((r) => r.stale !== null)

if (syncNote === undefined) {
  for (const r of rows) {
    if (r.stale !== null) console.log(`stale  ${r.id}  ${r.stale}`)
    else if (r.status === "holds") console.log(`holds  ${r.id}`)
    else console.log(`${r.status.padEnd(6)} ${r.id}`)
  }
  const broken = rows.filter((r) => r.status !== "holds" && r.status !== "waived")
  if (staleRows.length > 0 || broken.length > 0) {
    console.log(
      `\n${staleRows.length} stale, ${broken.length} not holding. Re-run the checkers (bun run verify), read the diffs, then: bun scripts/verify-status.ts --sync "<what you read>"`,
    )
    process.exit(1)
  }
  console.log(`\nAll ${rows.length} rows hold against the current code. Ledger: verify/ledger.tsv`)
  process.exit(0)
}

// --sync: requires a green check run first; moves hashes forward, never words.
if (staleRows.length === 0) {
  console.log("Nothing to sync: every row already holds.")
  process.exit(0)
}

const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z")
const commit = shortCommit()
const note = syncNote.replaceAll("\t", " ").replaceAll("\n", " ")
const appended: string[] = []

for (const r of staleRows) {
  const h = rowHash(r.covers.split(","))
  if (h === null) {
    console.log(`SKIP   ${r.id} — covered path missing, fix the covers list first`)
    continue
  }
  r.cols[4] = h
  r.cols[9] = now
  appended.push(`${now}\t${r.id}\tsync\t${commit}\t${h}\t${note}\tholds`)
}

// Invariant: a sync write may update columns but must never change the row
// count, and it must always keep the header line — the first implementation
// dropped the header, which made the next read eat the first data row as a
// pseudo-header (ledger corruption). Both are refused now.
const out = [header, ...rows.map((r) => r.cols.join("\t"))].join("\n") + "\n"
const outLines = out.split("\n").filter((l) => l.trim() !== "")
if (outLines.length !== rows.length + 1 || outLines[0].split("\t")[1] !== "kind") {
  console.error(
    `REFUSED: sync write failed its invariant (${rows.length} rows in, ${outLines.length} lines out, header ${outLines[0].split("\t")[1] === "kind" ? "kept" : "lost"}). Nothing written.`,
  )
  process.exit(1)
}
writeFileSync(LEDGER, out)
if (appended.length > 0) {
  const hist = readFileSync(HISTORY, "utf8")
  writeFileSync(HISTORY, hist + appended.join("\n") + "\n")
}
console.log(`synced ${appended.length} rows at ${commit}: ${note}`)
console.log("Re-run: bun scripts/verify-status.ts  (must print all holds)")
