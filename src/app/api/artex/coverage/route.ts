// ARTEX integration API — asset coverage report (Phase 6).
// Read-only view built entirely from anchors: in-scope assets with tested
// highlights. Gated per task by the artex.coverage flag (default off). The
// force-directed graph UI consumes this shape; it ships as an API first so the
// frontend is never built ahead of the underlying anchors.
import { NextResponse } from "next/server"
import { db } from "@/lib/db"
import { buildCoverage } from "@/lib/aegis/artex/store"

export const dynamic = "force-dynamic"

export async function GET(req: Request) {
  const url = new URL(req.url)
  const taskId = url.searchParams.get("taskId")
  if (!taskId || !/^[a-zA-Z0-9_-]{1,64}$/.test(taskId)) {
    return NextResponse.json({ error: "taskId query parameter required" }, { status: 400 })
  }
  const task = await db.task.findUnique({ where: { id: taskId } })
  if (!task) return NextResponse.json({ error: "task not found" }, { status: 404 })
  const flags = JSON.parse(task.flagsJson || "{}") as Record<string, unknown>
  if (flags["artex.coverage"] !== true) {
    return NextResponse.json({ error: "artex.coverage flag is off for this task" }, { status: 403 })
  }
  const report = await buildCoverage(taskId)
  if (!report) return NextResponse.json({ error: "task not found" }, { status: 404 })
  return NextResponse.json(report)
}
