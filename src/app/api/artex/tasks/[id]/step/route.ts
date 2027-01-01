// ARTEX integration API — manual planner trigger. This is the ONLY way the
// engine runs: there is no background or scheduled execution anywhere. The
// per-task artex.engine flag is enforced fail-closed inside runTaskRounds.
// The only registered runner is the audit runner (repo.scan -> existing AEGIS
// pipeline); every worker action passes through the approval gate first.
import { NextResponse } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { readJsonBody } from "@/lib/aegis/http"
import { prismaGateStore, prismaGraphStore } from "@/lib/aegis/artex/store"
import { auditRunner } from "@/lib/aegis/artex/auditRunner"
import { runTaskRounds } from "@/lib/aegis/artex/orchestrator"

export const dynamic = "force-dynamic"

const StepSchema = z.object({
  rounds: z.number().int().min(1).max(5).default(1),
})

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: "invalid task id" }, { status: 400 })

  const guarded = await readJsonBody(req)
  if (!guarded.ok) return NextResponse.json({ error: guarded.error }, { status: guarded.status })
  const parsed = StepSchema.safeParse(guarded.body)
  if (!parsed.success) {
    return NextResponse.json({ error: "rounds must be an integer 1..5 (default 1)" }, { status: 400 })
  }

  const task = await db.task.findUnique({ where: { id } })
  if (!task) return NextResponse.json({ error: "task not found" }, { status: 404 })

  try {
    const reports = await runTaskRounds(
      { gate: prismaGateStore, graph: prismaGraphStore, runner: auditRunner, maxIntentsPerRound: 2, maxRounds: parsed.data.rounds },
      { id: task.id, flagsJson: task.flagsJson },
    )
    const rounds = task.rounds + reports.length
    await db.task.update({ where: { id: task.id }, data: { rounds } })
    const last = reports[reports.length - 1]
    if (last && last.terminal && task.status === "open") {
      // ARTEX termination signal: a wake-up that dispatches zero intents with
      // no open frontier left closes the goal.
      const stillOpen = await db.explorationNode.count({ where: { taskId: task.id, kind: "intent", state: { in: ["open", "running"] } } })
      if (stillOpen === 0) await db.task.update({ where: { id: task.id }, data: { status: "achieved" } })
    }
    return NextResponse.json({ task: { id: task.id, rounds }, reports })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: message }, { status: 403 })
  }
}
