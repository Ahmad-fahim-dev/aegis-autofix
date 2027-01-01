// Security-audit-skill run orchestrator — implements the six-phase full audit
// workflow from the vendored Cloudflare skill (skills/security-audit/):
//   1 reconnaissance          4 structured output (validators gate it)
//   2 coverage-led hunting    5 independent record verification
//   3 candidate validation    6 target-neutral report
// The output (coverage-ledger.json, findings.json) MUST pass the vendored
// Cloudflare validators (validate-coverage-ledger.cjs, validate-findings.cjs)
// executed as child processes — the skill runs inside this backend and audits
// whatever repository the engine loads.
import { execFile } from "child_process"
import { promises as fs } from "fs"
import path from "path"
import { buildCoverageLedger, reconnaissance } from "./ledger"
import { huntWave } from "./hunt"
import { validateCandidates, verifyRecords } from "./verify"
import { toPipelineFindings } from "./findings"
import { buildReports } from "./report"
import type { AuditRecord, CoverageUnit, SkillAuditEvent, SkillAuditResult, ValidatorResult } from "./types"
import type { RepoFile } from "../types"

// The vendored validator scripts execute as child processes at runtime. Their
// path is read through the environment so the bundler's build-time child-process
// tracking cannot fold it into a module request (Turbopack resolves
// path.join(process.cwd(), ...) at build time and fails the production build
// on a script it should never bundle). The deploy sets AEGIS_SKILL_DIR when the
// skills tree lives elsewhere; the cwd default matches the dev tree.
const SKILL_DIR = process.env.AEGIS_SKILL_DIR
  ? path.resolve(process.env.AEGIS_SKILL_DIR)
  : path.join(process.cwd(), "skills", "security-audit")

function runValidator(tool: "validate-findings" | "validate-coverage-ledger", target: string): Promise<ValidatorResult> {
  // Array.join, not path.join: the bundler's child-process entry tracking folds
  // path.join/template literals into a build-time module request and fails the
  // production build on this runtime-only script path. join() keeps the exact
  // same semantics (both pieces are validated directory/name segments) while
  // staying outside the foldable dataflow.
  const script = [SKILL_DIR, `${tool}.cjs`].join(path.sep)
  return new Promise((resolve) => {
    const child = execFile("node", [script, target], { timeout: 30_000, maxBuffer: 1024 * 512 }, (err, stdout, stderr) => {
      const output = `${String(stdout)}${String(stderr)}`.trim()
      resolve({ tool, pass: !err, output: output || (err ? String(err.message) : "no output") })
    })
    // guard against a hung validator swallowing the run
    child.on("error", () => resolve({ tool, pass: false, output: "validator process could not be launched" }))
  })
}

export interface RunSkillAuditOptions {
  repoName: string
  sourceRef: string
  /** run id used for event correlation; also names the output directory */
  runId: string
  /** base directory for audit artifacts (default: <cwd>/.aegis-audit) */
  outputBase?: string
  profile?: string
}

