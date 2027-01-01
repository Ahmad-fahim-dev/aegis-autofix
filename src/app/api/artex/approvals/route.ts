// ARTEX integration API — the human approval queue (Phase 2 UI surface).
// GET lists pending decisions with full scope-check evidence; the decide
// endpoint lives beside it at /api/artex/approvals/[id].
import { NextResponse } from "next/server"
import { db } from "@/lib/db"

export const dynamic = "force-dynamic"

export async function GET(req: Request) {
  const url = new URL(req.url)
  const status = url.searchParams.get("status") ?? "pending"
  if (!["pending", "allowed", "denied", "timeout", "all"].includes(status)) {
    return NextResponse.json({ error: "status must be pending | allowed | denied | timeout | all" }, { status: 400 })
  }
  const taskId = url.searchParams.get("taskId")
  const rows = await db.toolApproval.findMany({
    where: {
      ...(status !== "all" ? { status } : {}),
      ...(taskId ? { taskId } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  })
  return NextResponse.json({
    approvals: rows.map((r) => ({
      id: r.id, taskId: r.taskId, agent: r.agent, intentId: r.intentId,
      tool: r.tool, targetKey: r.targetKey, risk: r.risk, status: r.status,
      decision: r.decision, decidedBy: r.decidedBy, decidedAt: r.decidedAt,
      createdAt: r.createdAt,
      // the scope-check evidence: verdict + matched INCLUDE/EXCLUDE rules + resolved target
      scopeCheck: JSON.parse(r.scopeCheckJson || "{}"),
      args: JSON.parse(r.argsJson || "{}"),
    })),
  })
}
