import { NextResponse } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { activeRunCount, ENGINE_ADMISSION, loadEngineSettings, sweepStaleRuns } from "@/lib/aegis/engine"
import { readJsonBody } from "@/lib/aegis/http"

export const dynamic = "force-dynamic"

const StartRunSchema = z.object({
  repoUrl: z.string().min(3).max(300),
  mode: z.enum(["REPORT_ONLY", "AUTO_FIX"]),
})

export async function GET() {
  // reap runs orphaned mid-flight by a restart/crash before serving the list —
  // otherwise they poll forever as "active" on every console
  await sweepStaleRuns()
  const runs = await db.run.findMany({
    orderBy: { startedAt: "desc" },
    take: 12,
    include: {
      _count: { select: { findings: true, escalations: true, events: true } },
    },
  })
  return NextResponse.json({
    runs: runs.map((r) => ({
      id: r.id,
      repoUrl: r.repoUrl,
      repoName: r.repoName,
      repoSource: r.repoSource,
      mode: r.mode,
      status: r.status,
      commitSha: r.commitSha,
      filesScanned: r.filesScanned,
      locScanned: r.locScanned,
      costUsd: r.costUsd,
      wallClockMs: r.wallClockMs,
      engineMode: r.engineMode,
      llmModel: r.llmModel,
      failedStage: r.failedStage,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      counts: {
        findings: r._count.findings,
        escalations: r._count.escalations,
        events: r._count.events,
      },
    })),
  })
}

export async function POST(req: Request) {
  // bounded read: body bytes are capped at the stream level before zod runs
  const guarded = await readJsonBody(req)
  if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: guarded.status })
  const parsed = StartRunSchema.safeParse(guarded.body)
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected { repoUrl, mode: REPORT_ONLY | AUTO_FIX }" }, { status: 400 })
  }
  const { repoUrl, mode } = parsed.data

  // Security hardening (audit run-2): admission control is actually enforced at the
  // API boundary — the engine semaphore (ACTIVE_RUNS) bounded background executions,
  // but the route never rejected, so a client could still stack unbounded runs.
  if (activeRunCount() >= ENGINE_ADMISSION.MAX_ACTIVE_RUNS) {
    return NextResponse.json(
      { error: `Engine at capacity (${ENGINE_ADMISSION.MAX_ACTIVE_RUNS} concurrent runs) — retry when a run completes.` },
      { status: 429 },
    )
  }

  const settings = await loadEngineSettings()
  const run = await db.run.create({
    data: {
      repoUrl,
      repoName: deriveName(repoUrl),
      mode,
      status: "RESOLVING",
      budgetsJson: JSON.stringify(settings.budgets),
      llmModel: settings.groqModel,
    },
  })

  // engine runs in the background; progress streams into the event store + realtime channel.
  // The chain is failure-handled: a rejected dynamic import previously left the
  // row RESOLVING forever with no event, so the failure is persisted instead.
  void import("@/lib/aegis/engine")
    .then(({ executeRun }) => executeRun(run.id))
    .catch(async (err) => {
      const message = err instanceof Error ? err.message : String(err)
      try {
        await db.run.update({
          where: { id: run.id },
          data: { status: "FAILED", failedStage: 0, error: `engine failed to start: ${message}`, finishedAt: new Date() },
        })
        await db.event.create({
          data: {
            runId: run.id,
            seq: 1,
            type: "RUN_FAILED",
            stage: "RESOLVE",
            level: "error",
            message: `engine failed to start: ${message}`,
            payloadJson: null,
          },
        })
      } catch {
        /* keep going — the row is already created */
      }
    })

  return NextResponse.json({ run: { id: run.id, status: run.status, mode: run.mode, repoUrl: run.repoUrl } }, { status: 201 })
}

function deriveName(url: string): string {
  if (url.startsWith("sample://")) return url.replace("sample://", "")
  const m = url.replace(/\.git$/, "").match(/([^/]+)\/?$/)
  return m ? m[1] : url
}
