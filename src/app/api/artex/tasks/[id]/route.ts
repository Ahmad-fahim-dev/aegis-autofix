// ARTEX integration API — task detail read for the orchestration console
// (Phase 6). Read-only: todolist with parsed prerequisites, latest worker
// traces, node/approval counts, run link count. No feature-flag gate: the
// approvals and task rows it exposes are already produced (and gated) by the
// engine; this view only reads them back.
import { NextResponse } from "next/server"
import { loadTaskDetail } from "@/lib/aegis/artex/store"

export const dynamic = "force-dynamic"

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: "invalid task id" }, { status: 400 })
  const detail = await loadTaskDetail(id)
  if (!detail) return NextResponse.json({ error: "task not found" }, { status: 404 })
  return NextResponse.json(detail)
}
