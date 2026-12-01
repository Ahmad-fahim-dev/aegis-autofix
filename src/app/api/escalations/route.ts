import { NextResponse } from "next/server"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

// Human review queue (cross-run). Full attempt history is attached to each finding.
// NOTE: the nested `run` select is trimmed to repoName/mode — pulling `reportMd`/`reportHtml`
// blobs here once cost ~60ms and megabytes of heap per poll cycle.
export async function GET() {
  const escalations = await db.escalation.findMany({
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 100,
    include: {
      finding: {
        select: {
          id: true,
          title: true,
          description: true,
          severity: true,
          filePath: true,
          line: true,
          evidence: true,
          status: true,
          tool: true,
          toolsJson: true,
          ruleId: true,
          reasoning: true,
          confidence: true,
          fixHint: true,
          run: { select: { repoName: true, mode: true } },
          attempts: {
            select: {
              attemptNo: true,
              result: true,
              strategy: true,
              failureContext: true,
              verified: true,
              patchJson: true,
            },
            orderBy: { attemptNo: "asc" },
          },
        },
      },
    },
  })
  return NextResponse.json({
    escalations: escalations.map((e) => ({
      id: e.id,
      reason: e.reason,
      status: e.status,
      note: e.note,
      createdAt: e.createdAt,
      resolvedAt: e.resolvedAt,
      runId: e.runId,
      repoName: e.finding?.run?.repoName ?? "",
      runMode: e.finding?.run?.mode ?? "",
      finding: e.finding
        ? {
            id: e.finding.id,
            title: e.finding.title,
            description: e.finding.description,
            severity: e.finding.severity,
            filePath: e.finding.filePath,
            line: e.finding.line,
            evidence: e.finding.evidence,
            status: e.finding.status,
            tool: e.finding.tool,
            tools: safeTools(e.finding.toolsJson),
            ruleId: e.finding.ruleId,
            reasoning: e.finding.reasoning,
            confidence: e.finding.confidence,
            fixHint: e.finding.fixHint,
            attempts: e.finding.attempts.map((a) => ({
              attemptNo: a.attemptNo,
              result: a.result,
              strategy: a.strategy,
              failureContext: a.failureContext,
              verified: a.verified,
              patch: safeParse(a.patchJson),
            })),
          }
        : null,
    })),
    queueDepth: escalations.filter((e) => e.status === "OPEN").length,
    // oldest OPEN escalation by createdAt — the previous `.find()` hit the *newest*
    // because the list sorts OPEN rows by createdAt desc, understating SLA age.
    oldestOpen:
      escalations
        .filter((e) => e.status === "OPEN")
        .map((e) => e.createdAt)
        .reduce<Date | null>((min, t) => (min == null || t < min ? t : min), null)
        ?.toISOString() ?? null,
  })
}

function safeTools(json: string | null): string[] {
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
