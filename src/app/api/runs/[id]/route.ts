import { NextResponse } from "next/server"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

// Full run detail for the console: findings + attempts + escalations + events + LLM telemetry.
// Optimized: Map-based grouping (O(n) instead of O(n²) filter/find per finding) and a
// blob-free run read — hasReport/hasPr are existence probes, so reportMd/reportHtml/
// prPayloadJson (potentially hundreds of KB) are never pulled into this route.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: "invalid run id" }, { status: 400 })

  const [run, blobFlags] = await Promise.all([
    db.run.findUnique({
      where: { id },
      select: {
        id: true,
        repoUrl: true,
        repoName: true,
        repoSource: true,
        mode: true,
        status: true,
        commitSha: true,
        filesScanned: true,
        locScanned: true,
        costUsd: true,
        wallClockMs: true,
        engineMode: true,
        llmModel: true,
        failedStage: true,
        budgetsJson: true,
        startedAt: true,
        finishedAt: true,
        error: true,
        _count: { select: { findings: true, escalations: true, events: true } },
      },
    }),
    db.$queryRaw<{ hasReport: number | bigint; hasPr: number | bigint }[]>`SELECT
        (reportMd IS NOT NULL AND length(reportMd) > 0) AS hasReport,
        (prPayloadJson IS NOT NULL AND length(prPayloadJson) > 0) AS hasPr
      FROM Run WHERE id = ${id}`,
  ])
  if (!run) return NextResponse.json({ error: "run not found" }, { status: 404 })

  const [findings, escalations, events, llmCalls, attempts] = await Promise.all([
    db.finding.findMany({
      where: { runId: id },
      orderBy: [{ severity: "desc" }, { filePath: "asc" }, { line: "asc" }],
    }),
    db.escalation.findMany({
      where: { runId: id },
      include: { finding: { select: { title: true, severity: true, filePath: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.event.findMany({
      where: { runId: id },
      orderBy: { seq: "asc" },
      take: 400,
    }),
    db.llmCall.findMany({
      where: { runId: id },
      orderBy: { createdAt: "asc" },
    }),
    db.remediationAttempt.findMany({
      where: { runId: id },
      orderBy: [{ attemptNo: "asc" }],
    }),
  ])

  // O(n) index maps — no repeated scans inside the findings loop
  const attemptsByFinding = new Map<string, typeof attempts>()
  for (const a of attempts) {
    const arr = attemptsByFinding.get(a.findingId)
    if (arr) arr.push(a)
    else attemptsByFinding.set(a.findingId, [a])
  }
  const escalationByFinding = new Map(escalations.filter((e) => e.findingId).map((e) => [e.findingId as string, e]))

  return NextResponse.json({
    run: {
      id: run.id,
      repoUrl: run.repoUrl,
      repoName: run.repoName,
      repoSource: run.repoSource,
      mode: run.mode,
      status: run.status,
      commitSha: run.commitSha,
      filesScanned: run.filesScanned,
      locScanned: run.locScanned,
      costUsd: run.costUsd,
      wallClockMs: run.wallClockMs,
      engineMode: run.engineMode,
      llmModel: run.llmModel,
      failedStage: run.failedStage,
      budgetsJson: run.budgetsJson,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      hasReport: Number(blobFlags[0]?.hasReport) === 1,
      hasPr: Number(blobFlags[0]?.hasPr) === 1,
      error: run.error,
    },
    findings: findings.map((f) => ({
      id: f.id,
      tool: f.tool,
      tools: parseTools(f.toolsJson),
      ruleId: f.ruleId,
      category: f.category,
      title: f.title,
      description: f.description,
      filePath: f.filePath,
      line: f.line,
      endLine: f.endLine,
      evidence: f.evidence,
      severity: f.severity,
      severityInitial: f.severityInitial,
      confidence: f.confidence,
      reasoning: f.reasoning,
      fixHint: f.fixHint,
      suppressed: f.suppressed,
      cve: f.cve,
      status: f.status,
      attempts: (attemptsByFinding.get(f.id) ?? []).map((a) => ({
        id: a.id,
        attemptNo: a.attemptNo,
        strategy: a.strategy,
        model: a.model,
        result: a.result,
        failureContext: a.failureContext,
        verified: a.verified,
        costUsd: a.costUsd,
        durationMs: a.durationMs,
        patch: safeParse(a.patchJson),
      })),
      escalation: (() => {
        const esc = escalationByFinding.get(f.id)
        return esc ? { reason: esc.reason, status: esc.status, note: esc.note } : null
      })(),
    })),
    escalations: escalations.map((e) => ({
      id: e.id,
      reason: e.reason,
      status: e.status,
      note: e.note,
      createdAt: e.createdAt,
      resolvedAt: e.resolvedAt,
      findingId: e.findingId,
      findingTitle: e.finding?.title ?? "",
      findingSeverity: e.finding?.severity ?? "",
      filePath: e.finding?.filePath ?? "",
    })),
    events: events.map((e) => ({
      seq: e.seq,
      type: e.type,
      stage: e.stage,
      level: e.level,
      message: e.message,
      payload: safeParse(e.payloadJson),
      ts: e.ts,
    })),
    llmCalls: llmCalls.map((c) => ({
      id: c.id,
      stage: c.stage,
      provider: c.provider,
      model: c.model,
      promptTokens: c.promptTokens,
      completionTokens: c.completionTokens,
      latencyMs: c.latencyMs,
      ok: c.ok,
      degraded: c.degraded,
      error: c.error,
    })),
  })
}

function parseTools(json: string | null): string[] {
  if (!json) return []
  try {
    const v = JSON.parse(json)
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    return []
  }
}

function safeParse(json: string | null): unknown {
  if (!json) return null
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}