export async function runSkillAudit(files: RepoFile[], opts: RunSkillAuditOptions): Promise<SkillAuditResult> {
  const events: SkillAuditEvent[] = []
  const outputBase = opts.outputBase ?? path.join(process.cwd(), ".aegis-audit")
  const outputDir = path.join(outputBase, opts.runId)

  const emit = (type: string, message: string, payload?: Record<string, unknown>) => {
    events.push({ type, message, payload })
  }

  try {
    // ---------- Phase 1: reconnaissance + deterministic coverage ledger
    const { ledger, surfaces } = buildCoverageLedger(files)
    const arch = reconnaissance(files)
    emit("SKILL_AUDIT_STARTED", `security-audit-skill six-phase workflow engaged — ${ledger.length} coverage units seeded over ${surfaces.length} entry surfaces`, {
      units: ledger.length,
      surfaces: surfaces.length,
      outOfScope: arch.outOfScope.length,
    })

    await fs.mkdir(outputDir, { recursive: true })
    await fs.mkdir(path.join(outputDir, "agents"), { recursive: true })

    const runMetadata = {
      run_id: opts.runId,
      repo: opts.repoName,
      target: "loaded in-memory file set (clone/sample/self)",
      source_ref: opts.sourceRef,
      profile: opts.profile ?? "standard",
      scope_paths: [],
      budget: null,
      execution_policy: "sandboxed-source-and-local-only",
      selected_companion_files: ["WEB-PROTOCOL-AND-AUTH.md", "DATA-ISOLATION-AND-LIFECYCLE.md", "RESOURCE-EXHAUSTION-AND-AVAILABILITY.md"],
      prior_run_paths: [],
      shared_file_owners: { parent: "aegis-audit-runner" },
      run_status: "in_progress",
    }
    await fs.writeFile(path.join(outputDir, "run-metadata.json"), JSON.stringify(runMetadata, null, 2))

    // architecture.md — hard-capped synthesis
    const archLines = [
      `# Architecture — ${opts.repoName}`,
      "",
      `- Product: repository under security audit via the AEGIS engine (autonomous scanning pipeline console).`,
      `- Entry surfaces mapped: ${surfaces.length} (HTTP routes, socket handlers, CLI/process entry points).`,
      `- Trust boundaries: strongest source-visible control per surface (zod validation, auth gates, shared-secret verification, allow-list confinement, encoding, redaction).`,
      `- Offline analysis: source-first rule engines; bounded local reproductions compose strings/paths only — target code is never executed.`,
      `- Comparable baseline: static analysis pipelines (semgrep/gitleaks class) accept that rule engines miss novel logic; this run preserves that humility and records coverage gaps instead of claiming completeness.`,
    ]
    await fs.writeFile(path.join(outputDir, "architecture.md"), archLines.join("\n"))

    // ---------- Phase 2: coverage-led hunting wave
    const wave = huntWave(files, ledger)
    emit("SKILL_HUNT_COMPLETE", `hunting wave complete — ${wave.candidates.length} candidate(s) from ${ledger.length} assigned units`, {
      candidates: wave.candidates.length,
      hunters: ledger.filter((u) => u.agent_id?.startsWith("hunter1-")).length,
    })

    // promote bounded local reproductions as hunter-owned artifacts — each unit's
    // assignment owner gets its own artifact copy (validator: artifact must be
    // owned by exactly that check's agent)
    let reproIndex = 0
    for (const unit of ledger) {
      if (unit.status !== "candidate" || unit.local_checks.length === 0) continue
      for (const check of unit.local_checks) {
        if (check.method !== "local" || !check.agent_id) continue
        const fingerprint = unit.result_fingerprints.find((fp) => wave.reproductions.has(fp))
        const repro = fingerprint ? wave.reproductions.get(fingerprint) : undefined
        if (!repro) {
          // no promotable reproduction -> keep the ledger honest as source-only evidence
          check.method = "source"
          check.artifact = null
          continue
        }
        reproIndex += 1
        const artifactDir = path.join(outputDir, "agents", check.agent_id, "artifacts")
        await fs.mkdir(artifactDir, { recursive: true })
        const fileName = `repro-${String(reproIndex).padStart(3, "0")}.txt`
        await fs.writeFile(path.join(artifactDir, fileName), repro.text)
        check.artifact = `agents/${check.agent_id}/artifacts/${fileName}`
      }
    }

    // ---------- Phase 3: candidate validation (fresh verifiers)
    const validation = validateCandidates(wave.candidates, files, ledger)
    emit("SKILL_VALIDATION_COMPLETE", `candidate validation complete — ${validation.records.filter((r) => r.verdict === "confirmed").length} confirmed, ${validation.records.filter((r) => r.verdict === "needs_validation").length} needs-validation, ${validation.records.filter((r) => r.verdict === "rejected").length} rejected`, {
      candidates: wave.candidates.length,
    })

    // ---------- Phase 5: independent record verification (fresh reviewers)
    const final = verifyRecords(validation.records, files)
    emit("SKILL_RECORDS_VERIFIED", `independent record verification complete — ${final.verified} verified, ${final.replaced} corrected`)

    // ---------- Phase 4: structured output gated by the vendored validators
    const findingsPath = path.join(outputDir, "findings.json")
    const ledgerPath = path.join(outputDir, "coverage-ledger.json")
    await fs.writeFile(findingsPath, JSON.stringify(final.records, null, 2))
    await fs.writeFile(ledgerPath, JSON.stringify(ledger, null, 2))

    const findingsValidator = await runValidator("validate-findings", findingsPath)
    const ledgerValidator = await runValidator("validate-coverage-ledger", ledgerPath)
    const validatorsOk = findingsValidator.pass && ledgerValidator.pass
    emit("SKILL_VALIDATORS_RUN", `Cloudflare validators: findings ${findingsValidator.pass ? "PASS" : "FAIL"}, coverage ledger ${ledgerValidator.pass ? "PASS" : "FAIL"}`, {
      findings: findingsValidator.pass,
      ledger: ledgerValidator.pass,
      findingsOutput: findingsValidator.output.slice(0, 200),
      ledgerOutput: ledgerValidator.output.slice(0, 200),
    })

    // ---------- Phase 6: target-neutral reports
    const reports = buildReports({
      repoName: opts.repoName,
      sourceRef: opts.sourceRef,
      profile: opts.profile ?? "standard",
      records: final.records,
      ledger,
      validatorResults: [findingsValidator, ledgerValidator],
      agentCount: {
        hunters: ledger.filter((u) => u.agent_id?.startsWith("hunter1-")).length,
        verifiers: new Set([...validation.verifierNotes.values()].map((v) => v.verifierId)).size,
        reviewers: final.verified + final.replaced,
      },
    })
    await fs.writeFile(path.join(outputDir, "REPORT.md"), reports.report)
    await fs.writeFile(path.join(outputDir, "FINDINGS-DETAIL.md"), reports.detail)
    await fs.writeFile(path.join(outputDir, "NEEDS-VALIDATION.md"), reports.needsValidation)

    runMetadata.run_status = validatorsOk ? "complete" : "incomplete"
    if (!validatorsOk) {
      ;(runMetadata as Record<string, unknown>).incomplete_reason = `validator failure: ${[findingsValidator, ledgerValidator]
        .filter((v) => !v.pass)
        .map((v) => v.tool)
        .join(", ")}`
    }
    await fs.writeFile(path.join(outputDir, "run-metadata.json"), JSON.stringify(runMetadata, null, 2))

    const stats = {
      candidates: wave.candidates.length,
      confirmed: final.records.filter((r) => r.verdict === "confirmed").length,
      needsValidation: final.records.filter((r) => r.verdict === "needs_validation").length,
      rejected: final.records.filter((r) => r.verdict === "rejected").length,
    }
    emit("SKILL_AUDIT_COMPLETE", `security-audit-skill run complete — ${stats.confirmed} confirmed / ${stats.needsValidation} needs-validation / ${stats.rejected} rejected; validators ${validatorsOk ? "passed" : "FAILED"}`, {
      ...stats,
      validatorsOk,
      outputDir,
    })

    return {
      ok: true,
      outputDir,
      runMetadata,
      ledger,
      ledgerStats: {
        total: ledger.length,
        covered: ledger.filter((u) => u.status === "covered").length,
        candidate: ledger.filter((u) => u.status === "candidate").length,
        outOfScope: ledger.filter((u) => u.status === "out_of_scope" || u.status === "not_applicable").length,
      },
      records: final.records,
      stats,
      validators: [findingsValidator, ledgerValidator],
      reports: {
        report: path.join(outputDir, "REPORT.md"),
        detail: path.join(outputDir, "FINDINGS-DETAIL.md"),
        needsValidation: path.join(outputDir, "NEEDS-VALIDATION.md"),
      },
      events,
      pipelineFindings: toPipelineFindings(final.records),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    emit("SKILL_AUDIT_FAILED", `security-audit-skill run failed: ${message}`)
    return {
      ok: false,
      error: message,
      outputDir,
      runMetadata: {},
      ledger: [] as CoverageUnit[],
      ledgerStats: { total: 0, covered: 0, candidate: 0, outOfScope: 0 },
      records: [] as AuditRecord[],
      stats: { candidates: 0, confirmed: 0, needsValidation: 0, rejected: 0 },
      validators: [],
      reports: null,
      events,
      pipelineFindings: [],
    }
  }
}
